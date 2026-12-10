// Detección de comunidades: port línea a línea de networkx.louvain_communities (3.6.1; seed 42,
// resolución 1, umbral 1e-4, max_level 10) sobre el MT19937 de Python (src/rng.js) + el
// post-proceso de graphify/cluster.py (_partition, cluster, _split_community).
// Lógica portada de Graphify 0.9.29 (Apache-2.0); ver NOTICE.
import { internalEdgeCount } from './build.js';
import { PyRandom, PySet, setPyHashSeed } from './rng.js';

const MAX_COMMUNITY_FRACTION = 0.25;
const MIN_SPLIT_SIZE = 10;
const COHESION_SPLIT_THRESHOLD = 0.05;
const COHESION_SPLIT_MIN_SIZE = 50;

// Orden de str de Python (por punto de código; JS compara por unidad UTF-16).
const fixUnit = (c) => (c >= 0xe000 ? c - 0x800 : c >= 0xd800 ? c + 0x2000 : c);
function cmp(a, b) {
  if (a === b) return 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a.charCodeAt(i);
    const y = b.charCodeAt(i);
    if (x !== y) return fixUnit(x) < fixUnit(y) ? -1 : 1;
  }
  return a.length < b.length ? -1 : a.length > b.length ? 1 : 0;
}

/** Grafo ponderado no dirigido mínimo con la semántica de dicts de networkx.Graph. */
class WGraph {
  constructor() {
    this.adj = new Map(); // nodo -> Map<vecino, peso>
    this.attrs = new Map(); // nodo -> PySet de nodos originales (solo grafos agregados)
  }
  addNode(u, nodes) {
    if (!this.adj.has(u)) this.adj.set(u, new Map());
    if (nodes) this.attrs.set(u, nodes);
  }
  addEdge(u, v, w) {
    this.adj.get(u).set(v, w);
    this.adj.get(v).set(u, w);
  }
  /** G.degree(weight="weight"): suma en orden de adyacencia + autolazo una vez más. */
  degree(u) {
    const nb = this.adj.get(u);
    let s = 0;
    for (const w of nb.values()) s += w;
    return nb.has(u) ? s + nb.get(u) : s;
  }
  /** G.edges(data="weight"): por nodo, vecinos aún no visitados. */
  edges() {
    const out = [];
    const seen = new Set();
    for (const [u, nb] of this.adj) {
      for (const [v, w] of nb) if (!seen.has(v)) out.push([u, v, w]);
      seen.add(u);
    }
    return out;
  }
}

/** networkx.community.modularity(G, communities, weight="weight", resolution). */
function modularity(G, communities, resolution) {
  const deg = new Map();
  let degSum = 0;
  for (const u of G.adj.keys()) {
    const d = G.degree(u);
    deg.set(u, d);
    degSum += d;
  }
  const m = degSum / 2;
  const norm = 1 / (degSum * degSum);
  let total = 0;
  for (const community of communities) {
    const comm = new PySet(community); // comm = set(community)
    let Lc = 0;
    const seen = new Set();
    for (const n of comm) {
      for (const [v, w] of G.adj.get(n)) if (!seen.has(v) && comm.has(v)) Lc += w;
      seen.add(n);
    }
    let ods = 0;
    for (const u of comm) ods += deg.get(u);
    total += Lc / m - resolution * ods * ods * norm;
  }
  return total;
}

/** louvain._one_level (no dirigido). Devuelve [partition, inner_partition, improvement]. */
function oneLevel(G, m, partition, resolution, rng) {
  const nodes = [...G.adj.keys()];
  const node2com = new Map(nodes.map((u, i) => [u, i]));
  const inner = nodes.map((u) => new PySet([u]));
  const degrees = new Map(nodes.map((u) => [u, G.degree(u)]));
  const Stot = nodes.map((u) => degrees.get(u));
  const nbrs = new Map();
  for (const u of nodes) {
    const nb = new Map();
    for (const [v, w] of G.adj.get(u)) if (v !== u) nb.set(v, w);
    nbrs.set(u, nb);
  }
  const randNodes = [...nodes];
  rng.shuffle(randNodes);
  const m2 = 2 * (m * m);
  let nbMoves = 1;
  let improvement = false;
  while (nbMoves > 0) {
    nbMoves = 0;
    for (const u of randNodes) {
      let bestMod = 0;
      let bestCom = node2com.get(u);
      const w2c = new Map();
      for (const [v, w] of nbrs.get(u)) {
        const c = node2com.get(v);
        w2c.set(c, (w2c.get(c) ?? 0) + w);
      }
      const degree = degrees.get(u);
      Stot[bestCom] -= degree;
      if (!w2c.has(bestCom)) w2c.set(bestCom, 0); // defaultdict: la lectura inserta
      const removeCost = -w2c.get(bestCom) / m + (resolution * (Stot[bestCom] * degree)) / m2;
      for (const [c, wt] of w2c) {
        const gain = removeCost + wt / m - (resolution * (Stot[c] * degree)) / m2;
        if (gain > bestMod) {
          bestMod = gain;
          bestCom = c;
        }
      }
      Stot[bestCom] += degree;
      const old = node2com.get(u);
      if (bestCom !== old) {
        const com = G.attrs.get(u) ?? new PySet([u]);
        partition[old].differenceUpdate(com);
        inner[old].delete(u);
        partition[bestCom].update(com);
        inner[bestCom].add(u);
        improvement = true;
        nbMoves++;
        node2com.set(u, bestCom);
      }
    }
  }
  return [partition.filter((x) => x.size), inner.filter((x) => x.size), improvement];
}

/** louvain._gen_graph */
function genGraph(G, partition) {
  const H = new WGraph();
  const node2com = new Map();
  partition.forEach((part, i) => {
    const nodes = new PySet();
    for (const node of part) {
      node2com.set(node, i);
      nodes.update(G.attrs.get(node) ?? new PySet([node]));
    }
    H.addNode(i, nodes);
  });
  for (const [n1, n2, wt] of G.edges()) {
    const c1 = node2com.get(n1);
    const c2 = node2com.get(n2);
    const temp = H.adj.get(c1).get(c2) ?? 0;
    H.addEdge(c1, c2, wt + temp);
  }
  return H;
}

/** nx.community.louvain_communities(G, seed=42, ...) sobre un WGraph; devuelve lista de Sets. */
function louvainCommunities(G, { resolution, threshold, maxLevel }) {
  const rng = new PyRandom(42);
  let partition = [...G.adj.keys()].map((u) => new PySet([u]));
  if ([...G.adj.values()].every((nb) => nb.size === 0)) return partition;
  let mod = modularity(G, partition, resolution);
  let graph = new WGraph();
  for (const u of G.adj.keys()) graph.addNode(u);
  for (const [u, v, w] of G.edges()) graph.addEdge(u, v, w);
  let sumDeg = 0;
  for (const u of graph.adj.keys()) sumDeg += graph.degree(u);
  const m = sumDeg / 2;
  if (!(m > 0)) return partition; // networkx fallaría con división por cero
  let inner;
  let improvement;
  [partition, inner, improvement] = oneLevel(graph, m, partition, resolution, rng);
  improvement = true;
  let last = partition;
  let yielded = 0;
  while (improvement) {
    last = partition.map((x) => x.copy());
    if (++yielded >= maxLevel) break;
    const newMod = modularity(graph, inner, resolution);
    if (newMod - mod <= threshold) break;
    mod = newMod;
    graph = genGraph(graph, inner);
    [partition, inner, improvement] = oneLevel(graph, m, partition, resolution, rng);
  }
  return last;
}

/**
 * Orden de iteración de nodos de `G.subgraph(ids)` en networkx (FilterAtlas.__iter__): si el
 * subconjunto es menos de la mitad del grafo, itera el `set` de Python (orden de tabla de CPython,
 * dependiente de PYTHONHASHSEED); si no, el orden de G. `ids` en el orden de entrada.
 */
function viewOrder(G, ids) {
  const keep = new PySet(ids);
  if (2 * keep.size < G.numberOfNodes) return [...keep];
  return G.nodes().filter((n) => keep.has(n));
}

/** G.edges() de la vista: orientación (u, v) según el orden de iteración de nodos de la vista. */
function viewEdges(G, order) {
  const keep = new Set(order);
  const out = [];
  const seen = new Set();
  for (const u of order) {
    for (const [v, d] of G._adj.get(u)) if (keep.has(v) && !seen.has(v)) out.push([u, v, d]);
    seen.add(u);
  }
  return out;
}

/**
 * cluster._partition: grafo estable (nodos y aristas ordenados como str de Python) y Louvain.
 * `ids` (opcional) = subgrafo inducido por esos nodos. Devuelve Map<nodeId, comunidad:int>.
 */
export function louvain(G, { resolution = 1.0, threshold = 1e-4, maxLevel = 10, ids: subIds } = {}) {
  const order = subIds ? viewOrder(G, subIds) : G.nodes();
  const edges = subIds ? viewEdges(G, order) : G.edges();
  const rows = [];
  for (const [u, v, d] of edges) {
    const w = Number.isFinite(d?.weight) ? d.weight : 1;
    rows.push([u, v, w]);
  }
  rows.sort((x, y) => cmp(x[0], y[0]) || cmp(x[1], y[1]));
  const stable = new WGraph();
  for (const id of [...order].sort(cmp)) stable.addNode(id);
  for (const [u, v, w] of rows) stable.addEdge(u, v, w);
  const out = new Map();
  const comms = louvainCommunities(stable, { resolution, threshold, maxLevel });
  comms.forEach((c, cid) => {
    for (const n of c) out.set(n, cid);
  });
  return out;
}

/** Comparación de tuplas de str de Python (ya ordenadas). */
function tupleCmp(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const c = cmp(a[i], b[i]);
    if (c) return c;
  }
  return a.length - b.length;
}

function partitionGroups(G, ids, resolution = 1.0) {
  const part = louvain(G, { resolution, ids });
  const groups = new Map();
  for (const [n, c] of part) {
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c).push(n);
  }
  return [...groups.values()];
}

/** Cohesión: aristas internas reales / máximas posibles (cluster.py:cohesion_score). */
export function cohesion(G, nodes) {
  const n = nodes.length;
  if (n <= 1) return 1.0;
  const possible = (n * (n - 1)) / 2;
  return internalEdgeCount(G, nodes) / possible;
}

export function scoreAll(G, communities) {
  const out = new Map();
  for (const [cid, nodes] of communities) out.set(cid, cohesion(G, nodes));
  return out;
}

function splitCommunity(G, nodes) {
  if (G.subgraph(nodes).numberOfEdges === 0) return [...nodes].sort(cmp).map((n) => [n]);
  const groups = partitionGroups(G, nodes);
  if (groups.length <= 1) return [[...nodes].sort(cmp)];
  return groups.map((g) => g.sort(cmp));
}

/** Etiquetas por hub: nodo de mayor grado (desempate por id), sin "()" final (cluster.py:80-107). */
export function labelCommunities(G, communities) {
  const labels = new Map();
  for (const [cid, members] of communities) {
    const present = members.filter((n) => G.hasNode(n));
    if (!present.length) {
      labels.set(cid, `Community ${cid}`);
      continue;
    }
    let hub = present[0];
    for (const n of present) {
      const dn = G.degree(n);
      const dh = G.degree(hub);
      if (dn > dh || (dn === dh && cmp(n, hub) < 0)) hub = n;
    }
    let name = String(G.node(hub).label || hub).trim();
    if (name.endsWith('()')) name = name.slice(0, -2);
    labels.set(cid, name || `Community ${cid}`);
  }
  return labels;
}

/**
 * cluster(graph) -> {communities: Map<cid, nodeId[]>, labels: Map<cid, string>}
 * cid 0 = comunidad más grande; miembros ordenados.
 */
export function cluster(G, { resolution = 1.0, hashSeed = 0 } = {}) {
  setPyHashSeed(hashSeed);
  if (G.numberOfNodes === 0) return { communities: new Map(), labels: new Map() };
  if (G.numberOfEdges === 0) {
    const communities = new Map(G.nodes().sort(cmp).map((n, i) => [i, [n]]));
    return { communities, labels: labelCommunities(G, communities) };
  }
  const isolates = G.nodes().filter((n) => G.degree(n) === 0);
  const connected = G.nodes().filter((n) => G.degree(n) > 0);
  const raw = [];
  if (connected.length) raw.push(...partitionGroups(G, connected, resolution));
  for (const n of isolates) raw.push([n]);

  const maxSize = Math.max(MIN_SPLIT_SIZE, Math.floor(G.numberOfNodes * MAX_COMMUNITY_FRACTION));
  let final = [];
  for (const nodes of raw) {
    if (nodes.length > maxSize) final.push(...splitCommunity(G, nodes));
    else final.push(nodes);
  }
  const second = [];
  for (const nodes of final) {
    if (nodes.length >= COHESION_SPLIT_MIN_SIZE && cohesion(G, nodes) < COHESION_SPLIT_THRESHOLD) {
      const splits = splitCommunity(G, nodes);
      if (splits.length > 1) second.push(...splits);
      else second.push(nodes);
    } else second.push(nodes);
  }
  final = second.map((nodes) => [...nodes].sort(cmp));
  final.sort((a, b) => b.length - a.length || tupleCmp(a, b));
  const communities = new Map(final.map((nodes, i) => [i, nodes]));
  return { communities, labels: labelCommunities(G, communities) };
}
