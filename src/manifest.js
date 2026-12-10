// Portado de Graphify 0.9.29 (Apache-2.0): graphify/manifest_ingest.py
// (extract_package_manifest: apm.yml, pyproject.toml, go.mod, pom.xml). Ver NOTICE.
// Sin dependencias: incluye un lector TOML y otro XML mínimos, estrictos (ante entrada
// malformada devuelven una extracción vacía, igual que el `error` de Graphify).
// Nota: el oráculo corre sin PyYAML, así que apm.yml usa el parser de líneas
// (`_parse_apm_fallback`), que es el que se porta aquí.
import { makeId } from './ids.js';

/** manifest_ingest.py:PACKAGE_MANIFEST_NAMES (nombre en minúsculas -> ecosistema). */
export const PACKAGE_MANIFEST_NAMES = {
  'apm.yml': 'apm',
  'apm.yaml': 'apm',
  'pyproject.toml': 'python',
  'go.mod': 'go',
  'pom.xml': 'maven',
};

/** Extensiones que `detect.js` debe entregar (vía `extraLang`) para encontrar manifiestos. */
export const MANIFEST_EXTRA_LANG = { '.toml': 'manifest', '.xml': 'manifest', '.yml': 'manifest', '.yaml': 'manifest', '.mod': 'manifest' };

const MAX_MANIFEST_BYTES = 2_000_000;
// Python str.splitlines()
const LINE_BREAK = /\r\n|[\n\r\x0b\x0c\x1c-\x1e\x85\u2028\u2029]/;

const baseName = (rel) => rel.slice(rel.lastIndexOf('/') + 1);

export function isPackageManifestPath(rel) {
  return Object.hasOwn(PACKAGE_MANIFEST_NAMES, baseName(rel).toLowerCase());
}

const pkgId = (name) => makeId('pkg', name);

// ── TOML (subconjunto estricto suficiente para tomllib en pyproject.toml) ──

class TomlError extends Error {}

function parseToml(text) {
  let i = 0;
  const n = text.length;
  const fail = (m) => { throw new TomlError(`${m} en ${i}`); };
  const isWs = (c) => c === ' ' || c === '\t';
  const skipWs = () => { while (i < n && isWs(text[i])) i++; };
  const skipComment = () => {
    if (text[i] === '#') {
      while (i < n && text[i] !== '\n' && text[i] !== '\r') i++;
    }
  };
  const eol = () => {
    skipWs(); skipComment();
    if (i >= n) return;
    if (text[i] === '\r' && text[i + 1] === '\n') { i += 2; return; }
    if (text[i] === '\n') { i++; return; }
    fail('se esperaba fin de línea');
  };

  const escapes = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' };
  const readEscape = () => {
    const c = text[i++];
    if (c in escapes) return escapes[c];
    if (c === 'u' || c === 'U') {
      const len = c === 'u' ? 4 : 8;
      const hex = text.slice(i, i + len);
      if (!new RegExp(`^[0-9a-fA-F]{${len}}$`).test(hex)) fail('escape unicode inválido');
      i += len;
      const cp = parseInt(hex, 16);
      if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) fail('escalar unicode inválido');
      return String.fromCodePoint(cp);
    }
    return fail('escape inválido');
  };
  const readBasic = () => {
    i++;
    let out = '';
    for (;;) {
      if (i >= n || text[i] === '\n' || text[i] === '\r') fail('string sin cerrar');
      const c = text[i];
      if (c === '"') { i++; return out; }
      if (c === '\\') { i++; out += readEscape(); } else { out += c; i++; }
    }
  };
  const readLiteral = () => {
    i++;
    const s = i;
    while (i < n && text[i] !== "'" && text[i] !== '\n' && text[i] !== '\r') i++;
    if (text[i] !== "'") fail('string sin cerrar');
    return text.slice(s, i++);
  };
  const readMultiBasic = () => {
    i += 3;
    if (text[i] === '\r' && text[i + 1] === '\n') i += 2; else if (text[i] === '\n') i++;
    let out = '';
    for (;;) {
      if (i >= n) fail('string multilínea sin cerrar');
      if (text.startsWith('"""', i)) {
        let extra = 0;
        while (text[i + 3 + extra] === '"' && extra < 2) extra++;
        out += '"'.repeat(extra);
        i += 3 + extra;
        return out;
      }
      if (text[i] === '\\') {
        i++;
        if (/[ \t\r\n]/.test(text[i] ?? '')) {
          let j = i;
          while (j < n && isWs(text[j])) j++;
          if (text[j] === '\r' && text[j + 1] === '\n') j++;
          if (text[j] !== '\n') fail('escape inválido');
          while (j < n && /[ \t\r\n]/.test(text[j])) j++;
          i = j;
        } else out += readEscape();
      } else out += text[i++];
    }
  };
  const readMultiLiteral = () => {
    i += 3;
    if (text[i] === '\r' && text[i + 1] === '\n') i += 2; else if (text[i] === '\n') i++;
    const s = i;
    for (;;) {
      if (i >= n) fail('string multilínea sin cerrar');
      if (text.startsWith("'''", i)) {
        let extra = 0;
        while (text[i + 3 + extra] === "'" && extra < 2) extra++;
        const out = text.slice(s, i + extra);
        i += 3 + extra;
        return out;
      }
      i++;
    }
  };

  const readKeyPart = () => {
    skipWs();
    const c = text[i];
    if (c === '"') return readBasic();
    if (c === "'") return readLiteral();
    const m = /^[A-Za-z0-9_-]+/.exec(text.slice(i, i + 256));
    if (!m) fail('clave inválida');
    i += m[0].length;
    return m[0];
  };
  const readKey = () => {
    const parts = [readKeyPart()];
    for (;;) {
      skipWs();
      if (text[i] !== '.') return parts;
      i++;
      parts.push(readKeyPart());
    }
  };

  const skipWsNl = () => {
    for (;;) {
      skipWs(); skipComment();
      if (text[i] === '\n') i++;
      else if (text[i] === '\r' && text[i + 1] === '\n') i += 2;
      else return;
    }
  };

  const readValue = () => {
    skipWs();
    const c = text[i];
    if (c === '"') return text.startsWith('"""', i) ? readMultiBasic() : readBasic();
    if (c === "'") return text.startsWith("'''", i) ? readMultiLiteral() : readLiteral();
    if (c === '[') {
      i++;
      const arr = [];
      for (;;) {
        skipWsNl();
        if (text[i] === ']') { i++; return arr; }
        arr.push(readValue());
        skipWsNl();
        if (text[i] === ',') i++;
        else if (text[i] !== ']') fail('array inválido');
      }
    }
    if (c === '{') {
      i++;
      const obj = Object.create(null);
      skipWs();
      if (text[i] === '}') { i++; return obj; }
      for (;;) {
        const key = readKey();
        skipWs();
        if (text[i] !== '=') fail('se esperaba =');
        i++;
        assign(obj, key, readValue());
        skipWs();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; return obj; }
        fail('tabla inline inválida');
      }
    }
    const m = /^[^\s,\]}#]+/.exec(text.slice(i, i + 256));
    if (!m) fail('valor inválido');
    const t = m[0];
    i += t.length;
    if (t === 'true') return true;
    if (t === 'false') return false;
    // fecha/hora: el valor exacto no interesa; puede contener un espacio entre fecha y hora
    if (/^\d{4}-\d{2}-\d{2}/.test(t)) {
      if (text[i] === ' ' && /^ \d{2}:\d{2}/.test(text.slice(i, i + 6))) {
        const tm = /^ [^\s,\]}#]+/.exec(text.slice(i));
        i += tm[0].length;
      }
      return t;
    }
    if (/^[+-]?(0|[1-9](_?\d)*)$/.test(t)) return Number(t.replaceAll('_', ''));
    if (/^0x[0-9a-fA-F](_?[0-9a-fA-F])*$|^0o[0-7](_?[0-7])*$|^0b[01](_?[01])*$/.test(t)) return Number(t.replaceAll('_', ''));
    if (/^[+-]?(0|[1-9](_?\d)*)(\.\d(_?\d)*)?([eE][+-]?\d(_?\d)*)?$/.test(t) || /^[+-]?(inf|nan)$/.test(t)) return Number(t.replaceAll('_', '')) || 0;
    return fail('valor inválido');
  };

  const isTable = (v) => v && typeof v === 'object' && !Array.isArray(v);
  // `implicit`: tablas creadas por un encabezado punteado; `explicit`: definidas con [x]
  const meta = new WeakMap();
  const info = (t) => { let m = meta.get(t); if (!m) { m = { explicit: false, closed: false }; meta.set(t, m); } return m; };
  function descend(root, keys, forArray) {
    let cur = root;
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      let next = cur[key];
      if (next === undefined) { next = Object.create(null); cur[key] = next; } else if (Array.isArray(next) && next.length && isTable(next[next.length - 1]) && meta.get(next)?.tableArray) {
        next = next[next.length - 1];
      } else if (!isTable(next)) fail('clave redefinida');
      else if (info(next).closed && !(forArray && k === keys.length - 1)) fail('tabla inline redefinida');
      cur = next;
    }
    return cur;
  }
  function assign(table, keys, value) {
    let cur = table;
    for (const key of keys.slice(0, -1)) {
      let next = cur[key];
      if (next === undefined) { next = Object.create(null); cur[key] = next; } else if (!isTable(next) || info(next).closed) fail('clave redefinida');
      cur = next;
    }
    const last = keys[keys.length - 1];
    if (cur[last] !== undefined) fail('clave duplicada');
    if (isTable(value)) info(value).closed = true;
    cur[last] = value;
  }

  const root = Object.create(null);
  let current = root;
  if (text.charCodeAt(0) === 0xfeff) fail('BOM no permitido');
  while (i < n) {
    skipWs();
    if (i >= n) break;
    const c = text[i];
    if (c === '#' || c === '\n' || c === '\r') { skipComment(); eol(); continue; }
    if (c === '[') {
      const isArr = text[i + 1] === '[';
      i += isArr ? 2 : 1;
      const keys = readKey();
      skipWs();
      if (isArr) { if (!text.startsWith(']]', i)) fail('encabezado inválido'); i += 2; } else { if (text[i] !== ']') fail('encabezado inválido'); i++; }
      eol();
      const parent = descend(root, keys.slice(0, -1), false);
      const last = keys[keys.length - 1];
      if (isArr) {
        let arr = parent[last];
        if (arr === undefined) { arr = []; meta.set(arr, { tableArray: true }); parent[last] = arr; } else if (!Array.isArray(arr) || !meta.get(arr)?.tableArray) fail('clave redefinida');
        current = Object.create(null);
        arr.push(current);
      } else {
        let t = parent[last];
        if (t === undefined) { t = Object.create(null); parent[last] = t; } else if (!isTable(t) || info(t).explicit || info(t).closed) fail('tabla redefinida');
        info(t).explicit = true;
        current = t;
      }
      continue;
    }
    const key = readKey();
    skipWs();
    if (text[i] !== '=') fail('se esperaba =');
    i++;
    assign(current, key, readValue());
    eol();
  }
  return root;
}

// ── XML (subconjunto de ElementTree: lo necesario para un pom.xml) ──

class XmlError extends Error {}

const XML_ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
function xmlDecode(s) {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!(cp === 9 || cp === 10 || cp === 13 || (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) || (cp >= 0x10000 && cp <= 0x10ffff))) throw new XmlError('referencia a carácter inválida');
      return String.fromCodePoint(cp);
    }
    if (e in XML_ENT) return XML_ENT[e];
    throw new XmlError('entidad no definida');
  });
}

/** Árbol `{tag, text, children}`; `text` es el texto previo al primer hijo (`Element.text`). */
function parseXml(text) {
  let i = 0;
  const n = text.length;
  const NAME = /^[^\s<>/=!?"'&]+/;
  const fail = (m) => { throw new XmlError(m); };
  const skipWs = () => { while (i < n && /\s/.test(text[i])) i++; };
  let root = null;
  const stack = []; // {el, nsMap, rawTag}
  const resolveName = (raw, nsMap, isAttr) => {
    const k = raw.indexOf(':');
    if (k < 0) {
      if (isAttr || !nsMap.get('')) return raw;
      return `{${nsMap.get('')}}${raw}`;
    }
    const prefix = raw.slice(0, k);
    if (prefix === 'xml') return `{http://www.w3.org/XML/1998/namespace}${raw.slice(k + 1)}`;
    const uri = nsMap.get(prefix);
    if (uri === undefined) fail('prefijo sin enlazar');
    return `{${uri}}${raw.slice(k + 1)}`;
  };
  while (i < n) {
    if (text[i] !== '<') {
      const s = i;
      while (i < n && text[i] !== '<') i++;
      const chunk = text.slice(s, i);
      if (!stack.length) { if (/\S/.test(chunk)) fail('texto fuera del elemento raíz'); continue; }
      const top = stack[stack.length - 1].el;
      if (!top.children.length) top.text += xmlDecode(chunk);
      continue;
    }
    if (text.startsWith('<!--', i)) {
      const e = text.indexOf('-->', i + 4);
      if (e < 0) fail('comentario sin cerrar');
      if (text.slice(i + 4, e).includes('--')) fail('comentario inválido');
      i = e + 3;
    } else if (text.startsWith('<![CDATA[', i)) {
      if (!stack.length) fail('CDATA fuera del elemento raíz');
      const e = text.indexOf(']]>', i);
      if (e < 0) fail('CDATA sin cerrar');
      const top = stack[stack.length - 1].el;
      if (!top.children.length) top.text += text.slice(i + 9, e);
      i = e + 3;
    } else if (text.startsWith('<?', i)) {
      const e = text.indexOf('?>', i);
      if (e < 0) fail('instrucción sin cerrar');
      if (i !== 0 && !stack.length && !root && /^<\?xml[\s?]/i.test(text.slice(i, i + 6))) fail('declaración XML fuera de lugar');
      i = e + 2;
    } else if (text.startsWith('<!DOCTYPE', i)) {
      if (root || stack.length) fail('DOCTYPE fuera de lugar');
      let depth = 0;
      i += 9;
      while (i < n) {
        if (text[i] === '[') depth++;
        else if (text[i] === ']') depth--;
        else if (text[i] === '>' && depth <= 0) break;
        i++;
      }
      if (i >= n) fail('DOCTYPE sin cerrar');
      i++;
    } else if (text.startsWith('</', i)) {
      const m = NAME.exec(text.slice(i + 2));
      if (!m) fail('etiqueta de cierre inválida');
      i += 2 + m[0].length;
      skipWs();
      if (text[i] !== '>') fail('etiqueta de cierre inválida');
      i++;
      const top = stack.pop();
      if (!top || top.rawTag !== m[0]) fail('etiqueta de cierre no coincide');
    } else {
      const m = NAME.exec(text.slice(i + 1));
      if (!m) fail('etiqueta inválida');
      const rawTag = m[0];
      i += 1 + rawTag.length;
      const attrs = [];
      let selfClose = false;
      for (;;) {
        const before = i;
        skipWs();
        if (text[i] === '>') { i++; break; }
        if (text[i] === '/' && text[i + 1] === '>') { i += 2; selfClose = true; break; }
        if (i === before) fail('atributo inválido');
        const am = NAME.exec(text.slice(i));
        if (!am) fail('atributo inválido');
        i += am[0].length;
        skipWs();
        if (text[i] !== '=') fail('atributo sin valor');
        i++;
        skipWs();
        const q = text[i];
        if (q !== '"' && q !== "'") fail('atributo sin comillas');
        const e = text.indexOf(q, i + 1);
        if (e < 0) fail('atributo sin cerrar');
        const val = text.slice(i + 1, e);
        if (val.includes('<')) fail('< en atributo');
        i = e + 1;
        if (attrs.some(([k]) => k === am[0])) fail('atributo duplicado');
        attrs.push([am[0], xmlDecode(val)]);
      }
      if (!stack.length && root) fail('más de un elemento raíz');
      const nsMap = new Map(stack.length ? stack[stack.length - 1].nsMap : []);
      for (const [k, v] of attrs) {
        if (k === 'xmlns') nsMap.set('', v);
        else if (k.startsWith('xmlns:')) nsMap.set(k.slice(6), v);
      }
      for (const [k] of attrs) if (!k.startsWith('xmlns') && k.includes(':')) resolveName(k, nsMap, true);
      const el = { tag: resolveName(rawTag, nsMap, false), text: '', children: [] };
      if (stack.length) stack[stack.length - 1].el.children.push(el); else root = el;
      if (!selfClose) stack.push({ el, nsMap, rawTag });
    }
  }
  if (stack.length || !root) fail('documento incompleto');
  return root;
}

// ── parsers por ecosistema: texto -> {name, version?, deps} | null ──

const pep508Name = (spec) => spec.trim().split(/[\s<>=!~;[(]/, 1)[0];

function parsePyproject(text) {
  const data = parseToml(text);
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const proj = isObj(data.project) ? data.project : {};
  const tool = isObj(data.tool) ? data.tool : null;
  const poetry = tool && isObj(tool.poetry) ? tool.poetry : null;
  const name = proj.name || (poetry ? poetry.name : null);
  if (!name) return null;
  const deps = Array.isArray(proj.dependencies) ? proj.dependencies.filter((s) => typeof s === 'string').map(pep508Name) : [];
  if (poetry && poetry.dependencies) {
    const d = poetry.dependencies;
    const keys = isObj(d) ? Object.keys(d) : Array.isArray(d) ? d.map(String) : [];
    for (const dep of keys) if (dep.toLowerCase() !== 'python') deps.push(dep);
  }
  return { name, version: proj.version || (poetry ? poetry.version : null), deps };
}

function parseGomod(text) {
  let name = null;
  const deps = [];
  let inBlock = false;
  for (const line of text.split(LINE_BREAK)) {
    const s = line.trim();
    if (name === null) {
      const m = /^module\s+(\S+)/.exec(s);
      if (m) { name = m[1]; continue; }
    }
    if (/^require\s*\(/.test(s)) { inBlock = true; continue; }
    if (inBlock) {
      if (s.startsWith(')')) { inBlock = false; continue; }
      const dm = /^(\S+)\s+v\S+/.exec(s);
      if (dm) deps.push(dm[1]);
    } else {
      const dm = /^require\s+(\S+)\s+v\S+/.exec(s);
      if (dm) deps.push(dm[1]);
    }
  }
  return name ? { name, version: null, deps } : null;
}

function parsePom(text) {
  const root = parseXml(text.replace(/\sxmlns="[^"]*"/, ''));
  const findtext = (el, tag) => { const c = el.children.find((x) => x.tag === tag); return c ? c.text : null; };
  const aid = findtext(root, 'artifactId');
  const gid = findtext(root, 'groupId');
  if (!aid) return null;
  const deps = [];
  // `.//dependencies/dependency` en orden de documento: se recoge por bloque `dependencies`
  const blocks = [];
  const collect = (el) => { for (const c of el.children) { if (c.tag === 'dependencies') blocks.push(c); collect(c); } };
  collect(root);
  for (const b of blocks) {
    for (const d of b.children) {
      if (d.tag !== 'dependency') continue;
      const da = findtext(d, 'artifactId');
      const dg = findtext(d, 'groupId');
      if (da) deps.push(dg ? `${dg}:${da}` : da);
    }
  }
  return { name: gid ? `${gid}:${aid}` : aid, version: findtext(root, 'version'), deps };
}

function parseApm(text) {
  let name = null;
  const deps = [];
  let inDeps = false;
  for (const line of text.split(LINE_BREAK)) {
    if (!inDeps) {
      const m = /^name:\s*["']?([^"'\s#]+)/.exec(line);
      if (m) { name = m[1]; continue; }
    }
    if (/^dependencies:\s*$/.test(line)) { inDeps = true; continue; }
    if (inDeps) {
      const dm = /^\s*-\s*["']?([^"'\s#:]+)/.exec(line) || /^\s{2,}([A-Za-z0-9._/@-]+)\s*:/.exec(line);
      if (dm) deps.push(dm[1]);
      else if (/^\S/.test(line)) inDeps = false;
    }
  }
  return name ? { name, version: null, deps } : null;
}

const PARSERS = { apm: parseApm, python: parsePyproject, go: parseGomod, maven: parsePom };

/**
 * manifest_ingest.py:extract_package_manifest — un nodo canónico por paquete (id por NOMBRE)
 * más aristas `depends_on` hacia los paquetes declarados (las colgantes las poda build).
 * @param {{rel:string, src:Buffer|string}} input
 */
export function extractManifest({ rel, src }) {
  const empty = { file: rel, lang: 'manifest', nodes: [], edges: [], rawCalls: [], meta: {} };
  const buf = typeof src === 'string' ? Buffer.from(src) : src;
  if (buf.length > MAX_MANIFEST_BYTES) return empty;
  const eco = PACKAGE_MANIFEST_NAMES[baseName(rel).toLowerCase()];
  let info;
  try {
    info = PARSERS[eco](buf.toString('utf8'));
  } catch (e) {
    if (e instanceof TomlError || e instanceof XmlError) return empty;
    throw e;
  }
  if (!info || !info.name || typeof info.name !== 'string') return empty;

  const pkgNid = pkgId(info.name);
  const node = { id: pkgNid, label: info.name, file_type: 'code', type: 'package', ecosystem: eco, source_file: rel, source_location: 'L1' };
  if (info.version) node.version = info.version;
  const edges = [];
  const seen = new Set();
  for (const dep of info.deps) {
    if (!dep) continue;
    const depNid = pkgId(dep);
    if (depNid === pkgNid || seen.has(depNid)) continue;
    seen.add(depNid);
    edges.push({
      source: pkgNid, target: depNid, relation: 'depends_on', context: 'dependency',
      confidence: 'EXTRACTED', confidence_score: 1.0, source_file: rel, source_location: 'L1', weight: 1.0,
    });
  }
  return { ...empty, nodes: [node], edges };
}
