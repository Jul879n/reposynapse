import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ensureIgnored } from '../src/gitignore.js';
import { main } from '../src/cli.js';

const repo = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-gi-'));
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: d }).status, 0);
  fs.mkdirSync(path.join(d, '.reposynapse'));
  return d;
};
const out = (d) => path.join(d, '.reposynapse');
const gi = (d) => path.join(d, '.gitignore');

test('agrega al final de un .gitignore sin salto final y conserva el resto', () => {
  const d = repo();
  fs.writeFileSync(gi(d), 'node_modules\n*.log');
  assert.equal(ensureIgnored(d, out(d)), 'added');
  assert.equal(fs.readFileSync(gi(d), 'utf8'), 'node_modules\n*.log\n.reposynapse/\n');
  assert.equal(ensureIgnored(d, out(d)), 'already');
  assert.equal(fs.readFileSync(gi(d), 'utf8'), 'node_modules\n*.log\n.reposynapse/\n');
});

test('con salto final no agrega línea en blanco; CRLF se respeta', () => {
  const d = repo();
  fs.writeFileSync(gi(d), 'a\n');
  ensureIgnored(d, out(d));
  assert.equal(fs.readFileSync(gi(d), 'utf8'), 'a\n.reposynapse/\n');
  const c = repo();
  fs.writeFileSync(gi(c), 'a\r\nb');
  ensureIgnored(c, out(c));
  assert.equal(fs.readFileSync(gi(c), 'utf8'), 'a\r\nb\r\n.reposynapse/\r\n');
});

test('.gitignore inexistente se crea solo con la línea', () => {
  const d = repo();
  assert.equal(ensureIgnored(d, out(d)), 'added');
  assert.equal(fs.readFileSync(gi(d), 'utf8'), '.reposynapse/\n');
});

test('ya ignorado por patrón (.reposynapse*) no toca nada', () => {
  const d = repo();
  fs.writeFileSync(gi(d), '.reposynapse*\n');
  assert.equal(ensureIgnored(d, out(d)), 'already');
  assert.equal(fs.readFileSync(gi(d), 'utf8'), '.reposynapse*\n');
});

test('salida fuera del root -> skipped; sin repo -> no-repo', () => {
  const d = repo();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-gi-out-'));
  assert.equal(ensureIgnored(d, outside), 'skipped');
  assert.equal(fs.existsSync(gi(d)), false);
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-gi-plain-'));
  fs.mkdirSync(out(plain));
  assert.equal(ensureIgnored(plain, out(plain)), 'no-repo');
  assert.equal(fs.existsSync(gi(plain)), false);
});

test('CLI: --json informa gitignore; --no-gitignore lo desactiva', async () => {
  const fake = { async build(root, o) { fs.mkdirSync(o.outDir, { recursive: true }); return { graphPath: 'g', reportPath: 'r', nodes: 1, edges: 0, communities: 1, parsed: 1, cached: 0, ms: 1, written: true }; } };
  const run = async (d, extra) => { let o = ''; const code = await main(['build', d, '--json', ...extra], { stdout: (s) => { o += s; }, stderr: () => {}, pipeline: fake }); assert.equal(code, 0); return JSON.parse(o).gitignore; };
  const a = repo();
  fs.writeFileSync(gi(a), 'x\n');
  assert.equal(await run(a, []), 'added');
  assert.equal(fs.readFileSync(gi(a), 'utf8'), 'x\n.reposynapse/\n');
  const b = repo();
  assert.equal(await run(b, ['--no-gitignore']), 'skipped');
  assert.equal(fs.existsSync(gi(b)), false);
});
