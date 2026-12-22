import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { build } from '../src/pipeline.js';
import { setup } from '../src/setup.js';
import { doctor } from '../src/doctor.js';

const bin = fileURLToPath(new URL('../bin/reposynapse.js', import.meta.url));
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-setup-')));
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const commands = (settings, event) => (settings.hooks?.[event] ?? []).flatMap((m) => m.hooks.map((h) => h.command));

test('setup for Claude adds hooks, mod and MCP once, keeps what was there, and undoes only its own', async () => {
  const home = tmp();
  const file = path.join(home, '.claude', 'settings.json');
  const mine = 'REPOSYNAPSE_HOOK_DIRS="$HOME/dev" reposynapse context --hook';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ model: 'x', env: { CLAUDE_CODE_PLUGIN_DIRS: '/other/mod' }, hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: mine }] }], Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } }));
  const calls = [];
  const run = (cmd, args) => calls.push([cmd, ...args].join(' '));
  try {
    await setup({ home, run });
    await setup({ home, run });
    const s = read(file);
    assert.deepEqual(commands(s, 'UserPromptSubmit'), [mine], 'a customised hook is left as it is, not duplicated');
    assert.deepEqual(commands(s, 'PreCompact'), ['reposynapse context --hook']);
    assert.deepEqual(commands(s, 'SessionStart'), ['reposynapse session --hook']);
    assert.deepEqual(commands(s, 'PostToolUse'), ['reposynapse note --hook']);
    assert.equal(s.model, 'x');
    const mod = path.join(home, '.reposynapse', 'mods', 'read-guard');
    assert.deepEqual(s.env.CLAUDE_CODE_PLUGIN_DIRS.split(path.delimiter), ['/other/mod', mod]);
    assert.ok(fs.existsSync(path.join(mod, '.claude-plugin', 'plugin.json')));
    assert.ok(calls.includes('claude mcp add --scope user reposynapse -- reposynapse mcp'));
    assert.ok(fs.readdirSync(path.join(home, '.reposynapse', 'backup')).length >= 1);

    await setup({ home, run, undo: true });
    const after = read(file);
    assert.deepEqual(commands(after, 'UserPromptSubmit'), []);
    assert.deepEqual(commands(after, 'Stop'), ['say done']);
    assert.equal(after.env.CLAUDE_CODE_PLUGIN_DIRS, '/other/mod');
    assert.ok(calls.includes('claude mcp remove --scope user reposynapse'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('setup refuses to overwrite a settings file it cannot parse', async () => {
  const home = tmp();
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), '{ broken');
  try {
    await assert.rejects(setup({ home, run: () => {} }), /settings\.json/);
    assert.equal(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'), '{ broken');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('setup writes the MCP entry of other agents and undoes it', async () => {
  const home = tmp();
  try {
    fs.mkdirSync(path.join(home, '.codex'));
    fs.writeFileSync(path.join(home, '.codex', 'config.toml'), 'model = "o"\n');
    for (const agent of ['cursor', 'gemini', 'codex']) await setup({ home, agent, run: () => {} });
    assert.deepEqual(read(path.join(home, '.cursor', 'mcp.json')).mcpServers.reposynapse, { command: 'reposynapse', args: ['mcp'] });
    assert.deepEqual(read(path.join(home, '.gemini', 'settings.json')).mcpServers.reposynapse, { command: 'reposynapse', args: ['mcp'] });
    const toml = path.join(home, '.codex', 'config.toml');
    assert.match(fs.readFileSync(toml, 'utf8'), /^model = "o"\n[\s\S]*\[mcp_servers\.reposynapse\]\ncommand = "reposynapse"\nargs = \["mcp"\]\n/);
    for (const agent of ['cursor', 'codex']) await setup({ home, agent, run: () => {}, undo: true });
    assert.equal(read(path.join(home, '.cursor', 'mcp.json')).mcpServers.reposynapse, undefined);
    assert.equal(fs.readFileSync(toml, 'utf8'), 'model = "o"\n');
    await assert.rejects(setup({ home, agent: 'emacs', run: () => {} }), /emacs/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('doctor flags hooks that point to missing scripts', async () => {
  const home = tmp();
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: '$HOME/.claude/hooks/gone.sh' }] }] } }));
  try {
    const checks = await doctor({ home, cwd: home, env: { REPOSYNAPSE_TDE: 'off' } });
    const hooks = checks.find((c) => c.name === 'hooks');
    assert.equal(hooks.ok, false);
    assert.match(hooks.detail, /gone\.sh/);
    assert.equal(checks.find((c) => c.name === 'tde').ok, true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('doctor flags a read-guard mod that differs from the packaged one', async () => {
  const home = tmp();
  const mod = path.join(home, 'mods', 'read-guard');
  fs.mkdirSync(path.join(mod, 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(mod, 'hooks', 'register.ts'), '// old');
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ env: { CLAUDE_CODE_PLUGIN_DIRS: mod }, hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'reposynapse context --hook --named-only' }] }] } }));
  const server = http.createServer((req, res) => res.end('{}'));
  await new Promise((resolve) => server.listen(0, '0.0.0.0', resolve));
  const env = { REPOSYNAPSE_TDE: `http://0.0.0.0:${server.address().port}`, REPOSYNAPSE_HOME: home };
  try {
    const byName = Object.fromEntries((await doctor({ home, cwd: home, env })).map((c) => [c.name, c]));
    assert.equal(byName.mod.ok, false);
    assert.ok(byName.mod.detail.includes(mod));
    assert.match(byName.hook.detail, /--named-only/);
    assert.match(byName.tde.detail, /envía nombres, firmas, comentarios y preguntas/);
  } finally {
    server.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('session hook shows a short map of an indexed project', async () => {
  const root = tmp();
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    fs.writeFileSync(path.join(root, 'a.js'), 'export function alpha() {\n  return 1;\n}\n');
    const hook = () => execFileSync('node', [bin, 'session', '--hook'], { input: JSON.stringify({ cwd: root }), encoding: 'utf8' });
    assert.match(hook(), /no tiene índice[\s\S]*reposynapse build/);
    await build(root);
    assert.match(hook(), /alpha\(\)/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
