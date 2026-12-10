// Exportación a graph.json (node_link_data), puerto de graphify/export.py:159,289-320.
// Lógica portada de Graphify 0.9.29 (Apache-2.0); ver NOTICE.
import fs from 'node:fs';
import path from 'node:path';
import { CONFIDENCE_SCORE_DEFAULTS } from './build.js';

function toMap(x) {
  if (!x) return new Map();
  if (x instanceof Map) return x;
  return new Map(Object.entries(x).map(([k, v]) => [Number.isNaN(Number(k)) ? k : Number(k), v]));
}

function stripDiacritics(text) {
  return String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '');
}

/** Datos node_link_data listos para serializar (sin efectos en disco). */
export function toNodeLinkData(G, communities, { labels } = {}) {
  const comms = toMap(communities);
  const lab = toMap(labels);
  const nodeCom = new Map();
  for (const [cid, ids] of comms) for (const n of ids) nodeCom.set(n, cid);

  const nodes = G.nodes().map((id) => {
    const node = { ...G.node(id), id };
    const cid = nodeCom.get(id);
    node.community = cid === undefined ? null : cid;
    if (cid !== undefined && lab.size) node.community_name = lab.get(cid) ?? `Community ${cid}`;
    node.norm_label = stripDiacritics(node.label ?? '').toLowerCase();
    return node;
  });

  const links = G.edges().map(([u, v, d]) => {
    const { _src, _tgt, ...rest } = d;
    const link = { ...rest, source: u, target: v };
    if (!('confidence_score' in link)) link.confidence_score = CONFIDENCE_SCORE_DEFAULTS[link.confidence ?? 'EXTRACTED'] ?? 1.0;
    if (_src !== undefined && _tgt !== undefined) {
      link.source = _src;
      link.target = _tgt;
    }
    return link;
  });

  const { hyperedges, ...graphMeta } = G.graph ?? {};
  return { directed: false, multigraph: false, graph: graphMeta, nodes, links, hyperedges: hyperedges ?? [] };
}

/** JSON con indent 2 y ensure_ascii (como json.dump de Python), salvo flotantes enteros. */
export function stringifyGraph(data) {
  return JSON.stringify(data, null, 2).replace(/[\u0080-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

/** Cuenta de nodos de un graph.json existente: número, null (nada que proteger) o 'malformed'. */
export function existingNodeCount(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    return 'malformed';
  }
  if (!raw.trim()) return null;
  try {
    const nodes = JSON.parse(raw)?.nodes;
    return Array.isArray(nodes) ? nodes.length : 'malformed';
  } catch {
    return 'malformed';
  }
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* ya no existe */ }
    throw e;
  }
}

/**
 * toJson(graph, communities, outPath, {force, labels}) -> {written, reason?, nodes, links}
 * No sobrescribe un graph.json con más nodos (ni uno ilegible) salvo `force`.
 */
export function toJson(G, communities, outPath, { force = false, labels } = {}) {
  if (!force && fs.existsSync(outPath)) {
    const existing = existingNodeCount(outPath);
    if (existing === 'malformed') {
      return { written: false, reason: 'existing-unreadable', nodes: G.numberOfNodes, links: G.numberOfEdges };
    }
    if (existing !== null && G.numberOfNodes < existing) {
      return { written: false, reason: 'shrink', existing, nodes: G.numberOfNodes, links: G.numberOfEdges };
    }
  }
  const data = toNodeLinkData(G, communities, { labels });
  writeAtomic(outPath, stringifyGraph(data));
  return { written: true, nodes: data.nodes.length, links: data.links.length };
}

export { writeAtomic };
