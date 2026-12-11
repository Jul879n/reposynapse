// context: el código relevante para una pregunta en lenguaje natural, listo para adjuntarlo al prompt (hook
// UserPromptSubmit de Claude Code). Con eso el modelo responde en un turno, sin viajes de búsqueda y lectura.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { outline, docAbove } from './outline.js';
import { symbol } from './symbol.js';
import { redact } from './redact.js';

// Sobre ~10 000 caracteres Claude Code guarda la salida del hook en un archivo y el modelo gasta un turno en leerlo.
const MAX_CHARS = 9500;
const MAX_PROMPT = 2000; // un prompt más largo ya trae su propio material
const MAX_BODY_LINES = 40; // candidatos secundarios: basta el comienzo, el resto se pide con symbol
const MAX_FULL_LINES = 280; // el mejor candidato, y los que la pregunta casi nombra, se entregan enteros si caben
// Un lenguaje nombrado en la pregunta no es un término a buscar: es dónde buscar.
const LANGS = { javascript: /\.(jsx?|mjs|cjs|tsx?)$/, typescript: /\.tsx?$/, js: /\.(jsx?|mjs|cjs)$/, php: /\.php$/, python: /\.py$/ };
const MAX_FILE_BYTES = 400_000;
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

const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const stem = (w) => (w.length > 5 ? w.slice(0, 5) : w.replace(/s$/, ''));

function termsOf(prompt) {
  const words = plain(prompt).match(/[a-z][a-z0-9]{2,}/g) ?? [];
  const groups = new Map();
  for (const w of words) {
    if (STOP.has(w) || Object.hasOwn(LANGS, w)) continue;
    const alts = [stem(w), ...(SYNONYMS[w] ?? SYNONYMS[w.replace(/s$/, '')] ?? SYNONYMS[w.replace(/es$/, '')] ?? [])];
    groups.set(alts[0], [...new Set(alts)]);
  }
  return [...groups.values()];
}

/** Identificadores escritos tal cual en la pregunta (snake_case, camelCase o `nombre()`) que existen en el índice. */
function namedSymbols(db, prompt) {
  const words = prompt.match(/[A-Za-z_$][\w$]{3,}(?:\(\))?/g) ?? [];
  const codeLike = words.filter((w) => w.endsWith('()') || /_[a-z0-9]|[a-z][A-Z]/.test(w)).map((w) => w.replace(/\(\)$/, ''));
  const stmt = db.db.prepare('SELECT 1 FROM nodes WHERE label IN (?, ?, ?, ?) AND end_line IS NOT NULL LIMIT 1');
  return [...new Set(codeLike)].filter((n) => stmt.get(n, `${n}()`, `.${n}()`, `.${n}`)).slice(0, 4);
}

/** Símbolos ordenados por cuánto de la pregunta aparece en su nombre, comentario, ruta y cuerpo. */
function rank(db, root, terms, lang, prompt) {
  const rows = db.db.prepare("SELECT label, file, line, end_line FROM nodes WHERE end_line > line AND line IS NOT NULL AND file <> '' ORDER BY file, line").all();
  const files = new Map();
  const docs = [];
  for (const r of rows) {
    if (r.label === path.basename(r.file) || r.file.endsWith(r.label)) continue;
    let lines = files.get(r.file);
    if (lines === undefined) {
      const abs = path.join(root, r.file);
      try { lines = fs.statSync(abs).size > MAX_FILE_BYTES ? null : fs.readFileSync(abs, 'utf8').split('\n'); } catch { lines = null; }
      files.set(r.file, lines);
    }
    if (!lines) continue;
    const doc = docAbove(lines, r.line);
    docs.push({ ...r, lines, name: plain(r.label), doc: plain(doc), path: plain(r.file), body: plain(lines.slice(r.line - 1, r.end_line).join('\n')) });
  }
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
    if (/(^|\/)(tests?|__tests__|spec|fixtures)\//.test(d.path) && !/\btest|prueba/i.test(prompt)) d.score /= 4;
    d.hits = hits;
    d.nameHits = terms.filter((alts) => has(d.name, alts)).length;
  }
  return { found: docs.filter((d) => d.hits >= Math.min(2, terms.length)).sort((a, b) => b.score - a.score), idf };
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

/** context(db, root, prompt, {seen}) -> texto con el código relevante, o '' si no hay nada claro que adjuntar.
 *  `seen` (Set) recuerda lo ya entregado en la conversación: se menciona en una línea en vez de repetirlo. */
export async function context(db, root, prompt, { seen } = {}) {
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
    const abs = path.resolve(root, file);
    if (abs.startsWith(root + path.sep) && fs.existsSync(abs)) add((await outline(abs, { name: file, index: { db, root } })).text);
  }
  const named = namedSymbols(db, prompt);
  for (const name of named) add((await symbol(db, root, name, { callers: true })).text, { force: !size });
  // Pregunta sobre un concepto: sin archivo ni símbolo nombrado se busca en el código.
  if (!parts.length) {
    const terms = termsOf(prompt);
    if (terms.length < 2) return '';
    const named = plain(prompt).match(/\b(javascript|typescript|js|php|python)\b/)?.[1];
    const lang = LANGS[named];
    const { found, idf } = rank(db, root, terms, lang, prompt);
    if (!isClear(found, terms)) return '';
    const taken = [];
    const rest = [];
    // El candidato cuyo nombre más repite la pregunta va primero: es el que recibe el espacio completo.
    const lead = found.slice(0, 8).filter((d) => d.nameHits >= 2).sort((a, b) => b.nameHits - a.nameHits || b.score - a.score)[0];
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
