import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { build } from '../src/pipeline.js';
import { openIndex } from '../src/index-db.js';
import { indexVectors } from '../src/semantic.js';
import { triage, formatTriage } from '../src/triage.js';
import { record } from '../src/usage.js';
import { main } from '../src/cli.js';

// Fake tde: one dimension per concept.
const CONCEPTS = [/concentrad|hub/i, /tope|threshold/i, /carrito|cart/i, /factura|invoice/i];
function fakeTde() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const input = [JSON.parse(body).input].flat();
      calls.push(...input);
      const data = input.map((text, index) => {
        const v = [...CONCEPTS.map((re) => (re.test(text) ? 1 : 0)), 0.1];
        const norm = Math.hypot(...v);
        return { index, embedding: v.map((x) => x / norm) };
      });
      res.end(JSON.stringify({ data }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, calls, url: `http://127.0.0.1:${server.address().port}` })));
}

async function project() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-triage-')));
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  fs.writeFileSync(path.join(root, 'graph.js'), 'export function hubThreshold(nodes) {\n  return Math.max(50, nodes.length);\n}\n');
  fs.writeFileSync(path.join(root, 'shop.js'), 'export function addToCart(item) {\n  return fetch("/cart", { body: item });\n}\n\nexport function printInvoice(order) {\n  return window.print(order);\n}\n');
  await build(root);
  return { root, outDir: path.join(root, '.reposynapse') };
}

test('triage routes to the index by meaning when a tde server is available', async () => {
  const { root, outDir } = await project();
  const tde = await fakeTde();
  try {
    const client = { url: tde.url, token: '' };
    const db = openIndex(outDir);
    await indexVectors(db, root, outDir, client);
    db.close();
    const hit = await triage({ root, outDir, question: '¿cuál es el tope para ser un concentrador?', tde: client });
    assert.equal(hit.route, 'index');
    assert.equal(hit.evidence.files[0], 'graph.js');
    assert.ok(hit.evidence.margin > 0);
    assert.match(formatTriage(hit), /^ruta: index/);
    const miss = await triage({ root, outDir, question: 'gracias, quedó perfecto', tde: client });
    assert.equal(miss.route, 'llm');
  } finally {
    tde.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('triage falls back to keywords without tde, and reports usage stats without deciding on them', async () => {
  const { root, outDir } = await project();
  try {
    assert.equal((await triage({ root, outDir, question: 'how does add to cart work?', tde: null })).route, 'index');
    record(outDir, { type: 'attach', session: 's', files: ['shop.js'], chars: 10 });
    const r = await triage({ root, outDir, question: 'what is the weather in Paris today', tde: null });
    assert.equal(r.route, 'llm');
    assert.equal(r.evidence.attachments, 1);
    assert.equal(r.evidence.useRatio, 0);
    assert.equal((await triage({ root, outDir, question: '   ', tde: null })).route, 'llm');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('triage without an index or with a dead server never throws', async () => {
  const { root, outDir } = await project();
  try {
    const dead = { url: 'http://127.0.0.1:1', token: '' };
    assert.equal((await triage({ root, outDir, question: 'how does add to cart work?', tde: dead })).route, 'index');
    const none = await triage({ root, outDir: path.join(root, 'nope'), question: 'cart', tde: null });
    assert.deepEqual([none.route, none.reason], ['llm', 'sin índice del proyecto']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('keys in the question never reach the server; the CLI prints the route as text and json', async () => {
  const { root, outDir } = await project();
  const tde = await fakeTde();
  try {
    const key = `sk-ant-api03-${'a1B2c3D4'.repeat(6)}`;
    const db = openIndex(outDir);
    await indexVectors(db, root, outDir, { url: tde.url, token: '' });
    db.close();
    await triage({ root, outDir, question: `tope concentrador ${key}`, tde: { url: tde.url, token: '' } });
    assert.ok(tde.calls.length > 0);
    assert.ok(!JSON.stringify(tde.calls).includes(key));

    let text = '';
    assert.equal(await main(['triage', 'how does add to cart work?', '--json'], { cwd: root, stdout: (s) => { text += s; } }), 0);
    assert.equal(JSON.parse(text).route, 'index');
    assert.equal(await main(['triage'], { cwd: root, stderr: () => {} }), 2);
  } finally {
    tde.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
