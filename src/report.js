// GRAPH_REPORT.md, puerto de graphify/report.py (generate).
// No portado (sin IA / sin datos): Token cost, Corpus Check por palabras, Suggested Questions,
// Work-memory lessons, Graph Freshness (git). La fecha solo se emite si se pasa `opts.date` (determinismo).
// Lógica portada de Graphify 0.9.29 (Apache-2.0); ver NOTICE.
import { godNodes as computeGodNodes, surprisingConnections, importCycles, isFileNode, isConceptNode } from './analyze.js';
import { scoreAll } from './cluster.js';

const fmt2 = (n) => Number(n).toFixed(2);

/**
 * generateReport(graph, communities, opts) -> string
 * opts: {labels:Map, root, date, detection:{totalFiles}, godNodes, surprises, cycles, minCommunitySize=3, summary=false}
 * summary: solo corpus, resumen, god nodes, conexiones sorprendentes y ciclos (lo que se imprime por consola).
 */
export function generateReport(G, communities, opts = {}) {
  const { labels = new Map(), root = '.', date, detection, minCommunitySize = 3, summary = false } = opts;
  const lab = labels instanceof Map ? labels : new Map(Object.entries(labels).map(([k, v]) => [Number(k), v]));
  const comms = communities instanceof Map ? communities : new Map(Object.entries(communities).map(([k, v]) => [Number(k), v]));
  const cohesionScores = opts.cohesion ?? scoreAll(G, comms);
  const gods = opts.godNodes ?? computeGodNodes(G, 10);
  const surprises = opts.surprises ?? surprisingConnections(G, comms, 5);

  const edges = G.edges();
  const conf = edges.map(([, , d]) => d.confidence ?? 'EXTRACTED');
  const total = conf.length || 1;
  const pct = (k) => Math.round((conf.filter((c) => c === k).length / total) * 100);
  const extPct = pct('EXTRACTED');
  const infPct = pct('INFERRED');
  const ambPct = pct('AMBIGUOUS');
  const infEdges = edges.filter(([, , d]) => d.confidence === 'INFERRED');
  const infAvg = infEdges.length
    ? Math.round((infEdges.reduce((s, [, , d]) => s + (d.confidence_score ?? 0.5), 0) / infEdges.length) * 100) / 100
    : null;

  const label = (id) => G.node(id)?.label ?? id;
  const lines = [`# Graph Report - ${root}${date ? `  (${date})` : ''}`, ''];
  if (detection?.totalFiles !== undefined) lines.push('## Corpus Check', `- ${detection.totalFiles} files`, '');

  const realCount = (nodes) => nodes.filter((n) => !isFileNode(G, n)).length;
  const nonEmpty = [...comms].filter(([, nodes]) => realCount(nodes) > 0);
  const thin = [...comms.values()].filter((nodes) => realCount(nodes) > 0 && realCount(nodes) < minCommunitySize).length;
  const shown = comms.size - thin;

  lines.push(
    '## Summary',
    `- ${G.numberOfNodes} nodes · ${G.numberOfEdges} edges · ${comms.size} communities` +
      (thin ? ` (${shown} shown, ${thin} thin omitted)` : ''),
    `- Extraction: ${extPct}% EXTRACTED · ${infPct}% INFERRED · ${ambPct}% AMBIGUOUS` +
      (infAvg !== null ? ` · INFERRED: ${infEdges.length} edges (avg confidence: ${infAvg})` : ''),
  );

  if (nonEmpty.length && !summary) {
    lines.push('', '## Community Hubs (Navigation)');
    for (const [cid] of nonEmpty) lines.push(`- ${lab.get(cid) ?? `Community ${cid}`}`);
  }

  lines.push('', '## God Nodes (most connected - your core abstractions)');
  gods.forEach((n, i) => lines.push(`${i + 1}. \`${n.label}\` - ${n.degree} edges`));

  lines.push('', '## Surprising Connections (you probably didn\'t know these)');
  if (surprises.length) {
    for (const s of surprises) {
      const files = s.source_files ?? ['', ''];
      const c = s.confidence ?? 'EXTRACTED';
      const tag = c === 'INFERRED' && s.confidence_score !== undefined ? `INFERRED ${fmt2(s.confidence_score)}` : c;
      const note = s.note ?? s.why ?? '';
      lines.push(`- \`${s.source}\` --${s.relation || 'related_to'}--> \`${s.target}\`  [${tag}]`,
        `  ${files[0]} → ${files[1]}${note ? `  _${note}_` : ''}`);
    }
  } else lines.push('- None detected - all connections are within the same source files.');

  const hasCode = G.nodes().some((id) => G.node(id).file_type === 'code') ||
    edges.some(([, , d]) => d.relation === 'imports' || d.relation === 'imports_from');
  if (hasCode) {
    const cycles = opts.cycles ?? importCycles(G);
    lines.push('', '## Import Cycles');
    if (cycles.length) {
      for (const c of cycles) {
        if (!c.cycle.length) continue;
        lines.push(`- ${c.length}-file cycle: \`${[...c.cycle, c.cycle[0]].join(' -> ')}\``);
      }
    } else lines.push('- None detected.');
  }

  if (summary) {
    lines.push('', `(${comms.size} comunidades; usa --write para el informe completo)`);
    return lines.join('\n') + '\n';
  }

  const hyper = G.graph?.hyperedges ?? [];
  if (hyper.length) {
    lines.push('', '## Hyperedges (group relationships)');
    for (const h of hyper) {
      const tag = h.confidence_score !== undefined ? `${h.confidence ?? 'INFERRED'} ${fmt2(h.confidence_score)}` : h.confidence ?? 'INFERRED';
      lines.push(`- **${h.label ?? h.id ?? ''}** — ${(h.nodes ?? []).join(', ')} [${tag}]`);
    }
  }

  lines.push('', `## Communities (${comms.size} total, ${thin} thin omitted)`);
  for (const [cid, nodes] of comms) {
    const real = nodes.filter((n) => !isFileNode(G, n));
    if (!real.length || real.length < minCommunitySize) continue;
    const display = real.slice(0, 8).map(label);
    const suffix = real.length > 8 ? ` (+${real.length - 8} more)` : '';
    lines.push('', `### Community ${cid} - "${lab.get(cid) ?? `Community ${cid}`}"`,
      `Cohesion: ${fmt2(cohesionScores.get(cid) ?? 0)}`,
      `Nodes (${real.length}): ${display.join(', ')}${suffix}`);
  }

  const ambiguous = edges.filter(([, , d]) => d.confidence === 'AMBIGUOUS');
  if (ambiguous.length) {
    lines.push('', '## Ambiguous Edges - Review These');
    for (const [u, v, d] of ambiguous) {
      lines.push(`- \`${label(u)}\` → \`${label(v)}\`  [AMBIGUOUS]`, `  ${d.source_file ?? ''} · relation: ${d.relation ?? 'unknown'}`);
    }
  }

  const isolated = G.nodes().filter((n) => G.degree(n) <= 1 && !isFileNode(G, n) && !isConceptNode(G, n) && G.node(n).file_type !== 'rationale');
  const thinComms = [...comms.values()].filter((nodes) => realCount(nodes) > 0 && realCount(nodes) < 3).length;
  if (isolated.length + thinComms > 0 || ambPct > 20) {
    lines.push('', '## Knowledge Gaps');
    if (isolated.length) {
      const names = isolated.slice(0, 5).map((n) => `\`${label(n)}\``);
      lines.push(`- **${isolated.length} isolated node(s):** ${names.join(', ')}${isolated.length > 5 ? ` (+${isolated.length - 5} more)` : ''}`,
        '  These have ≤1 connection - possible missing edges or undocumented components.');
    }
    if (thinComms) lines.push(`- **${thinComms} thin communities (<${minCommunitySize} nodes) omitted from report** — run \`reposynapse query\` to explore isolated nodes.`);
    if (ambPct > 20) lines.push(`- **High ambiguity: ${ambPct}% of edges are AMBIGUOUS.** Review the Ambiguous Edges section above.`);
  }

  return lines.join('\n') + '\n';
}

/** Comunidades y etiquetas leídas de los atributos `community`/`community_name` de un grafo cargado. */
export function communitiesFromGraph(G) {
  const communities = new Map();
  const labels = new Map();
  for (const id of G.nodes()) {
    const a = G.node(id);
    if (a.community === null || a.community === undefined) continue;
    if (!communities.has(a.community)) communities.set(a.community, []);
    communities.get(a.community).push(id);
    if (a.community_name && !labels.has(a.community)) labels.set(a.community, a.community_name);
  }
  for (const nodes of communities.values()) nodes.sort();
  return { communities: new Map([...communities].sort((a, b) => a[0] - b[0])), labels };
}
