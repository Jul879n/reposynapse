import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from '../src/pipeline.js';

const fixture = fileURLToPath(new URL('./fixtures/mini-ts', import.meta.url));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-pipe-'));

test('con workers el graph.json es idéntico al build en línea y la caché queda bajo outDir', async () => {
  const a = tmp();
  const b = tmp();
  const ra = await build(fixture, { outDir: a, force: true, workers: 0, graphJson: true });
  const rb = await build(fixture, { outDir: b, force: true, workers: 2, graphJson: true });
  assert.equal(ra.parsed, rb.parsed);
  assert.equal(fs.readFileSync(ra.graphPath, 'utf8'), fs.readFileSync(rb.graphPath, 'utf8'));
  assert.ok(fs.existsSync(path.join(b, 'cache', 'ast')));
  assert.equal(fs.existsSync(path.join(fixture, '.reposynapse')), false);
  const hot = await build(fixture, { outDir: b, force: true, workers: 2 });
  assert.equal(hot.parsed, 0);
  assert.equal(hot.cached, rb.parsed);
});

test('maxFiles: sobre el tope lanza exitCode 7 sin parsear ni escribir; bajo el tope construye', async () => {
  const out = tmp();
  await assert.rejects(build(fixture, { outDir: out, maxFiles: 1 }), (e) => {
    assert.equal(e.exitCode, 7);
    assert.ok(e.files > 1);
    assert.match(e.message, new RegExp(`^proyecto grande: ${e.files} archivos \\(> 1\\)$`));
    return true;
  });
  assert.equal(fs.existsSync(path.join(out, 'index.db')), false);
  assert.equal(fs.existsSync(path.join(out, 'cache')), false);
  const r = await build(fixture, { outDir: out, force: true, maxFiles: 100000 });
  assert.equal(r.written, true);
  assert.ok(fs.existsSync(r.indexPath));
  assert.equal(r.graphPath, null);
  assert.equal(fs.existsSync(path.join(out, 'graph.json')), false, 'graph.json es opcional');
});
