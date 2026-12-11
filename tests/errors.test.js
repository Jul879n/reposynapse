import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { build } from '../src/pipeline.js';
import { extractErrors, normalizeMessage, groupErrors, formatErrors } from '../src/errors.js';
import { main } from '../src/cli.js';

// Fake tde: "timeout"-like and "refused"-like messages land on two distinct axes; everything else on a third.
const CONCEPTS = [/timeout|timed out|deadline/i, /refused|unreachable/i];
function fakeTde() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const input = [JSON.parse(body).input].flat();
      calls.push(...input);
      res.end(JSON.stringify({ data: input.map((text, index) => {
        const v = [...CONCEPTS.map((re) => (re.test(text) ? 1 : 0)), 0.05];
        const norm = Math.hypot(...v);
        return { index, embedding: v.map((x) => x / norm) };
      }) }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, calls, url: `http://127.0.0.1:${server.address().port}` })));
}

async function project() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-errors-')));
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  fs.writeFileSync(path.join(root, 'src/pay.js'), 'export function chargeCard(card) {\n  const x = 1;\n  throw new Error("boom " + card);\n}\n');
  await build(root);
  return { root, outDir: path.join(root, '.reposynapse') };
}

const stack = (root, n, line = 3) => [
  `2024-05-0${n}T10:00:0${n}.123Z ERROR TypeError: Cannot read properties of undefined (reading 'id${n}') for user 4${n}2`,
  `    at chargeCard (${root}/src/pay.js:${line}:11)`,
  `    at Object.<anonymous> (${root}/node_modules/lib/index.js:9:1)`,
  '    at node:internal/main:1:1',
].join('\n');

test('normalize strips timestamps, numbers, hex ids, paths and quoted values', () => {
  const n = normalizeMessage("2024-05-01T10:00:00Z failed 'abc' for id 0xdeadbeef at /var/app/x.js:12 after 3500ms uuid 123e4567-e89b-12d3-a456-426614174000");
  assert.ok(!/\d/.test(n) && !/abc|deadbeef|\/var/.test(n), n);
});

test('extractErrors finds JS, Python, PHP and Uncaught blocks', () => {
  const text = [
    'info starting up',
    'TypeError: x is not a function',
    '    at run (/app/src/a.js:10:5)',
    'Traceback (most recent call last):',
    '  File "/app/main.py", line 7, in handler',
    '    do()',
    'ValueError: bad value 12',
    'PHP Fatal error:  Uncaught Exception: db down in /var/www/Db.php:44',
    'Stack trace:',
    '#0 /var/www/index.php(9): Db->connect()',
    'info done',
  ].join('\n');
  const blocks = extractErrors(text);
  assert.deepEqual(blocks.map((b) => b.type), ['TypeError', 'ValueError', 'Exception']);
  assert.equal(blocks[1].message, 'bad value 12');
  assert.equal(blocks[0].frames[0].file, '/app/src/a.js');
  assert.equal(blocks[1].frames[0].line, 7);
  assert.equal(blocks[2].frames.some((f) => f.file === '/var/www/index.php'), true);
});

test('errors: equal causes group with counts, frames resolve to symbols, third-party frames are ignored', async () => {
  const { root, outDir } = await project();
  try {
    const text = [stack(root, 1), 'noise line', stack(root, 2), stack(root, 3), 'RangeError: other thing 9'].join('\n');
    const r = await groupErrors({ text, root, outDir, tde: null });
    assert.equal(r.method, 'words');
    assert.equal(r.groups[0].count, 3);
    assert.equal(r.groups[0].type, 'TypeError');
    assert.ok(!/\d/.test(r.groups[0].message));
    assert.match(r.groups[0].first, /id1/);
    assert.match(r.groups[0].last, /id3/);
    assert.equal(r.groups[0].frame.file, 'src/pay.js');
    assert.equal(r.groups[0].frame.symbol, 'chargeCard()');
    assert.equal(r.groups[1].count, 1);
    assert.match(formatErrors(r), /3x TypeError/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('errors: embeddings merge near-synonymous messages; without tde they stay apart', async () => {
  const { root, outDir } = await project();
  const tde = await fakeTde();
  try {
    const text = ['Error: connection timeout after 30s', 'Error: request timed out waiting', 'Error: connection refused'].join('\n');
    const withTde = await groupErrors({ text, root, outDir, tde: { url: tde.url, token: '' } });
    assert.equal(withTde.method, 'embeddings');
    assert.deepEqual(withTde.groups.map((g) => g.count), [2, 1]);
    const without = await groupErrors({ text, root, outDir, tde: null });
    assert.equal(without.groups.length, 3);
    const dead = await groupErrors({ text, root, outDir, tde: { url: 'http://127.0.0.1:1', token: '' } });
    assert.equal(dead.method, 'words', 'a failing server degrades silently');
    // Jaccard fallback still merges messages that differ only in noise
    const jac = await groupErrors({ text: 'Error: cache miss for key "a1" in region eu west\nError: cache miss for key "b2" in region eu west retry', root, outDir, tde: null });
    assert.equal(jac.groups.length, 1);
  } finally {
    tde.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('errors: an API key in a log never reaches the server; without an index nothing resolves but nothing throws', async () => {
  const key = `sk-ant-api03-${'a1B2c3D4'.repeat(6)}`;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-errors-noidx-'));
  const tde = await fakeTde();
  try {
    const text = `Error: auth failed with ${key} timeout\n    at f (${root}/a.js:1:1)\nError: another failure timeout`;
    const r = await groupErrors({ text, root, outDir: path.join(root, '.reposynapse'), tde: { url: tde.url, token: '' } });
    assert.ok(tde.calls.length > 0);
    assert.ok(!JSON.stringify(tde.calls).includes(key));
    assert.equal(r.groups[0].frame.symbol, undefined);
  } finally {
    tde.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('errors CLI reads a file or stdin and fails with usage without a source', async () => {
  const { root } = await project();
  try {
    const file = path.join(root, 'app.log');
    fs.writeFileSync(file, `${stack(root, 1)}\n${stack(root, 2)}\n`);
    let text = '';
    assert.equal(await main(['errors', 'app.log'], { cwd: root, stdout: (s) => { text += s; } }), 0);
    assert.match(text, /2x TypeError/);
    let json = '';
    assert.equal(await main(['errors', '-', '--json'], { cwd: root, readStdin: () => stack(root, 1), stdout: (s) => { json += s; } }), 0);
    assert.equal(JSON.parse(json).groups[0].count, 1);
    assert.equal(await main(['errors'], { cwd: root, stderr: () => {} }), 2);
    assert.equal(await main(['errors', 'missing.log'], { cwd: root, stderr: () => {} }), 2);
    fs.writeFileSync(file, 'all fine\n');
    assert.equal(await main(['errors', 'app.log'], { cwd: root, stdout: () => {} }), 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
