import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from '../src/pipeline.js';
import { openIndex } from '../src/index-db.js';
import { graphFromJson } from '../src/build.js';
import { query, findPath, explain } from '../src/query.js';

const fixture = fileURLToPath(new URL('./fixtures/mini-ts', import.meta.url));

test('consultar el índice da lo mismo que consultar graph.json en memoria', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-db-'));
  const r = await build(fixture, { outDir: out, force: true, graphJson: true });
  const mem = graphFromJson(JSON.parse(fs.readFileSync(r.graphPath, 'utf8')));
  const db = openIndex(out);
  try {
    assert.equal(db.numberOfNodes, mem.numberOfNodes);
    for (const q of ['Runner', 'format sum', 'id']) {
      const a = query(db, q);
      const b = query(mem, q);
      assert.deepEqual(a.start, b.start, q);
      assert.deepEqual(a.nodes.map((n) => n.id).sort(), b.nodes.map((n) => n.id).sort(), q);
    }
    assert.deepEqual(findPath(db, 'main.ts', 'BaseSvc').hops, findPath(mem, 'main.ts', 'BaseSvc').hops);
    assert.deepEqual(explain(db, 'Runner').connections.map((c) => c.id), explain(mem, 'Runner').connections.map((c) => c.id));
  } finally {
    db.close();
    fs.rmSync(out, { recursive: true, force: true });
  }
});
