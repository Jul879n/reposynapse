import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { build } from '../src/pipeline.js';
import { findDupes, formatDupes } from '../src/dupes.js';
import { main } from '../src/cli.js';

// Fake tde: one dimension per concept; records batch sizes.
const CONCEPTS = [/cart|carrito/i, /invoice|factura/i, /login|sesion/i];
function fakeTde() {
  const calls = [];
  const sizes = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const input = [JSON.parse(body).input].flat();
      calls.push(...input);
      sizes.push(input.length);
      res.end(JSON.stringify({ data: input.map((text, index) => {
        const v = [...CONCEPTS.map((re) => (re.test(text) ? 1 : 0)), 0.1];
        const norm = Math.hypot(...v);
        return { index, embedding: v.map((x) => x / norm) };
      }) }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, calls, sizes, url: `http://127.0.0.1:${server.address().port}` })));
}

const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, stdio: 'ignore' });

async function project({ commits = [] } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-dupes-')));
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  fs.writeFileSync(path.join(root, 'shop.js'), 'export function addToCart(item) {\n  return item;\n}\n\nexport function printInvoice(order) {\n  return order;\n}\n');
  fs.writeFileSync(path.join(root, 'other.js'), 'export function pushToCart(item) {\n  return item;\n}\n');
  await build(root);
  if (commits.length) {
    git(root, 'init', '-q');
    git(root, 'add', 'package.json');
    for (const c of commits) git(root, 'commit', '-q', '--allow-empty', '-m', c);
  }
  return { root, outDir: path.join(root, '.reposynapse') };
}

test('dupes: embeddings match paraphrases across languages in commits and symbols', async () => {
  const { root, outDir } = await project({ commits: ['fix cart total', 'arreglar total del carrito', 'add invoice export'] });
  const tde = await fakeTde();
  try {
    const r = await findDupes({ root, outDir, tde: { url: tde.url, token: '' }, threshold: 0.95 });
    assert.equal(r.method, 'embeddings');
    const commit = r.pairs.find((p) => p.kind === 'commit');
    assert.deepEqual([commit.a, commit.b].sort(), ['arreglar total del carrito', 'fix cart total']);
    assert.ok(r.pairs.some((p) => p.kind === 'symbol' && /addToCart/.test(p.a + p.b) && /pushToCart/.test(p.a + p.b)));
    assert.ok(r.pairs.every((p) => p.sim >= 0.95) && r.pairs.length <= 20);
    assert.ok(tde.sizes.every((n) => n <= 64));
    assert.match(formatDupes(r), /duplicados \(embeddings/);
  } finally {
    tde.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('dupes: batches never exceed 64 inputs and pairs are capped at 20', async () => {
  const { root, outDir } = await project();
  const tde = await fakeTde();
  try {
    const body = Array.from({ length: 150 }, (_, i) => `export function cartItem${i}(x) {\n  return x;\n}\n`).join('\n');
    fs.writeFileSync(path.join(root, 'many.js'), body);
    await build(root);
    const r = await findDupes({ root, outDir, tde: { url: tde.url, token: '' }, threshold: 0.5 });
    assert.ok(tde.sizes.length >= 3 && Math.max(...tde.sizes) === 64);
    assert.equal(r.pairs.length, 20);
  } finally {
    tde.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('dupes: without tde it falls back to word Jaccard; outside a git repo commits are skipped silently', async () => {
  const { root, outDir } = await project();
  const withGit = await project({ commits: ['fix the cart total', 'fix the cart total!', 'something else entirely'] });
  try {
    const none = await findDupes({ root, outDir, tde: null, threshold: 0.9 });
    assert.equal(none.method, 'words');
    assert.ok(none.pairs.every((p) => p.kind === 'symbol'));
    const r = await findDupes({ root: withGit.root, outDir: withGit.outDir, tde: null, threshold: 0.9 });
    assert.deepEqual(r.pairs.filter((p) => p.kind === 'commit').map((p) => p.sim), [1]);
    const dead = await findDupes({ root: withGit.root, outDir: withGit.outDir, tde: { url: 'http://127.0.0.1:1', token: '' }, threshold: 0.9 });
    assert.equal(dead.method, 'words', 'a failing server degrades to words');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(withGit.root, { recursive: true, force: true });
  }
});

test('dupes: keys in commit subjects never reach the server; the CLI validates --threshold', async () => {
  const key = `sk-ant-api03-${'a1B2c3D4'.repeat(6)}`;
  const { root, outDir } = await project({ commits: [`rotate ${key} cart`, 'rotate cart'] });
  const tde = await fakeTde();
  try {
    await findDupes({ root, outDir, tde: { url: tde.url, token: '' } });
    assert.ok(tde.calls.length > 0);
    assert.ok(!JSON.stringify(tde.calls).includes(key));
    assert.equal(await main(['dupes', '--threshold', '2'], { cwd: root, stderr: () => {} }), 2);
    let text = '';
    await main(['dupes', '--threshold', '0.99', '--json'], { cwd: root, stdout: (s) => { text += s; } });
    assert.equal(JSON.parse(text).method, 'words');
  } finally {
    tde.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
