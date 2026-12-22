import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const bin = fileURLToPath(new URL('../bin/reposynapse.js', import.meta.url));
const { REPOSYNAPSE_ROOT, ...env } = process.env;

function talk(cwd, messages) {
  const input = messages.map((m) => (typeof m === 'string' ? m : JSON.stringify({ jsonrpc: '2.0', ...m }))).join('\n') + '\n';
  const r = spawnSync(process.execPath, [bin, 'mcp'], { cwd, env, input, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim().split('\n').map((l) => JSON.parse(l));
}
const callTool = (id, name, args) => ({ id, method: 'tools/call', params: { name, arguments: args } });

test('handshake, una herramienta que cubre archivos, símbolos y búsqueda, y errores de protocolo', () => {
  const dir = path.join(os.homedir(), 'Documents/herramientas/rsg-bench/fx-mcp');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(fileURLToPath(new URL('./fixtures/ts-members', import.meta.url)), dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  try {
    const out = talk(dir, [
      { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { method: 'notifications/initialized' },
      { id: 2, method: 'tools/list' },
      callTool(3, 'search', { q: 'src/service.ts' }),
      callTool(4, 'search', { q: 'load' }),
      callTool(5, 'search', { q: 'user repo' }),
      { id: 6, method: 'nada' },
      callTool(7, 'search', { q: 'load, typedParam' }),
      'esto no es json',
    ]);
    const by = new Map(out.map((m) => [m.id, m]));
    assert.equal(out.length, 8);
    assert.match(by.get(7).result.content[0].text, /service\.ts:L10-13[\s\S]*service\.ts:L19-21/);
    assert.equal(by.get(1).result.protocolVersion, '2025-06-18');
    assert.deepEqual(by.get(2).result.tools.map((t) => t.name), ['search']);
    assert.match(by.get(3).result.content[0].text, /L5-17 Service/);
    assert.match(by.get(4).result.content[0].text, /return this\.repo\.find\(id\);/);
    assert.match(by.get(5).result.content[0].text, /^q: user repo\n[\s\S]*== src\//);
    assert.equal(by.get(6).error.code, -32601);
    assert.equal(by.get(null).error.code, -32700);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('en $HOME no indexa: isError', () => {
  const [r] = talk(os.homedir(), [callTool(1, 'search', { q: 'x' })]);
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /sin raíz de proyecto/);
});

test('a session opened in $HOME reaches a project through "dir"', () => {
  const dir = path.join(os.homedir(), 'Documents/herramientas/rsg-bench/fx-mcp-dir');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(fileURLToPath(new URL('./fixtures/ts-members', import.meta.url)), dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  try {
    const by = new Map(talk(os.homedir(), [callTool(1, 'search', { q: 'UserRepo', dir }), callTool(2, 'search', { q: 'UserRepo' })]).map((m) => [m.id, m]));
    assert.ok(!by.get(1).result.isError, by.get(1).result.content[0].text);
    assert.match(by.get(1).result.content[0].text, /UserRepo/);
    assert.match(by.get(2).result.content[0].text, /"dir"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
