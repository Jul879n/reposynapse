import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { build } from '../src/pipeline.js';
import { openIndex } from '../src/index-db.js';
import { record, summary, fileWeights } from '../src/usage.js';

const bin = fileURLToPath(new URL('../bin/reposynapse.js', import.meta.url));
const run = (args, input, cwd) => execFileSync('node', [bin, ...args], { input: input && JSON.stringify(input), cwd, encoding: 'utf8' });

function project(name = 'rsg-usage-') {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)));
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  fs.writeFileSync(path.join(root, 'cart.js'), 'export function addToCart(item) {\n  return fetch("/cart", { body: item });\n}\n');
  return root;
}

test('stats say how often an attached file was used afterwards', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-stats-'));
  try {
    record(dir, { type: 'attach', session: 's1', files: ['a.js', 'b.js'], chars: 1000 });
    record(dir, { type: 'use', session: 's1', file: 'b.js' });
    record(dir, { type: 'attach', session: 's2', files: ['c.js'], chars: 500 });
    record(dir, { type: 'use', session: 's2', file: 'z.js' });
    assert.deepEqual(summary(dir), { calls: { search: 0, symbol: 0, outline: 0 }, attachments: 2, used: 1, avgChars: 750, reads: 2 });
    assert.ok(fileWeights(dir).get('b.js') > 1);
    assert.ok(fileWeights(dir).get('b.js') <= 1.3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('hooks record attachments and edits, and an edit refreshes the index', async () => {
  const root = project();
  try {
    await build(root);
    const outDir = path.join(root, '.reposynapse');
    run(['context', '--hook'], { prompt: 'what does addToCart do?', cwd: root, session_id: 'abc' });
    const file = path.join(root, 'cart.js');
    fs.appendFileSync(file, '\nexport function emptyCart() {\n  return null;\n}\n');
    assert.equal(run(['note', '--hook'], { tool_name: 'Edit', tool_input: { file_path: file }, cwd: root, session_id: 'abc' }), '');
    assert.deepEqual(summary(outDir), { calls: { search: 0, symbol: 0, outline: 0 }, attachments: 1, used: 1, avgChars: summary(outDir).avgChars, reads: 1 });
    const db = openIndex(outDir);
    assert.ok(db.db.prepare("SELECT 1 FROM nodes WHERE label = 'emptyCart()'").get());
    db.close();
    assert.match(run(['stats'], undefined, root), /1/);
    // a file outside any indexed project is ignored
    assert.equal(run(['note', '--hook'], { tool_name: 'Read', tool_input: { file_path: '/etc/hosts' }, cwd: root }), '');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('linked repos: edits mention the twin file and query --all searches them', async () => {
  const root = project();
  const twin = project('rsg-twin-');
  try {
    fs.writeFileSync(path.join(twin, 'cart.js'), 'export function addToCartTwin(item) {\n  return item;\n}\n');
    await build(root);
    await build(twin);
    fs.writeFileSync(path.join(root, '.reposynapse', 'links.json'), JSON.stringify({ repos: [twin] }));
    const out = run(['note', '--hook'], { tool_name: 'Edit', tool_input: { file_path: path.join(root, 'cart.js') }, cwd: root });
    assert.match(JSON.parse(out).hookSpecificOutput.additionalContext, new RegExp(`${path.basename(twin)}.*cart\\.js`));
    assert.match(run(['query', 'add to cart', '--all'], undefined, root), /addToCartTwin/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(twin, { recursive: true, force: true });
  }
});
