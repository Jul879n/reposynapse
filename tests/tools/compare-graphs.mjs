#!/usr/bin/env node
// Compara un graph.json (referencia Graphify) contra el nuestro.
// Uso: node compare-graphs.mjs <ref.json> <nuestro.json> [--json] [--profile fixture|real] [--exclude-ext json,md]
import { readFileSync } from 'node:fs';

const THRESHOLDS = {
  fixture: { nodes: 99, containsMethod: 99, imports: 97, inherits: 97, callsExtracted: 95, callsInferred: 85, confidence: 95, direction: 100, nmi: 0.8, god: 8 },
  real: { nodes: 95, containsMethod: 97, imports: 93, inherits: 93, callsExtracted: 88, callsInferred: 80, confidence: 95, direction: 100, nmi: 0.8, god: 8 },
};
const GROUPS = {
  containsMethod: ['contains', 'method'],
  imports: ['imports', 'imports_from', 're_exports'],
  inherits: ['inherits', 'implements', 'extends', 'mixes_in'],
};
const MAX_LIST = 20;

function parseArgs(argv) {
  const o = { json: false, profile: 'fixture', exclude: [], files: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (a === '--profile') o.profile = argv[++i];
    else if (a === '--exclude-ext') o.exclude = argv[++i].split(',').map((s) => '.' + s.replace(/^\./, ''));
    else o.files.push(a);
  }
  if (o.files.length !== 2 || !THRESHOLDS[o.profile]) {
    console.error('Uso: compare-graphs.mjs <ref.json> <nuestro.json> [--json] [--profile fixture|real] [--exclude-ext json,md]');
    process.exit(2);
  }
  return o;
}

const base = (p) => p.split('/').pop();

function load(path, exclude) {
  const g = JSON.parse(readFileSync(path, 'utf8'));
  const rawEdges = g.links ?? g.edges ?? [];
  const skip = (sf) => exclude.some((e) => (sf ?? '').endsWith(e));
  const nodes = new Map();
  for (const n of g.nodes ?? []) if (!skip(n.source_file)) nodes.set(n.id, n);
  const edges = new Map(); // clave -> arista
  const degree = new Map();
  const pairs = new Set();
  for (const e of rawEdges) {
    const s = e._src ?? e.source, t = e._tgt ?? e.target; // export.py restaura _src/_tgt en source/target
    if (!nodes.has(s) || !nodes.has(t)) continue;
    const key = `${[s, t].sort().join('\u0001')}\u0001${e.relation}`;
    if (!edges.has(key)) edges.set(key, { s, t, relation: e.relation, confidence: e.confidence, key });
    const pk = [s, t].sort().join('\u0001');
    if (!pairs.has(pk) && s !== t) { pairs.add(pk); degree.set(s, (degree.get(s) ?? 0) + 1); degree.set(t, (degree.get(t) ?? 0) + 1); }
  }
  // Tipo derivado (los nodos de Graphify no traen `type`): file | method | function | class
  const incoming = new Map();
  for (const e of edges.values()) if (e.relation === 'method' || e.relation === 'contains') {
    if (!incoming.has(e.t)) incoming.set(e.t, new Set());
    incoming.get(e.t).add(e.relation);
  }
  const kind = new Map();
  for (const n of nodes.values()) {
    const label = n.label ?? '', sf = n.source_file ?? '';
    let k;
    if (n.type) k = n.type;
    else if (sf && (label === base(sf) || sf.endsWith('/' + label) || sf === label) && !incoming.has(n.id)) k = 'file';
    else if (incoming.get(n.id)?.has('method')) k = 'method';
    else if (label.endsWith('()')) k = 'function';
    else if (incoming.has(n.id)) k = 'class';
    else k = 'other';
    kind.set(n.id, k);
  }
  return { nodes, edges, degree, kind };
}

function prf(refSet, ourSet) {
  let tp = 0;
  for (const k of ourSet) if (refSet.has(k)) tp++;
  return {
    ref: refSet.size, ours: ourSet.size, tp,
    precision: ourSet.size ? (100 * tp) / ourSet.size : refSet.size ? 0 : 100,
    recall: refSet.size ? (100 * tp) / refSet.size : ourSet.size ? 0 : 100,
  };
}

function entropy(counts, n) {
  let h = 0;
  for (const c of counts.values()) h -= (c / n) * Math.log(c / n);
  return h;
}
function nmi(a, b) { // a, b: Map id -> comunidad (mismos ids). Normalizacion por media aritmetica.
  const ids = [...a.keys()];
  const n = ids.length;
  if (!n) return 1;
  const ca = new Map(), cb = new Map(), cj = new Map();
  for (const id of ids) {
    const x = a.get(id), y = b.get(id);
    ca.set(x, (ca.get(x) ?? 0) + 1);
    cb.set(y, (cb.get(y) ?? 0) + 1);
    const j = `${x}\u0001${y}`;
    cj.set(j, (cj.get(j) ?? 0) + 1);
  }
  const ha = entropy(ca, n), hb = entropy(cb, n);
  let mi = 0;
  for (const [j, c] of cj) {
    const [x, y] = j.split('\u0001');
    mi += (c / n) * Math.log((c * n) / (ca.get(isNaN(x) ? x : Number(x)) * cb.get(isNaN(y) ? y : Number(y))));
  }
  if (ha === 0 && hb === 0) return 1;
  const d = (ha + hb) / 2;
  return d === 0 ? 0 : Math.max(0, Math.min(1, mi / d));
}

function godNodes(G, n = 10) {
  return [...G.degree.entries()]
    .filter(([id]) => {
      const nd = G.nodes.get(id), label = nd.label ?? '';
      return G.kind.get(id) !== 'file' && !(label.startsWith('.') && label.endsWith('()')) && !(nd.source_file ?? '').endsWith('.json');
    })
    .sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))
    .slice(0, n)
    .map(([id, d]) => ({ id, label: G.nodes.get(id).label, degree: d }));
}

function compare(ref, our) {
  const out = { nodes: {}, edges: {}, groups: {}, matched: {}, communities: {}, godNodes: {}, falsePositives: {}, falseNegatives: {} };
  const fp = (m, f) => [...m.keys()].filter((k) => !f.has(k));

  // Nodos: total y por tipo
  const refIds = new Set(ref.nodes.keys()), ourIds = new Set(our.nodes.keys());
  out.nodes.all = prf(refIds, ourIds);
  out.nodes.byKind = {};
  for (const k of ['file', 'class', 'function', 'method', 'other']) {
    const r = new Set([...refIds].filter((i) => ref.kind.get(i) === k));
    const o = new Set([...ourIds].filter((i) => our.kind.get(i) === k));
    if (r.size || o.size) out.nodes.byKind[k] = prf(r, o);
  }
  const fpN = fp(our.nodes, ref.nodes), fnN = fp(ref.nodes, our.nodes);
  out.falsePositives.nodes = fpN.slice(0, MAX_LIST).map((i) => `${i} [${our.kind.get(i)}] ${our.nodes.get(i).label}`);
  out.falseNegatives.nodes = fnN.slice(0, MAX_LIST).map((i) => `${i} [${ref.kind.get(i)}] ${ref.nodes.get(i).label}`);

  // Aristas: total y por relacion (clave = par no ordenado + relacion)
  const refK = new Set(ref.edges.keys()), ourK = new Set(our.edges.keys());
  out.edges.all = prf(refK, ourK);
  out.edges.byRelation = {};
  const rels = new Set([...ref.edges.values(), ...our.edges.values()].map((e) => e.relation));
  for (const rel of [...rels].sort()) {
    const r = new Set([...ref.edges.values()].filter((e) => e.relation === rel).map((e) => e.key));
    const o = new Set([...our.edges.values()].filter((e) => e.relation === rel).map((e) => e.key));
    out.edges.byRelation[rel] = prf(r, o);
  }
  // Grupos de umbrales. calls se separa por confianza (la de la referencia para recall, la nuestra para precision).
  const sel = (G, pred) => new Set([...G.edges.values()].filter(pred).map((e) => e.key));
  const defs = {
    containsMethod: (e) => GROUPS.containsMethod.includes(e.relation),
    imports: (e) => GROUPS.imports.includes(e.relation),
    inherits: (e) => GROUPS.inherits.includes(e.relation),
    callsExtracted: (e) => e.relation === 'calls' && e.confidence === 'EXTRACTED',
    callsInferred: (e) => (e.relation === 'calls' || e.relation === 'indirect_call') && e.confidence === 'INFERRED',
  };
  for (const [g, pred] of Object.entries(defs)) {
    const r = sel(ref, pred), o = sel(our, pred);
    out.groups[g] = prf(r, o);
  }
  const fpE = fp(our.edges, ref.edges), fnE = fp(ref.edges, our.edges);
  const fmt = (G, k) => { const e = G.edges.get(k); return `${e.relation} ${e.s} -> ${e.t} (${e.confidence})`; };
  const byRel = (keys, G) => {
    const o = {};
    for (const k of keys) { const r = G.edges.get(k).relation; (o[r] ??= []).length < MAX_LIST && o[r].push(fmt(G, k)); }
    return o;
  };
  out.falsePositives.edges = byRel(fpE, our);
  out.falseNegatives.edges = byRel(fnE, ref);

  // Confianza y direccion sobre aristas coincidentes
  let m = 0, sameConf = 0, sameDir = 0;
  const confDiff = [], dirDiff = [];
  for (const k of refK) {
    const a = ref.edges.get(k), b = our.edges.get(k);
    if (!b) continue;
    m++;
    if (a.confidence === b.confidence) sameConf++; else confDiff.push(`${a.relation} ${a.s} -> ${a.t}: ref ${a.confidence}, nuestro ${b.confidence}`);
    if (a.s === b.s && a.t === b.t) sameDir++; else dirDiff.push(`${a.relation}: ref ${a.s} -> ${a.t}, nuestro ${b.s} -> ${b.t}`);
  }
  out.matched = {
    edges: m,
    confidence: { pct: m ? (100 * sameConf) / m : 100, diffs: confDiff.slice(0, MAX_LIST) },
    direction: { pct: m ? (100 * sameDir) / m : 100, diffs: dirDiff.slice(0, MAX_LIST) },
  };

  // Comunidades: NMI sobre nodos comunes con comunidad
  const common = [...refIds].filter((i) => ourIds.has(i) && ref.nodes.get(i).community != null && our.nodes.get(i).community != null);
  const ca = new Map(common.map((i) => [i, ref.nodes.get(i).community]));
  const cb = new Map(common.map((i) => [i, our.nodes.get(i).community]));
  out.communities = {
    commonNodes: common.length,
    refCount: new Set(ca.values()).size,
    ourCount: new Set(cb.values()).size,
    nmi: common.length ? nmi(ca, cb) : 0,
  };

  // God nodes (top 10 por grado, sin archivos ni stubs de metodo ni claves JSON)
  const gr = godNodes(ref), go = godNodes(our);
  const grIds = new Set(gr.map((x) => x.id));
  out.godNodes = { overlap: go.filter((x) => grIds.has(x.id)).length, of: gr.length, ref: gr, ours: go };
  return out;
}

function verdict(out, th) {
  const both = (p, t) => p.precision >= t && p.recall >= t;
  const v = {
    nodes: both(out.nodes.all, th.nodes),
    containsMethod: both(out.groups.containsMethod, th.containsMethod),
    imports: both(out.groups.imports, th.imports),
    inherits: both(out.groups.inherits, th.inherits),
    callsExtracted: both(out.groups.callsExtracted, th.callsExtracted),
    callsInferred: both(out.groups.callsInferred, th.callsInferred),
    confidence: out.matched.confidence.pct >= th.confidence,
    direction: out.matched.direction.pct >= th.direction,
    nmi: out.communities.nmi >= th.nmi,
    god: out.godNodes.overlap >= Math.min(th.god, out.godNodes.of),
  };
  v.all = Object.values(v).every(Boolean);
  return v;
}

function text(out, v, th, o) {
  const p = (x) => `P ${x.precision.toFixed(1)}%  R ${x.recall.toFixed(1)}%  (ref ${x.ref}, nuestro ${x.ours}, coinciden ${x.tp})`;
  const ok = (b) => (b ? 'OK  ' : 'FALLA');
  const L = [];
  L.push(`Comparacion: ${o.files[0]}  vs  ${o.files[1]}   [perfil ${o.profile}]`, '');
  L.push(`${ok(v.nodes)} Nodos (umbral ${th.nodes}%): ${p(out.nodes.all)}`);
  for (const [k, x] of Object.entries(out.nodes.byKind)) L.push(`       - ${k}: ${p(x)}`);
  L.push(`Aristas totales: ${p(out.edges.all)}`);
  for (const [k, x] of Object.entries(out.edges.byRelation)) L.push(`       - ${k}: ${p(x)}`);
  L.push('', 'Grupos de aceptacion (precision y recall deben superar el umbral):');
  for (const g of ['containsMethod', 'imports', 'inherits', 'callsExtracted', 'callsInferred'])
    L.push(`${ok(v[g])} ${g} (umbral ${th[g]}%): ${p(out.groups[g])}`);
  L.push(`${ok(v.confidence)} Confianza coincidente (umbral ${th.confidence}%): ${out.matched.confidence.pct.toFixed(1)}% de ${out.matched.edges} aristas`);
  L.push(`${ok(v.direction)} Direccion coincidente (umbral ${th.direction}%): ${out.matched.direction.pct.toFixed(1)}%`);
  L.push(`${ok(v.nmi)} NMI comunidades (umbral ${th.nmi}): ${out.communities.nmi.toFixed(3)}  (${out.communities.commonNodes} nodos comunes; comunidades ref ${out.communities.refCount}, nuestro ${out.communities.ourCount})`);
  L.push(`${ok(v.god)} God nodes top 10: ${out.godNodes.overlap}/${out.godNodes.of} (umbral ${th.god})`);
  L.push('', `RESULTADO: ${v.all ? 'ACEPTADO' : 'NO ACEPTADO'}`);
  const sec = (title, arr) => { if (arr.length) { L.push('', title); arr.forEach((x) => L.push('  ' + x)); } };
  for (const [name, d] of [['Falsos positivos', out.falsePositives], ['Falsos negativos', out.falseNegatives]]) {
    sec(`${name} - nodos (max ${MAX_LIST}):`, d.nodes);
    for (const [rel, list] of Object.entries(d.edges)) sec(`${name} - aristas ${rel} (max ${MAX_LIST}):`, list);
  }
  sec('Diferencias de confianza:', out.matched.confidence.diffs);
  sec('Diferencias de direccion:', out.matched.direction.diffs);
  return L.join('\n');
}

const o = parseArgs(process.argv.slice(2));
const th = THRESHOLDS[o.profile];
const out = compare(load(o.files[0], o.exclude), load(o.files[1], o.exclude));
const v = verdict(out, th);
if (o.json) console.log(JSON.stringify({ profile: o.profile, thresholds: th, verdict: v, ...out }, null, 2));
else console.log(text(out, v, th, o));
process.exit(v.all ? 0 : 1);
