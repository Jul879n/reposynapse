// Carga de web-tree-sitter (vendor/) y gramáticas wasm comprimidas con Brotli (grammars/*.wasm.br).
// Las gramáticas se cargan solo bajo demanda (initParser(langs)). Cachea Language y Parser por lenguaje.
import fs from 'node:fs';
import zlib from 'node:zlib';
import v8 from 'node:v8';

const br = (rel) => zlib.brotliDecompressSync(fs.readFileSync(new URL(rel, import.meta.url)));

const GRAMMAR_FILE = {
  javascript: 'tree-sitter-javascript.wasm.br',
  typescript: 'tree-sitter-typescript.wasm.br',
  tsx: 'tree-sitter-tsx.wasm.br',
  python: 'tree-sitter-python.wasm.br',
  php: 'tree-sitter-php.wasm.br',
};
// Loaded only when a project has these files.
const EXTRA_GRAMMAR_FILE = Object.fromEntries(['go', 'rust', 'swift', 'java', 'c_sharp'].map((l) => [l, `tree-sitter-${l}.wasm.br`]));
const ALL_GRAMMARS = { ...GRAMMAR_FILE, ...EXTRA_GRAMMAR_FILE };

// Cada getter de Node cruza la frontera JS<->wasm (marshal + llamada C); los extractores lo
// invocan muchas veces sobre el mismo nodo. Se memoiza por instancia (los nodos mueren con su árbol).
function memoGetter(Node, name) {
  const desc = Object.getOwnPropertyDescriptor(Node.prototype, name);
  const slot = `_m_${name}`;
  Object.defineProperty(Node.prototype, name, {
    configurable: true,
    get() {
      const v = this[slot];
      return v !== undefined ? v : (this[slot] = desc.get.call(this));
    },
  });
}
function patchNode(Node) {
  for (const g of ['typeId', 'type', 'isNamed', 'endIndex', 'endPosition', 'text']) memoGetter(Node, g);
  const orig = Node.prototype.childForFieldName;
  Node.prototype.childForFieldName = function childForFieldName(field) {
    const m = this._m_fields ??= new Map();
    let v = m.get(field);
    if (v === undefined) { v = orig.call(this, field); m.set(field, v); }
    return v;
  };
}

// El runtime (vendor/web-tree-sitter) se importa recién en initParser: importar este módulo es barato.
let Parser;
let Language;
let runtime = null;
const languages = new Map();
const loading = new Map();
const parsers = new Map();

export const LANGS = Object.freeze(Object.keys(GRAMMAR_FILE));

/** Inicializa el runtime wasm y carga solo las gramáticas `langs` (por defecto las 5; idempotente). */
export async function initParser(langs = LANGS) {
  runtime ??= (async () => {
    // Node 24+: V8's optimizing wasm compiler runs out of memory on these grammars and aborts the process, which
    // cannot be caught. Both flags are needed to keep it on the baseline compiler; set before anything is compiled.
    if (Number(process.versions.node.split('.')[0]) >= 24) {
      for (const flag of ['--no-wasm-tier-up', '--no-wasm-dynamic-tiering']) v8.setFlagsFromString(flag);
    }
    const m = await import('../vendor/web-tree-sitter/tree-sitter.js');
    ({ Parser, Language } = m);
    patchNode(m.Node);
    await Parser.init({ wasmBinary: br('../vendor/web-tree-sitter/tree-sitter.wasm.br') });
  })();
  await runtime;
  const want = new Set(langs);
  want.delete('markdown'); // read line by line, no grammar
  if (want.has('tsx')) want.add('typescript'); // los hechos de símbolos de .tsx se extraen con la gramática typescript
  await Promise.all([...want].map((lang) => {
    if (!ALL_GRAMMARS[lang]) throw new Error(`lenguaje no soportado: ${lang}`);
    if (!loading.has(lang)) loading.set(lang, Language.load(br(`../grammars/${ALL_GRAMMARS[lang]}`)).then((l) => languages.set(lang, l)));
    return loading.get(lang);
  }));
}

/** Parser (reutilizable) para `lang`. Requiere `await initParser()` previo. */
export function getParser(lang) {
  let p = parsers.get(lang);
  if (p) return p;
  const language = languages.get(lang);
  if (!language) {
    if (!ALL_GRAMMARS[lang]) throw new Error(`lenguaje no soportado: ${lang}`);
    throw new Error(`gramática no cargada (${lang}): falta await initParser(['${lang}'])`);
  }
  p = new Parser();
  p.setLanguage(language);
  parsers.set(lang, p);
  return p;
}

/** Parsea `src` y devuelve el Tree. El llamador debe invocar `tree.delete()` al terminar. */
export function parse(src, lang) {
  const tree = getParser(lang).parse(src);
  if (!tree) throw new Error(`no se pudo parsear (${lang})`);
  return tree;
}
