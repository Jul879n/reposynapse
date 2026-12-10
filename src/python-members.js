// Portado de Graphify 0.9.29 (Apache-2.0): extract.py:2200 _resolve_python_member_calls
// (registrado como "python_member_calls" para `.py`). Ver NOTICE.
import { fileStem } from './ids.js';

const alnumKey = (label) => String(label).replace(/[^a-zA-Z0-9]+/g, '').toLowerCase();
const isUpperFirst = (s) => { const c = s.slice(0, 1); return c !== '' && c !== c.toLowerCase() && c === c.toUpperCase(); };
const lastSegment = (p) => p.slice(p.lastIndexOf('/') + 1);

/**
 * Resuelve llamadas con receptor calificado que el paso compartido omite: `Clase.metodo()` (receptor en
 * mayúscula, una sola clase dueña) y `modulo.funcion()` (receptor = módulo importado por el archivo del
 * llamador, o su alias `as`). Solo aditivo; devuelve las aristas nuevas.
 * @param {object[]} extractions
 * @param {{nodes:object[], edges:object[]}} corpus listas finales de applyCorpusPasses
 * @param {object[]} callEdges aristas del paso compartido (cuentan para `existingPairs`)
 */
export function resolvePythonMemberCalls(extractions, { nodes, edges }, callEdges = []) {
  if (!extractions.some((x) => x.lang === 'python')) return [];
  const nodeById = new Map();
  for (const n of nodes) nodeById.set(n.id, n);

  const classDefs = new Map(); // clave de etiqueta -> ids de clases dueñas de métodos
  const methodIndex = new Map(); // `${clase}\0${clave}` -> id del método
  for (const e of edges) {
    if (e.relation !== 'method') continue;
    const c = nodeById.get(e.source);
    if (c) {
      const k = alnumKey(c.label ?? '');
      if (!classDefs.has(k)) classDefs.set(k, []);
      classDefs.get(k).push(e.source);
    }
    const t = nodeById.get(e.target);
    if (t) methodIndex.set(`${e.source}\u0000${alnumKey(t.label ?? '')}`, e.target);
  }
  for (const [k, v] of classDefs) classDefs.set(k, [...new Set(v)].sort());

  const containsChildren = new Map(); // archivo -> clave -> ids
  const fileOfNode = new Map();
  for (const e of edges) {
    if (e.relation !== 'contains') continue;
    const t = nodeById.get(e.target);
    if (!t) continue;
    if (!containsChildren.has(e.source)) containsChildren.set(e.source, new Map());
    const m = containsChildren.get(e.source);
    const k = alnumKey(t.label ?? '');
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(e.target);
    fileOfNode.set(e.target, e.source);
  }
  const importedBy = new Map(); // nodo archivo -> Set de destinos
  const aliasBy = new Map(); // nodo archivo -> Map(destino -> alias)
  for (const e of edges) {
    if (e.relation !== 'imports' && e.relation !== 'imports_from') continue;
    if (!importedBy.has(e.source)) importedBy.set(e.source, new Set());
    importedBy.get(e.source).add(e.target);
    if (e.local_alias) {
      if (!aliasBy.has(e.source)) aliasBy.set(e.source, new Map());
      aliasBy.get(e.source).set(e.target, alnumKey(e.local_alias));
    }
  }
  const moduleStemKey = (nid) => {
    const n = nodeById.get(nid);
    if (!n) return '';
    const sf = n.source_file || '';
    const stem = sf ? lastSegment(fileStem(sf)) : '';
    return alnumKey(stem || n.label || '');
  };

  const pairs = new Set([...edges, ...callEdges].map((e) => `${e.source}\u0000${e.target}`));
  const out = [];
  const emit = (caller, target, rc, sf) => {
    if (!target || target === caller || pairs.has(`${caller}\u0000${target}`)) return;
    pairs.add(`${caller}\u0000${target}`);
    out.push({
      source: caller, target, relation: 'calls', context: 'call', confidence: 'EXTRACTED', confidence_score: 1.0,
      source_file: sf, source_location: rc.line != null ? `L${rc.line}` : null, weight: 1.0,
    });
  };

  for (const x of extractions) {
    for (const rc of x.rawCalls ?? []) {
      if (!rc.isMember || !rc.receiver || !rc.callee || !rc.callerId) continue;
      const sf = rc.sourceFile ?? x.file;
      const caller = rc.callerId;
      if (isUpperFirst(rc.receiver)) {
        const cls = classDefs.get(alnumKey(rc.receiver)) ?? [];
        if (cls.length !== 1) continue;
        emit(caller, methodIndex.get(`${cls[0]}\u0000${alnumKey(rc.callee)}`), rc, sf);
      } else {
        const rkey = alnumKey(rc.receiver);
        const callerFile = fileOfNode.get(caller);
        const aliases = aliasBy.get(callerFile) ?? new Map();
        const mods = [...(importedBy.get(callerFile) ?? [])]
          .filter((t) => containsChildren.has(t) && (moduleStemKey(t) === rkey || aliases.get(t) === rkey));
        if (mods.length !== 1) continue;
        const children = containsChildren.get(mods[0]).get(alnumKey(rc.callee)) ?? [];
        if (children.length !== 1) continue;
        emit(caller, children[0], rc, sf);
      }
    }
  }
  return out;
}
