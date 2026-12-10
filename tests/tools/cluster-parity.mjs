#!/usr/bin/env node
// Paridad de cluster() con Graphify 0.9.29: reconstruye el grafo no dirigido de cada
// tests/reference/<n>.graph.json (nodos y aristas en el orden del JSON), corre cluster() y compara
// con `community` / `community_name` de la referencia (ARI, NMI, ids idénticos, etiquetas).
// Opcional --python: compara además contra graphify.cluster.cluster() real (intérprete uv).
//   node tests/tools/cluster-parity.mjs [mini-ts ...] [--python] [--json] [--hash-seed N]
// --hash-seed N: PYTHONHASHSEED emulado (0 por defecto); fija el orden de los set de Python.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { Graph } from '../../src/build.js';
import { cluster } from '../../src/cluster.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REF_DIR = resolve(HERE, '../reference');
const ALL = ['mini-ts', 'mini-py', 'mini-php'];
const UV_PY = `${process.env.HOME}/.local/share/uv/tools/graphifyy/bin/python`;

export function loadRef(name) {
  const path = name.endsWith('.json') ? name : join(REF_DIR, `${name}.graph.json`);
  const d = JSON.parse(readFileSync(path, 'utf8'));
  const G = new Graph();
  const refCom = new Map();
  const refName = new Map();
  for (const n of d.nodes) {
    G.addNode(n.id, { label: n.label, source_file: n.source_file });
    refCom.set(n.id, n.community);
    refName.set(n.community, n.community_name);
  }
  for (const l of d.links) G.addEdge(l.source, l.target, { weight: l.weight ?? 1 });
  return { G, refCom, refName };
}

function contingency(a, b) {
  const rows = new Map();
  const colTot = new Map();
  const rowTot = new Map();
  for (const [k, x] of a) {
    const y = b.get(k);
    const r = rows.get(x) ?? new Map();
    r.set(y, (r.get(y) ?? 0) + 1);
    rows.set(x, r);
    rowTot.set(x, (rowTot.get(x) ?? 0) + 1);
    colTot.set(y, (colTot.get(y) ?? 0) + 1);
  }
  return { rows, rowTot, colTot, n: a.size };
}

export function ari(a, b) {
  const { rows, rowTot, colTot, n } = contingency(a, b);
  const c2 = (x) => (x * (x - 1)) / 2;
  let sum = 0;
  for (const r of rows.values()) for (const v of r.values()) sum += c2(v);
  let sa = 0;
  let sb = 0;
  for (const v of rowTot.values()) sa += c2(v);
  for (const v of colTot.values()) sb += c2(v);
  const exp = (sa * sb) / c2(n);
  const max = (sa + sb) / 2;
  return max === exp ? 1 : (sum - exp) / (max - exp);
}

export function nmi(a, b) {
  const { rows, rowTot, colTot, n } = contingency(a, b);
  let mi = 0;
  for (const [x, r] of rows) for (const [y, v] of r) mi += (v / n) * Math.log((v * n) / (rowTot.get(x) * colTot.get(y)));
  const h = (t) => -[...t.values()].reduce((s, v) => s + (v / n) * Math.log(v / n), 0);
  const ha = h(rowTot);
  const hb = h(colTot);
  return ha === 0 && hb === 0 ? 1 : mi / ((ha + hb) / 2);
}

export function toNodeMap(communities) {
  const m = new Map();
  for (const [cid, nodes] of communities) for (const n of nodes) m.set(n, cid);
  return m;
}

/** Compara cluster(G) con la referencia; devuelve métricas y nodos discrepantes. */
export function parity(name, hashSeed = 0) {
  const { G, refCom, refName } = loadRef(name);
  const { communities, labels } = cluster(G, { hashSeed });
  const ours = toNodeMap(communities);
  const diffIds = [...refCom].filter(([n, c]) => ours.get(n) !== c).map(([n]) => n);
  const labelDiff = [...refName].filter(([c, l]) => labels.get(c) !== l).map(([c]) => c);
  return {
    name,
    nodes: refCom.size,
    refCommunities: new Set(refCom.values()).size,
    ourCommunities: communities.size,
    ari: ari(refCom, ours),
    nmi: nmi(refCom, ours),
    idMismatches: diffIds.length,
    labelMismatches: labelDiff.length,
    sampleDiff: diffIds.slice(0, 10),
  };
}

const PY_SNIPPET = `
import json, sys
import networkx as nx
from graphify.cluster import cluster
d = json.load(open(sys.argv[1]))
G = nx.Graph()
for n in d['nodes']: G.add_node(n['id'], label=n.get('label'))
for l in d['links']: G.add_edge(l['source'], l['target'], weight=l.get('weight', 1))
print(json.dumps({n: c for c, ns in cluster(G).items() for n in ns}))
`;

/** cluster() de Graphify real sobre el mismo grafo reconstruido; compara con el nuestro. */
export function parityPython(name, hashSeed = 0) {
  const path = join(REF_DIR, `${name}.graph.json`);
  const r = spawnSync(UV_PY, ['-c', PY_SNIPPET, path], { encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, PYTHONHASHSEED: String(hashSeed) }, cwd: '/tmp' });
  if (r.status !== 0) throw new Error(r.stderr.slice(-500));
  const py = new Map(Object.entries(JSON.parse(r.stdout)));
  const { G } = loadRef(name);
  const ours = toNodeMap(cluster(G, { hashSeed }).communities);
  return { ari: ari(py, ours), nmi: nmi(py, ours), idMismatches: [...py].filter(([n, c]) => ours.get(n) !== c).length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const hi = args.indexOf('--hash-seed');
  const hashSeed = hi >= 0 ? Number(args[hi + 1]) : 0;
  const names = args.filter((a, i) => !a.startsWith('--') && (hi < 0 || i !== hi + 1));
  const results = [];
  for (const name of names.length ? names : ALL) {
    const r = parity(name, hashSeed);
    if (args.includes('--python')) r.python = parityPython(name, hashSeed);
    results.push(r);
  }
  if (args.includes('--json')) console.log(JSON.stringify(results, null, 2));
  else {
    for (const r of results) {
      console.log(`${r.name}: nodos=${r.nodes} com(ref/nuestro)=${r.refCommunities}/${r.ourCommunities} ARI=${r.ari.toFixed(4)} NMI=${r.nmi.toFixed(4)} ids!=${r.idMismatches} etiquetas!=${r.labelMismatches}` +
        (r.python ? ` | vs Python: ARI=${r.python.ari.toFixed(4)} NMI=${r.python.nmi.toFixed(4)} ids!=${r.python.idMismatches}` : ''));
      if (r.sampleDiff.length) console.log(`  discrepantes (hasta 10): ${r.sampleDiff.join(', ')}`);
    }
  }
  process.exit(results.every((r) => Math.abs(r.ari - 1) < 1e-9 && Math.abs(r.nmi - 1) < 1e-9 && r.idMismatches === 0) ? 0 : 1);
}
