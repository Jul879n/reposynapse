import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from '../src/pipeline.js';

const bin = fileURLToPath(new URL('../bin/reposynapse.js', import.meta.url));
const { REPOSYNAPSE_ROOT, REPOSYNAPSE_HOOK_DIRS, ...env } = process.env;
const run = (args, input, extra = {}, cwd) => spawnSync(process.execPath, [bin, ...args], { cwd, env: { ...env, ...extra }, input, encoding: 'utf8', timeout: 60000 }).stdout;

async function project() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-sec-')));
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  fs.writeFileSync(path.join(root, 'pagos.js'), [
    'export function conectarPagos() {',
    "  const apiKey = 'sk_live_4eC39HqLjWZwQ9aBcDeF';",
    "  const opciones = { password: 'S3cr3tP4ss!', etiqueta_password: 'Contraseña del usuario' };",
    "  const t = 'ghp_abcdefghijklmnopqrstuvwxyz012345';",
    '  return [apiKey, opciones, t];',
    '}', ''].join('\n'));
  await build(root);
  return root;
}
const hook = (root, extra, input = {}) => run(['context', '--hook'], JSON.stringify({ prompt: '¿qué hace conectarPagos?', cwd: root, session_id: 's1', ...input }), extra);

test('las claves escritas en el código no salen en context ni en symbol', async () => {
  const root = await project();
  try {
    for (const text of [hook(root), run(['symbol', 'conectarPagos'], '', {}, root)]) {
      assert.match(text, /conectarPagos/);
      assert.doesNotMatch(text, /4eC39HqLjWZwQ9|S3cr3tP4ss|ghp_abcdef/);
      assert.match(text, /Contraseña del usuario/);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('el hook no repite código ya adjuntado en la sesión, y vuelve a mandarlo tras compactar', async () => {
  const root = await project();
  try {
    assert.match(hook(root), /return \[apiKey/);
    const again = hook(root);
    assert.doesNotMatch(again, /return \[apiKey/);
    assert.match(again, /ya adjuntado antes.*pagos\.js/);
    assert.match(hook(root, {}, { session_id: 'otra' }), /return \[apiKey/);
    assert.equal(hook(root, {}, { hook_event_name: 'PreCompact' }), '');
    assert.match(hook(root), /return \[apiKey/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('con REPOSYNAPSE_HOOK_DIRS el hook solo actúa dentro de esas carpetas', async () => {
  const root = await project();
  try {
    assert.equal(hook(root, { REPOSYNAPSE_HOOK_DIRS: path.join(os.homedir(), 'no-existe') }), '');
    assert.match(hook(root, { REPOSYNAPSE_HOOK_DIRS: `/otra${path.delimiter}${path.dirname(root)}` }), /conectarPagos/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('el MCP no lee archivos fuera del proyecto de la sesión', async () => {
  const root = await project();
  try {
    const call = (id, name, args) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
    const outside = fileURLToPath(new URL('../src/cli.js', import.meta.url));
    const out = run(['mcp'], `${call(1, 'outline', { file: outside })}\n${call(2, 'symbol', { name: 'main', file: outside })}\n${call(3, 'outline', { file: 'pagos.js' })}\n`, {}, root)
      .trim().split('\n').map((l) => JSON.parse(l).result);
    assert.deepEqual(out.map((r) => !!r.isError), [true, true, false]);
    assert.match(out[0].content[0].text, /fuera del proyecto/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
