import { graphFromJson } from '../src/build.js';
import { writeIndex } from '../src/index-db.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { buildHtml } from '../src/html.js';
import { buildPayload, safeJson } from '../src/html-data.js';
import { main, EXIT } from '../src/cli.js';

const EVIL = '</script><img src=x onerror=alert(1)><!-- \u2028\u2029 & http://evil.example/x';

function graph(nn, perComm = 5) {
  const nodes = [];
  const links = [];
  for (let i = 0; i < nn; i++) nodes.push({ id: `n${i}`, label: i === 0 ? EVIL : `sym${i}`, source_file: `f${i % 7}.ts`, source_location: `L${i + 1}`, community: Math.floor(i / perComm), community_name: `Comunidad ${Math.floor(i / perComm)}` });
  for (let i = 1; i < nn; i++) links.push({ source: `n${i}`, target: `n${Math.floor(i / 2)}`, relation: i % 3 ? 'calls' : 'imports', confidence: i % 4 ? 'EXTRACTED' : 'INFERRED' });
  return { nodes, links };
}
const capture = () => { const b = { out: '', err: '' }; return { b, io: { stdout: (s) => { b.out += s; }, stderr: (s) => { b.err += s; } } }; };

test('etiqueta maliciosa: no cierra el script ni inyecta HTML, y el JSON se recupera intacto', () => {
  const { html } = buildHtml(graph(20));
  assert.equal((html.match(/<\/script>/g) ?? []).length, 2); // solo los dos cierres reales
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('<!--'));
  assert.ok(!/[\u2028\u2029]/.test(html));
  assert.ok(!/https?:\/\//.test(html));
  const m = /<script type="application\/json" id="graph-data">([\s\S]*?)<\/script>/.exec(html);
  const data = JSON.parse(m[1]);
  assert.equal(data.n[0][0], EVIL);
});

test('el script de la página parsea y no usa innerHTML', () => {
  const { html } = buildHtml(graph(10));
  const js = /<script>([\s\S]*)<\/script>/.exec(html)[1];
  assert.doesNotThrow(() => new vm.Script(js));
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(js));
});

test('vista parcial: K por comunidad, tope de nodos y aviso en los datos', () => {
  const g = graph(300, 100); // 3 comunidades de 100
  const r = buildPayload(g, { maxNodes: 120, topPerCommunity: 40 });
  assert.equal(r.partial, true);
  assert.equal(r.nodes, 120);
  assert.deepEqual(r.payload.partial, { shown: 120, total: 300 });
  assert.equal(r.communities, 3);
  assert.deepEqual(r.payload.c.map((c) => c[1]), [100, 100, 100]); // el resumen cuenta el grafo completo
  const sizes = new Map();
  for (const n of r.payload.n) sizes.set(n[3], (sizes.get(n[3]) ?? 0) + 1);
  assert.deepEqual([...sizes.values()], [40, 40, 40]);
  const full = buildPayload(g, { maxNodes: 1000 });
  assert.equal(full.partial, false);
  assert.equal(full.nodes, 300);
});

test('safeJson escapa los caracteres peligrosos', () => {
  const s = safeJson({ a: EVIL });
  assert.ok(!/[<>&\u2028\u2029]/.test(s));
  assert.ok(!s.includes('://'));
  assert.equal(JSON.parse(s).a, EVIL);
});

test('cli html: escribe graph.html, --json, --max-nodes y código 4 sin grafo', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-html-'));
  let c = capture();
  assert.equal(await main(['html', '--out', dir, '--json'], c.io), EXIT.NO_GRAPH);
  assert.equal(JSON.parse(c.b.out).ok, false);
  const G = graphFromJson(graph(60));
  const communities = new Map();
  const labels = new Map();
  for (const id of G.nodes()) {
    const { community, community_name } = G.node(id);
    if (community == null) continue;
    if (!communities.has(community)) communities.set(community, []);
    communities.get(community).push(id);
    if (community_name) labels.set(community, community_name);
  }
  writeIndex(G, communities, labels, path.join(dir, 'index.db'));
  const opened = [];
  c = capture();
  assert.equal(await main(['html', '--out', dir, '--json', '--max-nodes', '30', '--open'], { ...c.io, open: (f) => opened.push(f) }), EXIT.OK);
  const j = JSON.parse(c.b.out);
  assert.equal(j.ok, true);
  assert.equal(j.htmlPath, path.join(dir, 'graph.html'));
  assert.equal(j.partial, true);
  assert.equal(j.nodes, 30);
  assert.equal(j.communities, 12);
  assert.equal(j.bytes, fs.statSync(j.htmlPath).size);
  assert.deepEqual(opened, [j.htmlPath]);
  c = capture();
  assert.equal(await main(['html', 'x'], c.io), EXIT.USAGE);
  c = capture();
  assert.equal(await main(['html', '--out', dir, '--max-nodes', '0'], c.io), EXIT.USAGE);
});
