import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from '../src/pipeline.js';
import { openIndex } from '../src/index-db.js';
import { fileURLToPath } from 'node:url';
import { outline } from '../src/outline.js';
import { main, EXIT } from '../src/cli.js';

const service = fileURLToPath(new URL('./fixtures/ts-members/src/service.ts', import.meta.url));

test('outline: rangos y anidamiento', async () => {
  const r = await outline(service, { name: 'service.ts' });
  const lines = r.text.split('\n');
  assert.equal(lines[0], `service.ts · 34 líneas · ${r.total} símbolos`);
  assert.ok(lines.includes('L5-17 Service (export)'));
  assert.ok(lines.includes('  L10-13 .load()'));
  assert.ok(!(await outline(service, { depth: 1 })).text.includes('.load()'));
});

test('outline: lenguaje no soportado -> código 1', async () => {
  let err = '';
  assert.equal(await main(['outline', 'LICENSE.txt'], { stdout: () => {}, stderr: (s) => { err += s; } }), EXIT.NOT_FOUND);
  assert.match(err, /sin outline: lenguaje no soportado \(\.txt\)/);
});

test('outline desde el índice coincide con el parseo directo', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-outline-'));
  const root = fileURLToPath(new URL('./fixtures/ts-members', import.meta.url));
  try {
    await build(root, { outDir: out });
    const db = openIndex(out);
    const indexed = await outline(service, { name: 'service.ts', index: { db, root: fs.realpathSync(root) } });
    db.close();
    assert.equal(indexed.text, (await outline(service, { name: 'service.ts' })).text);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
