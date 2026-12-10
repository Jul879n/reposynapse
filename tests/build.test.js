import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, graphFromJson } from '../src/build.js';

const node = (id, file, label = id) => ({ id, label, file_type: 'code', source_file: file, source_location: 'L1' });
const edge = (source, target, relation, extra = {}) => ({
  source, target, relation, confidence: 'EXTRACTED', confidence_score: 1.0, source_file: 'a.js', source_location: 'L2', weight: 1.0, ...extra,
});

test('descarta aristas colgantes y autoimports, conserva autollamadas', () => {
  const ex = [{ file: 'a.js', nodes: [node('a', 'a.js'), node('f', 'a.js')], edges: [
    edge('a', 'f', 'contains'), edge('a', 'externo', 'imports_from'), edge('a', 'a', 'imports_from'), edge('f', 'f', 'calls'),
  ] }];
  const G = buildGraph(ex, []);
  assert.equal(G.numberOfNodes, 2);
  assert.equal(G.numberOfEdges, 2);
  assert.ok(G.hasEdge('f', 'f'));
});

test('descarta calls INFERRED entre lenguajes pero no EXTRACTED', () => {
  const ex = [
    { file: 'a.js', nodes: [node('a', 'a.js')], edges: [] },
    { file: 'b.py', nodes: [node('b', 'b.py')], edges: [] },
  ];
  const inferred = buildGraph(ex, [edge('a', 'b', 'calls', { confidence: 'INFERRED', confidence_score: 0.8 })]);
  assert.equal(inferred.numberOfEdges, 0);
  const extracted = buildGraph(ex, [edge('a', 'b', 'calls')]);
  assert.equal(extracted.numberOfEdges, 1);
  const imp = buildGraph(ex, [edge('a', 'b', 'imports_from')]);
  assert.equal(imp.numberOfEdges, 0);
});

test('un solo borde por par; duplicado inverso con misma relación conserva la primera dirección', () => {
  const ex = [{ file: 'a.js', nodes: [node('a', 'a.js'), node('b', 'a.js')], edges: [edge('b', 'a', 'calls'), edge('a', 'b', 'calls')] }];
  const G = buildGraph(ex, []);
  assert.equal(G.numberOfEdges, 1);
  const d = G.edgeData('a', 'b');
  // orden determinista por (source,target,relation): a->b se procesa primero
  assert.deepEqual([d._src, d._tgt], ['a', 'b']);
});

test('orden determinista: aristas ordenadas; nodos en orden de extracción (como Graphify)', () => {
  const nodes = ['n3', 'n1', 'n2'].map((id) => node(id, 'a.js'));
  const edges = [edge('n3', 'n1', 'calls'), edge('n1', 'n2', 'calls'), edge('n2', 'n3', 'calls')];
  const g1 = buildGraph([{ file: 'a.js', nodes, edges }], []);
  const g2 = buildGraph([{ file: 'a.js', nodes, edges: [...edges].reverse() }], []);
  assert.deepEqual(g1.nodes(), ['n3', 'n1', 'n2']);
  assert.deepEqual(g1.nodes(), g2.nodes());
  assert.equal(JSON.stringify(g1.edges()), JSON.stringify(g2.edges()));
  const b = { file: 'b.js', nodes: [node('m1', 'b.js')], edges: [] };
  const g3 = buildGraph([b, { file: 'a.js', nodes, edges }], []);
  assert.deepEqual(g3.nodes(), ['n3', 'n1', 'n2', 'm1']);
});

test('etiquetas de archivos homónimos se desambiguan con directorio', () => {
  const ex = [
    { file: 'x/index.js', nodes: [node('xi', 'x/index.js', 'index.js')], edges: [] },
    { file: 'y/index.js', nodes: [node('yi', 'y/index.js', 'index.js')], edges: [] },
  ];
  const G = buildGraph(ex, []);
  assert.equal(G.node('xi').label, 'x/index.js');
  assert.equal(G.node('yi').label, 'y/index.js');
});

test('graphFromJson restaura dirección real', () => {
  const G = graphFromJson({ nodes: [{ id: 'a' }, { id: 'b' }], links: [{ source: 'b', target: 'a', relation: 'calls' }] });
  assert.equal(G.edgeData('a', 'b')._src, 'b');
});
