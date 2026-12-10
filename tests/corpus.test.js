import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  disambiguateCollidingNodeIds, rewireUniqueStubNodes, resolveCrossFileImports, repointPythonPackageImports,
  resolvePhpTypeReferences, phpFqnFromRaw, resolveTypescriptMemberCalls,
} from '../src/corpus.js';
import { shortenRationaleLabel, pythonRationale, jsRationale } from '../src/rationale.js';
import { build } from '../src/pipeline.js';

const n = (id, label, sf, extra = {}) => ({ id, label, file_type: 'code', source_file: sf, source_location: 'L1', ...extra });
const stub = (id, label, origin) => ({ id, label, file_type: 'code', source_file: '', source_location: '', ...(origin ? { origin_file: origin } : {}) });
const e = (source, target, relation, sf, extra = {}) => ({ source, target, relation, confidence: 'EXTRACTED', source_file: sf, source_location: 'L1', weight: 1, ...extra });

test('disambiguate: ids repetidos en archivos distintos se sazonan con la ruta; stubs usan origin_file', () => {
  const nodes = [stub('model', 'Model', 'a/x.py'), stub('model', 'Model', 'b/y.py'), n('same', 'S', 'a/x.py')];
  const edges = [e('a_x_c', 'model', 'inherits', 'a/x.py'), e('b_y_c', 'model', 'inherits', 'b/y.py', { target_file: 'z.py' })];
  const raw = [{ callerId: 'model', sourceFile: 'b/y.py' }];
  disambiguateCollidingNodeIds(nodes, edges, raw);
  assert.deepEqual(nodes.map((x) => x.id), ['a_x_py_model', 'b_y_py_model', 'same']);
  assert.deepEqual(edges.map((x) => x.target), ['a_x_py_model', 'b_y_py_model']);
  assert.equal(raw[0].callerId, 'b_y_py_model');
  assert.ok(edges.every((x) => !('target_file' in x)));
});

test('disambiguate: sin colisiones solo limpia target_file', () => {
  const edges = [e('a', 'b', 'imports', 'a.py', { target_file: 'b.py' })];
  disambiguateCollidingNodeIds([n('a', 'a.py', 'a.py')], edges, []);
  assert.equal('target_file' in edges[0], false);
});

test('rewire: stub se funde con la única definición homónima; ambiguo o supertipo-función no', () => {
  const nodes = [n('base_model', 'Model', 'base.py'), n('u_run', 'run()', 'u.py'), stub('model', 'Model'), stub('run', 'run()'),
    stub('dup', 'Dup'), n('d1', 'Dup', 'd1.py'), n('d2', 'Dup', 'd2.py'), stub('orphan', 'Model2')];
  const edges = [e('c', 'model', 'inherits', 'c.py'), e('c', 'run', 'references', 'c.py'), e('c', 'dup', 'references', 'c.py')];
  rewireUniqueStubNodes(nodes, edges);
  assert.deepEqual(edges.map((x) => x.target), ['base_model', 'u_run', 'dup']);
  assert.ok(!nodes.some((x) => x.id === 'model' || x.id === 'run'));
  assert.ok(nodes.some((x) => x.id === 'dup'));
});

test('rewire: un stub usado como supertipo no se funde con una función', () => {
  const nodes = [n('f', 'Thing()', 'f.py'), stub('thing', 'Thing()')];
  const edges = [e('c', 'thing', 'inherits', 'c.py')];
  rewireUniqueStubNodes(nodes, edges);
  assert.equal(edges[0].target, 'thing');
});

test('uses: aristas INFERRED de cada clase importadora a la entidad importada (relativo exacto, absoluto por stem)', () => {
  const ex = (file, nodes, from) => ({ file, nodes, edges: [], rawCalls: [], meta: { pyFromImports: from } });
  const exs = [
    ex('pkg/base.py', [n('pkg_base', 'base.py', 'pkg/base.py'), n('pkg_base_base', 'Base', 'pkg/base.py'), n('pkg_base_f', 'f()', 'pkg/base.py')], []),
    ex('pkg/m.py', [n('pkg_m', 'm.py', 'pkg/m.py'), n('pkg_m_c', 'C', 'pkg/m.py')],
      [{ relDotted: 'base', absBares: [], names: ['Base', 'f'], line: 3 }, { relDotted: '', absBares: [], names: ['x'], line: 4 },
        { relDotted: null, absBares: ['os', 'base'], names: ['Base'], line: 5 }]),
  ];
  const out = resolveCrossFileImports(exs);
  assert.deepEqual(out.map((x) => `${x.source}->${x.target}@${x.source_location}:${x.confidence}`),
    ['pkg_m_c->pkg_base_base@L3:INFERRED', 'pkg_m_c->pkg_base_base@L5:INFERRED']);
});

test('repoint: alias dotted de paquete bajo src/ apunta al nodo archivo real', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-repoint-'));
  try {
    fs.mkdirSync(path.join(root, 'src/pkg'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/pkg/__init__.py'), '');
    fs.writeFileSync(path.join(root, 'src/pkg/mod.py'), '');
    const edges = [e('x', 'pkg_mod', 'imports_from', 'a.py'), e('x', 'pkg_mod', 'imports_from', 'a.js')];
    repointPythonPackageImports(['src/pkg/__init__.py', 'src/pkg/mod.py'], [], edges, root);
    assert.deepEqual(edges.map((x) => x.target), ['src_pkg_mod', 'pkg_mod']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('php: fqn desde raw respeta absolutos, use y namespace', () => {
  const uses = new Map([['b', 'Vendor\\B']]);
  assert.equal(phpFqnFromRaw('\\A\\C', 'N', uses), 'A\\C');
  assert.equal(phpFqnFromRaw('B\\C', 'N', uses), 'Vendor\\B\\C');
  assert.equal(phpFqnFromRaw('D', 'N', uses), 'N\\D');
  assert.equal(phpFqnFromRaw('b', '', uses), 'Vendor\\B');
});

test('php: referencia con use externo va a un stub con FQN; la local resuelve a la clase del namespace', () => {
  const phpEx = (file, nodes, facts) => ({ file, nodes, edges: [], meta: { phpTypeFacts: facts } });
  const exs = [
    phpEx('app/Post.php', [n('app_post', 'Post.php', 'app/Post.php'), n('app_post_post', 'Post', 'app/Post.php')], { namespaces: ['App'], uses: [], raws: [] }),
    phpEx('app/Ctl.php', [n('app_ctl', 'Ctl.php', 'app/Ctl.php'), stub('post', 'Post')], { namespaces: ['App'], uses: [['vpost', 'Vendor\\Post']], raws: [] }),
  ];
  const nodes = exs.flatMap((x) => x.nodes);
  const edges = [e('app_ctl', 'post', 'references', 'app/Ctl.php')];
  resolvePhpTypeReferences(exs, nodes, edges);
  assert.equal(edges[0].target, 'app_post_post');
  assert.ok(!nodes.some((x) => x.id === 'post'), 'el stub huérfano se elimina');
  nodes.push(stub('post', 'Post'));
  const edges2 = [e('app_ctl', 'post', 'inherits', 'app/Ctl.php')];
  exs[1].meta.phpTypeFacts.raws = [['inherits\u0000post', '\\Vendor\\Post']];
  resolvePhpTypeReferences(exs, nodes, edges2);
  assert.equal(edges2[0].target, 'vendor_post');
  assert.ok(nodes.some((x) => x.id === 'vendor_post' && x.label === 'Vendor\\Post' && !x.source_file));
});

test('ts member calls: this.field, receptor tipado y mayúscula resuelven a método único; builtin no', () => {
  const tsEx = (file, nodes, edges, rawCalls, table) => ({ file, nodes, edges, rawCalls, meta: table ? { tsTypeTable: table } : {} });
  const exs = [
    tsEx('s.ts', [n('s', 's.ts', 's.ts'), n('s_svc', 'Svc', 's.ts'), n('s_svc_load', '.load()', 's.ts')],
      [e('s', 's_svc', 'contains', 's.ts'), e('s_svc', 's_svc_load', 'method', 's.ts')], []),
    tsEx('r.ts', [n('r', 'r.ts', 'r.ts'), n('r_run', '.run()', 'r.ts')], [], [
      { callerId: 'r_run', callee: 'load', receiver: 'svc', isMember: true, line: 7 },
      { callerId: 'r_run', callee: 'load', receiver: 'Svc', isMember: true, line: 8 },
      { callerId: 'r_run', callee: 'now', receiver: 'Date', isMember: true, line: 9 },
      { callerId: 'r_run', callee: 'x', receiver: 'zzz', isMember: true, line: 10 },
    ], [['svc', 'Svc']]),
  ];
  const nodes = exs.flatMap((x) => x.nodes);
  const edges = exs.flatMap((x) => x.edges);
  const out = resolveTypescriptMemberCalls(exs, { nodes, edges });
  assert.equal(out.length, 1, 'el segundo par (r_run, s_svc_load) ya existe');
  assert.deepEqual([out[0].source, out[0].target, out[0].relation, out[0].confidence, out[0].source_location], ['r_run', 's_svc_load', 'calls', 'EXTRACTED', 'L7']);
});

test('rationale: etiqueta corta en límite de palabra, con respaldo para una palabra enorme', () => {
  assert.equal(shortenRationaleLabel('a   b\n c'), 'a b c');
  const words = Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ');
  const l = shortenRationaleLabel(words);
  assert.ok(l.length <= 80 && l.endsWith('…') && !l.endsWith(' …'));
  assert.equal(shortenRationaleLabel('x'.repeat(100)), `${'x'.repeat(79)}…`);
});

test('rationale JS: NOTE: y ADR/RFC (una sola referencia por etiqueta)', () => {
  const src = ['// NOTE: keep this', 'const a = 1', '/* ADR 7 and adr-0007 */', ' * RFC 2119 here', 'const s = "ADR-9"'].join('\n');
  const r = jsRationale('web/x.ts', src);
  assert.deepEqual(r.nodes.map((x) => [x.id, x.label, x.file_type]), [
    ['web_x_rationale_1', 'NOTE: keep this', 'rationale'], ['docref_adr_0007', 'ADR-0007', 'doc_ref'], ['docref_rfc_2119', 'RFC-2119', 'doc_ref'],
  ]);
  assert.deepEqual(r.edges.map((x) => `${x.relation}:${x.source}->${x.target}`), [
    'rationale_for:web_x_rationale_1->web_x', 'cites:web_x->docref_adr_0007', 'cites:web_x->docref_rfc_2119',
  ]);
});

test('build de punta a punta: uses, repoint, stubs PHP externos, tabla de tipos TS, rationale', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-corpus-'));
  const w = (rel, body) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), body); };
  try {
    w('src/pkg/__init__.py', ''); w('src/pkg/core/__init__.py', ''); w('src/pkg/util/__init__.py', '');
    w('src/pkg/core/base.py', '"""Module docstring that is definitely longer than twenty chars."""\nclass Base:\n    """Base class docstring with enough characters to count."""\n    pass\n');
    w('src/pkg/util/text.py', 'class Base:\n    pass\n');
    w('src/pkg/core/model.py', 'from pkg.core.base import Base\nfrom pkg.util.text import Base as OtherBase\n\n\nclass Model(Base):\n    pass\n');
    w('app/Models/User.php', '<?php\nnamespace App\\Models;\n\nuse Illuminate\\Database\\Eloquent\\Model;\n\nclass User extends Model\n{\n}\n');
    w('web/svc.ts', 'export class Svc {\n  load(n: number) { return n }\n}\n');
    w('web/main.ts', "import { Svc } from './svc'\nexport class Runner {\n  constructor(private readonly svc: Svc) {}\n  go() { return this.svc.load(1) }\n}\n");
    const out = path.join(root, '.out');
    await build(root, { outDir: out, force: true, graphJson: true });
    const g = JSON.parse(fs.readFileSync(path.join(out, 'graph.json'), 'utf8'));
    const rels = new Set(g.links.map((l) => `${l.relation} ${l.source} -> ${l.target}`));
    for (const x of [
      'uses src_pkg_core_model_model -> src_pkg_core_base_base',
      'uses src_pkg_core_model_model -> src_pkg_util_text_base',
      'imports src_pkg_core_model -> src_pkg_core_base_base',
      'inherits app_models_user_user -> illuminate_database_eloquent_model',
      'calls web_main_runner_go -> web_svc_svc_load',
      'rationale_for src_pkg_core_base_rationale_1 -> src_pkg_core_base',
      'rationale_for src_pkg_core_base_rationale_3 -> src_pkg_core_base_base',
    ]) assert.ok(rels.has(x), `falta: ${x}`);
    assert.ok(g.nodes.some((x) => x.id === 'illuminate_database_eloquent_model' && x.label === 'Illuminate\\Database\\Eloquent\\Model'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
