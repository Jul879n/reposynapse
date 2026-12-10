// Construcción del grafo: puerto de graphify/build.py (build_from_json, 540-1010).
// Grafo simple no dirigido; la dirección real vive en `_src/_tgt` de cada arista.
// Lógica portada de Graphify 0.9.29 (Apache-2.0); ver NOTICE.

import { makeId, fileStem } from './ids.js';

export const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// Familias de lenguaje por extensión (build.py:44-54).
const EDGE_LANG_FAMILY = {
  '.py': 'py', '.pyi': 'py',
  '.js': 'js', '.mjs': 'js', '.cjs': 'js', '.jsx': 'js',
  '.ts': 'js', '.tsx': 'js', '.mts': 'js', '.cts': 'js',
  '.go': 'go', '.rs': 'rs',
  '.java': 'jvm', '.kt': 'jvm', '.scala': 'jvm', '.groovy': 'jvm',
  '.c': 'c', '.h': 'c', '.cc': 'c', '.cpp': 'c', '.hpp': 'c',
  '.cxx': 'c', '.hh': 'c', '.hxx': 'c',
  '.cu': 'c', '.cuh': 'c', '.metal': 'c', '.m': 'c', '.mm': 'c',
  '.rb': 'rb', '.rake': 'rb', '.php': 'php', '.cs': 'cs', '.swift': 'swift', '.lua': 'lua',
};

const CONFIDENCE_SCORE_DEFAULTS = { EXTRACTED: 1.0, INFERRED: 0.5, AMBIGUOUS: 0.2 };

/** Equivalente de ids.normalize_id (NFKC, no-\w -> "_", colapsa, recorta, casefold). */
export function normalizeIdLocal(s) {
  return String(s)
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}\p{M}_]+/gu, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
}

function extOf(p) {
  const base = String(p || '').split('/').pop();
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i).toLowerCase() : i === 0 ? base.toLowerCase() : '';
}

/** build.py:210-221 */
export function isFileNodeLabel(label, sourceFile) {
  if (!label || !sourceFile) return false;
  const sf = String(sourceFile).replace(/\\/g, '/');
  const lbl = String(label);
  if (lbl === sf.split('/').pop()) return true;
  return lbl.includes('/') && (sf === lbl || sf.endsWith('/' + lbl));
}

/** Grafo simple no dirigido con orden de inserción determinista (semántica de networkx.Graph). */
export class Graph {
  constructor() {
    this._nodes = new Map(); // id -> attrs
    this._adj = new Map(); // id -> Map<vecino, attrsCompartidos>
    this.graph = {};
    this._edgeCount = 0;
  }

  addNode(id, attrs = {}) {
    const cur = this._nodes.get(id);
    if (cur) Object.assign(cur, attrs);
    else {
      this._nodes.set(id, { ...attrs });
      this._adj.set(id, new Map());
    }
  }

  /** Como nx.add_edge: si el par existe, actualiza (merge) el dict de atributos. */
  addEdge(u, v, attrs = {}) {
    const cur = this._adj.get(u).get(v);
    if (cur) {
      Object.assign(cur, attrs);
      return cur;
    }
    const d = { ...attrs };
    this._adj.get(u).set(v, d);
    if (u !== v) this._adj.get(v).set(u, d);
    this._edgeCount++;
    return d;
  }

  hasNode(id) { return this._nodes.has(id); }
  hasEdge(u, v) { return !!this._adj.get(u)?.has(v); }
  node(id) { return this._nodes.get(id); }
  edgeData(u, v) { return this._adj.get(u)?.get(v); }
  nodes() { return [...this._nodes.keys()]; }
  neighbors(id) { return [...(this._adj.get(id)?.keys() ?? [])]; }
  get numberOfNodes() { return this._nodes.size; }
  get numberOfEdges() { return this._edgeCount; }

  /** Grado (un autolazo cuenta 2, como networkx). */
  degree(id) {
    const a = this._adj.get(id);
    if (!a) return 0;
    return a.size + (a.has(id) ? 1 : 0);
  }

  /** Aristas [u, v, data] en el orden de networkx (por nodo, vecinos aún no visitados). */
  edges() {
    const out = [];
    const seen = new Set();
    for (const [u, nb] of this._adj) {
      for (const [v, d] of nb) if (!seen.has(v)) out.push([u, v, d]);
      seen.add(u);
    }
    return out;
  }

  /** Subgrafo inducido; comparte los dicts de atributos (como nx.subgraph). */
  subgraph(ids) {
    const keep = new Set(ids);
    const H = new Graph();
    for (const id of this._nodes.keys()) if (keep.has(id)) H.addNode(id, this._nodes.get(id));
    for (const [u, v, d] of this.edges()) {
      if (keep.has(u) && keep.has(v)) {
        H._adj.get(u).set(v, d);
        if (u !== v) H._adj.get(v).set(u, d);
        H._edgeCount++;
      }
    }
    return H;
  }
}

/** Nº de aristas internas del subgrafo inducido (sin construirlo). */
export function internalEdgeCount(G, ids) {
  const keep = new Set(ids);
  let n = 0;
  for (const u of keep) {
    for (const v of G._adj.get(u)?.keys() ?? []) {
      if (!keep.has(v)) continue;
      if (u === v) n++;
      else if (cmp(u, v) < 0) n++;
    }
  }
  return n;
}

/** Subruta única más corta (build.py:224-238). */
function shortestUniqueSuffix(sf, all) {
  const parts = sf.replace(/\\/g, '/').split('/').filter(Boolean);
  const others = [...all].filter((o) => o !== sf).map((o) => o.replace(/\\/g, '/').split('/').filter(Boolean));
  for (let k = 1; k <= parts.length; k++) {
    const suf = parts.slice(-k);
    if (others.every((o) => o.slice(-k).join('/') !== suf.join('/'))) return suf.join('/');
  }
  return parts.join('/');
}

/** build.py:241-268: etiquetas con prefijo de directorio para archivos de igual nombre. */
function disambiguateFileNodeLabels(G) {
  const groups = new Map();
  for (const id of G.nodes()) {
    const a = G.node(id);
    if (a.source_file && a.label && isFileNodeLabel(String(a.label), String(a.source_file))) {
      const base = String(a.source_file).replace(/\\/g, '/').split('/').pop();
      if (!groups.has(base)) groups.set(base, []);
      groups.get(base).push([id, String(a.source_file)]);
    }
  }
  for (const members of groups.values()) {
    const distinct = new Set(members.map((m) => m[1]));
    if (distinct.size < 2) continue;
    for (const [id, sf] of members) G.node(id).label = shortestUniqueSuffix(sf, distinct);
  }
}

function numField(v) {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 1.0;
}

/**
 * buildGraph(extractions, callEdges) -> Graph
 * - nodos: orden por id; en ids repetidos gana el primero (por file) y el resto solo rellena faltantes.
 * - aristas: orden (source, target, relation); descartes de build.py:840-968.
 */
export function buildGraph(extractions = [], callEdges = []) {
  const exts = [...extractions].sort((a, b) => cmp(String(a?.file ?? ''), String(b?.file ?? '')));
  const rawNodes = [];
  const rawEdges = [];
  for (const e of exts) {
    for (const n of e?.nodes ?? []) rawNodes.push(n);
    for (const ed of e?.edges ?? []) rawEdges.push(ed);
  }
  for (const ed of callEdges ?? []) rawEdges.push(ed);

  const G = new Graph();
  const byId = new Map();
  for (const n of rawNodes) {
    if (!n || typeof n.id !== 'string') continue;
    const cur = byId.get(n.id);
    if (!cur) byId.set(n.id, { ...n });
    else for (const [k, v] of Object.entries(n)) if (cur[k] === undefined || cur[k] === null) cur[k] = v;
  }
  // Orden de inserción = orden de extracción (build.py:694); las aristas sí se ordenan más abajo.
  for (const id of byId.keys()) {
    const { id: _omit, ...attrs } = byId.get(id);
    if (typeof attrs.source_file === 'string') attrs.source_file = attrs.source_file.replace(/\\/g, '/');
    G.addNode(id, attrs);
  }

  // Remapeo por id normalizado (build.py:420-440): solo cuando el id es único.
  const normToId = new Map();
  const ambiguous = new Set();
  for (const id of G.nodes()) {
    const k = normalizeIdLocal(id);
    if (normToId.has(k) && normToId.get(k) !== id) ambiguous.add(k);
    else normToId.set(k, id);
  }
  for (const k of ambiguous) normToId.delete(k);

  // Alias de stems antiguos (build.py:770-820): un extremo colgante como `customer`
  // (stub de `use` en PHP) resuelve al nodo archivo/símbolo cuyo stem antiguo
  // (`stem` o `padre.stem`) lo reclama de forma única.
  const aliasCandidates = new Map();
  for (const id of G.nodes()) {
    const a = G.node(id);
    const sf = a.source_file;
    if (!sf || String(sf).startsWith('/')) continue;
    const rel = String(sf);
    const name = rel.slice(rel.lastIndexOf('/') + 1);
    const newStem = makeId(fileStem(rel));
    let suffix = '';
    if (String(a.label ?? '') !== name) {
      const nid = normalizeIdLocal(id);
      if (nid.startsWith(newStem)) suffix = nid.slice(newStem.length);
    }
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const parts = rel.split('/');
    const parent = parts.length > 1 ? parts[parts.length - 2] : '';
    const forms = [];
    if (parent) forms.push(makeId(`${parent}.${stem}`));
    forms.push(makeId(stem));
    for (const old of new Set(forms.filter(Boolean))) {
      if (old === newStem) continue;
      const alias = normalizeIdLocal(old + suffix);
      if (!aliasCandidates.has(alias)) aliasCandidates.set(alias, new Set());
      aliasCandidates.get(alias).add(id);
    }
  }
  for (const [alias, cands] of aliasCandidates) if (cands.size === 1 && !normToId.has(alias) && !ambiguous.has(alias)) normToId.set(alias, [...cands][0]);
  const resolveEnd = (x) => (G.hasNode(x) ? x : normToId.get(normalizeIdLocal(x)) ?? x);

  const edges = rawEdges
    .filter((e) => e && e.source !== undefined && e.target !== undefined)
    .sort((a, b) =>
      cmp(String(a.source), String(b.source)) ||
      cmp(String(a.target), String(b.target)) ||
      cmp(String(a.relation ?? ''), String(b.relation ?? '')));

  for (const edge of edges) {
    const src = resolveEnd(edge.source);
    const tgt = resolveEnd(edge.target);
    if (!G.hasNode(src) || !G.hasNode(tgt)) continue; // colgante o externa

    const attrs = {};
    for (const [k, v] of Object.entries(edge)) {
      if (k === 'source' || k === 'target' || k === 'target_file' || k === 'local_alias') continue;
      attrs[k] = v;
    }
    for (const k of ['weight', 'confidence_score']) if (k in attrs) attrs[k] = numField(attrs[k]);
    if (!attrs.source_file) attrs.source_file = G.node(src).source_file || G.node(tgt).source_file || '';
    if (typeof attrs.source_file === 'string') attrs.source_file = attrs.source_file.replace(/\\/g, '/');

    const rel = attrs.relation;
    if (rel === 'calls' || rel === 'imports' || rel === 'imports_from' || rel === 'references') {
      const se = extOf(G.node(src).source_file);
      const te = extOf(G.node(tgt).source_file);
      const sf = EDGE_LANG_FAMILY[se];
      const tf = EDGE_LANG_FAMILY[te];
      if (rel === 'calls') {
        if (attrs.confidence === 'INFERRED' && se && te && sf !== tf) continue;
      } else if (sf !== undefined && tf !== undefined && sf !== tf) continue;
    }
    if (src === tgt && (rel === 'imports' || rel === 'imports_from' || rel === 're_exports')) continue;

    attrs._src = src;
    attrs._tgt = tgt;
    const existing = G.edgeData(src, tgt);
    if (existing && existing.relation === attrs.relation && existing._src === tgt && existing._tgt === src) continue;
    G.addEdge(src, tgt, attrs);
  }
  disambiguateFileNodeLabels(G);
  return G;
}

/** Reconstruye un Graph desde graph.json (node_link_data, `links` o `edges`). */
export function graphFromJson(data) {
  const G = new Graph();
  for (const n of data.nodes ?? []) {
    const { id, ...attrs } = n;
    G.addNode(id, attrs);
  }
  for (const l of data.links ?? data.edges ?? []) {
    const { source, target, ...attrs } = l;
    if (!G.hasNode(source) || !G.hasNode(target)) continue;
    attrs._src = source;
    attrs._tgt = target;
    G.addEdge(source, target, attrs);
  }
  if (data.hyperedges?.length) G.graph.hyperedges = data.hyperedges;
  return G;
}

export { CONFIDENCE_SCORE_DEFAULTS };
