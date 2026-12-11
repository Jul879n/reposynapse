import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { remember, recall, memoryCount } from '../src/memory.js';
import { main } from '../src/cli.js';

const CONCEPTS = [/concentrad|hub/i, /carrito|cart/i, /factura|invoice/i];
function fakeTde() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const input = [JSON.parse(body).input].flat();
      calls.push(...input);
      res.end(JSON.stringify({ data: input.map((text, index) => {
        const v = [...CONCEPTS.map((re) => (re.test(text) ? 1 : 0)), 0.1];
        const norm = Math.hypot(...v);
        return { index, embedding: v.map((x) => x / norm) };
      }) }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, calls, url: `http://127.0.0.1:${server.address().port}` })));
}

const outDirOf = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-memory-')), '.reposynapse');
const cleanup = (outDir) => fs.rmSync(path.dirname(outDir), { recursive: true, force: true });

test('recall finds a summary by meaning across languages and returns the top 3', async () => {
  const outDir = outDirOf();
  const tde = await fakeTde();
  const client = { url: tde.url, token: '' };
  try {
    await remember(outDir, 'the hub threshold was moved to 50', client);
    await remember(outDir, 'cart totals now include tax', client);
    await remember(outDir, 'invoice printing was rewritten', client);
    await remember(outDir, 'cart empty state copy changed', client);
    assert.equal(memoryCount(outDir), 4);
    const hits = await recall(outDir, '¿qué pasó con el concentrador?', client);
    assert.equal(hits[0].text, 'the hub threshold was moved to 50');
    const carts = await recall(outDir, 'carrito', client);
    assert.equal(carts.length, 3);
    assert.ok(carts.slice(0, 2).every((h) => /cart/.test(h.text)));
  } finally {
    tde.server.close();
    cleanup(outDir);
  }
});

test('without tde recall falls back to word overlap; a dead server degrades silently', async () => {
  const outDir = outDirOf();
  try {
    await remember(outDir, 'migrated the login flow to sessions', null);
    await remember(outDir, 'tuned the invoice pdf margins', { url: 'http://127.0.0.1:1', token: '' });
    assert.equal((await recall(outDir, 'login sessions flow', null))[0].text, 'migrated the login flow to sessions');
    assert.equal((await recall(outDir, 'invoice margins', { url: 'http://127.0.0.1:1', token: '' }))[0].text, 'tuned the invoice pdf margins');
    assert.deepEqual(await recall(outDir, 'zzz unrelated', null), []);
    assert.deepEqual(await recall(path.join(outDir, 'missing'), 'login', null), []);
  } finally {
    cleanup(outDir);
  }
});

test('summaries are capped at 500 chars, the table at 500 rows (oldest dropped)', async () => {
  const outDir = outDirOf();
  try {
    await remember(outDir, 'x'.repeat(900), null);
    const store = new DatabaseSync(path.join(outDir, 'memory.db'));
    assert.equal(store.prepare('SELECT length(text) AS n FROM memory').get().n, 500);
    store.close();
    for (let i = 1; i <= 501; i++) await remember(outDir, `entry ${i}`, null);
    assert.equal(memoryCount(outDir), 500);
    assert.deepEqual(await recall(outDir, 'xxxx', null), [], 'the oldest row was dropped');
    assert.equal((await recall(outDir, 'entry 501', null))[0].text, 'entry 501');
    await assert.rejects(remember(outDir, '   ', null));
  } finally {
    cleanup(outDir);
  }
});

test('keys never reach the server nor the database', async () => {
  const outDir = outDirOf();
  const tde = await fakeTde();
  try {
    const key = `sk-ant-api03-${'a1B2c3D4'.repeat(6)}`;
    await remember(outDir, `rotated ${key} for the cart`, { url: tde.url, token: '' });
    await recall(outDir, `cart ${key}`, { url: tde.url, token: '' });
    assert.ok(tde.calls.length >= 2);
    assert.ok(!JSON.stringify(tde.calls).includes(key));
    assert.ok(!(await recall(outDir, 'rotated cart', null))[0].text.includes(key));
    assert.ok(!fs.readFileSync(path.join(outDir, 'memory.db')).includes(key));
  } finally {
    tde.server.close();
    cleanup(outDir);
  }
});

test('CLI: remember and recall work end to end without tde', async () => {
  const outDir = outDirOf();
  const root = path.dirname(outDir);
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  try {
    let text = '';
    const io = { cwd: root, stdout: (s) => { text += s; }, stderr: () => {} };
    assert.equal(await main(['remember', 'moved', 'the', 'cart', 'logic'], io), 0);
    assert.equal(await main(['recall', 'cart logic', '--json'], io), 0);
    assert.equal(JSON.parse(text.split('\n').filter(Boolean).at(-1)).hits[0].text, 'moved the cart logic');
    assert.equal(await main(['recall', 'nothing alike'], io), 1);
    assert.equal(await main(['remember'], io), 2);
  } finally {
    cleanup(outDir);
  }
});
