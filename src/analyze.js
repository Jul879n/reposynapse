// Análisis del grafo: nodos dios, conexiones sorprendentes, ciclos de import (graphify/analyze.py).
// Lógica portada de Graphify 0.9.29 (Apache-2.0); ver NOTICE.
import { cmp, isFileNodeLabel } from './build.js';

const BUILTIN_NOISE_LABELS = new Set([
  'str', 'int', 'float', 'bool', 'bytes', 'bytearray', 'complex', 'object', 'True', 'False',
  'MagicMock', 'Mock', 'AsyncMock', 'NonCallableMock', 'NonCallableMagicMock', 'PropertyMock', 'patch', 'sentinel',
  'Path', 'Any', 'Optional', 'List', 'Dict', 'Set', 'Tuple', 'Union', 'Callable', 'Type', 'ClassVar', 'Final',
  'Literal', 'Protocol', 'Counter', 'defaultdict', 'OrderedDict', 'datetime', 'Enum',
  'os', 'sys', 're', 'json', 'io', 'abc', 'typing',
  'Foundation', 'SwiftUI', 'UIKit', 'AppKit', 'Combine',
  'String', 'Int', 'Double', 'Float', 'Bool', 'Data', 'URL', 'Date', 'UUID',
  'Sendable', 'Codable', 'Decodable', 'Encodable', 'Equatable', 'Hashable',
  'Identifiable', 'Comparable', 'AnyObject', 'Error', 'LocalizedError',
  'NSObject', 'NSString', 'NSError', 'NSLock', 'View', 'Color', 'Font', 'DispatchQueue',
]);

const LANG_FAMILY = {};
for (const [fam, exts] of Object.entries({
  python: ['.py', '.pyw'],
  js: ['.js', '.jsx', '.mjs', '.cjs', '.ejs', '.ts', '.tsx', '.mts', '.cts', '.vue', '.svelte'],
  go: ['.go'], rust: ['.rs'], jvm: ['.java', '.kt', '.kts', '.scala'],
  c: ['.c', '.h', '.cpp', '.cc', '.cxx', '.hpp'], ruby: ['.rb', '.rake'], swift: ['.swift'],
  dotnet: ['.cs'], php: ['.php'], r: ['.r'],
})) for (const e of exts) LANG_FAMILY[e] = fam;

const CODE_EXTENSIONS = new Set(['.py', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.ejs', '.go', '.rs',
  '.java', '.groovy', '.gradle', '.cpp', '.cc', '.cxx', '.c', '.h', '.hpp', '.cu', '.cuh', '.rb', '.rake', '.swift',
  '.kt', '.kts', '.cs', '.scala', '.php', '.lua', '.zig', '.sh', '.bash', '.json', '.vue', '.svelte', '.astro', '.dart',
  '.sql', '.r']);
const PAPER_EXTENSIONS = new Set(['.pdf']);
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);
const JSON_NOISE_LABELS = new Set(['start', 'end', 'name', 'id', 'type', 'properties', 'value', 'key', 'data', 'items',
  'title', 'description', 'version', 'dependencies', 'devdependencies', 'peerdependencies', 'optionaldependencies',
  'bundleddependencies', 'bundledependencies']);

const extOf = (p) => {
  const base = String(p || '').split('/').pop();
  const i = base.lastIndexOf('.');
  return i >= 0 ? base.slice(i).toLowerCase() : '';
};

function crossLanguage(a, b) {
  const fa = LANG_FAMILY[extOf(a)];
  const fb = LANG_FAMILY[extOf(b)];
  if (fa === undefined || fb === undefined) return false;
  return fa !== fb;
}

/** Nodo archivo o stub de método/función (analyze.py:63-97). */
export function isFileNode(G, id) {
  const a = G.node(id);
  const label = a?.label ?? '';
  if (!label) return false;
  if (a.source_file && isFileNodeLabel(label, a.source_file)) return true;
  if (label.startsWith('.') && label.endsWith('()')) return true;
  if (label.endsWith('()') && G.degree(id) <= 1) return true;
  return false;
}

/** Nodo concepto: sin source_file o sin extensión (analyze.py:165-179). */
export function isConceptNode(G, id) {
  const src = G.node(id)?.source_file ?? '';
  if (!src) return true;
  return !src.split('/').pop().includes('.');
}

function isJsonKeyNode(G, id) {
  const a = G.node(id);
  const src = String(a?.source_file ?? '').toLowerCase();
  if (!src.endsWith('.json')) return false;
  return JSON_NOISE_LABELS.has(String(a.label ?? '').trim().toLowerCase());
}

/** godNodes(graph, n) -> [{id, label, degree}] (analyze.py:109-130). Desempate por orden de inserción. */
export function godNodes(G, n = 10) {
  const ranked = G.nodes().map((id, i) => [id, G.degree(id), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]);
  const out = [];
  for (const [id, deg] of ranked) {
    if (isFileNode(G, id) || isConceptNode(G, id) || isJsonKeyNode(G, id)) continue;
    const label = G.node(id).label ?? id;
    if (BUILTIN_NOISE_LABELS.has(G.node(id).label ?? '')) continue;
    out.push({ id, label, degree: deg });
    if (out.length >= n) break;
  }
  return out;
}

function nodeCommunityMap(communities) {
  const m = new Map();
  for (const [cid, nodes] of communities ?? []) for (const n of nodes) m.set(n, cid);
  return m;
}

function fileCategory(p) {
  const e = extOf(p);
  if (CODE_EXTENSIONS.has(e)) return 'code';
  if (PAPER_EXTENSIONS.has(e)) return 'paper';
  if (IMAGE_EXTENSIONS.has(e)) return 'image';
  return 'doc';
}

const topDir = (p) => (p.includes('/') ? p.split('/')[0] : p);

function surpriseScore(G, u, v, data, nodeCom, us, vs, degrees) {
  let score = 0;
  const reasons = [];
  const conf = data.confidence ?? 'EXTRACTED';
  const relation = data.relation ?? '';
  let bonus = { AMBIGUOUS: 3, INFERRED: 2, EXTRACTED: 1 }[conf] ?? 1;
  const cu = fileCategory(us);
  const cv = fileCategory(vs);
  const suppress = conf === 'INFERRED' && (relation === 'calls' || relation === 'uses') &&
    (crossLanguage(us, vs) || (cu !== cv && (cu === 'code' || cv === 'code') && (cu === 'doc' || cv === 'doc')));
  if (suppress) bonus = 0;
  score += bonus;
  if (conf === 'AMBIGUOUS' || conf === 'INFERRED') reasons.push(`${conf.toLowerCase()} connection - not explicitly stated in source`);
  if (cu !== cv && !suppress) {
    score += 2;
    reasons.push(`crosses file types (${cu} ↔ ${cv})`);
  }
  if (topDir(us) !== topDir(vs) && !suppress) {
    score += 2;
    reasons.push('connects across different repos/directories');
  }
  const a = nodeCom.get(u);
  const b = nodeCom.get(v);
  if (a !== undefined && b !== undefined && a !== b && !suppress) {
    score += 1;
    reasons.push('bridges separate communities');
  }
  const du = degrees.get(u);
  const dv = degrees.get(v);
  if (Math.min(du, dv) <= 2 && Math.max(du, dv) >= 5) {
    score += 1;
    const per = du <= 2 ? G.node(u).label ?? u : G.node(v).label ?? v;
    const hub = du <= 2 ? G.node(v).label ?? v : G.node(u).label ?? u;
    reasons.push(`peripheral node \`${per}\` unexpectedly reaches hub \`${hub}\``);
  }
  return [score, reasons];
}

function trueEnds(G, u, v, d) {
  const s = d._src !== undefined && G.hasNode(d._src) ? d._src : u;
  const t = d._tgt !== undefined && G.hasNode(d._tgt) ? d._tgt : v;
  return [s, t];
}

function crossCommunitySurprises(G, communities, topN) {
  if (!communities || communities.size === 0) return []; // sin betweenness (no portado): ver reporte
  const nodeCom = nodeCommunityMap(communities);
  const found = [];
  for (const [u, v, d] of G.edges()) {
    const a = nodeCom.get(u);
    const b = nodeCom.get(v);
    if (a === undefined || b === undefined || a === b) continue;
    if (isFileNode(G, u) || isFileNode(G, v)) continue;
    const relation = d.relation ?? '';
    if (['imports', 'imports_from', 'contains', 'method'].includes(relation)) continue;
    const [s, t] = trueEnds(G, u, v, d);
    found.push({
      source: G.node(s).label ?? s,
      target: G.node(t).label ?? t,
      source_files: [G.node(s).source_file ?? '', G.node(t).source_file ?? ''],
      confidence: d.confidence ?? 'EXTRACTED',
      relation,
      note: `Bridges community ${a} → community ${b}`,
      _pair: `${Math.min(a, b)}:${Math.max(a, b)}`,
    });
  }
  const order = { AMBIGUOUS: 0, INFERRED: 1, EXTRACTED: 2 };
  found.sort((x, y) => (order[x.confidence] ?? 3) - (order[y.confidence] ?? 3));
  const seen = new Set();
  const out = [];
  for (const s of found) {
    if (seen.has(s._pair)) continue;
    seen.add(s._pair);
    const { _pair, ...rest } = s;
    out.push(rest);
  }
  return out.slice(0, topN);
}

/** surprisingConnections(graph, communities, n) (analyze.py:133-162,277-337). */
export function surprisingConnections(G, communities, topN = 5) {
  const files = new Set();
  for (const id of G.nodes()) if (G.node(id).source_file) files.add(G.node(id).source_file);
  if (files.size <= 1) return crossCommunitySurprises(G, communities, topN);
  const nodeCom = nodeCommunityMap(communities);
  const degrees = new Map(G.nodes().map((id) => [id, G.degree(id)]));
  const cands = [];
  for (const [u, v, d] of G.edges()) {
    const relation = d.relation ?? '';
    if (['imports', 'imports_from', 'contains', 'method'].includes(relation)) continue;
    if (isConceptNode(G, u) || isConceptNode(G, v) || isFileNode(G, u) || isFileNode(G, v)) continue;
    const us = G.node(u).source_file ?? '';
    const vs = G.node(v).source_file ?? '';
    if (!us || !vs || us === vs) continue;
    const [score, reasons] = surpriseScore(G, u, v, d, nodeCom, us, vs, degrees);
    const [s, t] = trueEnds(G, u, v, d);
    cands.push({
      _score: score,
      source: G.node(s).label ?? s,
      target: G.node(t).label ?? t,
      source_files: [G.node(s).source_file ?? '', G.node(t).source_file ?? ''],
      confidence: d.confidence ?? 'EXTRACTED',
      relation,
      why: reasons.length ? reasons.join('; ') : 'cross-file semantic connection',
    });
  }
  // sort estable (Array.prototype.sort lo es en Node >= 11)
  cands.sort((a, b) => b._score - a._score);
  if (cands.length) return cands.slice(0, topN).map(({ _score, ...r }) => r);
  return crossCommunitySurprises(G, communities, topN);
}

/**
 * importCycles(graph, {maxCycleLength=5, topN=20}) -> [{cycle:[archivo...], length, why}]
 * Grafo dirigido a nivel de archivo desde imports_from / re_exports (analyze.py:640-749).
 */
export function importCycles(G, { maxCycleLength = 5, topN = 20 } = {}) {
  const fileOf = (id) => {
    const sf = G.node(id)?.source_file;
    return typeof sf === 'string' ? sf : '';
  };
  const out = new Map(); // archivo -> Set(archivos)
  for (const [u0, v0, d] of G.edges()) {
    if (d.relation !== 'imports_from' && d.relation !== 're_exports') continue;
    if (d.deferred) continue;
    if (typeof d.source_file !== 'string' || !d.source_file) continue;
    const [u, v] = trueEnds(G, u0, v0, d);
    const uf = fileOf(u);
    const vf = fileOf(v);
    let tgt;
    if (uf === d.source_file) tgt = vf;
    else if (vf === d.source_file) tgt = uf;
    else tgt = vf && vf !== d.source_file ? vf : uf;
    if (!tgt) continue;
    if (!out.has(d.source_file)) out.set(d.source_file, new Set());
    out.get(d.source_file).add(tgt);
    if (!out.has(tgt)) out.set(tgt, new Set());
  }
  if (out.size === 0) return [];
  const order = [...out.keys()].sort(cmp);
  const rank = new Map(order.map((f, i) => [f, i]));
  const adj = new Map(order.map((f) => [f, [...out.get(f)].sort(cmp)]));
  const cycles = [];
  const limit = topN * 10;
  // Cada ciclo se enumera una vez, desde su nodo mínimo (rotación normalizada, igual que Graphify).
  outer: for (const start of order) {
    const path = [start];
    const onPath = new Set([start]);
    const dfs = (node) => {
      for (const nx of adj.get(node)) {
        if (nx === start) {
          cycles.push(path.slice());
          if (cycles.length >= limit) return true;
        } else if (rank.get(nx) > rank.get(start) && !onPath.has(nx) && path.length < maxCycleLength) {
          path.push(nx);
          onPath.add(nx);
          if (dfs(nx)) return true;
          path.pop();
          onPath.delete(nx);
        }
      }
      return false;
    };
    if (dfs(start)) break outer;
  }
  cycles.sort((a, b) => a.length - b.length);
  return cycles.slice(0, topN).map((cycle) => ({ cycle, length: cycle.length, why: 'circular dependency' }));
}
