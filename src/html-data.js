// Datos embebidos de `reposynapse html`: reduce graph.json a un payload compacto (y parcial si no cabe).
// Puro y determinista; la plantilla de la página vive en html.js.

export const DEFAULT_MAX_NODES = 8000;
export const TOP_PER_COMMUNITY = 60;
const COMM_CAP = 2000; // comunidades listadas; el resto se agrupa en «Otras»
const COMM_EDGE_CAP = 30000;
const LABEL_CAP = 200;

const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));

/**
 * buildPayload(graphData, {maxNodes, maxEdges, topPerCommunity}) -> {payload, partial, nodes, edges, communities, totalNodes, totalEdges}
 * Parcial si hay más de maxNodes nodos o maxEdges aristas: se conservan los K nodos de mayor grado por comunidad
 * (hasta maxNodes en total, de las comunidades mayores a las menores) y las aristas entre ellos.
 */
export function buildPayload(data, { maxNodes = DEFAULT_MAX_NODES, maxEdges = maxNodes * 5, topPerCommunity = TOP_PER_COMMUNITY } = {}) {
  const rawNodes = Array.isArray(data?.nodes) ? data.nodes : [];
  const rawLinks = Array.isArray(data?.links) ? data.links : Array.isArray(data?.edges) ? data.edges : [];
  const index = new Map();
  rawNodes.forEach((n, i) => { if (n && n.id !== undefined && !index.has(n.id)) index.set(n.id, i); });
  const links = [];
  for (const l of rawLinks) {
    const s = index.get(l?.source);
    const t = index.get(l?.target);
    if (s === undefined || t === undefined || s === t) continue;
    links.push([s, t, str(l.relation) || 'related', str(l.confidence) || 'EXTRACTED']);
  }
  const deg = new Int32Array(rawNodes.length);
  for (const [s, t] of links) { deg[s]++; deg[t]++; }

  // Comunidades (clave null = sin comunidad), de mayor a menor.
  const groups = new Map();
  rawNodes.forEach((n, i) => {
    const key = n?.community ?? null;
    let g = groups.get(key);
    if (!g) {
      g = { key, name: key === null ? 'Sin comunidad' : str(n.community_name) || `Comunidad ${key}`, nodes: [] };
      groups.set(key, g);
    }
    g.nodes.push(i);
  });
  const ordered = [...groups.values()].sort((a, b) => b.nodes.length - a.nodes.length || (a.key === null ? 1 : b.key === null ? -1 : a.key - b.key));
  const listed = ordered.slice(0, COMM_CAP);
  const rest = ordered.slice(COMM_CAP);
  const commOf = new Int32Array(rawNodes.length);
  listed.forEach((g, ci) => { for (const i of g.nodes) commOf[i] = ci; });
  const comms = listed.map((g) => [g.name, g.nodes.length]);
  if (rest.length) {
    const size = rest.reduce((s, g) => s + g.nodes.length, 0);
    comms.push([`Otras ${rest.length} comunidades pequeñas`, size]);
    for (const g of rest) for (const i of g.nodes) commOf[i] = comms.length - 1;
  }

  const partial = rawNodes.length > maxNodes || links.length > maxEdges;
  let chosen;
  if (!partial) chosen = rawNodes.map((_, i) => i);
  else {
    chosen = [];
    for (const g of listed) {
      const take = Math.min(topPerCommunity, g.nodes.length, maxNodes - chosen.length);
      if (take <= 0) break;
      const top = g.nodes.slice().sort((a, b) => deg[b] - deg[a] || a - b).slice(0, take);
      chosen.push(...top);
    }
    chosen.sort((a, b) => a - b);
  }
  const slot = new Int32Array(rawNodes.length).fill(-1);
  chosen.forEach((g, i) => { slot[g] = i; });

  let kept = links.filter(([s, t]) => slot[s] >= 0 && slot[t] >= 0);
  if (kept.length > maxEdges) {
    kept = kept.map((l, i) => ({ l, i, w: deg[l[0]] + deg[l[1]] })).sort((a, b) => b.w - a.w || a.i - b.i).slice(0, maxEdges).sort((a, b) => a.i - b.i).map((x) => x.l);
  }

  const tally = (list) => {
    const m = new Map();
    for (const v of list) m.set(v, (m.get(v) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map((x) => x[0]);
  };
  const rels = tally(kept.map((l) => l[2]));
  const confs = tally(links.map((l) => l[3]));
  const relIdx = new Map(rels.map((r, i) => [r, i]));
  const confIdx = new Map(confs.map((c, i) => [c, i]));
  const fileList = [];
  const fileIdx = new Map();
  const nodes = chosen.map((g) => {
    const n = rawNodes[g];
    const f = str(n.source_file);
    if (!fileIdx.has(f)) { fileIdx.set(f, fileList.length); fileList.push(f); }
    const line = Number(/\d+/.exec(str(n.source_location))?.[0] ?? 0);
    return [str(n.label ?? n.id).slice(0, LABEL_CAP), fileIdx.get(f), line, commOf[g], deg[g]];
  });

  // Enlaces entre comunidades sobre el grafo completo.
  const pair = new Map();
  for (const [s, t] of links) {
    const a = commOf[s];
    const b = commOf[t];
    if (a === b) continue;
    const key = a < b ? a * 4096 + b : b * 4096 + a;
    pair.set(key, (pair.get(key) ?? 0) + 1);
  }
  const commEdges = [...pair].sort((x, y) => y[1] - x[1] || x[0] - y[0]).slice(0, COMM_EDGE_CAP).map(([key, c]) => [Math.floor(key / 4096), key % 4096, c]);

  const payload = {
    v: 1,
    r: rels,
    k: confs,
    f: fileList,
    c: comms,
    n: nodes,
    e: kept.map(([s, t, r, c]) => [slot[s], slot[t], relIdx.get(r), confIdx.get(c)]),
    ce: commEdges,
    total: { nodes: rawNodes.length, edges: links.length, communities: ordered.length },
    partial: partial ? { shown: nodes.length, total: rawNodes.length } : null,
  };
  return { payload, partial, nodes: nodes.length, edges: kept.length, communities: ordered.length, totalNodes: rawNodes.length, totalEdges: links.length };
}

/** JSON apto para ir dentro de <script>: escapa < > & U+2028 U+2029 y «://» (nada puede cerrar el script ni abrir comentarios HTML). */
export function safeJson(value) {
  return JSON.stringify(value)
    .replace(/[<>&\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
    .replace(/:\/\//g, ':\\/\\/');
}
