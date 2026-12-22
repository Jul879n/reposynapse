// doctor: finds what usually breaks an install: old copies, dead hooks, a stale index or an unreachable tde.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_OUT_DIR } from './out-dir.js';
import { tdeClient, ensureLocal } from './semantic.js';

const MIN_NODE = 22;
const here = fileURLToPath(new URL('..', import.meta.url));
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };

function oldCopies() {
  const found = ['/usr/local/lib/node_modules', '/opt/homebrew/lib/node_modules', path.join(os.homedir(), '.npm-global/lib/node_modules')]
    .flatMap((dir) => ['reposynapse', 'reposynapse-graph'].map((name) => path.join(dir, name)))
    .map(real)
    .filter(Boolean);
  const version = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version; } catch { return '?'; } };
  const current = version(here);
  return [...new Set(found)].filter((dir) => version(dir) !== current).map((dir) => `${dir} (${version(dir)})`);
}

function claudeSettings(home) {
  try {
    return { settings: JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')) };
  } catch (e) {
    return { settings: {}, error: e.code === 'ENOENT' ? null : `settings.json ilegible: ${e.message}` };
  }
}

const hookCommands = (groups) => groups.flatMap((g) => g.hooks ?? []).map((h) => h.command ?? '');

function deadHooks(home) {
  const { settings, error } = claudeSettings(home);
  if (error) return [error];
  const commands = hookCommands(Object.values(settings.hooks ?? {}).flat());
  // only commands that are a script path can be checked without running them
  return commands.map((c) => /^["']?((?:\$HOME|~|\/)[^\s"']+\.(?:sh|js|mjs|py))/.exec(c)?.[1]).filter(Boolean)
    .map((p) => p.replace(/^(\$HOME|~)/, home)).filter((p) => !fs.existsSync(p));
}

/** Every installed read-guard mod must be the one shipped with this version. */
function modCheck(home, env) {
  const dirs = claudeSettings(home).settings.env?.CLAUDE_CODE_PLUGIN_DIRS ?? env.CLAUDE_CODE_PLUGIN_DIRS ?? '';
  const mods = dirs.split(path.delimiter).filter((d) => path.basename(d) === 'read-guard');
  if (!mods.length) return { ok: true, detail: 'mod read-guard no instalado (opcional: reposynapse setup)' };
  const source = path.join(here, 'mods', 'read-guard', 'hooks', 'register.ts');
  const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
  const old = mods.filter((d) => read(path.join(d.replace(/^~(?=\/|$)/, home), 'hooks', 'register.ts')) !== read(source));
  return old.length
    ? { ok: false, detail: `distinto del que trae esta versión: ${old.join(', ')}; copia ahí ${source}` }
    : { ok: true, detail: 'mod read-guard al día' };
}

function promptHookCheck(home) {
  const command = hookCommands(claudeSettings(home).settings.hooks?.UserPromptSubmit ?? []).find((c) => /reposynapse(\.js)?["']? context --hook/.test(c));
  if (!command) return { ok: true, detail: 'el hook de contexto no está en UserPromptSubmit (opcional: reposynapse setup)' };
  return { ok: true, detail: command.includes('--named-only') ? 'adjunta solo lo que la pregunta nombra (--named-only)' : 'adjunta también por concepto (sin --named-only)' };
}

async function indexCheck(cwd) {
  const [{ findProjectRoot }, { openIndex }] = await Promise.all([import('./root.js'), import('./index-db.js')]);
  try {
    const root = findProjectRoot(cwd);
    const db = openIndex(path.join(root, DEFAULT_OUT_DIR));
    const nodes = db.numberOfNodes;
    db.close();
    return { ok: true, detail: `${root}: ${nodes} nodos` };
  } catch (e) {
    return { ok: true, detail: `sin índice aquí (${e.message.split(';')[0]})` };
  }
}

async function tdeCheck(env) {
  const client = tdeClient(env);
  if (!client) return { ok: true, detail: 'apagado: la búsqueda es por palabras (activar: reposynapse config tde local|<url>)' };
  const off = 'apagar: reposynapse config tde off';
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(URL.parse(client.url)?.hostname);
  const sends = local ? '' : `; envía nombres, firmas, comentarios y preguntas a ${client.url}; ${off}`;
  try {
    await ensureLocal(client, 5000);
    const res = await fetch(`${client.url}/v1/embeddings`, { method: 'POST', headers: { 'content-type': 'application/json', ...(client.token ? { authorization: `Bearer ${client.token}` } : {}) }, body: '{"input":"ping"}', signal: AbortSignal.timeout(5000) });
    return res.ok ? { ok: true, detail: `responde en ${client.url}${sends}` } : { ok: false, detail: `${client.url} respondió HTTP ${res.status}; ${off}` };
  } catch (e) {
    return { ok: false, detail: `${client.url} no responde (${e.cause?.code ?? e.name}); ${off}` };
  }
}

/** doctor({home, cwd, env}) -> [{name, ok, detail}] */
export async function doctor({ home = os.homedir(), cwd = process.cwd(), env = process.env } = {}) {
  const node = Number(process.versions.node.split('.')[0]);
  const old = oldCopies();
  const dead = deadHooks(home);
  return [
    { name: 'node', ok: node >= MIN_NODE, detail: `v${process.versions.node}${node >= MIN_NODE ? '' : ` (se necesita ${MIN_NODE} o más): actualiza Node`}` },
    { name: 'copias', ok: !old.length, detail: old.length ? `hay otras versiones instaladas: ${old.join(', ')}; bórralas con npm rm -g en ese prefijo` : 'sin copias antiguas' },
    { name: 'hooks', ok: !dead.length, detail: dead.length ? `apuntan a archivos que no existen: ${dead.join(', ')}; quítalos de ~/.claude/settings.json` : 'sin hooks rotos' },
    { name: 'hook', ...promptHookCheck(home) },
    { name: 'mod', ...modCheck(home, env) },
    { name: 'índice', ...(await indexCheck(cwd)) },
    { name: 'tde', ...(await tdeCheck(env)) },
  ];
}
