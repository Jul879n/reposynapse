// Salida de texto compacta de query / explain / path: cada token de salida lo paga quien la lee.
// eslint-disable-next-line no-control-regex
const clean = (t) => String(t ?? '').replace(/[\x00-\x1f\x7f]/g, '').slice(0, 256);
const WIDTH = 100;
const MAX_CONNECTIONS = 40;
const MAX_PER_FILE = 8; // un archivo muy conectado no debe copar el presupuesto

export const DEFAULT_BUDGET = 800;

/** `L10-13`, `L10` o '' a partir de un nodo {source_location, end_line}. */
export function span(a) {
  const m = /^L(\d+)$/.exec(a?.source_location ?? '');
  if (!m) return clean(a?.source_location);
  return a.end_line > Number(m[1]) ? `L${m[1]}-${a.end_line}` : `L${m[1]}`;
}

const at = (a) => {
  if (!a.source_file) return '';
  const s = span(a);
  return s ? `${clean(a.source_file)}:${s}` : clean(a.source_file);
};

const arrow = (e) => `-${clean(e.relation) || 'related'}${e.confidence === 'INFERRED' ? '?' : ''}-`;

/** Nodos agrupados por archivo, en orden de primera aparición. */
function nodeBlock(nodes) {
  const groups = new Map();
  for (const n of nodes) {
    const file = clean(n.source_file) || '(externos)';
    if (!groups.has(file)) groups.set(file, []);
    if (!n.isFile) groups.get(file).push(`${span(n) ? `${span(n)} ` : ''}${clean(n.label)}`);
  }
  const lines = [];
  for (const [file, all] of groups) {
    const items = all.length > MAX_PER_FILE ? [...all.slice(0, MAX_PER_FILE), `…+${all.length - MAX_PER_FILE}`] : all;
    lines.push(file);
    let line = '';
    for (const item of items) {
      if (line && line.length + item.length + 3 > WIDTH) {
        lines.push(`  ${line}`);
        line = '';
      }
      line += line ? ` · ${item}` : item;
    }
    if (line) lines.push(`  ${line}`);
  }
  return lines;
}

/**
 * formatQuery({start, nodes, edges, seeds, budget}) -> {text, truncated}
 * nodes: [{id, label, source_file, source_location, end_line, isFile}] en orden de relevancia (las `seeds` primeras,
 * nunca se cortan). edges: [{source, target, relation, confidence}]. Se cortan aristas antes que nodos.
 */
export function formatQuery({ start, nodes, edges, seeds, budget = DEFAULT_BUDGET }) {
  const max = budget * 4 - 80; // reserva para la línea de corte
  const header = `q: ${start.map(clean).join(', ')} · ${nodes.length} nodos`;
  const size = (lines) => lines.reduce((s, l) => s + Buffer.byteLength(l) + 1, 0);
  // Mayor prefijo de nodos que cabe (búsqueda binaria: el tamaño crece con el prefijo).
  let lo = Math.min(seeds, nodes.length);
  let hi = nodes.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (size([header, ...nodeBlock(nodes.slice(0, mid))]) <= max) lo = mid;
    else hi = mid - 1;
  }
  const shown = new Map(nodes.slice(0, lo).map((n) => [n.id, n]));
  const lines = [header, ...nodeBlock([...shown.values()])];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // "archivo contiene símbolo" ya lo dice la agrupación.
  const useful = edges.filter((e) => !(e.relation === 'contains' && byId.get(e.source)?.isFile));
  let used = size(lines) + 5;
  const rels = [];
  let dropped = 0;
  for (const e of useful) {
    const a = shown.get(e.source);
    const b = shown.get(e.target);
    if (!a || !b) { dropped++; continue; }
    const l = `  ${clean(a.label)} ${arrow(e)}> ${clean(b.label)}`;
    if (used + Buffer.byteLength(l) + 1 > max) { dropped++; continue; }
    used += Buffer.byteLength(l) + 1;
    rels.push(l);
  }
  if (rels.length) lines.push('rel:', ...rels);
  const cut = nodes.length - shown.size;
  const truncated = cut > 0 || dropped > 0;
  if (truncated) lines.push(`…+${cut} nodos, +${dropped} aristas (sube --budget o precisa la consulta)`);
  return { text: lines.join('\n'), truncated };
}

/** Líneas de conexiones: salientes (→) y luego entrantes (←). conns: [{direction, relation, confidence, node}] */
export function formatConnections(conns) {
  const ordered = [...conns.filter((c) => c.direction === 'out'), ...conns.filter((c) => c.direction !== 'out')];
  const lines = ordered.slice(0, MAX_CONNECTIONS).map((c) => {
    const where = at(c.node);
    return `${c.direction === 'out' ? '→' : '←'} ${clean(c.relation)}${c.confidence === 'INFERRED' ? '?' : ''} ${clean(c.node.label)}${where ? ` (${where})` : ''}`;
  });
  if (ordered.length > MAX_CONNECTIONS) lines.push(`…+${ordered.length - MAX_CONNECTIONS}`);
  return lines;
}

export function formatExplain(node, degree, conns) {
  const where = at(node);
  return [`${clean(node.label)}${where ? ` ${where}` : ''} · grado ${degree}`, ...formatConnections(conns)].join('\n');
}

/** steps: [{forward, relation, confidence}], labels: uno más que steps. */
export function formatPath(labels, steps) {
  let out = clean(labels[0]);
  steps.forEach((s, i) => {
    out += s.forward ? ` ${arrow(s)}> ${clean(labels[i + 1])}` : ` <${arrow(s)} ${clean(labels[i + 1])}`;
  });
  return `${steps.length} saltos: ${out}`;
}
