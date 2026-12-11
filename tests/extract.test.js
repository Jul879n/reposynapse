import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initParser } from '../src/parser.js';
import { extractFile, applySymbolFacts } from '../src/extract.js';

before(() => initParser());

// Resolutor falso: mapa {`${fromRel}|${raw}` → targetRel}.
const fakeResolver = (map) => ({ fromRel, raw }) => {
  const targetRel = map[`${fromRel}|${raw}`] ?? null;
  return { targetRel, external: targetRel === null };
};
const ids = (ex) => ex.nodes.map((n) => n.id);
const has = (ex, rel, s, t) => ex.edges.some((e) => e.relation === rel && e.source === s && e.target === t);
const edge = (ex, rel, s, t) => ex.edges.find((e) => e.relation === rel && e.source === s && e.target === t);

test('TS: métodos de clase, imports multilínea, llamadas y rawCalls', () => {
  const src = [
    "import {",
    "  helper,",
    "  clamp,",
    "} from './util';",
    "import { BaseSvc } from './base';",
    "import ext from 'lodash';",
    "export class Svc extends BaseSvc {",
    "  async save(x: number) {",
    "    const v = clamp(helper(x));",
    "    await this.repo.save(v);",
    "    this.load(v);",
    "  }",
    "  load(x: number) { return x; }",
    "}",
  ].join('\n');
  const ex = extractFile({
    rel: 'src/core/service.ts', src, lang: 'typescript',
    resolveImport: fakeResolver({ 'src/core/service.ts|./util': 'src/core/util.ts', 'src/core/service.ts|./base': 'src/core/base.ts' }),
  });
  assert.equal(ex.file, 'src/core/service.ts');
  assert.deepEqual(ids(ex), ['src_core_service', 'src_core_service_svc', 'src_core_service_svc_save', 'src_core_service_svc_load']);
  const save = ex.nodes.find((n) => n.id === 'src_core_service_svc_save');
  assert.equal(save.label, '.save()');
  assert.equal(save.source_location, 'L8');
  assert.equal(ex.nodes[0].label, 'service.ts');
  assert.ok(has(ex, 'contains', 'src_core_service', 'src_core_service_svc'));
  assert.ok(has(ex, 'method', 'src_core_service_svc', 'src_core_service_svc_save'));
  const imp = edge(ex, 'imports_from', 'src_core_service', 'src_core_util');
  assert.equal(imp.context, 'import');
  assert.equal(imp.source_location, 'L1');
  assert.equal(imp.confidence_score, 1);
  assert.ok(has(ex, 'imports', 'src_core_service', 'src_core_util_helper'));
  assert.ok(has(ex, 'imports', 'src_core_service', 'src_core_util_clamp'));
  assert.ok(has(ex, 'imports_from', 'src_core_service', 'ref_lodash'), 'externo → ref_<raw>');
  // `this.load()` se resuelve en el archivo; `this.repo.save()` difiere (this-field).
  assert.ok(has(ex, 'calls', 'src_core_service_svc_save', 'src_core_service_svc_load'));
  const calls = ex.rawCalls.map((r) => `${r.callee}:${r.receiver ?? ''}:${r.isMember}`);
  assert.deepEqual(calls, ['clamp::false', 'helper::false', 'save:repo:true']);
  assert.equal(ex.rawCalls[0].kind, 'call');
  assert.equal(ex.rawCalls[0].callerId, 'src_core_service_svc_save');
  assert.equal(ex.rawCalls[0].line, 9);
});

test('TS: export {x} from, export *, class A extends B implements C, interface/enum/type', () => {
  const barrel = extractFile({
    rel: 'src/index.ts',
    src: "export * from './a';\nexport { A as Alias, default as D } from './a';\n",
    lang: 'typescript',
    resolveImport: fakeResolver({ 'src/index.ts|./a': 'src/a.ts' }),
  });
  assert.ok(has(barrel, 'imports_from', 'src_index', 'src_a'));
  assert.equal(edge(barrel, 'imports_from', 'src_index', 'src_a').context, 're-export');
  assert.ok(has(barrel, 're_exports', 'src_index', 'src_a_a'), 'símbolo re-exportado');
  assert.ok(!barrel.edges.some((e) => e.target === 'src_a_default'), 'default se omite');

  const a = extractFile({
    rel: 'src/a.ts',
    src: [
      'interface C { run(): void }',
      'enum Color { Red }',
      'type Id = string;',
      'class B {}',
      'export class A extends B implements C { run() {} }',
    ].join('\n'),
    lang: 'typescript',
    resolveImport: fakeResolver({}),
  });
  for (const id of ['src_a_c', 'src_a_color', 'src_a_id', 'src_a_b', 'src_a_a', 'src_a_c_run', 'src_a_a_run']) assert.ok(ids(a).includes(id), id);
  assert.ok(a.nodes.find((n) => n.id === 'src_a_a')._callable_class);

  // herencia/implementación: fase de símbolos (corpus), como _apply_symbol_resolution_facts
  const user = extractFile({
    rel: 'src/user.ts',
    src: "import { A } from './index';\nclass U extends A {}\n",
    lang: 'typescript',
    resolveImport: fakeResolver({ 'src/user.ts|./index': 'src/index.ts' }),
  });
  const sym = applySymbolFacts([barrel, a, user]);
  const sh = (rel, s, t) => sym.edges.some((e) => e.relation === rel && e.source === s && e.target === t);
  assert.ok(sh('inherits', 'src_a_a', 'src_a_b'));
  assert.ok(sh('implements', 'src_a_a', 'src_a_c'));
  assert.equal(sym.edges.find((e) => e.relation === 'inherits' && e.source === 'src_a_a').context, 'type');
  assert.ok(sh('re_exports', 'src_index', 'src_a'), 're_exports archivo→archivo (context export)');
  assert.ok(sh('inherits', 'src_user_u', 'src_a_a'), 'base importada vía barrel');
  assert.ok(sh('imports', 'src_user', 'src_a_a'));
});

test('JS: require, exports.x, arrow const, import() diferido', () => {
  const ex = extractFile({
    rel: 'lib/m.js',
    src: [
      "const { a, b: c } = require('./dep');",
      'const run = () => { a(); };',
      'exports.go = function () { run(); };',
      "async function lazy() { await import('./dep'); }",
    ].join('\n'),
    lang: 'javascript',
    resolveImport: fakeResolver({ 'lib/m.js|./dep': 'lib/dep.js' }),
  });
  assert.ok(has(ex, 'imports_from', 'lib_m', 'lib_dep'));
  assert.ok(has(ex, 'imports', 'lib_m', 'lib_dep_a'));
  assert.ok(has(ex, 'imports', 'lib_m', 'lib_dep_b'));
  assert.ok(ids(ex).includes('lib_m_run') && ids(ex).includes('lib_m_go'));
  assert.ok(has(ex, 'calls', 'lib_m_go', 'lib_m_run'));
  const dyn = edge(ex, 'imports_from', 'lib_m_lazy', 'lib_dep');
  assert.equal(dyn.deferred, true);
});

test('Python: funciones anidadas, herencia, imports relativos y decoradores', () => {
  const src = [
    'from .base import Model',
    'from . import pricing',
    'import os.path as p',
    '',
    'class User(Model):',
    '    @property',
    '    def name(self):',
    '        def inner():',
    '            helper()',
    '        inner()',
    '        return self.fmt()',
    '',
    '    def fmt(self):',
    '        return 1',
    '',
    'def top():',
    '    return User()',
  ].join('\n');
  const ex = extractFile({
    rel: 'shop/models/user.py', src, lang: 'python',
    resolveImport: fakeResolver({
      'shop/models/user.py|.base': 'shop/models/base.py',
      'shop/models/user.py|.': 'shop/models/__init__.py',
    }),
  });
  assert.deepEqual(ids(ex), [
    'shop_models_user', 'shop_models_user_user', 'model',
    'shop_models_user_user_name', 'shop_models_user_user_fmt', 'shop_models_user_top',
  ]);
  const stub = ex.nodes.find((n) => n.id === 'model');
  assert.equal(stub.source_file, '');
  assert.ok(has(ex, 'inherits', 'shop_models_user_user', 'model'));
  assert.ok(has(ex, 'method', 'shop_models_user_user', 'shop_models_user_user_name'), 'método decorado');
  assert.ok(!ids(ex).some((id) => id.endsWith('_inner')), 'las funciones anidadas no son nodos');
  assert.ok(has(ex, 'imports_from', 'shop_models_user', 'shop_models_base'));
  assert.ok(has(ex, 'imports_from', 'shop_models_user', 'shop_models_init'));
  const os = edge(ex, 'imports', 'shop_models_user', 'os_path');
  assert.equal(os.local_alias, 'p');
  assert.ok(has(ex, 'calls', 'shop_models_user_top', 'shop_models_user_user'));
  // `self.fmt()` se resuelve por etiqueta; `inner()` y helper() (dentro de inner) no
  assert.ok(has(ex, 'calls', 'shop_models_user_user_name', 'shop_models_user_user_fmt'));
  assert.deepEqual(ex.rawCalls.map((r) => r.callee), ['inner']);
  assert.equal(ex.meta.symbolFacts.group, 'python');
});

test('PHP: use, clases con extends/implements/traits, llamadas', () => {
  const src = [
    '<?php',
    'namespace App\\Models;',
    'use App\\Contracts\\Auditable;',
    'use Foo\\Bar as Baz;',
    'class Order extends Model implements Auditable {',
    '  use HasTimestamps;',
    '  public function table() { return "orders"; }',
    '  public function audit(Customer $c): string { return $this->table() . count($c); }',
    '}',
    'interface Ignored { public function x(); }',
  ].join('\n');
  const ex = extractFile({ rel: 'src/Models/Order.php', src, lang: 'php', resolveImport: fakeResolver({}) });
  assert.ok(has(ex, 'imports', 'src_models_order', 'auditable'));
  assert.ok(has(ex, 'imports', 'src_models_order', 'bar'));
  assert.ok(has(ex, 'inherits', 'src_models_order_order', 'model'));
  assert.ok(has(ex, 'implements', 'src_models_order_order', 'auditable'));
  assert.ok(has(ex, 'mixes_in', 'src_models_order_order', 'hastimestamps'));
  assert.equal(edge(ex, 'implements', 'src_models_order_order', 'auditable').source_location, 'L5');
  assert.ok(has(ex, 'method', 'src_models_order_order', 'src_models_order_order_audit'));
  assert.ok(has(ex, 'calls', 'src_models_order_order_audit', 'src_models_order_order_table'));
  assert.ok(has(ex, 'references', 'src_models_order_order_audit', 'customer'));
  // la interfaz no es nodo en Graphify; su método cuelga del archivo
  assert.ok(!ids(ex).includes('src_models_order_ignored'));
  assert.ok(has(ex, 'contains', 'src_models_order', 'src_models_order_x'));
  assert.deepEqual(ex.rawCalls.map((r) => r.callee), ['count']);
});

test('determinismo: dos extracciones idénticas', () => {
  const args = { rel: 'a.ts', src: 'export function f(){ g(); }\nfunction g(){}\n', lang: 'typescript', resolveImport: fakeResolver({}) };
  assert.deepEqual(extractFile(args), extractFile(args));
});

test('end_line de archivo, clase, método y función', () => {
  const src = fs.readFileSync(new URL('./fixtures/ts-members/src/service.ts', import.meta.url), 'utf8');
  const ex = extractFile({ rel: 'src/service.ts', src, lang: 'typescript' });
  const range = (label) => { const n = ex.nodes.find((x) => x.label === label); return [n.source_location, n.end_line]; };
  assert.deepEqual(range('service.ts'), ['L1', 34]);
  assert.deepEqual(range('Service'), ['L5', 17]);
  assert.deepEqual(range('.load()'), ['L10', 13]);
  assert.deepEqual(range('typedParam()'), ['L19', 21]);
});

test('JS: functions assigned to object members or registered by name are symbols', () => {
  const src = [
    'var app = exports = module.exports = {};',
    'app.init = function init() {',
    '  this.setup();',
    '};',
    'res.send = (body) => body;',
    "defineGetter(req, 'protocol', function protocol(){",
    "  return 'http';",
    '});',
    'function later() { thing.nested = function () {}; }',
    "on('click', function () {});",
  ].join('\n');
  const ex = extractFile({ rel: 'lib/app.js', src, lang: 'javascript', resolveImport: fakeResolver({}) });
  const labels = ex.nodes.map((n) => n.label);
  assert.ok(labels.includes('.init()'), labels.join());
  assert.ok(labels.includes('.send()'), labels.join());
  assert.ok(labels.includes('protocol()'), labels.join());
  assert.ok(!labels.includes('.nested()'), 'only module level');
  assert.ok(!labels.includes('click()'), 'anonymous callbacks are not symbols');
  assert.equal(ex.nodes.find((n) => n.label === '.init()').source_location, 'L2');
});
