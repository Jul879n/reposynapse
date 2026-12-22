import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { build } from '../src/pipeline.js';
import { openIndex } from '../src/index-db.js';
import { searchReport, context, locate } from '../src/context.js';
import { tdeClient, indexVectors, symbolText } from '../src/semantic.js';

// Fake tde: one dimension per concept, so synonyms in two languages land together.
const CONCEPTS = [/concentrad|hub/i, /tope|threshold/i, /carrito|cart/i, /factura|invoice/i];
function fakeTde() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const input = [JSON.parse(body).input].flat();
      calls.push({ input, auth: req.headers.authorization });
      const data = input.map((text, index) => {
        const v = [...CONCEPTS.map((re) => (re.test(text) ? 1 : 0)), 0.1];
        const norm = Math.hypot(...v);
        return { index, embedding: v.map((x) => x / norm) };
      });
      res.end(JSON.stringify({ model: 'fake', data }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, calls, url: `http://127.0.0.1:${server.address().port}` })));
}

function project() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-semantic-')));
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  fs.writeFileSync(path.join(root, 'graph.js'), 'export function hubThreshold(nodes) {\n  return Math.max(50, nodes.length);\n}\n');
  fs.writeFileSync(path.join(root, 'shop.js'), 'export function addToCart(item) {\n  return fetch("/cart", { body: item });\n}\n\nexport function printInvoice(order) {\n  return window.print(order);\n}\n');
  return root;
}

test('tdeClient: env wins, "off" disables, a configured url never falls back', () => {
  assert.equal(tdeClient({ REPOSYNAPSE_TDE: 'off' }), null);
  assert.deepEqual(tdeClient({ REPOSYNAPSE_TDE: 'http://x:1/', REPOSYNAPSE_TDE_TOKEN: 't' }), { url: 'http://x:1', token: 't' });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-tde-'));
  assert.equal(tdeClient({ TDE_HOME: home, REPOSYNAPSE_HOME: home }), null, 'nothing installed');
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ url: 'https://vps.example', token: 'k' }));
  assert.equal(tdeClient({ TDE_HOME: home, REPOSYNAPSE_HOME: home }), null, 'the url of tde itself is not an opt-in');
  assert.equal(tdeClient({ TDE_HOME: home, REPOSYNAPSE_HOME: home, REPOSYNAPSE_TDE: 'local' }), null, 'local without a model');
  fs.rmSync(home, { recursive: true, force: true });
});

test('symbolText splits identifiers and keeps signature and doc', () => {
  assert.equal(symbolText('hubThreshold()', 'src/graph-utils.js', 'export function hubThreshold(nodes) {', 'Degree limit.'),
    'hub threshold (graph utils) export function hubThreshold(nodes) { Degree limit.');
});

test('a question with no shared words finds the symbol by meaning; vectors are incremental', async () => {
  const root = project();
  const tde = await fakeTde();
  try {
    await build(root);
    const outDir = path.join(root, '.reposynapse');
    const db = openIndex(outDir);
    const client = { url: tde.url, token: 'secret' };
    const question = '¿cuál es el tope para ser un concentrador?';
    assert.equal(await context(db, root, question), '', 'keywords alone do not find it');

    const first = await indexVectors(db, root, outDir, client);
    assert.equal(first.embedded, 3);
    assert.equal(tde.calls[0].auth, 'Bearer secret');
    assert.equal((await indexVectors(db, root, outDir, client)).embedded, 0, 'unchanged symbols are not embedded again');

    assert.equal((await locate(db, root, question, { tde: client, outDir }))[0].label, 'hubThreshold()');
    assert.match(await context(db, root, question, { tde: client, outDir }), /^graph\.js:L1-3/);
    assert.equal(await context(db, root, 'gracias, quedó perfecto', { tde: client, outDir }), '');
    db.close();
  } finally {
    tde.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an unreachable tde falls back to keywords silently', async () => {
  const root = project();
  try {
    await build(root);
    const outDir = path.join(root, '.reposynapse');
    const db = openIndex(outDir);
    const client = { url: 'http://127.0.0.1:1', token: '' };
    assert.equal((await indexVectors(db, root, outDir, client)).embedded, 0);
    assert.match(await context(db, root, 'how does add to cart work?', { tde: client, outDir }), /addToCart/);
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('search finds a symbol by meaning once vectors exist', async () => {
  const root = project();
  const tde = await fakeTde();
  try {
    await build(root);
    const outDir = path.join(root, '.reposynapse');
    const db = openIndex(outDir);
    const client = { url: tde.url, token: '' };
    const question = 'hub threshold';
    assert.equal((await searchReport(db, root, question)).matches[0].label, 'hubThreshold()');
    await indexVectors(db, root, outDir, client);
    assert.match((await searchReport(db, root, question, { tde: client, outDir })).text, /graph\.js\n {2}L1-3 hubThreshold\(\)/);
    db.close();
  } finally {
    tde.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('hardcoded keys never reach the server', async () => {
  const root = project();
  const tde = await fakeTde();
  try {
    const key = `sk-ant-api03-${'a1B2c3D4'.repeat(6)}`;
    fs.writeFileSync(path.join(root, 'client.js'), `export function connect(apiKey = "${key}") {\n  return apiKey;\n}\n`);
    await build(root);
    const outDir = path.join(root, '.reposynapse');
    const db = openIndex(outDir);
    await indexVectors(db, root, outDir, { url: tde.url, token: '' });
    db.close();
    assert.ok(!JSON.stringify(tde.calls).includes(key));
  } finally {
    tde.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
