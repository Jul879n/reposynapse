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

test('outline resuelve un nombre suelto, lista los ambiguos y avisa si no existe', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-outline-')));
  try {
    for (const dir of ['a', 'b']) {
      fs.mkdirSync(path.join(root, dir));
      fs.writeFileSync(path.join(root, dir, 'same.js'), `export function ${dir}One() {\n  return 1;\n}\n`);
    }
    fs.writeFileSync(path.join(root, 'a', 'only.js'), 'export function onlyOne() {\n  return 1;\n}\n');
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    const run = async (file) => {
      let text = '';
      const code = await main(['outline', file], { cwd: root, stdout: (s) => { text += s; }, stderr: (s) => { text += s; } });
      return { code, text };
    };
    assert.match((await run('only.js')).text, /a\/only\.js · [\s\S]*onlyOne/);
    const several = await run('same.js');
    assert.equal(several.code, EXIT.NOT_FOUND);
    assert.match(several.text, /varios archivos terminan en same\.js:\n {2}a\/same\.js\n {2}b\/same\.js/);
    assert.match((await run('nada.js')).text, /no existe nada\.js; prueba reposynapse search/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
