import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { build } from '../src/pipeline.js';
import { openIndex } from '../src/index-db.js';
import { indexVectors, semanticRank } from '../src/semantic.js';
import { learnUse, learnedFiles } from '../src/learn.js';

// Fake tde: the question matches threshold and invoice symbols equally, so only learning can break the tie.
const CONCEPTS = [/tope|threshold/i, /factura|invoice/i];
const embedding = (text) => {
  const v = [...CONCEPTS.map((re) => (re.test(text) ? 1 : 0)), 0.1];
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
};
function fakeTde() {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => res.end(JSON.stringify({ data: [JSON.parse(body).input].flat().map((t, index) => ({ index, embedding: embedding(t) })) })));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

async function project(tde) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-learn-')));
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  fs.writeFileSync(path.join(root, 'graph.js'), 'export function hubThreshold(nodes) {\n  return nodes.length;\n}\n');
  fs.writeFileSync(path.join(root, 'shop.js'), 'export function printInvoice(order) {\n  return order;\n}\n');
  await build(root);
  const outDir = path.join(root, '.reposynapse');
  const db = openIndex(outDir);
  await indexVectors(db, root, outDir, { url: tde.url, token: '' });
  db.close();
  return { root, outDir, client: { url: tde.url, token: '' } };
}

const QUESTION = 'el tope y la factura';

test('opening a file after a question teaches that question to lead there', async () => {
  const tde = await fakeTde();
  try {
    for (const target of ['graph.js', 'shop.js']) {
      const { root, outDir, client } = await project(tde);
      const session = 's1';
      const first = await semanticRank(outDir, client, QUESTION, 10, { session });
      assert.equal(first[0].sim, first[1].sim, 'a tie before learning');
      learnUse(outDir, session, target);
      learnUse(outDir, session, target);
      const [best] = await semanticRank(outDir, client, QUESTION, 10, { session });
      assert.equal(best.file, target);
      fs.rmSync(root, { recursive: true, force: true });
    }
  } finally {
    tde.server.close();
  }
});

test('learning is per session and expires; unrelated questions are not affected', async () => {
  const tde = await fakeTde();
  try {
    const { root, outDir, client } = await project(tde);
    await semanticRank(outDir, client, QUESTION, 10, { session: 'a' });
    learnUse(outDir, 'other-session', 'shop.js');
    assert.deepEqual(learnedFiles(outDir), {}, 'no pending question for that session');
    learnUse(outDir, 'a', 'shop.js', { now: Date.now() + 3_600_000 });
    assert.deepEqual(learnedFiles(outDir), {}, 'the question is too old to be the reason');
    learnUse(outDir, 'a', 'shop.js');
    assert.equal(learnedFiles(outDir)['shop.js'].n, 1);
    fs.rmSync(root, { recursive: true, force: true });
  } finally {
    tde.server.close();
  }
});
