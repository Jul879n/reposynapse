// query / path / explain sobre un Graph cargado (port de graphify/serve.py: _score_query, _pick_seeds,
// _bfs, _dfs, _subgraph_to_text, _find_node, shortest_path). El texto lo arma format.js.
// No portado: prefiltro de trigramas (solo rendimiento), segmentación china, filtros de contexto,
// overlay de memoria de trabajo, y la heurística _pick_scored_endpoint de path (se usa el mejor puntaje).
// Lógica portada de Graphify 0.9.29 (Apache-2.0); ver NOTICE.
import { cmp, isFileNodeLabel } from './build.js';
import { DEFAULT_BUDGET, formatQuery, formatExplain, formatPath } from './format.js';

const EXACT = 1000.0;
const PREFIX = 100.0;
const SUBSTRING = 1.0;
const SOURCE = 0.5;

const STOPWORDS = new Set([
  'how', 'what', 'why', 'when', 'where', 'which', 'who', 'whom', 'whose', 'does', 'did', 'is', 'are', 'was', 'were',
  'be', 'been', 'being', 'can', 'could', 'should', 'would', 'will', 'shall', 'may', 'might', 'must', 'has', 'have',
  'had', 'the', 'and', 'but', 'not', 'for', 'from', 'with', 'without', 'into', 'onto', 'off', 'that', 'this',
  'these', 'those', 'there', 'here', 'its', 'their', 'them', 'they', 'about', 'any', 'all', 'some', 'work', 'works',
  'working',
  'der', 'die', 'das', 'den', 'dem', 'ein', 'eine', 'und', 'oder', 'nicht', 'wie', 'wer', 'wann', 'wo', 'warum',
  'wieso', 'welche', 'welcher', 'welches', 'ist', 'sind', 'wird', 'wurde', 'hat', 'haben', 'kann', 'koennen',
  'können', 'soll', 'muss', 'sich', 'bei', 'mit', 'von', 'fuer', 'für', 'ueber', 'über', 'nach', 'aus', 'gibt', 'es',
  'funktioniert', 'geaendert', 'geändert', 'aendert', 'ändert',
  'pourquoi', 'quand', 'quel', 'quelle', 'quels', 'quelles', 'quoi', 'qui', 'que', 'est', 'sont', 'fonctionne',
  'cette', 'dans', 'avec', 'où',
  'cómo', 'como', 'qué', 'cuál', 'cuáles', 'cuándo', 'dónde', 'donde', 'porque', 'por', 'para', 'funciona', 'está',
  'están', 'hay',
  'qual', 'quais', 'quando', 'onde', 'são', 'estão', 'tem', 'uma', 'não',
  'perché', 'cosa', 'quale', 'quali', 'dove', 'funziona', 'sono', 'che', 'della',
]);

const strip = (t) => String(t ?? '').normalize('NFKD').replace(/\p{M}/gu, '');
const searchTokens = (t) => strip(t).toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];

function isSearchable(term) {
  return /^[a-z]+$/.test(term) ? term.length > 2 : true;
}

/** Términos de la consulta sin palabras de relleno (serve._query_terms). */
export function queryTerms(question) {
  const terms = [];
  for (const raw of String(question).split(/\s+/).filter(Boolean)) {
    for (const tok of raw.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []) if (isSearchable(tok)) terms.push(tok);
  }
  const content = terms.filter((t) => !STOPWORDS.has(t));
  return content.length ? content : terms;
}

const normLabelOf = (a) => a.norm_label || strip(a.label ?? '').toLowerCase();

function computeIdf(G, terms) {
  const N = G.numberOfNodes || 1;
  const df = new Map(terms.map((t) => [t, G.docFreq ? G.docFreq(t) : 0]));
  if (!G.docFreq) {
    for (const id of G.nodes()) {
      const nl = normLabelOf(G.node(id));
      for (const t of terms) if (nl.includes(t)) df.set(t, df.get(t) + 1);
    }
  }
  return new Map(terms.map((t) => [t, Math.log(1 + N / (1 + df.get(t)))]));
}

/** Puntaje combinado (serve._score_query). Devuelve {ranked:[[score,id]], bestByTerm:Map}. */
export function scoreNodes(G, terms) {
  const normTerms = [...new Set(terms.flatMap((t) => searchTokens(t)))];
  const n = normTerms.length;
  const ranked = [];
  const bestByTerm = new Map();
  if (!n) return { ranked, bestByTerm };
  const idf = computeIdf(G, normTerms);
  const joined = normTerms.join(' ');
  const joinedW = Math.max(1.0, ...normTerms.map((t) => idf.get(t) ?? 1.0));
  // Con índice solo se puntúan las filas que contienen algún término.
  for (const id of G.candidates ? G.candidates(normTerms) : G.nodes()) {
    const a = G.node(id);
    const nl = normLabelOf(a);
    const bareLabel = nl.endsWith('()') ? nl.slice(0, -2) : nl;
    const labelTokens = searchTokens(a.label ?? '').join(' ');
    const source = String(a.source_file ?? '').toLowerCase();
    const nidLower = id.toLowerCase();
    let score = 0;
    if (joined) {
      if ([nl, bareLabel, labelTokens, nidLower].includes(joined)) score += EXACT * 10 * joinedW;
      else if (nl.startsWith(joined) || bareLabel.startsWith(joined) || labelTokens.startsWith(joined)) score += PREFIX * 10 * joinedW;
    }
    let matched = 0;
    let tiered = 0;
    for (const t of normTerms) {
      const w = idf.get(t) ?? 1.0;
      let tier = 0;
      let sub = 0;
      let src = 0;
      if (t === nl || t === bareLabel) {
        tier = EXACT * w;
        matched++;
      } else if (nl.startsWith(t) || bareLabel.startsWith(t)) {
        tier = PREFIX * w;
        matched++;
      } else if (nl.includes(t)) {
        sub = SUBSTRING * w;
        score += sub;
        matched++;
      }
      if (source.includes(t)) {
        src = SOURCE * w;
        score += src;
      }
      tiered += tier;
      let single;
      if ([nl, bareLabel, labelTokens, nidLower].includes(t)) single = EXACT * 10 * w;
      else if (nl.startsWith(t) || bareLabel.startsWith(t) || labelTokens.startsWith(t)) single = PREFIX * 10 * w;
      else single = 0;
      single += tier + sub + src;
      if (single > 0) {
        const key = [-single, -G.degree(id), String(a.label ?? id).length, id];
        const cur = bestByTerm.get(t);
        if (!cur || keyLess(key, cur.key)) bestByTerm.set(t, { key, id });
      }
    }
    if (tiered) score += tiered * (matched / n) ** 2;
    if (score > 0) ranked.push([score, id]);
  }
  ranked.sort((x, y) => y[0] - x[0] || String(G.node(x[1]).label ?? x[1]).length - String(G.node(y[1]).label ?? y[1]).length || cmp(x[1], y[1]));
  return { ranked, bestByTerm: new Map([...bestByTerm].map(([t, v]) => [t, v.id])) };
}

function keyLess(a, b) {
  for (let i = 0; i < a.length; i++) {
    const c = typeof a[i] === 'number' ? a[i] - b[i] : cmp(a[i], b[i]);
    if (c) return c < 0;
  }
  return false;
}

/** Selección de semillas (serve._pick_seeds). */
export function pickSeeds(G, ranked, bestByTerm, maxK = 3, gapRatio = 0.2) {
  if (!ranked.length) return [];
  const keyOf = (id) => normLabelOf(G.node(id)) || id;
  const top = ranked[0][0];
  const seeds = [];
  const seen = new Set();
  for (const [score, id] of ranked) {
    if (seeds.length >= maxK) break;
    if (seeds.length && score < top * gapRatio) break;
    const k = keyOf(id);
    if (seen.has(k)) continue;
    seen.add(k);
    seeds.push(id);
  }
  for (const t of [...bestByTerm.keys()].sort(cmp)) {
    const id = bestByTerm.get(t);
    const k = keyOf(id);
    if (!seeds.includes(id) && !seen.has(k)) {
      seen.add(k);
      seeds.push(id);
    }
  }
  return seeds;
}

function hubThreshold(G) {
  if (G.hubThreshold) return G.hubThreshold();
  const deg = G.nodes().map((n) => G.degree(n)).sort((a, b) => a - b);
  if (!deg.length) return 50;
  return Math.max(50, deg[Math.floor(deg.length * 0.99)] ?? 0);
}

function bfs(G, start, depth) {
  const hub = hubThreshold(G);
  const seedSet = new Set(start);
  const visited = new Set(start);
  let frontier = [...start];
  const edges = [];
  for (let i = 0; i < depth; i++) {
    const next = new Set();
    for (const n of frontier) {
      if (!seedSet.has(n) && G.degree(n) >= hub) continue;
      for (const nb of G.neighbors(n)) {
        if (!visited.has(nb)) {
          next.add(nb);
          edges.push([n, nb]);
        }
      }
    }
    for (const n of next) visited.add(n);
    frontier = [...next];
  }
  return { nodes: visited, edges };
}

function dfs(G, start, depth) {
  const hub = hubThreshold(G);
  const seedSet = new Set(start);
  const visited = new Set();
  const edges = [];
  const stack = [...start].reverse().map((n) => [n, 0]);
  while (stack.length) {
    const [node, d] = stack.pop();
    if (visited.has(node) || d > depth) continue;
    visited.add(node);
    if (!seedSet.has(node) && G.degree(node) >= hub) continue;
    for (const nb of G.neighbors(node)) {
      if (!visited.has(nb)) {
        stack.push([nb, d + 1]);
        edges.push([node, nb]);
      }
    }
  }
  return { nodes: visited, edges };
}

function orient(G, u, v) {
  const d = G.edgeData(u, v) ?? {};
  let s = d._src ?? u;
  let t = d._tgt ?? v;
  if (!((s === u && t === v) || (s === v && t === u))) {
    s = u;
    t = v;
  }
  return [s, t, d];
}

function nodeRecord(G, id) {
  const a = G.node(id);
  return {
    id,
    label: a.label ?? id,
    source_file: a.source_file ?? '',
    source_location: a.source_location ?? '',
    community: a.community_name ?? a.community ?? null,
  };
}

/** Nodos del subgrafo en orden de relevancia (semillas, distancia, grado) y sus aristas orientadas. */
function subgraphRecords(G, nodes, edges, seeds) {
  const seedSet = new Set(seeds);
  const seedHits = seeds.filter((n) => nodes.has(n));
  const dist = new Map(seedHits.map((n) => [n, 0]));
  let frontier = seedHits;
  let hop = 0;
  while (frontier.length) {
    hop++;
    const nxt = [];
    for (const n of frontier) for (const nb of G.neighbors(n)) if (nodes.has(nb) && !dist.has(nb)) { dist.set(nb, hop); nxt.push(nb); }
    frontier = nxt;
  }
  const rest = [...nodes].filter((n) => !seedSet.has(n)).sort((a, b) =>
    (dist.get(a) ?? 1 << 30) - (dist.get(b) ?? 1 << 30) || G.degree(b) - G.degree(a) || cmp(a, b));
  const ordered = [...seedHits, ...rest];
  const edgeRecs = [];
  for (const [u, v] of edges) {
    if (!nodes.has(u) || !nodes.has(v)) continue;
    const [s, t, d] = orient(G, u, v);
    edgeRecs.push({ source: s, target: t, relation: d.relation ?? '', confidence: d.confidence ?? '' });
  }
  return { ordered, seeds: seedHits.length, edges: edgeRecs };
}

/** query(graph, q, {dfs, budget, depth}) -> {found, mode, depth, start, text, nodes, edges, truncated} */
export function query(G, q, { dfs: useDfs = false, budget = DEFAULT_BUDGET, depth = 3 } = {}) {
  const { ranked, bestByTerm } = scoreNodes(G, queryTerms(q));
  const seeds = pickSeeds(G, ranked, bestByTerm);
  const mode = useDfs ? 'dfs' : 'bfs';
  if (!seeds.length) return { found: false, mode, depth, start: [], text: 'No matching nodes found.', nodes: [], edges: [], truncated: false };
  const found = useDfs ? dfs(G, seeds, depth) : bfs(G, seeds, depth);
  const sub = subgraphRecords(G, found.nodes, found.edges, seeds);
  const start = seeds.map((s) => G.node(s).label ?? s);
  const shown = sub.ordered.map((id) => {
    const a = G.node(id);
    return { ...a, id, label: a.label ?? id, isFile: isFileNodeLabel(String(a.label ?? ''), String(a.source_file ?? '')) };
  });
  const { text, truncated } = formatQuery({ start, nodes: shown, edges: sub.edges, seeds: sub.seeds, budget });
  return { found: true, mode, depth, start, text, nodes: sub.ordered.map((id) => nodeRecord(G, id)), edges: sub.edges, truncated };
}

/** Resolución de un nodo por texto (serve._find_node): archivo, exacto, prefijo, subcadena. */
export function findNodes(G, label) {
  const term = searchTokens(label).join(' ');
  if (!term) return [];
  const normQuery = strip(label).toLowerCase().trim();
  const sourceExact = [];
  const exact = [];
  const prefix = [];
  const substring = [];
  for (const id of G.candidates ? G.candidates(searchTokens(label)) : G.nodes()) {
    const a = G.node(id);
    const nl = normLabelOf(a);
    const bare = nl.endsWith('()') ? nl.slice(0, -2) : nl;
    const lt = searchTokens(a.label ?? '').join(' ');
    const st = searchTokens(a.source_file ?? '').join(' ');
    const nid = id.toLowerCase();
    if (term === st) sourceExact.push(id);
    else if ([nl, bare, lt, nid].includes(term) || normQuery === nl || normQuery === bare) exact.push(id);
    else if (nl.startsWith(term) || bare.startsWith(term) || lt.startsWith(term) || nid.startsWith(term) || nl.startsWith(normQuery) || bare.startsWith(normQuery)) prefix.push(id);
    else if (nl.includes(term) || lt.includes(term) || nl.includes(normQuery)) substring.push(id);
  }
  return [...sourceExact, ...exact, ...prefix, ...substring];
}

function resolveEndpoint(G, text) {
  const found = findNodes(G, text);
  if (found.length) return found[0];
  const { ranked } = scoreNodes(G, queryTerms(text));
  return ranked.length ? ranked[0][1] : null;
}

/** findPath(graph, a, b, {maxHops}) -> {found, reason?, hops, path:[{id,label}], steps, text} */
export function findPath(G, a, b, { maxHops = 8 } = {}) {
  const src = resolveEndpoint(G, a);
  const tgt = resolveEndpoint(G, b);
  const miss = (reason, text) => ({ found: false, reason, hops: 0, path: [], steps: [], text });
  if (src === null) return miss('no-source', `No node matching source '${a}' found.`);
  if (tgt === null) return miss('no-target', `No node matching target '${b}' found.`);
  if (src === tgt) return miss('same-node', `'${a}' and '${b}' both resolved to the same node '${src}'. Use a more specific label or the exact node ID.`);
  // BFS con vecinos ordenados: camino canónico entre empates.
  const prev = new Map([[src, null]]);
  let frontier = [src];
  while (frontier.length && !prev.has(tgt)) {
    const next = [];
    for (const u of frontier) {
      for (const v of G.neighbors(u).sort(cmp)) {
        if (!prev.has(v)) { prev.set(v, u); next.push(v); }
      }
    }
    frontier = next;
  }
  const lab = (id) => G.node(id).label ?? id;
  if (!prev.has(tgt)) return miss('no-path', `No path found between '${lab(src)}' and '${lab(tgt)}'.`);
  const ids = [];
  for (let x = tgt; x !== null; x = prev.get(x)) ids.unshift(x);
  const hops = ids.length - 1;
  if (hops > maxHops) return { ...miss('too-long', `Path exceeds max_hops=${maxHops} (${hops} hops found).`), hops };
  const steps = [];
  for (let i = 0; i < hops; i++) {
    const [s, , d] = orient(G, ids[i], ids[i + 1]);
    steps.push({ from: ids[i], to: ids[i + 1], relation: d.relation ?? '', confidence: d.confidence ?? '', forward: s === ids[i] });
  }
  const path = ids.map((id) => ({ id, label: lab(id) }));
  return { found: true, hops, path, steps, text: formatPath(path.map((p) => p.label), steps) };
}

/** explain(graph, x) -> {found, node, connections, text} */
export function explain(G, x) {
  const id = resolveEndpoint(G, x);
  if (id === null) return { found: false, node: null, connections: [], text: `No node matching '${x}'` };
  const a = G.node(id);
  const conns = connectionsOf(G, id);
  const text = formatExplain({ ...a, label: a.label ?? id }, G.degree(id), conns.map((c) => ({ ...c, node: { ...G.node(c.id), label: c.label } })));
  return { found: true, node: { ...nodeRecord(G, id), degree: G.degree(id), file_type: a.file_type ?? '' }, connections: conns, text };
}

/** Vecinos de un nodo con relación y dirección, en orden estable. */
export function connectionsOf(G, id) {
  return G.neighbors(id).map((nb) => {
    const [s, , d] = orient(G, id, nb);
    return {
      id: nb,
      label: G.node(nb).label ?? nb,
      relation: d.relation ?? '',
      confidence: d.confidence ?? '',
      direction: s === id ? 'out' : 'in',
      source_file: G.node(nb).source_file ?? '',
    };
  }).sort((p, q) => cmp(p.relation, q.relation) || cmp(p.label, q.label) || cmp(p.id, q.id));
}
