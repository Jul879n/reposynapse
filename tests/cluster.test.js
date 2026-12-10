import test from 'node:test';
import assert from 'node:assert/strict';
import { Graph } from '../src/build.js';
import { cluster, cohesion, louvain } from '../src/cluster.js';

function clique(G, prefix, n) {
  for (let i = 0; i < n; i++) G.addNode(`${prefix}${i}`, { label: `${prefix}${i}()`.replace('()', ''), source_file: `${prefix}.js` });
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) G.addEdge(`${prefix}${i}`, `${prefix}${j}`, { relation: 'calls', weight: 1 });
}

function twoCliques() {
  const G = new Graph();
  clique(G, 'a', 6);
  clique(G, 'b', 5);
  G.addEdge('a0', 'b0', { relation: 'calls', weight: 1 });
  G.addNode('solo', { label: 'solo', source_file: 's.js' });
  return G;
}

test('Louvain separa dos cliques unidas por un puente', () => {
  const part = louvain(twoCliques());
  const A = new Set(['a0', 'a1', 'a2', 'a3', 'a4', 'a5'].map((n) => part.get(n)));
  const B = new Set(['b0', 'b1', 'b2', 'b3', 'b4'].map((n) => part.get(n)));
  assert.equal(A.size, 1);
  assert.equal(B.size, 1);
  assert.notEqual([...A][0], [...B][0]);
});

test('cluster: reindexado por tamaño, aislado como comunidad de un nodo, etiqueta por hub', () => {
  const { communities, labels } = cluster(twoCliques());
  assert.equal(communities.size, 3);
  assert.deepEqual([...communities.values()].map((c) => c.length), [6, 5, 1]);
  assert.deepEqual(communities.get(2), ['solo']);
  assert.equal(labels.get(0), 'a0'); // a0 tiene el puente: mayor grado
  assert.equal(labels.get(1), 'b0');
});

test('cluster es determinista (misma salida repetida y con inserción permutada)', () => {
  const run = (G) => JSON.stringify([...cluster(G).communities]);
  const base = run(twoCliques());
  assert.equal(run(twoCliques()), base);
  const G2 = new Graph();
  const g = twoCliques();
  for (const id of g.nodes().reverse()) G2.addNode(id, g.node(id));
  for (const [u, v, d] of g.edges().reverse()) G2.addEdge(v, u, d);
  assert.equal(run(G2), base);
});

test('cohesion: clique completa = 1, sin aristas = 0, un nodo = 1', () => {
  const G = twoCliques();
  assert.equal(cohesion(G, ['a0', 'a1', 'a2', 'a3', 'a4', 'a5']), 1);
  assert.equal(cohesion(G, ['a1', 'b1']), 0);
  assert.equal(cohesion(G, ['solo']), 1);
});

test('comunidad >25 % (mín. 10) se divide con una segunda pasada', () => {
  const G = new Graph();
  clique(G, 'p', 12);
  clique(G, 'q', 12);
  clique(G, 'r', 12);
  clique(G, 's', 12);
  G.addEdge('p0', 'q0', { relation: 'calls' });
  G.addEdge('q1', 'r1', { relation: 'calls' });
  G.addEdge('r2', 's2', { relation: 'calls' });
  const { communities } = cluster(G);
  assert.equal([...communities.values()].reduce((s, c) => s + c.length, 0), 48);
  for (const c of communities.values()) assert.ok(c.length <= 12);
});

test('grafo vacío y sin aristas', () => {
  assert.equal(cluster(new Graph()).communities.size, 0);
  const G = new Graph();
  G.addNode('x', { label: 'x' });
  G.addNode('y', { label: 'y' });
  assert.equal(cluster(G).communities.size, 2);
});
