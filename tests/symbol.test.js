import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from '../src/pipeline.js';
import { main, EXIT } from '../src/cli.js';
import { findProjectRoot } from '../src/root.js';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-symbol-')));
before(async () => {
  fs.cpSync(fileURLToPath(new URL('./fixtures/ts-members', import.meta.url)), root, { recursive: true });
  await build(root);
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

async function run(...args) {
  let out = '';
  const code = await main(args, { cwd: path.join(root, 'src'), stdout: (s) => { out += s; }, stderr: (s) => { out += s; } });
  return { code, out };
}
const source = () => fs.readFileSync(path.join(root, 'src/service.ts'), 'utf8').split('\n');

test('symbol imprime exactamente las líneas del método, encontrando el índice desde un subdirectorio', async () => {
  const r = await run('symbol', 'load', '--file', 'service.ts');
  assert.equal(r.code, EXIT.OK);
  assert.equal(r.out, `src/service.ts:L10-13\n${source().slice(9, 13).join('\n')}\n`);
});

test('symbol --refs agrega conexiones; nombre inexistente -> 1', async () => {
  assert.match((await run('symbol', 'load', '--file', 'service.ts', '--refs')).out, /\n---\n[→←] /);
  const r = await run('symbol', 'nadaxyz');
  assert.equal(r.code, EXIT.NOT_FOUND);
  assert.match(r.out, /sin símbolo 'nadaxyz'/);
});

test('symbol recalcula el rango si el archivo cambió después del build', async () => {
  const file = path.join(root, 'src/service.ts');
  fs.writeFileSync(file, `// nueva\n// nueva\n${fs.readFileSync(file, 'utf8')}`);
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
  const r = await run('symbol', 'load', '--file', 'service.ts');
  assert.ok(r.out.startsWith('src/service.ts:L12-15\n  load(id: string)'));
});

test('findProjectRoot nunca devuelve $HOME ni /', () => {
  assert.throws(() => findProjectRoot(os.homedir()), /sin raíz de proyecto/);
  assert.throws(() => findProjectRoot('/'), /sin raíz de proyecto/);
  assert.equal(findProjectRoot(path.join(root, 'src')), root);
});

test('sin llamadas directas muestra dónde se nombra (callbacks por texto)', async () => {
  fs.writeFileSync(path.join(root, 'src/hooks.php'), "<?php\nfunction pintar_carrusel() {\n  return 1;\n}\nadd_action('init', 'pintar_carrusel');\n");
  await build(root);
  const r = await run('symbol', 'pintar_carrusel', '--refs');
  assert.match(r.out, /usos:\n  src\/hooks\.php:L5 add_action\('init', 'pintar_carrusel'\);/);
});
