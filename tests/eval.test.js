import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { evaluate, formatReport } from '../src/eval.js';

const bin = fileURLToPath(new URL('../bin/reposynapse.js', import.meta.url));

function project() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-eval-')));
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(repo, 'package.json'), '{}');
  fs.writeFileSync(path.join(repo, 'cart.js'), 'export function addToCart(product) {\n  return fetch("/cart/add", { body: product });\n}\n');
  fs.writeFileSync(path.join(repo, 'graph.js'), 'export function hubThreshold(nodes) {\n  return Math.max(50, nodes.length);\n}\n');
  const questions = [
    { q: 'what does addToCart do?', set: 'tuned', expect: [{ file: 'cart.js', symbol: 'addToCart' }] },
    { q: 'how is the hub threshold computed?', set: 'new', expect: [{ file: 'graph.js', symbol: 'hubThreshold' }] },
    { q: 'where is the invoice printed?', set: 'new', expect: [{ file: 'cart.js', symbol: 'printInvoice' }] },
    { q: 'thanks, that works great', set: 'new', expect: [] },
  ];
  fs.writeFileSync(path.join(dir, 'repos.json'), JSON.stringify({ demo: './repo' }));
  fs.writeFileSync(path.join(dir, 'demo.jsonl'), `${questions.map((q) => JSON.stringify(q)).join('\n')}\n`);
  return dir;
}

test('evaluate reports recall, attachments and irrelevant attachments per set', async () => {
  const dir = project();
  try {
    const report = await evaluate(dir);
    assert.equal(report.sets.tuned.questions, 1);
    assert.equal(report.sets.tuned.recall1, 1);
    assert.equal(report.sets.new.questions, 2); // negatives are counted apart
    assert.equal(report.sets.new.recall5, 0.5);
    assert.equal(report.sets.new.negatives, 1);
    assert.equal(report.sets.new.irrelevant, 0);
    assert.deepEqual(report.missing, ['demo: cart.js printInvoice']); // targets that are not in the index
    assert.match(formatReport(report), /recall@5/);
    const out = execFileSync('node', [bin, 'eval', dir, '--json'], { encoding: 'utf8' });
    assert.equal(JSON.parse(out).sets.tuned.recall1, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
