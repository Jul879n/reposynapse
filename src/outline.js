// outline: símbolos de UN archivo con sus rangos de línea. Si el índice está al día para ese archivo se leen de ahí
// (milisegundos); si no, se parsea solo ese archivo.
import fs from 'node:fs';
import path from 'node:path';
import { langForFile } from './detect.js';
import { span } from './format.js';

const AUTO_DEPTH_OVER = 150;

/** Símbolos del archivo según el índice, o null si no está o el archivo cambió después del build. */
function indexedSymbols(abs, { db, root }) {
  let rel;
  try {
    if (fs.statSync(abs).mtimeMs > Number(db.meta.built_ms)) return null;
    rel = path.relative(root, fs.realpathSync(abs)).split(path.sep).join('/');
  } catch {
    return null;
  }
  const rows = db.db.prepare('SELECT label, line, end_line FROM nodes WHERE file = ? AND end_line IS NOT NULL AND line IS NOT NULL').all(rel);
  const symbols = rows.filter((r) => !(r.line === 1 && (r.label === path.basename(rel) || rel.endsWith(r.label)))).map((r) => ({ ...r }));
  return symbols.length ? symbols : null;
}

/** Símbolos del archivo ordenados por línea, con `level` según el anidamiento de rangos. */
export async function fileSymbols(abs, index) {
  const lang = langForFile(path.basename(abs));
  if (!lang) throw Object.assign(new Error(`sin outline: lenguaje no soportado (${path.extname(abs) || path.basename(abs)})`), { exitCode: 1 });
  let src;
  try {
    src = fs.readFileSync(abs, 'utf8');
  } catch (e) {
    throw Object.assign(new Error(`no se pudo leer ${abs}: ${e.code ?? e.message}`), { exitCode: 1 });
  }
  let symbols = index ? indexedSymbols(abs, index) : null;
  if (!symbols) {
    const [{ extractFile }, { initParser }] = await Promise.all([import('./extract.js'), import('./parser.js')]);
    await initParser([lang]);
    const [, ...nodes] = extractFile({ rel: path.basename(abs), src, lang }).nodes; // el primero es el nodo archivo
    symbols = nodes
      .filter((n) => n.end_line !== undefined)
      .map((n) => ({ label: n.label, line: Number(n.source_location.slice(1)), end_line: n.end_line }));
  }
  symbols.sort((a, b) => a.line - b.line || b.end_line - a.end_line);
  const open = [];
  for (const s of symbols) {
    while (open.length && !(s.line >= open.at(-1).line && s.end_line <= open.at(-1).end_line)) open.pop();
    s.level = open.length;
    open.push(s);
  }
  const lines = src.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return { symbols, lines };
}

export const symbolLine = (s, indent = s.level) => `${'  '.repeat(indent)}${span({ source_location: `L${s.line}`, end_line: s.end_line })} ${s.label}`;

/** Primera oración del comentario que precede a la línea `line` (1-based), o ''. */
export function docAbove(lines, line) {
  let i = line - 2;
  const comment = /^\s*(\/\/|\/\*\*?|\*|#)/;
  while (i >= 0 && comment.test(lines[i])) i--;
  let doc = '';
  for (let k = i + 1; k < line - 1 && !/\.\s*$/.test(doc); k++) {
    const text = lines[k].replace(/^\s*(\/\/+|\/\*+|\*+\/?|#+)\s?/, '').replace(/\*\/\s*$/, '').trim();
    if (text.startsWith('@')) break;
    if (/\p{L}/u.test(text)) doc += doc ? ` ${text}` : text;
    else if (doc) break;
  }
  return doc.length > 320 ? `${doc.slice(0, 319)}…` : doc;
}

// A los exportados se les agrega marca y documentación: es lo que se pregunta de un archivo, y evita leerlo.
function describe(s, lines) {
  if (!/^\s*export\b/.test(lines[s.line - 1] ?? '')) return symbolLine(s);
  const doc = docAbove(lines, s.line);
  return `${symbolLine(s)} (export)${doc ? ` — ${doc}` : ''}`;
}

/** outline(abs, {depth, name, index}) -> {file, lines, total, symbols, text}; index: {db, root} */
export async function outline(abs, { depth, name = abs, index } = {}) {
  const { symbols, lines } = await fileSymbols(abs, index);
  const auto = depth === undefined && symbols.length > AUTO_DEPTH_OVER;
  const max = depth ?? (auto ? 1 : Infinity);
  const shown = symbols.filter((s) => s.level < max);
  const text = [`${name} · ${lines.length} líneas · ${symbols.length} símbolos`, ...shown.map((s) => describe(s, lines))];
  if (auto) text.push(`(${symbols.length} símbolos; --depth 2 para ver métodos)`);
  return { file: name, lines: lines.length, total: symbols.length, symbols: shown, text: text.join('\n') };
}

/** resolveFile(db, root, name) -> the only indexed path ending in `name`, or the list of candidates (none or several). */
export function resolveFile(db, root, name) {
  const wanted = String(name).split(path.sep).join('/').replace(/^\.\//, '');
  const found = db.db.prepare("SELECT DISTINCT file FROM nodes WHERE file <> '' ORDER BY file").all()
    .map((r) => r.file)
    .filter((f) => (f === wanted || f.endsWith(`/${wanted}`)) && fs.existsSync(path.join(root, f)));
  return found.length === 1 ? found[0] : found;
}

const MAX_SYMBOL_FILE_BYTES = 400_000;

/** Every multi-line symbol of the index with its file lines and doc comment: what search ranks over.
 *  `oneLiners` adds the functions written on a single line (`export const f = (x) => …`). */
export function symbolsOf(db, root, { oneLiners = false } = {}) {
  const rows = db.db.prepare("SELECT label, file, line, end_line FROM nodes WHERE (end_line > line OR (? AND end_line = line AND label LIKE '%()')) AND line IS NOT NULL AND file <> '' ORDER BY file, line").all(oneLiners ? 1 : 0);
  const files = new Map();
  const symbols = [];
  for (const r of rows) {
    if (r.label === path.basename(r.file) || r.file.endsWith(r.label)) continue;
    let lines = files.get(r.file);
    if (lines === undefined) {
      const abs = path.join(root, r.file);
      try { lines = fs.statSync(abs).size > MAX_SYMBOL_FILE_BYTES ? null : fs.readFileSync(abs, 'utf8').split('\n'); } catch { lines = null; }
      files.set(r.file, lines);
    }
    if (lines) symbols.push({ ...r, lines, rawDoc: docAbove(lines, r.line) });
  }
  return symbols;
}
