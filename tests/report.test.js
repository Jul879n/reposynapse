import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph } from '../src/build.js';
import { cluster } from '../src/cluster.js';
import { generateReport, communitiesFromGraph } from '../src/report.js';
import { toNodeLinkData } from '../src/export.js';
import { graphFromJson } from '../src/build.js';

const node = (id, file, label = id) => ({ id, label, file_type: 'code', source_file: file, source_location: 'L1' });
const edge = (source, target, relation, file, extra = {}) => ({
  source, target, relation, confidence: 'EXTRACTED', confidence_score: 1.0, source_file: file, source_location: 'L2', weight: 1.0, ...extra,
});

function sample() {
  const nodes = [node('a', 'a.js', 'a.js'), node('b', 'b.js', 'b.js'), ...['f', 'g', 'h', 'k'].map((n) => node(n, 'a.js', `${n}()`)), node('z', 'b.js', 'z()')];
  const edges = [
    edge('a', 'f', 'contains', 'a.js'), edge('a', 'g', 'contains', 'a.js'), edge('a', 'h', 'contains', 'a.js'),
    edge('f', 'g', 'calls', 'a.js'), edge('g', 'h', 'calls', 'a.js'), edge('f', 'h', 'calls', 'a.js'),
    edge('z', 'f', 'calls', 'b.js', { confidence: 'INFERRED', confidence_score: 0.8 }),
    edge('a', 'b', 'imports_from', 'a.js'), edge('b', 'a', 'imports_from', 'b.js'),
  ];
  return buildGraph([{ file: 'x', nodes, edges }], []);
}

test('el reporte contiene las secciones esperadas y es determinista', () => {
  const G = sample();
  const { communities, labels } = cluster(G);
  const r1 = generateReport(G, communities, { labels, root: 'demo' });
  const r2 = generateReport(G, communities, { labels, root: 'demo' });
  assert.equal(r1, r2);
  for (const h of ['# Graph Report - demo', '## Summary', '## Community Hubs (Navigation)', '## God Nodes', '## Surprising Connections', '## Import Cycles', '## Communities (', '## Knowledge Gaps']) {
    assert.ok(r1.includes(h), `falta ${h}`);
  }
  assert.match(r1, /\d+ nodes · \d+ edges · \d+ communities/);
  assert.match(r1, /INFERRED: 1 edges \(avg confidence: 0\.8\)/);
  assert.ok(!/\d{4}-\d{2}-\d{2}/.test(r1), 'sin fecha por defecto');
});

test('comunidad con suficientes nodos aparece con cohesión', () => {
  const nodes = ['p', 'q', 'r', 's'].map((n) => node(n, 'c.js', n));
  const pairs = [['p', 'q'], ['p', 'r'], ['p', 's'], ['q', 'r'], ['q', 's'], ['r', 's']];
  const G = buildGraph([{ file: 'c.js', nodes, edges: pairs.map(([a, b]) => edge(a, b, 'calls', 'c.js')) }], []);
  const { communities, labels } = cluster(G);
  const r = generateReport(G, communities, { labels });
  assert.ok(r.includes('### Community 0 - "p"'));
  assert.ok(r.includes('Cohesion: 1.00'));
  assert.ok(r.includes('Nodes (4): p, q, r, s'));
});

test('la fecha solo aparece si se entrega', () => {
  const G = sample();
  const { communities } = cluster(G);
  assert.ok(generateReport(G, communities, { date: '2026-01-02' }).includes('(2026-01-02)'));
});

test('communitiesFromGraph reconstruye desde graph.json', () => {
  const G = sample();
  const { communities, labels } = cluster(G);
  const G2 = graphFromJson(toNodeLinkData(G, communities, { labels }));
  const back = communitiesFromGraph(G2);
  assert.deepEqual([...back.communities], [...communities]);
  assert.deepEqual([...back.labels], [...labels]);
});
