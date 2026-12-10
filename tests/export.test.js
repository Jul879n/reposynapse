import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Graph } from '../src/build.js';
import { toJson, toNodeLinkData } from '../src/export.js';

function small(extra = 0) {
  const G = new Graph();
  G.addNode('a', { label: 'Árbol', file_type: 'code', source_file: 'a.js', source_location: 'L1' });
  G.addNode('b', { label: 'b', file_type: 'code', source_file: 'b.js', source_location: 'L1' });
  for (let i = 0; i < extra; i++) G.addNode(`x${i}`, { label: `x${i}`, source_file: 'x.js' });
  G.addEdge('a', 'b', { relation: 'calls', confidence: 'INFERRED', _src: 'b', _tgt: 'a', weight: 1 });
  return G;
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-export-'));

test('node_link_data: campos, dirección real, rellenos y norm_label', () => {
  const d = toNodeLinkData(small(), new Map([[0, ['a', 'b']]]), { labels: new Map([[0, 'grupo']]) });
  assert.equal(d.directed, false);
  assert.equal(d.nodes[0].community, 0);
  assert.equal(d.nodes[0].community_name, 'grupo');
  assert.equal(d.nodes[0].norm_label, 'arbol');
  assert.deepEqual([d.links[0].source, d.links[0].target], ['b', 'a']);
  assert.equal(d.links[0].confidence_score, 0.5);
  assert.ok(!('_src' in d.links[0]));
  assert.deepEqual(d.hyperedges, []);
});

test('escritura determinista byte a byte y ASCII escapado', () => {
  const dir = tmp();
  const f1 = path.join(dir, 'g1.json');
  const f2 = path.join(dir, 'g2.json');
  toJson(small(), new Map([[0, ['a', 'b']]]), f1);
  toJson(small(), new Map([[0, ['a', 'b']]]), f2);
  const t1 = fs.readFileSync(f1, 'utf8');
  assert.equal(t1, fs.readFileSync(f2, 'utf8'));
  assert.ok(t1.includes('\\u00c1rbol'));
  assert.deepEqual(fs.readdirSync(dir).sort(), ['g1.json', 'g2.json']); // sin temporales
});

test('no sobrescribe con un grafo más chico salvo force', () => {
  const dir = tmp();
  const f = path.join(dir, 'graph.json');
  assert.equal(toJson(small(3), new Map(), f).written, true);
  const before = fs.readFileSync(f, 'utf8');
  const r = toJson(small(0), new Map(), f);
  assert.deepEqual([r.written, r.reason], [false, 'shrink']);
  assert.equal(fs.readFileSync(f, 'utf8'), before);
  assert.equal(toJson(small(0), new Map(), f, { force: true }).written, true);
});

test('graph.json existente ilegible: rehúsa salvo force', () => {
  const dir = tmp();
  const f = path.join(dir, 'graph.json');
  fs.writeFileSync(f, '{roto');
  assert.equal(toJson(small(), new Map(), f).reason, 'existing-unreadable');
  assert.equal(toJson(small(), new Map(), f, { force: true }).written, true);
});
