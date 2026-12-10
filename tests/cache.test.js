import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { hashContent, fileHash, loadCached, saveCached, flushStatIndex, CACHE_VERSION } from '../src/cache.js';
import { build } from '../src/pipeline.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-cache-'));

test('hash = sha256(contenido + \\0 + ruta en minúsculas)', () => {
  const expected = crypto.createHash('sha256').update('hola').update('\0').update('src/a.js').digest('hex');
  assert.equal(hashContent('hola', 'src/A.JS'), expected);
  assert.notEqual(hashContent('hola', 'src/b.js'), expected);
});

test('save/load round-trip en <out>/cache/ast/<versión>/ (por defecto .reposynapse)', () => {
  const root = tmp();
  const ex = { file: 'a.js', lang: 'javascript', nodes: [], edges: [], rawCalls: [], meta: {} };
  const file = saveCached(root, 'a.js', 'const a=1', ex);
  assert.ok(file.includes(path.join('.reposynapse', 'cache', 'ast', CACHE_VERSION)));
  assert.deepEqual(loadCached(root, 'a.js', 'const a=1'), ex);
  assert.equal(loadCached(root, 'a.js', 'const a=2'), null);
  assert.equal(loadCached(root, 'b.js', 'const a=1'), null);
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith('.tmp')), []);
});

test('una versión distinta del extractor no reutiliza entradas', () => {
  const root = tmp();
  saveCached(root, 'a.js', 'x', { file: 'a.js' });
  assert.equal(loadCached(root, 'a.js', 'x', { version: 'otra' }), null);
});

test('atajo por stat: sin contenido usa el índice y detecta cambios', () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'a.js'), 'uno');
  const h1 = fileHash(root, 'a.js');
  assert.equal(h1, hashContent('uno', 'a.js'));
  flushStatIndex(root);
  assert.ok(fs.existsSync(path.join(root, '.reposynapse', 'cache', 'stat-index.json')));
  assert.equal(fileHash(root, 'a.js'), h1);
  fs.writeFileSync(path.join(root, 'a.js'), 'dos!');
  assert.equal(fileHash(root, 'a.js'), hashContent('dos!', 'a.js'));
});

test('con outDir explícito la caché no toca la raíz del proyecto', () => {
  const root = tmp();
  const outDir = tmp();
  fs.writeFileSync(path.join(root, 'a.js'), 'uno');
  const ex = { file: 'a.js' };
  const file = saveCached(root, 'a.js', 'uno', ex, { outDir });
  assert.ok(file.startsWith(path.join(outDir, 'cache', 'ast')));
  assert.deepEqual(loadCached(root, 'a.js', 'uno', { outDir }), ex);
  fileHash(root, 'a.js', undefined, { outDir });
  flushStatIndex(root, { outDir });
  assert.ok(fs.existsSync(path.join(outDir, 'cache', 'stat-index.json')));
  assert.deepEqual(fs.readdirSync(root), ['a.js']);
});

test('agregar o borrar un archivo solo reparsea lo afectado', async () => {
  const dir = path.join(os.homedir(), 'Documents/herramientas/rsg-bench/fx-cache');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(new URL('./fixtures/mini-ts', import.meta.url).pathname, dir, { recursive: true });
  try {
    const first = await build(dir, { force: true });
    assert.equal(first.cached, 0);
    fs.writeFileSync(path.join(dir, 'src/extra.ts'), 'export const x = 1;\n');
    assert.equal((await build(dir, { force: true })).parsed, 1);

    const sources = fs.readdirSync(path.join(dir, 'src'), { recursive: true }).filter((f) => f.endsWith('.ts'));
    const importers = sources.filter((f) => /from ['"][^'"]*\/format(\.js)?['"]/.test(fs.readFileSync(path.join(dir, 'src', f), 'utf8')));
    assert.ok(importers.length > 0 && importers.length < first.parsed);
    fs.rmSync(path.join(dir, 'src/lib/format.ts'));
    assert.equal((await build(dir, { force: true })).parsed, importers.length);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
