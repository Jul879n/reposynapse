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
const int = { type: 'integer' };
// alwaysLoad: son 4 esquemas chicos; diferirlos le cuesta a Claude Code un turno de ToolSearch en cada sesión.
const tool = (name, description, properties, required) => ({
  name, description, inputSchema: { type: 'object', properties, required }, _meta: { 'anthropic/alwaysLoad': true },
});
const MCP_BUDGET = 450;
const INSTRUCTIONS = 'Para leer código TS/JS/Python/PHP usa estas herramientas antes que Grep o Read: symbol si ya sabes el nombre (pide todos los que necesites en una sola llamada: name="a,b,c"; la respuesta ya trae las líneas donde se usa o registra), search si no, outline para ver un archivo (marca los exportados y qué hace cada uno). Su salida ya trae el código y las líneas: no lo verifiques con Grep ni vuelvas a leerlo.';
// Descripciones cortas: cada esquema cuesta tokens en cada turno.
export const TOOLS = [
  tool('search', 'Busca código por nombre o concepto; devuelve símbolos por archivo con líneas y relaciones.', { q: str, budget: int }, ['q']),
  tool('outline', 'Símbolos de un archivo con rangos de línea, sin leerlo entero.', { file: str, depth: int }, ['file']),
  tool('symbol', 'Código de funciones, clases o métodos (name admite varios separados por coma); incluye las líneas donde se usan; refs agrega sus conexiones.', { name: str, file: str, refs: { type: 'boolean' } }, ['name']),
  tool('path', 'Camino más corto entre dos símbolos.', { from: str, to: str }, ['from', 'to']),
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
  const [{ openIndex, filesSig }, { collectFiles }, { MANIFEST_EXTRA_LANG }] = await Promise.all([
    import('./index-db.js'), import('./detect.js'), import('./manifest.js'),
  ]);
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
  const sig = () => filesSig(collectFiles(root, { extraLang: { '.json': 'json', ...MANIFEST_EXTRA_LANG }, vendor, maxBytes: 1_000_000 }));
  if (!db || db.meta.files_sig !== sig()) {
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

async function call(name, args) {
  switch (name) {
    case 'search': {
      need(args, 'q');
      const root = baseRoot();
      const db = await indexOf(root);
      const [{ query }, { bestMatches }, { tdeClient }] = await Promise.all([import('./query.js'), import('./context.js'), import('./semantic.js')]);
      const best = await bestMatches(db, root, args.q, { tde: tdeClient(), outDir: path.join(root, DEFAULT_OUT_DIR) });
      // En MCP cada resultado queda en el contexto el resto de la sesión: presupuesto menor que en la CLI.
      const { text } = query(db, args.q, { budget: args.budget > 0 ? args.budget : MCP_BUDGET });
      return best ? `${best}\n\n${text}` : text;
    }
    case 'path': {
      need(args, 'from', 'to');
      const db = await indexOf(baseRoot());
      const { findPath } = await import('./query.js');
      return findPath(db, args.from, args.to).text;
    }
    case 'outline': {
      need(args, 'file');
      const abs = insideSession(args.file);
      let index;
      try {
        const root = findProjectRoot(path.dirname(abs));
        index = { root, db: await indexOf(root) };
      } catch { /* sin proyecto o sin índice: se parsea el archivo */ }
      const { outline } = await import('./outline.js');
      return (await outline(abs, { depth: args.depth > 0 ? args.depth : undefined, name: args.file, index })).text;
    }
    case 'symbol': {
      need(args, 'name');
      const root = args.file && path.isAbsolute(args.file) ? findProjectRoot(path.dirname(insideSession(args.file))) : baseRoot();
      const db = await indexOf(root);
      const { symbol } = await import('./symbol.js');
      const parts = [];
      for (const name of args.name.split(',').map((n) => n.trim()).filter(Boolean).slice(0, 8)) {
        parts.push((await symbol(db, root, name, { file: args.file, refs: !!args.refs, callers: true })).text);
      }
      return parts.join('\n\n');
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
