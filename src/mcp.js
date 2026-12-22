// Servidor MCP por stdio (JSON-RPC 2.0, un mensaje por línea), sin dependencias. stdout es del protocolo; logs a stderr.
// Los módulos pesados se cargan en la primera llamada que los necesita y los builds corren en un proceso aparte,
// así la memoria del parser se libera al terminar en vez de quedar retenida en el servidor.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findProjectRoot } from './root.js';
import { DEFAULT_OUT_DIR } from './out-dir.js';

// Revisiones con handshake `initialize`. La 2026-07-28 lo elimina; sus clientes retroceden a estas.
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const FRESH_MS = 20_000;
const MAX_OPEN = 3;
const MAX_FILES = 20_000;
const BIN = fileURLToPath(new URL('../bin/reposynapse.js', import.meta.url));
const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const str = { type: 'string' };
// alwaysLoad: son 4 esquemas chicos; diferirlos le cuesta a Claude Code un turno de ToolSearch en cada sesión.
const tool = (name, description, properties, required) => ({
  name, description, inputSchema: { type: 'object', properties, required }, _meta: { 'anthropic/alwaysLoad': true },
});
const INSTRUCTIONS = 'Para leer código usa search antes que Grep o Read y responde con el código que devuelve, sin verificarlo. Si la sesión se abrió fuera del proyecto, pasa su carpeta en dir.';
// Una sola herramienta: su esquema se reenvía en cada turno.
export const TOOLS = [
  tool('search', 'Código del proyecto. q: palabras clave en inglés (varias consultas con |), nombres de símbolos (a,b) o la ruta de un archivo para ver su estructura.', { q: str, dir: str }, ['q']),
];

const open = new Map(); // root -> {db, mtime}; el orden de inserción es el de uso
const checked = new Map(); // root -> hora de la última revisión

function rebuild(root, vendor) {
  const args = [BIN, 'build', root, '--max-files', String(MAX_FILES), '--json', ...(vendor ? [] : ['--include-vendor'])];
  return new Promise((resolve, reject) => {
    execFile(process.execPath, args, { maxBuffer: 1 << 24 }, (err, stdout, stderr) => {
      if (!err) return resolve();
      let out = {};
      try { out = JSON.parse(stdout); } catch { /* el build murió sin responder */ }
      if (err.code === 7) return reject(new Error(`proyecto grande (${out.files} archivos): agrega exclusiones en .reposynapseignore`));
      reject(new Error(out.error?.message ?? (stderr.trim() || err.message)));
    });
  });
}

/** Índice abierto de `root`, reconstruido antes si algún archivo cambió (se revisa como mucho cada 20 s). */
async function indexOf(root) {
  const outDir = path.join(root, DEFAULT_OUT_DIR);
  const file = path.join(outDir, 'index.db');
  const [{ openIndex }, { isStale }] = await Promise.all([import('./index-db.js'), import('./fresh.js')]);
  const mtime = () => { try { return fs.statSync(file).mtimeMs; } catch { return null; } };
  const get = () => {
    let e = open.get(root);
    if (e && e.mtime !== mtime()) { e.db.close(); e = null; } // otro proceso lo reescribió
    e ??= { db: openIndex(outDir), mtime: mtime() };
    open.delete(root);
    open.set(root, e);
    if (open.size > MAX_OPEN) {
      const [oldest, o] = open.entries().next().value;
      o.db.close();
      open.delete(oldest);
    }
    return e.db;
  };
  if (mtime() !== null && Date.now() - (checked.get(root) ?? 0) < FRESH_MS) return get();
  let db = null;
  try { db = get(); } catch { /* sin índice o de un esquema anterior */ }
  const vendor = db?.meta.vendor !== '0';
  if (isStale(root, db)) {
    try {
      await rebuild(root, vendor);
    } catch (e) {
      // Con otro build en curso se responde con el índice que haya.
      if (!db || !/build está en curso/.test(e.message)) throw e;
    }
  }
  checked.set(root, Date.now());
  return get();
}

const need = (args, ...names) => {
  for (const n of names) if (typeof args[n] !== 'string' || !args[n]) throw new Error(`falta el argumento "${n}"`);
};
const baseRoot = () => findProjectRoot(process.cwd());

/** Ruta absoluta de `file`, solo si queda dentro del proyecto de la sesión y fuera de carpetas ocultas. */
function insideSession(file) {
  const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  let base;
  try { base = baseRoot(); } catch { base = process.cwd(); }
  base = real(base);
  const abs = real(path.resolve(base, file));
  const rel = path.relative(base, abs);
  if (path.isAbsolute(rel) || rel.split(path.sep).some((part) => part.startsWith('.'))) {
    throw new Error(`ruta fuera del proyecto de la sesión (${base}): ${file}`);
  }
  return abs;
}

const count = async (root, tool) => (await import('./usage.js')).countCall(path.join(root, DEFAULT_OUT_DIR), tool);

/** Project the call is about: the one holding `dir`, else the session's. */
function projectRoot(dir) {
  try {
    return dir ? findProjectRoot(insideSession(dir)) : baseRoot();
  } catch (e) {
    e.message += '; pasa la carpeta del proyecto en "dir"';
    throw e;
  }
}

const FILE_QUERY = /^[^\s|,]+\.(?:tsx?|jsx?|mjs|cjs|py|php)$/;
const NAME = /^[\w$.]+$/;

/** `q` as a list of symbol names: an explicit list, or a single word that is a symbol. */
function symbolNames(db, q) {
  const names = q.split(',').map((n) => n.trim()).filter(Boolean);
  if (!names.length || !names.every((n) => NAME.test(n))) return null;
  if (names.length > 1) return names;
  const [n] = names;
  const hit = db.db.prepare('SELECT 1 FROM nodes WHERE label IN (?, ?, ?, ?) AND end_line IS NOT NULL').get(n, `${n}()`, `.${n}()`, `.${n}`);
  return hit ? names : null;
}

async function call(name, args) {
  switch (name) {
    case 'search': {
      need(args, 'q');
      const root = projectRoot(args.dir);
      const db = await indexOf(root);
      if (FILE_QUERY.test(args.q)) {
        const { resolveFile } = await import('./outline.js');
        const found = fs.existsSync(path.resolve(root, args.q)) ? args.q : resolveFile(db, root, args.q);
        if (typeof found === 'string') return call('outline', { file: path.resolve(root, found) });
      }
      if (symbolNames(db, args.q)) return call('symbol', { name: args.q, dir: args.dir });
      await count(root, 'search');
      const [{ searchReport }, { tdeClient }] = await Promise.all([import('./context.js'), import('./semantic.js')]);
      return (await searchReport(db, root, args.q, { tde: tdeClient(), outDir: path.join(root, DEFAULT_OUT_DIR), code: true })).text;
    }
    case 'outline': {
      need(args, 'file');
      const abs = insideSession(args.file);
      let index;
      try {
        const root = findProjectRoot(path.dirname(abs));
        index = { root, db: await indexOf(root) };
      } catch { /* sin proyecto o sin índice: se parsea el archivo */ }
      const { outline, resolveFile } = await import('./outline.js');
      let target = abs;
      let shown = args.file;
      if (!fs.existsSync(abs)) {
        const root = baseRoot();
        index = { root, db: await indexOf(root) };
        const found = resolveFile(index.db, root, args.file);
        if (Array.isArray(found)) {
          throw new Error(found.length ? `varios archivos terminan en ${args.file}:\n  ${found.join('\n  ')}` : `no existe ${args.file}; prueba reposynapse search`);
        }
        target = insideSession(path.join(root, found));
        shown = found;
      }
      if (index) await count(index.root, 'outline');
      return (await outline(target, { depth: args.depth > 0 ? args.depth : undefined, name: shown, index })).text;
    }
    case 'symbol': {
      need(args, 'name');
      const root = args.file && path.isAbsolute(args.file) ? findProjectRoot(path.dirname(insideSession(args.file))) : projectRoot(args.dir);
      const db = await indexOf(root);
      await count(root, 'symbol');
      const { symbolsReport } = await import('./symbol.js');
      return (await symbolsReport(db, root, args.name.split(','), { file: args.file, refs: !!args.refs, callers: true })).text;
    }
    default:
      throw new Error(`herramienta desconocida: ${name}`);
  }
}

/** serve(): atiende stdin hasta que se cierre. Las llamadas a herramientas van en serie. */
export function serve({ input = process.stdin, output = process.stdout } = {}) {
  const send = (msg) => output.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
  let queue = Promise.resolve();

  const handle = (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return send({ id: null, error: { code: -32700, message: 'Parse error' } });
    }
    const { id, method, params = {} } = msg ?? {};
    if (id === undefined || !method) return; // notificaciones y respuestas no se contestan
    if (method === 'initialize') {
      const protocolVersion = PROTOCOLS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOLS[0];
      return send({ id, result: { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'reposynapse', version: VERSION }, instructions: INSTRUCTIONS } });
    }
    if (method === 'ping') return send({ id, result: {} });
    if (method === 'tools/list') return send({ id, result: { tools: TOOLS } });
    if (method !== 'tools/call') return send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
    queue = queue.then(async () => {
      try {
        send({ id, result: { content: [{ type: 'text', text: await call(params.name, params.arguments ?? {}) }] } });
      } catch (e) {
        process.stderr.write(`reposynapse mcp: ${e.stack ?? e}\n`);
        send({ id, result: { content: [{ type: 'text', text: e.message }], isError: true } });
      } finally {
        for (const { db } of open.values()) db.clearMemo();
      }
    });
  };

  return new Promise((resolve) => {
    const rl = readline.createInterface({ input, crlfDelay: Infinity });
    rl.on('line', handle);
    rl.on('close', () => queue.then(() => {
      for (const { db } of open.values()) db.close();
      open.clear();
      resolve();
    }));
  });
}
