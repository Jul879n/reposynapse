import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { outline } from '../src/outline.js';
import { main, EXIT } from '../src/cli.js';

const service = fileURLToPath(new URL('./fixtures/ts-members/src/service.ts', import.meta.url));

test('outline: rangos y anidamiento', async () => {
  const r = await outline(service, { name: 'service.ts' });
  const lines = r.text.split('\n');
  assert.equal(lines[0], `service.ts · 34 líneas · ${r.total} símbolos`);
  assert.ok(lines.includes('L5-17 Service'));
  assert.ok(lines.includes('  L10-13 .load()'));
  assert.ok(!(await outline(service, { depth: 1 })).text.includes('.load()'));
});

test('outline: lenguaje no soportado -> código 1', async () => {
  let err = '';
  assert.equal(await main(['outline', 'README.md'], { stdout: () => {}, stderr: (s) => { err += s; } }), EXIT.NOT_FOUND);
  assert.match(err, /sin outline: lenguaje no soportado \(\.md\)/);
});
