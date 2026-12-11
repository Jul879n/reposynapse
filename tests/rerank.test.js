import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { build } from '../src/pipeline.js';
import { openIndex } from '../src/index-db.js';
import { context } from '../src/context.js';
import { rerankMode, pickWith } from '../src/rerank.js';

const bin = fileURLToPath(new URL('../bin/reposynapse.js', import.meta.url));

test('rerank is off by default; `config rerank` persists it and the env var wins', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-home-'));
  try {
    assert.equal(rerankMode({ REPOSYNAPSE_HOME: home }), 'off');
    execFileSync('node', [bin, 'config', 'rerank', 'haiku'], { env: { ...process.env, REPOSYNAPSE_HOME: home } });
    assert.equal(rerankMode({ REPOSYNAPSE_HOME: home }), 'haiku');
    assert.equal(rerankMode({ REPOSYNAPSE_HOME: home, REPOSYNAPSE_RERANK: 'off' }), 'off');
    assert.throws(() => execFileSync('node', [bin, 'config', 'rerank', 'gpt'], { env: { ...process.env, REPOSYNAPSE_HOME: home }, stdio: 'pipe' }));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('pickWith reads the number the model answers; anything else means none', async () => {
  const list = [{ label: 'a()', file: 'a.js', signature: 'function a()' }, { label: 'b()', file: 'b.js', signature: 'function b()' }];
  assert.equal(await pickWith(async () => '2\n')('q', list), 1);
  assert.equal(await pickWith(async () => '0')('q', list), -1);
  assert.equal(await pickWith(async () => 'no idea')('q', list), -1);
  assert.equal(await pickWith(async () => { throw new Error('offline'); })('q', list), -1);
});

test('when keywords are not clear, the reranker decides what to attach', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-rerank-')));
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    fs.writeFileSync(path.join(root, 'a.js'), 'export function alpha(x) {\n  // retries the payment gateway\n  return x;\n}\n\nexport function beta(x) {\n  // payment gateway retries are logged here\n  return x;\n}\n');
    await build(root);
    const db = openIndex(path.join(root, '.reposynapse'));
    const question = 'how are gateway retries for payment handled?';
    assert.equal(await context(db, root, question), '');
    let seen;
    const rerank = async (q, list) => { seen = list; return list.findIndex((c) => c.label === 'beta()'); };
    assert.match(await context(db, root, question, { rerank }), /^a\.js:L6-9/);
    assert.ok(seen.length <= 8);
    assert.equal(await context(db, root, question, { rerank: async () => -1 }), '');
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
