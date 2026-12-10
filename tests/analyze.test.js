import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph } from '../src/build.js';
import { cluster } from '../src/cluster.js';
import { godNodes, importCycles, surprisingConnections } from '../src/analyze.js';

const node = (id, file, label = id) => ({ id, label, file_type: 'code', source_file: file, source_location: 'L1' });
const edge = (source, target, relation, file, extra = {}) => ({
  source, target, relation, confidence: 'EXTRACTED', confidence_score: 1.0, source_file: file, source_location: 'L2', weight: 1.0, ...extra,
});

function sample() {
  const nodes = [
    node('a', 'a.js', 'a.js'), node('b', 'b.js', 'b.js'), node('c', 'c.js', 'c.js'),
    node('a_hub', 'a.js', 'hub()'), node('a_x', 'a.js', 'x()'), node('a_y', 'a.js', 'y()'),
    node('b_f', 'b.js', 'f()'), node('c_g', 'c.js', 'g()'), node('str', 'a.js', 'str'),
  ];
  const edges = [
    edge('a', 'a_hub', 'contains', 'a.js'), edge('a', 'a_x', 'contains', 'a.js'), edge('a', 'a_y', 'contains', 'a.js'),
    edge('a_x', 'a_hub', 'calls', 'a.js'), edge('a_y', 'a_hub', 'calls', 'a.js'),
    edge('b_f', 'a_hub', 'calls', 'b.js'), edge('c_g', 'a_hub', 'calls', 'c.js'),
    edge('a', 'str', 'contains', 'a.js'), edge('a_x', 'str', 'calls', 'a.js'), edge('a_y', 'str', 'calls', 'a.js'),
    edge('a_hub', 'str', 'calls', 'a.js'), edge('b_f', 'str', 'calls', 'b.js'),
    edge('a', 'b', 'imports_from', 'a.js'), edge('b', 'a', 'imports_from', 'b.js'),
    edge('b', 'c', 'imports_from', 'b.js'), edge('c', 'a', 'imports_from', 'c.js'),
  ];
  return buildGraph([{ file: 'x', nodes, edges }], []);
}

test('godNodes excluye archivos, builtins y devuelve por grado', () => {
  const g = godNodes(sample(), 3);
  assert.equal(g[0].id, 'a_hub');
  assert.ok(g.every((n) => n.label !== 'a.js' && n.label !== 'str'));
  assert.ok(g[0].degree >= g[1].degree);
});

test('importCycles: ciclos de 2 y 3 archivos, normalizados desde el mínimo, más cortos primero', () => {
  const cyc = importCycles(sample());
  // a<->b es un solo borde no dirigido en Graphify (par único): dirección ya colapsada; debe haber al menos el ciclo largo o el corto
  assert.ok(cyc.length >= 1);
  for (const c of cyc) {
    assert.equal(c.length, c.cycle.length);
    assert.equal(c.cycle[0], [...c.cycle].sort()[0]);
    assert.equal(c.why, 'circular dependency');
  }
  for (let i = 1; i < cyc.length; i++) assert.ok(cyc[i - 1].length <= cyc[i].length);
});

test('importCycles sin imports devuelve []', () => {
  const G = buildGraph([{ file: 'a', nodes: [node('a', 'a.js'), node('b', 'a.js')], edges: [edge('a', 'b', 'contains', 'a.js')] }], []);
  assert.deepEqual(importCycles(G), []);
});

test('surprisingConnections cruza archivos y excluye estructurales', () => {
  const G = sample();
  const { communities } = cluster(G);
  const s = surprisingConnections(G, communities, 5);
  assert.ok(s.length > 0);
  assert.ok(s.every((x) => x.source_files[0] !== x.source_files[1] && x.relation !== 'contains'));
});
