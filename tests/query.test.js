import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from '../src/pipeline.js';
import { openIndex } from '../src/index-db.js';
import { buildGraph } from '../src/build.js';
import { query, findPath, explain, findNodes, queryTerms } from '../src/query.js';

const node = (id, file, label = id) => ({ id, label, file_type: 'code', source_file: file, source_location: 'L1' });
const edge = (source, target, relation, file, extra = {}) => ({
  source, target, relation, confidence: 'EXTRACTED', confidence_score: 1.0, source_file: file, source_location: 'L7', weight: 1.0, ...extra,
});

function graph() {
  const nodes = [
    node('auth', 'src/auth.js', 'auth.js'), node('login', 'src/auth.js', 'login()'), node('hash', 'src/crypto.js', 'hashPassword()'),
    node('db', 'src/db.js', 'queryDatabase()'), node('log', 'src/log.js', 'writeLog()'), node('orphan', 'src/o.js', 'orphan()'),
  ];
  const edges = [
    edge('auth', 'login', 'contains', 'src/auth.js'), edge('login', 'hash', 'calls', 'src/auth.js'),
    edge('login', 'db', 'calls', 'src/auth.js', { confidence: 'INFERRED', confidence_score: 0.8 }), edge('db', 'log', 'calls', 'src/db.js'),
  ];
  return buildGraph([{ file: 'x', nodes, edges }], []);
}

test('queryTerms elimina palabras de relleno', () => {
  assert.deepEqual(queryTerms('how does the login work'), ['login']);
  assert.deepEqual(queryTerms('how does it work'), ['how', 'does', 'work']);
});

test('query BFS: semilla primero, aristas con dirección real, sin ruido de nodos ajenos', () => {
  const r = query(graph(), 'login');
  assert.equal(r.found, true);
  assert.deepEqual(r.start, ['login()']);
  assert.ok(r.text.startsWith('q: login() · 5 nodos\nsrc/auth.js\n  L1 login()'));
  assert.ok(r.text.includes('  login() -calls-> hashPassword()'));
  assert.ok(r.text.includes('  login() -calls?-> queryDatabase()'));
  assert.ok(r.text.includes('writeLog()'));
  assert.ok(!r.text.includes('orphan()'));
  assert.equal(r.nodes[0].label, 'login()');
});

test('query DFS y misma salida repetida', () => {
  const G = graph();
  const a = query(G, 'login', { dfs: true });
  assert.equal(a.mode, 'dfs');
  assert.equal(JSON.stringify(a), JSON.stringify(query(G, 'login', { dfs: true })));
});

test('query sin coincidencias', () => {
  const r = query(graph(), 'zzzzzz');
  assert.deepEqual([r.found, r.text], [false, 'No matching nodes found.']);
});

test('presupuesto: trunca con aviso y conserva la semilla', () => {
  const r = query(graph(), 'login', { budget: 20 });
  assert.equal(r.truncated, true);
  assert.match(r.text.split('\n').at(-1), /^…\+\d+ nodos, \+\d+ aristas/);
  assert.ok(r.text.includes('L1 login()'));
});

test('findPath: camino más corto con relaciones y confianza', () => {
  const r = findPath(graph(), 'hashPassword', 'writeLog');
  assert.equal(r.found, true);
  assert.equal(r.hops, 3);
  assert.deepEqual(r.path.map((p) => p.label), ['hashPassword()', 'login()', 'queryDatabase()', 'writeLog()']);
  assert.equal(r.text, '3 saltos: hashPassword() <-calls- login() -calls?-> queryDatabase() -calls-> writeLog()');
});

test('findPath: sin camino, mismo nodo y nodo inexistente', () => {
  const G = graph();
  assert.equal(findPath(G, 'login', 'orphan').reason, 'no-path');
  assert.equal(findPath(G, 'login', 'login()').reason, 'same-node');
  assert.equal(findPath(G, 'nada', 'login').reason, 'no-source');
  assert.equal(findPath(G, 'login', 'writeLog', { maxHops: 1 }).reason, 'too-long');
});

test('explain lista conexiones con dirección', () => {
  const r = explain(graph(), 'login');
  assert.equal(r.found, true);
  assert.equal(r.node.degree, 3);
  assert.ok(r.text.startsWith('login() src/auth.js:L1 · grado 3\n→ calls hashPassword() (src/crypto.js:L1)'));
  assert.ok(r.text.includes('← contains auth.js'));
  assert.ok(r.connections.some((c) => c.label === 'hashPassword()' && c.direction === 'out' && c.relation === 'calls'));
  assert.ok(r.connections.some((c) => c.label === 'auth.js' && c.direction === 'in'));
  assert.equal(explain(graph(), 'inexistente').found, false);
});

test('findNodes: prioridad exacto > prefijo > subcadena', () => {
  const ids = findNodes(graph(), 'login');
  assert.equal(ids[0], 'login');
});

test('con presupuesto mínimo sobre mini-ts salen todas las semillas y la línea de corte', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-budget-'));
  try {
    await build(fileURLToPath(new URL('./fixtures/mini-ts', import.meta.url)), { outDir: out });
    const db = openIndex(out);
    const r = query(db, 'Runner format', { budget: 50 });
    db.close();
    for (const s of r.start) if (!s.endsWith('.ts')) assert.ok(r.text.includes(s), s);
    assert.match(r.text.split('\n').at(-1), /^…\+/);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
