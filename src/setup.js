// setup: wires reposynapse into a coding agent (MCP server, plus hooks and a mod for Claude Code) and undoes it.
// It only adds or removes its own entries; every file it rewrites is backed up first.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const AGENTS = ['claude', 'cursor', 'gemini', 'codex'];
const MCP_ENTRY = { command: 'reposynapse', args: ['mcp'] };
const HOOKS = [
  { event: 'UserPromptSubmit', command: 'reposynapse context --hook', timeout: 5, same: /reposynapse context --hook/ },
  { event: 'PreCompact', command: 'reposynapse context --hook', timeout: 5, same: /reposynapse context --hook/ },
  { event: 'SessionStart', command: 'reposynapse session --hook', timeout: 5, same: /reposynapse session --hook|reposynapse-init\.sh/ },
  { event: 'PostToolUse', command: 'reposynapse note --hook', timeout: 30, matcher: 'Read|Edit|Write|MultiEdit', same: /reposynapse note --hook/ },
];
const OURS = /reposynapse (context|session|note) --hook|reposynapse-init\.sh/;
const TOML_BLOCK = '\n[mcp_servers.reposynapse]\ncommand = "reposynapse"\nargs = ["mcp"]\n';
const packaged = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));

function readJson(file) {
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${file} no es JSON válido (${e.message}); corrígelo antes de continuar`);
  }
}

function save(home, file, text) {
  if (fs.existsSync(file)) {
    const backup = path.join(home, '.reposynapse', 'backup');
    fs.mkdirSync(backup, { recursive: true });
    fs.copyFileSync(file, path.join(backup, `${Date.now()}-${path.basename(file)}`));
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const saveJson = (home, file, data) => save(home, file, `${JSON.stringify(data, null, 2)}\n`);

const runCommand = (cmd, args) => execFileSync(cmd, args, { stdio: 'pipe', shell: process.platform === 'win32' });

function claude({ home, run, undo }) {
  const file = path.join(home, '.claude', 'settings.json');
  const settings = readJson(file);
  const mod = path.join(home, '.reposynapse', 'mods', 'read-guard');
  const steps = [];
  const hooks = settings.hooks ?? {};
  const modDirs = (settings.env?.CLAUDE_CODE_PLUGIN_DIRS ?? '').split(path.delimiter).filter(Boolean);
  if (undo) {
    for (const [event, groups] of Object.entries(hooks)) {
      hooks[event] = groups.map((g) => ({ ...g, hooks: g.hooks.filter((h) => !OURS.test(h.command ?? '')) })).filter((g) => g.hooks.length);
      if (!hooks[event].length) delete hooks[event];
    }
    if (settings.env?.CLAUDE_CODE_PLUGIN_DIRS !== undefined) settings.env.CLAUDE_CODE_PLUGIN_DIRS = modDirs.filter((d) => d !== mod).join(path.delimiter);
    steps.push('hooks y mod quitados');
  } else {
    for (const { event, command, timeout, matcher, same } of HOOKS) {
      // an existing hook (maybe customised, e.g. limited to some folders) is respected
      if ((hooks[event] ?? []).some((g) => g.hooks.some((h) => same.test(h.command ?? '')))) continue;
      (hooks[event] ??= []).push({ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command, timeout }] });
      steps.push(`hook ${event}`);
    }
    if (!modDirs.some((d) => d !== mod && path.basename(d) === 'read-guard')) {
      fs.cpSync(packaged('mods/read-guard'), mod, { recursive: true, filter: (src) => !src.endsWith('.test.ts') });
      if (!modDirs.includes(mod)) {
        settings.env = { ...settings.env, CLAUDE_CODE_PLUGIN_DIRS: [...modDirs, mod].join(path.delimiter) };
        steps.push('mod read-guard');
      }
    }
  }
  settings.hooks = hooks;
  saveJson(home, file, settings);
  const mcp = undo ? ['mcp', 'remove', '--scope', 'user', 'reposynapse'] : ['mcp', 'add', '--scope', 'user', 'reposynapse', '--', 'reposynapse', 'mcp'];
  try {
    run('claude', mcp);
    steps.push(undo ? 'servidor MCP quitado' : 'servidor MCP registrado');
  } catch {
    steps.push(undo ? 'servidor MCP: no estaba registrado' : 'servidor MCP: ya estaba registrado o no se encontró `claude`');
  }
  return steps;
}

function jsonAgent(relative) {
  return ({ home, undo }) => {
    const file = path.join(home, relative);
    const config = readJson(file);
    config.mcpServers ??= {};
    if (undo) delete config.mcpServers.reposynapse;
    else config.mcpServers.reposynapse = MCP_ENTRY;
    saveJson(home, file, config);
    return [`${undo ? 'quitado de' : 'servidor MCP en'} ${file}`];
  };
}

function codex({ home, undo }) {
  const file = path.join(home, '.codex', 'config.toml');
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const present = text.includes('[mcp_servers.reposynapse]');
  if (undo && present) save(home, file, text.replace(TOML_BLOCK, ''));
  if (!undo && !present) save(home, file, text + TOML_BLOCK);
  return [`${undo ? 'quitado de' : 'servidor MCP en'} ${file}`];
}

const APPLY = { claude, cursor: jsonAgent('.cursor/mcp.json'), gemini: jsonAgent('.gemini/settings.json'), codex };

/** setup({agent, undo, home, run}) -> {agent, steps} */
export async function setup({ agent = 'claude', undo = false, home = os.homedir(), run = runCommand } = {}) {
  if (!APPLY[agent]) throw new Error(`agente desconocido: ${agent} (opciones: ${AGENTS.join(', ')})`);
  return { agent, steps: APPLY[agent]({ home, run, undo }) };
}
