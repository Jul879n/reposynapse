// Portado de Graphify 0.9.29 (Apache-2.0): graphify/extractors/json_config.py (extract_json)
// y las reglas de detect.py que afectan a `.json` (_is_sensitive etapas 1 y 3). Ver NOTICE.
// No hay gramática wasm de JSON: un parser tolerante propio (comentarios JSONC, comas finales)
// entrega pares con su línea, que es todo lo que usa el extractor.
import { makeId, normalizeId, fileStem, casefold } from './ids.js';

const MAX_BYTES = 1_048_576;
const MAX_DEPTH = 6;
const MAX_PAIRS = 500;

const CONFIG_NAMES = new Set([
  'package.json', 'tsconfig.json', 'jsconfig.json', 'composer.json', 'deno.json', 'deno.jsonc',
  'bower.json', 'manifest.json', 'app.json', 'now.json', 'vercel.json', 'angular.json',
  'nest-cli.json', 'biome.json', 'biome.jsonc', 'renovate.json', '.babelrc', '.babelrc.json',
  '.eslintrc.json', '.prettierrc.json', '.prettierrc', 'babel.config.json',
]);
const CONFIG_SUFFIXES = ['.eslintrc.json', '.prettierrc.json', '.babelrc.json', 'tsconfig.json', 'jsconfig.json'];
const CONFIG_KEYS = new Set([
  'dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'bundleDependencies',
  'bundledDependencies', 'extends', '$ref', '$schema', 'compilerOptions',
]);
const DEP_KEYS = new Set([
  'dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'bundleDependencies',
  'bundledDependencies',
]);
// mcp_ingest.py:MCP_CONFIG_FILENAMES (coincidencia exacta, sensible a mayúsculas): extractor propio.
const MCP_NAMES = new Set(['.mcp.json', 'claude_desktop_config.json', 'mcp.json', 'mcp_servers.json']);

// detect.py:_AMBIGUOUS_SENSITIVE_DIRS y _GENERIC_KEYWORD_PATTERNS (un .json nunca es "fuente genuina").
const AMBIGUOUS_DIRS = new Set(['secrets', '.secrets', 'credentials']);
const KEYWORD_PATTERNS = [
  /(?<![a-zA-Z0-9])(credential|secret|passwd|password|private_key)s?(?![a-zA-Z])/gi,
  /(?<![a-zA-Z0-9])tokens?(?![a-zA-Z])/gi,
  /(?<![a-zA-Z0-9])service[._-]?account(?![a-zA-Z])/gi,
];

/** detect.py:_is_sensitive restringido a `.json`: carpetas ambiguas (etapa 1) y palabra clave (etapa 3). */
export function isSensitiveJson(rel) {
  const parts = rel.split('/');
  if (parts.slice(0, -1).some((p) => AMBIGUOUS_DIRS.has(p.toLowerCase()))) return true;
  const name = parts[parts.length - 1];
  const dot = name.lastIndexOf('.');
  const stem0 = dot <= 0 ? name : name.slice(0, dot);
  const stem = stem0.replace(/^\.+/, '') || stem0;
  for (const re of KEYWORD_PATTERNS) {
    let hit = false;
    for (const m of stem.matchAll(re)) {
      hit = true;
      if (m.index + m[0].length === stem.length) return true;
    }
    if (hit && stem.split(/[-_\s.]+/).filter(Boolean).length <= 2) return true;
  }
  return false;
}

export const isMcpConfigName = (name) => MCP_NAMES.has(name);

// ---- parser tolerante -------------------------------------------------------------------

/**
 * Devuelve el primer hijo del documento: {type:'object', pairs:[{key, value, line}]} u otro tipo
 * ('comment', 'array', 'string', 'other'). Como tree-sitter-json, los comentarios cuentan como hijos.
 */
function parseDocument(text) {
  let i = 0;
  let line = 1;
  const n = text.length;
  const ws = () => {
    for (;;) {
      const c = text[i];
      if (c === '\n') { line++; i++; } else if (c === ' ' || c === '\t' || c === '\r') i++;
      else return;
    }
  };
  const skipTrivia = () => {
    for (;;) {
      ws();
      if (text[i] === '/' && text[i + 1] === '/') { while (i < n && text[i] !== '\n') i++; } else if (text[i] === '/' && text[i + 1] === '*') {
        i += 2;
        while (i < n && !(text[i] === '*' && text[i + 1] === '/')) { if (text[i] === '\n') line++; i++; }
        i += 2;
      } else return;
    }
  };
  const readString = () => {
    const start = ++i;
    while (i < n && text[i] !== '"') {
      if (text[i] === '\\') i++;
      if (text[i] === '\n') line++;
      i++;
    }
    const raw = text.slice(start, i);
    i++;
    return raw;
  };
  const parseValue = (depth) => {
    skipTrivia();
    const c = text[i];
    if (c === '{') return parseObject(depth);
    if (c === '[') return parseArray(depth);
    if (c === '"') return { type: 'string', text: readString() };
    while (i < n && !',}]'.includes(text[i]) && !/\s/.test(text[i])) i++;
    return { type: 'other' };
  };
  const parseArray = (depth) => {
    i++;
    const items = [];
    for (;;) {
      skipTrivia();
      if (i >= n || text[i] === ']') { i++; break; }
      if (text[i] === ',') { i++; continue; }
      items.push(parseValue(depth + 1));
    }
    return { type: 'array', items };
  };
  const parseObject = (depth) => {
    i++;
    const pairs = [];
    for (;;) {
      skipTrivia();
      if (i >= n || text[i] === '}') { i++; break; }
      if (text[i] === ',') { i++; continue; }
      const pairLine = line;
      if (text[i] !== '"') { i++; continue; }
      const key = readString();
      skipTrivia();
      if (text[i] !== ':') continue;
      i++;
      pairs.push({ key, value: parseValue(depth + 1), line: pairLine });
    }
    return { type: 'object', pairs };
  };
  // tree-sitter: document.children[0]; un comentario inicial o un BOM no es un objeto.
  if (text.charCodeAt(0) === 0xfeff) return { type: 'other' };
  ws();
  if (text[i] === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) return { type: 'comment' };
  if (i >= n) return { type: 'other' };
  return parseValue(0);
}

const isConfigJson = (name, obj) => {
  const lower = casefold(name);
  if (CONFIG_NAMES.has(lower) || CONFIG_SUFFIXES.some((s) => lower.endsWith(s))) return true;
  return obj.pairs.some((p) => CONFIG_KEYS.has(p.key));
};

/**
 * json_config.py:extract_json — nodos/aristas de un JSON de configuración o manifiesto.
 * @param {{rel:string, src:Buffer|string}} input
 * @returns {{file:string, lang:'json', nodes:object[], edges:object[], rawCalls:[], meta:{}}}
 */
export function extractJsonConfig({ rel, src }) {
  const empty = { file: rel, lang: 'json', nodes: [], edges: [], rawCalls: [], meta: {} };
  const buf = typeof src === 'string' ? Buffer.from(src) : src;
  const name = rel.slice(rel.lastIndexOf('/') + 1);
  if (buf.length > MAX_BYTES) return empty;
  if (isMcpConfigName(name)) return extractMcpConfig({ rel, name, buf });
  const doc = parseDocument(buf.toString('utf8'));
  if (doc.type !== 'object' || !isConfigJson(name, doc)) return empty;

  const stem = fileStem(rel);
  const nodes = [];
  const edges = [];
  const seen = new Set();
  const addNode = (id, label, line, fileType = 'code') => {
    if (id && !seen.has(id)) {
      seen.add(id);
      nodes.push({ id, label, file_type: fileType, source_file: rel, source_location: `L${line}` });
    }
  };
  const addEdge = (source, target, relation, line, context) => {
    if (!source || !target || source === target) return;
    const e = { source, target, relation, confidence: 'EXTRACTED', confidence_score: 1.0, source_file: rel, source_location: `L${line}`, weight: 1.0 };
    if (context) e.context = context;
    edges.push(e);
  };

  const fileNid = makeId(stem);
  addNode(fileNid, name, 1);
  let pairCount = 0;
  const walk = (obj, parentNid, parentKey, depth) => {
    if (depth > MAX_DEPTH) return;
    for (const pair of obj.pairs) {
      if (pairCount >= MAX_PAIRS) return;
      pairCount++;
      const key = pair.key;
      if (!key || !normalizeId(key)) continue;
      const keyNid = makeId(stem, ...(parentKey ? [parentKey, key] : [key]));
      if (!keyNid) continue;
      const line = pair.line;
      addNode(keyNid, key, line);
      addEdge(parentNid, keyNid, 'contains', line);
      const val = pair.value;
      if (val.type === 'object') walk(val, keyNid, key, depth + 1);
      else if (val.type === 'array') {
        for (const item of val.items) {
          if (item.type !== 'string' || !item.text) continue;
          const refNid = makeId('ref', item.text);
          if (!refNid) continue;
          addNode(refNid, item.text, line, 'concept');
          addEdge(keyNid, refNid, 'extends', line, 'import');
        }
      } else if (val.type === 'string') {
        const text = val.text;
        if (key === 'extends' && text) {
          const refNid = makeId('ref', text);
          if (refNid) {
            addNode(refNid, text, line, 'concept');
            addEdge(fileNid, refNid, 'extends', line, 'import');
          }
        } else if (key === '$ref' && text) {
          const refNid = makeId('ref', text);
          if (refNid) addEdge(parentNid, refNid, 'references', line);
        } else if (DEP_KEYS.has(parentKey) && text) {
          const depNid = makeId(key);
          if (depNid) {
            addNode(depNid, key, line, 'concept');
            addEdge(keyNid, depNid, 'imports', line, 'import');
          }
        }
      }
    }
  };
  walk(doc, fileNid, null, 0);
  return { file: rel, lang: 'json', nodes, edges, rawCalls: [], meta: {} };
}

// ---- mcp_ingest.py:extract_mcp_config ---------------------------------------------------

const MAX_SERVERS = 200;
const NPM_PKG = /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*(?:@[\p{L}\p{N}_.\-+]+)?$/u;
const PY_MCP_PKG = /^[a-z0-9][a-z0-9._-]*-mcp(?:-[a-z0-9._-]+)?$|^mcp-[a-z0-9][a-z0-9._-]*$/;
const ARG_FLAG = /^-{1,2}[\p{L}\p{N}_]/u;
const sanitizeLabel = (t) => String(t).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 256);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function stripVersion(pkg) {
  const at = pkg.indexOf('@', pkg.startsWith('@') ? 1 : 0);
  return at === -1 ? pkg : pkg.slice(0, at);
}

function detectPackage(args) {
  for (const raw of args) {
    if (typeof raw !== 'string') continue;
    const arg = raw.trim();
    if (!arg || ARG_FLAG.test(arg)) continue;
    if (NPM_PKG.test(arg)) return stripVersion(arg);
    if (PY_MCP_PKG.test(arg)) return arg;
  }
  return null;
}

/** Nodos de un `.mcp.json`/`mcp.json`/...: servidor, comando, paquete y NOMBRES de variables de entorno. */
function extractMcpConfig({ rel, name, buf }) {
  const empty = { file: rel, lang: 'json', nodes: [], edges: [], rawCalls: [], meta: {} };
  let doc;
  try { doc = JSON.parse(buf.toString('utf8')); } catch { return empty; }
  if (!isObj(doc)) return empty;
  let servers = doc.mcpServers;
  if (!isObj(servers)) {
    if (isObj(doc.mcp)) servers = doc.mcp.servers;
    if (!isObj(servers)) return empty;
  }
  const nodes = [];
  const edges = [];
  const seenNodes = new Set();
  const seenEdges = new Set();
  const addNode = (id, label, kind) => {
    if (!id || seenNodes.has(id)) return;
    seenNodes.add(id);
    nodes.push({ id, label: sanitizeLabel(label), file_type: 'code', source_file: rel, source_location: 'L1', metadata: { mcp_kind: kind } });
  };
  const addEdge = (source, target, relation, context) => {
    if (!source || !target || source === target) return;
    const k = `${source}\u0000${target}\u0000${relation}`;
    if (seenEdges.has(k)) return;
    seenEdges.add(k);
    const e = { source, target, relation, confidence: 'EXTRACTED', confidence_score: 1.0, source_file: rel, source_location: 'L1', weight: 1.0 };
    if (context) e.context = context;
    edges.push(e);
  };
  const fileNid = makeId(fileStem(rel));
  addNode(fileNid, name, 'mcp_config_file');
  const stem = fileStem(rel);
  let count = 0;
  for (const [serverName, spec] of Object.entries(servers)) {
    if (!serverName || !isObj(spec)) continue;
    if (count >= MAX_SERVERS) break;
    count++;
    const serverNid = makeId(stem, 'mcp_server', serverName);
    addNode(serverNid, serverName, 'mcp_server');
    addEdge(fileNid, serverNid, 'contains');
    if (typeof spec.command === 'string' && spec.command.trim()) {
      const label = spec.command.trim();
      const id = makeId('mcp_command', label);
      addNode(id, label, 'mcp_command');
      addEdge(serverNid, id, 'references', 'command');
    }
    if (Array.isArray(spec.args)) {
      const pkg = detectPackage(spec.args);
      if (pkg) {
        const id = makeId('mcp_package', pkg);
        addNode(id, pkg, 'mcp_package');
        addEdge(serverNid, id, 'references', 'package');
      }
    }
    if (isObj(spec.env)) {
      for (const envName of Object.keys(spec.env)) {
        if (!envName) continue;
        const id = makeId('env_var', envName);
        addNode(id, envName, 'env_var');
        addEdge(serverNid, id, 'requires_env');
      }
    }
  }
  return { file: rel, lang: 'json', nodes, edges, rawCalls: [], meta: {} };
}
