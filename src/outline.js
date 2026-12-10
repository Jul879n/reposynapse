// outline: símbolos de UN archivo con sus rangos de línea. Parsea solo ese archivo: no necesita índice y siempre está al día.
import fs from 'node:fs';
import path from 'node:path';
import { langForFile } from './detect.js';
import { extractFile } from './extract.js';
import { initParser } from './parser.js';
import { span } from './format.js';

const AUTO_DEPTH_OVER = 150;

/** Símbolos del archivo ordenados por línea, con `level` según el anidamiento de rangos. */
export async function fileSymbols(abs) {
  const lang = langForFile(path.basename(abs));
  if (!lang) throw Object.assign(new Error(`sin outline: lenguaje no soportado (${path.extname(abs) || path.basename(abs)})`), { exitCode: 1 });
  let src;
  try {
    src = fs.readFileSync(abs, 'utf8');
  } catch (e) {
    throw Object.assign(new Error(`no se pudo leer ${abs}: ${e.code ?? e.message}`), { exitCode: 1 });
  }
  await initParser([lang]);
  const [, ...nodes] = extractFile({ rel: path.basename(abs), src, lang }).nodes; // el primero es el nodo archivo
  const symbols = nodes
    .filter((n) => n.end_line !== undefined)
    .map((n) => ({ label: n.label, line: Number(n.source_location.slice(1)), end_line: n.end_line }))
    .sort((a, b) => a.line - b.line || b.end_line - a.end_line);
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

/** outline(abs, {depth, name}) -> {file, lines, total, symbols, text} */
export async function outline(abs, { depth, name = abs } = {}) {
  const { symbols, lines } = await fileSymbols(abs);
  const auto = depth === undefined && symbols.length > AUTO_DEPTH_OVER;
  const max = depth ?? (auto ? 1 : Infinity);
  const shown = symbols.filter((s) => s.level < max);
  const text = [`${name} · ${lines.length} líneas · ${symbols.length} símbolos`, ...shown.map((s) => symbolLine(s))];
  if (auto) text.push(`(${symbols.length} símbolos; --depth 2 para ver métodos)`);
  return { file: name, lines: lines.length, total: symbols.length, symbols: shown, text: text.join('\n') };
}
