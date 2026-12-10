import test from 'node:test';
import assert from 'node:assert/strict';
import { extractJsonConfig, isSensitiveJson } from '../src/json-config.js';
import { resolvePythonMemberCalls } from '../src/python-members.js';

const run = (rel, src) => extractJsonConfig({ rel, src: Buffer.from(src) });

test('tsconfig: contains, extends y ref_ con file_type concept', () => {
  const r = run('tsconfig.json', '{ "extends": "./base.json", "include": ["src",] }');
  assert.deepEqual(r.nodes.map((n) => n.id), ['tsconfig', 'tsconfig_extends', 'ref_base_json', 'tsconfig_include', 'ref_src']);
  assert.equal(r.nodes[2].file_type, 'concept');
  assert.deepEqual(r.edges.map((e) => `${e.source}>${e.relation}>${e.target}`), [
    'tsconfig>contains>tsconfig_extends', 'tsconfig>extends>ref_base_json',
    'tsconfig>contains>tsconfig_include', 'tsconfig_include>extends>ref_src',
  ]);
});

test('package.json: dependencias generan nodo concept e imports', () => {
  const r = run('pkg/package.json', '{ "dependencies": { "@a/b": "1" } }');
  assert.ok(r.nodes.some((n) => n.id === 'a_b' && n.file_type === 'concept'));
  assert.ok(r.edges.some((e) => e.relation === 'imports' && e.context === 'import' && e.target === 'a_b'));
});

test('JSON de datos, comentario inicial y raiz no objeto se omiten', () => {
  assert.equal(run('data.json', '{ "users": [] }').nodes.length, 0);
  assert.equal(run('tsconfig.json', '// c\n{ "compilerOptions": {} }').nodes.length, 0);
  assert.equal(run('list.json', '[{ "dependencies": 1 }]').nodes.length, 0);
});

test('mcp.json: solo nombres de variables de entorno, nunca valores', () => {
  const r = run('.mcp.json', '{ "mcpServers": { "s": { "command": "npx", "args": ["-y", "@x/y@1"], "env": { "KEY": "secreto" } } } }');
  assert.ok(r.nodes.some((n) => n.label === 'KEY'));
  assert.ok(!JSON.stringify(r).includes('secreto'));
  assert.ok(r.nodes.some((n) => n.id === 'mcp_package_x_y'));
});

test('isSensitiveJson: carpetas ambiguas y palabra clave final', () => {
  assert.equal(isSensitiveJson('secrets/package.json'), true);
  assert.equal(isSensitiveJson('api-token.json'), true);
  assert.equal(isSensitiveJson('tsconfig.json'), false);
});

test('resolvePythonMemberCalls: Clase.metodo con una sola clase dueña', () => {
  const nodes = [{ id: 'm_c', label: 'C' }, { id: 'm_c_go', label: '.go()' }, { id: 'm_f', label: 'f()' }];
  const edges = [{ source: 'm_c', target: 'm_c_go', relation: 'method' }];
  const ex = [{ file: 'a.py', lang: 'python', rawCalls: [{ callerId: 'm_f', callee: 'go', receiver: 'C', isMember: true, line: 3 }] }];
  const out = resolvePythonMemberCalls(ex, { nodes, edges });
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].source, out[0].target, out[0].source_location], ['m_f', 'm_c_go', 'L3']);
});
