// context: el código relevante para una pregunta en lenguaje natural, listo para adjuntarlo al prompt (hook
// UserPromptSubmit de Claude Code). Con eso el modelo responde en un turno, sin viajes de búsqueda y lectura.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { outline, symbolsOf, docAbove, resolveFile } from './outline.js';
import { semanticRank } from './semantic.js';
import { symbol } from './symbol.js';
import { redact } from './redact.js';
import { bm25Rank, tokens } from './bm25.js';

// Sobre ~10 000 caracteres Claude Code guarda la salida del hook en un archivo y el modelo gasta un turno en leerlo.
const MAX_CHARS = 9500;
const MAX_PROMPT = 2000; // un prompt más largo ya trae su propio material
const MAX_BODY_LINES = 40; // candidatos secundarios: basta el comienzo, el resto se pide con symbol
const MAX_FULL_LINES = 280; // el mejor candidato, y los que la pregunta casi nombra, se entregan enteros si caben
// Un lenguaje nombrado en la pregunta no es un término a buscar: es dónde buscar.
const LANGS = { javascript: /\.(jsx?|mjs|cjs|tsx?)$/, typescript: /\.tsx?$/, js: /\.(jsx?|mjs|cjs)$/, php: /\.php$/, python: /\.py$/ };
const CODE_EXT = /[\w./-]+\.(?:tsx?|jsx?|mjs|cjs|py|php)\b/g;

const STOP = new Set(('que como donde cual cuales para por con sin los las una uno del este esta estos hace hacen cada desde sobre ' +
  'segun son esta estan tiene proyecto codigo funcion funciones archivo respuesta breve linea explica dime muestra principales ' +
  'the and for with from what where how does this that which file function code line brief answer show explain').split(' '));
// Los nombres de código suelen estar en inglés aunque la pregunta venga en español.
const VOCABULARY = `actualizar update|agregar add|agrega add|aplicar apply|archivo file|arista edge|ayuda help|bloque block|borrar delete,remove|buscar search,find|busqueda search,find|cache cache|calcular compute,calc|calcula compute,calc|camino path|cargar load|carpeta dir,folder|carrito cart|categoria category|cliente client,customer|clave key|comprobar check|configuracion config,setting|construir build|consulta query|contar count|correo mail,email|crear create|dato data|defecto default|descargar download|detectar detect|dibujar draw,render|enviar send|escribir write|evitar skip,allow|excluir exclude,ignore,skip|extraccion extract|extraer extract|filtro filter|grado degree|grafo graph|guardar save,write|idioma locale,lang|ignorar ignore|imagen image|indice index|iniciar init,start|leer read,load|limite max,limit|limita max,limit|linea line|lista list|maximo max|mostrar show,render|nodo node|nombre name|opcion option|orden order,sort|ordenar sort|pagina page|pago payment|pausar pause|pausa pause|pedido order|permiso permission,allow|precio price|probar test|producto product|puntuar score|raiz root|registrar register|registra register|resolver resolve|ruta path,route|salida output|servidor server|sesion session|tarea task,job|tema theme|tercero vendor,third|umbral threshold|usuario user|validar valid,check|valor value|version version|vigente valid,load`;
const SYNONYMS = Object.fromEntries(VOCABULARY.split('|').map((e) => {
  const [es, en] = e.split(' ');
  return [es, en.split(',')];
}));


for (const [w, alts] of [['reply', ['response']], ['answer', ['response']], ['throw', ['raise', 'error']], ['exception', ['error', 'raise']], ['fail', ['error']], ['size', ['length', 'len']], ['sized', ['size', 'maxsize']], ['attach', ['add', 'file']], ['retry', ['retry', 'again']], ['give', ['raise', 'stop']], ['remove', ['delete', 'strip']], ['password', ['auth']], ['forward', ['redirect', 'proxy']], ['follow', ['redirect', 'resolve']], ['read', ['load', 'get']], ['save', ['write', 'store']], ['check', ['verify', 'valid']], ['stop', ['abort', 'cancel']], ['wait', ['delay', 'timeout']], ['send', ['request', 'dispatch']], ['parse', ['decode', 'read']], ['build', ['create', 'prepare']], ['choose', ['select', 'pick']], ['combine', ['merge', 'join']], ['limit', ['max']], ['setting', ['config', 'option']]]) if (!Object.hasOwn(SYNONYMS, w)) SYNONYMS[w] = alts;
// Extra filler for the whole-word ranking; `STOP` alone is tuned for substring matching.
const WORD_STOP = new Set([...STOP, 'when', 'are', 'can', 'its']);
// Own keys only: "constructor" or "toString" are ordinary words in a query.
const synonymsOf = (w) => [w, w.replace(/s$/, ''), w.replace(/es$/, '')].filter((k) => Object.hasOwn(SYNONYMS, k)).map((k) => SYNONYMS[k])[0] ?? [];

const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const stem = (w) => (w.length > 5 ? w.slice(0, 5) : w.replace(/s$/, ''));

function termsOf(prompt) {
  const words = plain(prompt).match(/[a-z][a-z0-9]{2,}/g) ?? [];
  const groups = new Map();
  for (const w of words) {
    if (STOP.has(w) || Object.hasOwn(LANGS, w)) continue;
    const alts = [stem(w), ...synonymsOf(w)];
    groups.set(alts[0], [...new Set(alts)]);
  }
  return [...groups.values()];
}

/** The words of a prompt as typed (camelCase kept), without filler, each followed by its synonyms. */
function wordGroups(prompt) {
  const words = prompt.normalize('NFD').replace(/\p{M}/gu, '').match(/[A-Za-z][A-Za-z0-9]+/g) ?? [];
  return words.flatMap((w) => {
    const low = w.toLowerCase();
    return WORD_STOP.has(low) || Object.hasOwn(LANGS, low) ? [] : [[w, ...synonymsOf(low)]];
  });
}

/** Identificadores escritos tal cual en la pregunta (snake_case, camelCase o `nombre()`) que existen en el índice. */
function namedSymbols(db, prompt) {
  const words = prompt.match(/[A-Za-z_$][\w$]{3,}(?:\(\))?/g) ?? [];
  const codeLike = words.filter((w) => w.endsWith('()') || /_[a-z0-9]|[a-z][A-Z]/.test(w)).map((w) => w.replace(/\(\)$/, ''));
  const stmt = db.db.prepare('SELECT 1 FROM nodes WHERE label IN (?, ?, ?, ?) AND end_line IS NOT NULL LIMIT 1');
  return [...new Set(codeLike)].filter((n) => stmt.get(n, `${n}()`, `.${n}()`, `.${n}`)).slice(0, 4);
}

const isTestFile = (file, prompt) => /(^|\/)(tests?|__tests__|spec|fixtures)\//.test(file) && !/\btest|prueba/i.test(prompt);

const ASKS_DOCS = /\b(readme|markdown|docs?|documentaci[oó]n|changelog|gu[ií]a)\b/i;

/** Símbolos ordenados por cuánto de la pregunta aparece en su nombre, comentario, ruta y cuerpo. */
function rank(symbols, terms, lang, prompt, weights) {
  const docs = symbols.map((r) => ({ ...r, name: plain(r.label), doc: plain(r.rawDoc), path: plain(r.file), body: plain(r.lines.slice(r.line - 1, r.end_line).join('\n')) }));
  const has = (text, alts) => alts.some((a) => text.includes(a));
  const idf = terms.map((alts) => Math.log(1 + docs.length / (1 + docs.filter((d) => has(d.body, alts) || has(d.name, alts)).length)));
  for (const d of docs) {
    let score = 0;
    let hits = 0;
    terms.forEach((alts, i) => {
      const w = (has(d.name, alts) ? 7 : 0) + (has(d.doc, alts) ? 3 : 0) + (has(d.path, alts) ? 1.5 : 0) + (has(d.body, alts) ? 1 : 0);
      if (w) hits++;
      score += w * idf[i];
    });
    // Cubrir más términos pesa más que repetir uno; los símbolos enormes aciertan por tamaño.
    d.score = (score * (hits / terms.length) * (lang?.test(d.file) ? 3 : 1)) / (1 + Math.log1p((d.end_line - d.line) / 200) / 2);
    if (isTestFile(d.path, prompt)) d.score /= 4;
    d.score *= weights?.get(d.file) ?? 1; // files that proved useful before
    d.hits = hits;
    d.nameHits = terms.filter((alts) => has(d.name, alts)).length;
  }
  // Docs explain, code answers: they only take part when the question is about them.
  const askedForDocs = ASKS_DOCS.test(prompt);
  const isDoc = (d) => d.path.endsWith('.md');
  const eligible = docs.filter((d) => askedForDocs || !isDoc(d));
  const found = eligible.filter((d) => d.hits >= Math.min(2, terms.length)).sort((a, b) => (askedForDocs ? isDoc(b) - isDoc(a) : 0) || b.score - a.score);
  return { found, idf, docs: eligible };
}

// Reciprocal rank fusion: each list votes 1/(k + position), so agreeing on a symbol beats topping a single list.
const RRF_K = 10;
// How far the closest symbol must stand out from the tenth to count as a match on meaning alone.
const SEMANTIC_MARGIN = 0.06;

function fuse(lists, prompt) {
  const votes = new Map();
  for (const list of lists) list.slice(0, 40).forEach((d, i) => votes.set(d, (votes.get(d) ?? 0) + 1 / (RRF_K + i)));
  const askedForDocs = ASKS_DOCS.test(prompt);
  return [...votes].sort((a, b) => (askedForDocs ? b[0].path.endsWith('.md') - a[0].path.endsWith('.md') : 0) || b[1] - a[1]).map(([d]) => d);
}

const standsOut = (semantic) => semantic.length > 1 && semantic[0].sim - semantic[Math.min(9, semantic.length - 1)].sim >= SEMANTIC_MARGIN;

/** The three rankings of a prompt, fused: substring keywords, whole words (BM25) and, with a tde client, meaning. */
function ranking(db, root, prompt, terms, semantic, { weights, oneLiners } = {}) {
  const { found, idf, docs } = rank(symbolsOf(db, root, { oneLiners }), terms, langIn(prompt), prompt, weights);
  const key = (d) => `${d.file}:${d.line}:${d.label}`;
  const byKey = new Map(docs.map((d) => [key(d), d]));
  const meaning = semantic.map((s) => byKey.get(key(s))).filter(Boolean)
    .sort((a, b) => isTestFile(a.path, prompt) - isTestFile(b.path, prompt));
  const keyword = terms.length >= 2 ? found : [];
  return { keyword: found, fused: fuse([keyword, bm25Rank(docs, wordGroups(prompt).flat()), meaning], prompt), idf, docs };
}

/** Keyword ranking, fused with meaning when a tde client is available. */
async function search(db, root, prompt, { tde, outDir, weights, session, oneLiners } = {}) {
  const terms = termsOf(prompt);
  const semantic = tde ? await semanticRank(outDir, tde, prompt, 40, { session }) : [];
  if (!terms.length && !semantic.length) return { found: [], clear: false, terms, idf: [] };
  const { keyword, fused, idf } = ranking(db, root, prompt, terms, semantic, { weights, oneLiners });
  const clear = (terms.length >= 2 && isClear(keyword, terms)) || standsOut(semantic);
  return { found: fused, clear, terms, idf };
}

/** Líneas de los mejores candidatos donde coinciden dos o más términos: las llamadas que hacen el trabajo, aunque estén
 *  en funciones que no entraron enteras (handlers anónimos incluidos). */
function keyLines(found, terms, idf, lang, taken) {
  // Un término que está en casi todas las rutas (el nombre del proyecto) no distingue líneas.
  const common = terms.map((alts) => found.filter((d) => alts.some((a) => d.path.includes(a))).length > found.length / 2);
  const files = new Map(found.filter((d) => !lang || lang.test(d.file)).slice(0, 40).map((d) => [d.file, d.lines]));
  const hits = [];
  for (const [file, lines] of files) {
    lines.forEach((raw, i) => {
      if (raw.length > 300 || /^\s*(\*|\/\/|\/\*|#|import )/.test(raw)) return;
      if (taken.some((t) => t.file === file && i + 1 >= t.line && i + 1 <= t.shownTo)) return;
      const text = plain(raw);
      let n = 0;
      let score = 0;
      terms.forEach((alts, k) => {
        if (!common[k] && alts.some((a) => text.includes(a))) { n++; score += idf[k]; }
      });
      // Una llamada pesa más que un texto para el usuario: es la que muestra cómo funciona.
      if (/\b[a-z_]\w*\(\s*['"][\w-]+['"]\s*,\s*\{/i.test(raw)) score *= 1.5;
      if (n >= 2) hits.push({ score, file, text: `  ${file}:L${i + 1} ${raw.trim().slice(0, 110)}` });
    });
  }
  const perFile = new Map();
  return hits
    .sort((a, b) => b.score - a.score)
    .filter((h) => perFile.set(h.file, (perFile.get(h.file) ?? 0) + 1).get(h.file) <= 8)
    .slice(0, 20)
    .map((h) => h.text);
}

/** El mismo código en menos caracteres: sin sangría, líneas vacías ni comentarios, y con los textos largos (con espacios: no los identificadores) abreviados.
 *  Conserva nombres, claves, números y estructura, que es lo que se pregunta de una función de datos. */
const compact = (lines) => lines
  .map((l) => l.trim())
  .filter((l) => l && !/^(\/\/|\/\*|\*|#)/.test(l))
  .map((l) => l.replace(/\b__\(\s*('(?:\\.|[^'\\])*')\s*,\s*'[\w-]+'\s*\)/g, '$1').replace(/\s+=>\s+/g, ' => ').replace(/(['"])((?:\\.|(?!\1)[^\\\n]){20,})\1/g, (all, q, s) => (s.includes(' ') ? `${q}${s.slice(0, 10)}…${q}` : all)));

const bodyOf = (d, max, room) => {
  const n = d.end_line - d.line + 1;
  const shown = d.lines.slice(d.line - 1, d.line - 1 + Math.min(n, max));
  if (n > max) shown.push(`… (sigue hasta L${d.end_line})`);
  const head = `${d.file}:L${d.line}-${d.end_line}`;
  const text = `${head}\n${shown.join('\n')}`;
  if (text.length <= room) return text;
  const small = `${head} (compactado)\n${compact(shown).join('\n')}`;
  return small.length <= room ? small : `${small.slice(0, room - 40)}\n… (sigue hasta L${d.end_line})`;
};

const wordsOf = (d) => plain(`${d.label} ${path.basename(d.file).replace(/\.\w+$/, '')}`.replace(/([a-z0-9])([A-Z])/g, '$1 $2'))
  .split(/[^a-z0-9]+/).filter(Boolean);

/** Hay coincidencia clara si alguno de los mejores candidatos lleva en su nombre (o el de su archivo) dos términos
 *  distintos de la pregunta, como palabras. Coincidencias sueltas en el cuerpo aparecen con cualquier mensaje. */
function isClear(found, terms) {
  const words = found.map(wordsOf);
  const names = (alts, w) => alts.some((a) => a.length > 2 && w.some((x) => x.startsWith(a)));
  // En un proyecto grande, un término que está en muchos nombres (el del proyecto) no dice nada.
  const useful = terms.filter((alts) => words.length < 20 || words.filter((w) => names(alts, w)).length < words.length * 0.3);
  return words.slice(0, 8).some((w) => useful.filter((alts) => names(alts, w)).length >= 2);
}

const langIn = (prompt) => LANGS[plain(prompt).match(/\b(javascript|typescript|js|php|python)\b/)?.[1]];

/** locate(db, root, prompt) -> ranked [{file, label}] that `context` would draw from, ignoring the clarity gate. */
export async function locate(db, root, prompt, options) {
  const files = (prompt.match(CODE_EXT) ?? []).map((file) => ({ file }));
  const stmt = db.db.prepare('SELECT label, file FROM nodes WHERE label IN (?, ?, ?, ?) AND end_line IS NOT NULL');
  const named = namedSymbols(db, prompt).flatMap((n) => stmt.all(n, `${n}()`, `.${n}()`, `.${n}`));
  if (files.length || named.length) return [...files, ...named];
  return (await search(db, root, prompt, options)).found;
}

const MAX_REPORTED = 12;
const MAX_REPORTED_SEVERAL = 15;
const MAX_QUERIES = 4;
const MAX_BODIES = 7;
const MAX_HIT_LINES = 32;
const MAX_CODE_CHARS = 4000;
// Unasked code (the prompt hook) needs a hit sharing this many words of the message, and this share of them.
const STRICT_WORDS = 4;
const STRICT_SHARE = 0.4;
const NO_MATCHES = 'sin coincidencias; usa palabras clave en inglés como aparecerían en el código, o el nombre exacto con symbol';

/** Named symbols as ranking entries, including the one-line ones that `symbolsOf` leaves out. */
function namedEntries(db, root, prompt) {
  const stmt = db.db.prepare('SELECT label, file, line, end_line FROM nodes WHERE label IN (?, ?, ?, ?) AND end_line IS NOT NULL');
  return namedSymbols(db, prompt).flatMap((n) => stmt.all(n, `${n}()`, `.${n}()`, `.${n}`)).flatMap((r) => {
    try {
      const lines = fs.readFileSync(path.join(root, r.file), 'utf8').split('\n');
      return [{ ...r, lines, rawDoc: docAbove(lines, r.line), named: true }];
    } catch {
      return [];
    }
  });
}

/** The ranked symbols of one query: the named ones first, then those sharing enough words with it. */
async function candidates(db, root, query, { tde, outDir }) {
  const groups = new Map(wordGroups(query).map(([w, ...alts]) => [w.toLowerCase(), [w, ...alts].flatMap(tokens)]));
  const needed = Math.min(2, groups.size);
  const relevant = (d) => {
    const have = new Set(tokens(`${d.label} ${d.file} ${d.rawDoc} ${d.lines.slice(d.line - 1, d.end_line).join('\n')}`));
    const name = tokens(d.label);
    // A symbol whose whole name is a query word is relevant on its own (`redact` for "redact secrets").
    if (name.length === 1 && [...groups.values()].some((alts) => alts.includes(name[0]))) return true;
    return [...groups.values()].filter((alts) => alts.some((t) => have.has(t))).length >= needed;
  };
  const hits = [...namedEntries(db, root, query), ...(await search(db, root, query, { tde, outDir, oneLiners: true })).found].filter((d) => d.named || relevant(d));
  /** Whether some top hit is clearly about the message, not just sharing a word or two with it. */
  const strong = hits.slice(0, 5).some((d) => {
    if (d.named) return true;
    const have = new Set(tokens(`${d.label} ${d.file} ${d.rawDoc} ${d.lines.slice(d.line - 1, d.end_line).join('\n')}`));
    const covered = [...groups.values()].filter((alts) => alts.some((t) => have.has(t))).length;
    return covered >= STRICT_WORDS && covered >= STRICT_SHARE * groups.size;
  });
  return { hits, strong };
}

/** Takes turns between the lists, so the best hits of every query make it in. */
function interleave(lists, max) {
  const seen = new Set();
  const picked = [];
  for (let i = 0; picked.length < max && lists.some((l) => i < l.length); i++) {
    for (const d of lists.map((l) => l[i]).filter(Boolean)) {
      const key = `${d.file}:${d.line}:${d.label}`;
      if (!seen.has(key) && picked.length < max) picked.push(d);
      seen.add(key);
    }
  }
  return picked;
}

/** The source of the best hits that fit, so the answer does not need a second call. */
function bodies(picked) {
  const shown = [];
  const out = [];
  let size = 0;
  for (const d of picked) {
    if (shown.length === MAX_BODIES) break;
    // A hit holding or inside one already shown adds nothing.
    if (shown.some((s) => s.file === d.file && s.line <= d.end_line && d.line <= s.end_line)) continue;
    // A long docstring would take the room of the code itself: only its first line stays.
    const source = d.lines.slice(d.line - 1, d.end_line).join('\n')
      .replace(/("""|''')\s*([^\n]*?)[ \t]*\n[\s\S]*?\1/g, '$1$2 …$1');
    const rows = source.split('\n');
    const more = rows.length > MAX_HIT_LINES ? `\n… (${rows.length - MAX_HIT_LINES} líneas más)` : '';
    const block = redact(`== ${d.file}:L${d.line}-${d.end_line}\n${rows.slice(0, MAX_HIT_LINES).join('\n')}${more}`);
    if (size + block.length > MAX_CODE_CHARS) continue;
    shown.push(d);
    out.push(block);
    size += block.length;
  }
  return out;
}

/** searchReport(db, root, prompt, {tde, outDir, budget, code}) -> {found, matches: [{file, line, end_line, label}], text}
 *  `prompt` may hold several queries separated by `|`. */
export async function searchReport(db, root, prompt, { tde, outDir, budget, code = false, strict = false } = {}) {
  const queries = prompt.split('|').map((q) => q.trim()).filter(Boolean).slice(0, MAX_QUERIES);
  const several = queries.length > 1;
  const lists = [];
  // In series: each search may refresh the same vector table.
  for (const q of queries) lists.push(await candidates(db, root, q, { tde, outDir }));
  if (strict && !lists.some((l) => l.strong)) return { found: false, matches: [], text: '' };
  const picked = interleave(lists.map((l) => l.hits), several ? MAX_REPORTED_SEVERAL : MAX_REPORTED);
  budget ??= several ? 900 : 450;
  const head = `q: ${prompt}`;
  const byFile = new Map(); // file -> rows, in order of first appearance
  let size = head.length;
  const matches = [];
  for (const d of picked) {
    const about = (d.rawDoc || d.lines[d.line - 1].trim()).slice(0, 70);
    const row = redact(`  L${d.line}-${d.end_line} ${d.label} — ${about}`);
    const cost = row.length + 1 + (byFile.has(d.file) ? 0 : d.file.length + 1);
    if (size + cost > budget * 4) break;
    if (!byFile.has(d.file)) byFile.set(d.file, []);
    byFile.get(d.file).push(row);
    size += cost;
    matches.push({ file: d.file, line: d.line, end_line: d.end_line, label: d.label });
  }
  const out = [head, ...[...byFile].flatMap(([file, rows]) => [file, ...rows])];
  if (code) out.push(...bodies(picked.slice(0, matches.length)));
  return { found: matches.length > 0, matches, text: matches.length ? out.join('\n') : `${redact(head)}\n${NO_MATCHES}` };
}

/** context(db, root, prompt, {seen}) -> texto con el código relevante, o '' si no hay nada claro que adjuntar.
 *  `seen` (Set) recuerda lo ya entregado en la conversación: se menciona en una línea en vez de repetirlo. */
export async function context(db, root, prompt, { seen, tde, outDir, rerank, weights, session, namedOnly = false } = {}) {
  if (!prompt || prompt.length > MAX_PROMPT) return '';
  const parts = [];
  let size = 0;
  const add = (block, { force = false } = {}) => {
    const hash = crypto.createHash('sha1').update(block).digest('base64');
    const text = seen?.has(hash) ? `(ya adjuntado antes en esta conversación: ${block.split('\n')[0]})` : block;
    if (!force && size + text.length > MAX_CHARS) return false;
    seen?.add(hash);
    parts.push(text);
    size += text.length + 2;
    return true;
  };

  for (const file of new Set(prompt.match(CODE_EXT) ?? [])) {
    let name = file;
    if (!fs.existsSync(path.resolve(root, name))) {
      const found = resolveFile(db, root, name);
      if (Array.isArray(found)) continue; // unknown or ambiguous name
      name = found;
    }
    const abs = path.resolve(root, name);
    if (abs.startsWith(root + path.sep)) add((await outline(abs, { name, index: { db, root } })).text);
  }
  const named = namedSymbols(db, prompt);
  for (const name of named) add((await symbol(db, root, name, { callers: true })).text, { force: !size });
  // Pregunta sobre un concepto: sin archivo ni símbolo nombrado se busca en el código.
  if (!parts.length && !namedOnly) {
    const lang = langIn(prompt);
    let { found, clear, terms, idf } = await search(db, root, prompt, { tde, outDir, weights, session });
    let reranked = false;
    if (!clear && rerank && found.length) {
      const top = found.slice(0, 8);
      const chosen = top[await rerank(prompt, top.map((d) => ({ label: d.label, file: d.file, signature: d.lines[d.line - 1] ?? '' })))];
      if (chosen) {
        found = [chosen, ...found.filter((d) => d !== chosen)];
        clear = reranked = true;
      }
    }
    if (!clear) return '';
    const taken = [];
    const rest = [];
    // El candidato cuyo nombre más repite la pregunta va primero: es el que recibe el espacio completo.
    const lead = !reranked && found.slice(0, 8).filter((d) => d.nameHits >= 2).sort((a, b) => b.nameHits - a.nameHits || b.score - a.score)[0];
    for (const d of lead ? [lead, ...found.filter((x) => x !== lead)] : found) {
      const max = !taken.length || d.nameHits >= 2 ? MAX_FULL_LINES : MAX_BODY_LINES;
      if (taken.some((t) => t.file === d.file && d.line >= t.line && d.end_line <= t.end_line)) continue;
      const room = taken.length ? MAX_CHARS - size : MAX_CHARS - 900; // 900: las líneas relacionadas
      if (taken.length < 5 && room > 300 && add(bodyOf(d, max, taken.length ? Infinity : room), { force: !taken.length })) taken.push({ ...d, shownTo: Math.min(d.end_line, d.line + max - 1) });
      else if (rest.length < 12) rest.push(`  ${d.file}:L${d.line}-${d.end_line} ${d.label}`);
    }
    const lines = keyLines(found, terms, idf, lang, taken);
    if (lines.length) add(`líneas relacionadas:\n${lines.join('\n')}`, { force: true });
    if (rest.length) add(`otros candidatos:\n${rest.join('\n')}`);
  }
  const text = redact(parts.join('\n\n'));
  return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS - 12)}\n… (cortado)` : text;
}
