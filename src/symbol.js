// symbol: el código de una función, clase o método, localizado en el índice y leído del disco.
import fs from 'node:fs';
import path from 'node:path';
import { findNodes, scoreNodes, queryTerms, connectionsOf } from './query.js';
import { isFileNodeLabel } from './build.js';
import { formatConnections } from './format.js';
import { fileSymbols, symbolLine } from './outline.js';
import { redact } from './redact.js';

const MAX_BODY = 400;
const HEAD = 60;
const MAX_MATCHES = 8;

const MAX_USAGES = 8;
const MAX_SCANNED = 3000;
const COMMENT = /^\s*(\*|\/\/|\/\*|#)/;

const bare = (label) => String(label).replace(/^\./, '').replace(/\(\)$/, '');
const lineOf = (a) => Number(a.source_location.slice(1));

/** Líneas que nombran al símbolo fuera de su definición, con su código: llamadas, también las de handlers anónimos, y
 *  callbacks por texto que el grafo no ve. Primero las del mismo archivo. */
function usages(db, root, def) {
  const name = bare(def.label);
  if (name.length < 4) return [];
  const word = new RegExp(`(?<![\\w$])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`);
  const out = [];
  const files = db.db.prepare("SELECT DISTINCT file FROM nodes WHERE file <> '' ORDER BY file <> ? LIMIT ?").all(def.file, MAX_SCANNED);
  for (const { file } of files) {
    let src;
    try { src = fs.readFileSync(path.join(root, file), 'utf8'); } catch { continue; }
    if (!src.includes(name)) continue;
    const lines = src.split('\n');
    for (let i = 0; i < lines.length && out.length < MAX_USAGES; i++) {
      const inside = file === def.file && i + 1 >= def.line && i + 1 <= def.end_line;
      if (!inside && !COMMENT.test(lines[i]) && word.test(lines[i])) out.push(`  ${file}:L${i + 1} ${lines[i].trim().slice(0, 100)}`);
    }
    if (out.length >= MAX_USAGES) break;
  }
  return out;
}

/** symbol(db, root, name, {file, refs}) -> {found, matches, file?, line?, end_line?, code?, text} */
export async function symbol(db, root, name, { file, refs = false, callers = false } = {}) {
  const defined = (id) => {
    const a = db.node(id);
    return a.end_line !== undefined && !isFileNodeLabel(String(a.label), String(a.source_file));
  };
  let wanted = file;
  if (wanted && path.isAbsolute(wanted)) wanted = path.relative(root, wanted);
  wanted = wanted?.split(path.sep).join('/').replace(/^\.\//, '');
  const inFile = (id) => {
    const f = db.node(id).source_file;
    return !wanted || f === wanted || f.endsWith(`/${wanted}`);
  };
  let ids = findNodes(db, name).filter((id) => defined(id) && inFile(id));
  // El nombre exacto manda sobre prefijos y subcadenas.
  const target = bare(name);
  for (const same of [(l) => bare(l) === target, (l) => bare(l).toLowerCase() === target.toLowerCase()]) {
    const exact = ids.filter((id) => same(db.node(id).label));
    if (exact.length) { ids = exact; break; }
  }
  const brief = (id) => {
    const a = db.node(id);
    return { label: a.label, file: a.source_file, line: lineOf(a), end_line: a.end_line };
  };
  const where = (m) => `${m.file}:L${m.line} ${m.label}`;
  if (!ids.length) {
    const near = scoreNodes(db, queryTerms(name)).ranked.map((r) => r[1]).filter(defined).slice(0, 3).map(brief);
    const hint = near.length ? `\nparecidos:\n${near.map((m) => `  ${where(m)}`).join('\n')}` : '';
    return { found: false, matches: near, text: `sin símbolo '${name}'${wanted ? ` en ${wanted}` : ''}${hint}` };
  }
  if (ids.length > 1) {
    const matches = ids.map(brief);
    const more = matches.length > MAX_MATCHES ? `\n…+${matches.length - MAX_MATCHES}` : '';
    return { found: true, matches, text: `${matches.length} coincidencias (precisa con --file):\n${matches.slice(0, MAX_MATCHES).map(where).join('\n')}${more}` };
  }

  const m = brief(ids[0]);
  const abs = path.join(root, m.file);
  let stat;
  try {
    stat = fs.statSync(abs);
  } catch {
    return { found: false, matches: [m], text: `${m.file} ya no existe; ejecuta "reposynapse build"` };
  }
  let parsed = null;
  if (stat.mtimeMs > Number(db.meta.built_ms)) {
    // El archivo cambió desde el build: el rango guardado puede estar corrido.
    parsed = await fileSymbols(abs);
    const now = parsed.symbols.filter((s) => s.label === m.label).sort((a, b) => Math.abs(a.line - m.line) - Math.abs(b.line - m.line))[0];
    if (!now) return { found: false, matches: [m], text: `'${m.label}' ya no está en ${m.file}; ejecuta "reposynapse build"` };
    m.line = now.line;
    m.end_line = now.end_line;
  }
  const lines = parsed?.lines ?? fs.readFileSync(abs, 'utf8').split('\n');
  const size = m.end_line - m.line + 1;
  const code = lines.slice(m.line - 1, size > MAX_BODY ? m.line - 1 + HEAD : m.end_line).join('\n');
  const text = [`${m.file}:L${m.line}-${m.end_line}`, code];
  if (size > MAX_BODY) {
    parsed ??= await fileSymbols(abs);
    const children = parsed.symbols.filter((s) => s.line > m.line && s.end_line <= m.end_line);
    const base = Math.min(...children.map((s) => s.level));
    text.push('…', ...children.map((s) => symbolLine(s, s.level - base)), `(cuerpo de ${size} líneas; usa Read offset=${m.line} limit=${size})`);
  }
  if (refs || callers) {
    // `usos` ahorra el viaje siguiente de "¿quién lo usa / dónde se registra?".
    const found = usages(db, root, m);
    if (refs) {
      // Con `usos` a la vista, las conexiones entrantes serían repetirlos con menos detalle.
      const conns = connectionsOf(db, ids[0]).filter((c) => c.relation !== 'contains' && !(found.length && c.direction === 'in'));
      if (conns.length) text.push('---', ...formatConnections(conns.map((c) => ({ ...c, node: { ...db.node(c.id), label: c.label } }))));
    }
    if (found.length) text.push('usos:', ...found);
  }
  const result = { found: true, matches: [m], file: m.file, line: m.line, end_line: m.end_line, code, text: text.join('\n') };
  return { ...result, code: redact(result.code), text: redact(result.text) };
}
