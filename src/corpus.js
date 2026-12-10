// Pasadas de corpus portadas de Graphify 0.9.29 (Apache-2.0; ver NOTICE):
//   extract.py:187-262   _repoint_python_package_imports
//   resolution.py:640-794 _disambiguate_colliding_node_ids
//   resolution.py:2363-2620 _resolve_php_type_references
//   extract.py:1871-1990 _rewire_unique_stub_nodes
//   resolution.py:1853-2012 _resolve_cross_file_imports (aristas `uses` INFERRED)
// Orden de Graphify (extract.py:5092-5120): repoint → disambiguate → PHP → rewire → uses.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { makeId, fileStem, fileNodeId } from './ids.js';
import { isCaseInsensitive, langFamily, BUILTIN_GLOBALS } from './resolve-calls.js';

const posixDirname = (rel) => {
  const i = String(rel).lastIndexOf('/');
  return i < 0 ? '' : rel.slice(0, i);
};
const posixJoin = (dir, name) => (dir ? `${dir}/${name}` : name);
const baseName = (rel) => rel.slice(rel.lastIndexOf('/') + 1);
const suffixLower = (p) => {
  const b = baseName(String(p));
  const d = b.lastIndexOf('.');
  return d > 0 ? b.slice(d).toLowerCase() : '';
};

/** extract.py:187 — alias `pkg_mod` → id real del nodo archivo bajo una raíz de paquete anidada (src/). */
export function repointPythonPackageImports(files, nodes, edges, root) {
  const nodeIds = new Set(nodes.map((n) => n.id));
  const aliasToFiles = new Map();
  const add = (alias, node) => {
    if (!aliasToFiles.has(alias)) aliasToFiles.set(alias, new Set());
    aliasToFiles.get(alias).add(node);
  };
  for (const rel of files) {
    const sfx = suffixLower(rel);
    if (sfx !== '.py' && sfx !== '.pyi') continue;
    const parts = rel.split('/');
    if (parts.length < 2) continue;
    let dir = posixDirname(rel);
    let levels = 0;
    while (levels < parts.length - 1 && fs.existsSync(path.join(root, dir, '__init__.py'))) {
      levels++;
      dir = posixDirname(dir);
    }
    if (levels === 0) continue;
    const modParts = parts.slice(-(levels + 1));
    if (modParts.length === parts.length) continue;
    const fileNode = fileNodeId(rel);
    const last = modParts[modParts.length - 1];
    const noExt = [...modParts.slice(0, -1), last.slice(0, last.lastIndexOf('.'))].join('/');
    add(makeId(noExt), fileNode);
    if ((last === '__init__.py' || last === '__init__.pyi') && modParts.length > 1) add(makeId(modParts.slice(0, -1).join('/')), fileNode);
  }
  const aliasMap = new Map();
  for (const [a, fs_] of aliasToFiles) if (fs_.size === 1 && !nodeIds.has(a)) aliasMap.set(a, [...fs_][0]);
  if (!aliasMap.size) return;
  for (const e of edges) {
    if ((e.relation === 'imports' || e.relation === 'imports_from') && /\.pyi?$/i.test(String(e.source_file ?? ''))) {
      if (aliasMap.has(e.target)) e.target = aliasMap.get(e.target);
    }
  }
}

const sourceKeyOf = (sf) => (sf ? String(sf) : '');
const nodeKey = (n) => (n.source_file ? sourceKeyOf(n.source_file) : sourceKeyOf(n.origin_file));

/** resolution.py:655 — ids que colisionan entre archivos se sazonan con la ruta de origen. */
export function disambiguateCollidingNodeIds(nodes, edges, rawCalls) {
  const byId = new Map();
  for (const n of nodes) {
    if (n.type === 'module' || n.type === 'namespace') continue;
    if (typeof n.id === 'string' && n.id) {
      if (!byId.has(n.id)) byId.set(n.id, []);
      byId.get(n.id).push(n);
    }
  }
  const remap = new Map(); // `${oldId}\0${sourceKey}` → newId
  const ambiguousIds = new Set();
  const rk = (id, sk) => `${id}\u0000${sk}`;
  for (const [oldId, group] of byId) {
    const keys = new Set(group.map(nodeKey));
    if (group.length < 2 || keys.size < 2) continue;
    ambiguousIds.add(oldId);
    const naive = new Map();
    for (const sk of keys) if (sk) naive.set(sk, makeId(sk, oldId));
    const seen = new Map();
    for (const nid of naive.values()) seen.set(nid, (seen.get(nid) ?? 0) + 1);
    const needsHash = new Set([...naive].filter(([, nid]) => seen.get(nid) > 1).map(([sk]) => sk));
    for (const n of group) {
      const sk = nodeKey(n);
      if (!sk) continue;
      let newId;
      if (needsHash.has(sk)) newId = makeId(sk, oldId, crypto.createHash('sha1').update(sk, 'utf8').digest('hex').slice(0, 6));
      else newId = naive.get(sk) || makeId(sk, oldId);
      remap.set(rk(oldId, sk), newId);
      if (newId !== oldId) n.id = newId;
    }
  }
  if (!remap.size) {
    for (const e of edges) delete e.target_file;
    return;
  }
  const unambiguous = new Map();
  for (const [oldId, group] of byId) {
    if (ambiguousIds.has(oldId)) continue;
    const cands = new Set(group.filter((n) => typeof n.id === 'string' && n.id !== oldId).map((n) => n.id));
    if (cands.size === 1) unambiguous.set(oldId, [...cands][0]);
  }
  const HEADERS = new Set(['.h', '.hpp', '.hh', '.hxx']);
  const headerRemaps = new Map();
  for (const oldId of ambiguousIds) {
    for (const n of byId.get(oldId) ?? []) {
      const sk = nodeKey(n);
      if (sk && HEADERS.has(suffixLower(sk))) {
        const nid = remap.get(rk(oldId, sk));
        if (nid) { headerRemaps.set(oldId, nid); break; }
      }
    }
  }
  for (const e of edges) {
    const edgeKey = sourceKeyOf(e.source_file);
    const srcKey = rk(e.source ?? '', edgeKey);
    const targetFile = e.target_file;
    delete e.target_file;
    const tgtEdgeKey = targetFile && ['imports', 'imports_from', 're_exports'].includes(e.relation) ? sourceKeyOf(targetFile) : edgeKey;
    const tgtKey = rk(e.target ?? '', tgtEdgeKey);
    if (remap.has(srcKey)) e.source = remap.get(srcKey);
    else if (unambiguous.has(e.source)) e.source = unambiguous.get(e.source);
    if ((e.relation === 'imports' || e.relation === 'imports_from') && headerRemaps.has(e.target)) e.target = headerRemaps.get(e.target);
    else if (remap.has(tgtKey)) e.target = remap.get(tgtKey);
    else if (unambiguous.has(e.target)) e.target = unambiguous.get(e.target);
  }
  for (const rc of rawCalls) {
    const k = rk(rc.callerId ?? '', sourceKeyOf(rc.sourceFile));
    if (remap.has(k)) rc.callerId = remap.get(k);
    else if (unambiguous.has(rc.callerId)) rc.callerId = unambiguous.get(rc.callerId);
  }
}

const PHP_SUPERTYPE = ['inherits', 'implements', 'mixes_in'];
const PHP_REPOINT = new Set(['inherits', 'implements', 'mixes_in', 'imports', 'references']);

/** resolution.py:2367 */
export function phpFqnFromRaw(raw, ns, uses) {
  raw = raw.trim();
  if (raw.startsWith('\\')) return raw.slice(1);
  if (raw.includes('\\')) {
    const i = raw.indexOf('\\');
    const first = raw.slice(0, i);
    const rest = raw.slice(i + 1);
    const mapped = uses.get(first.toLowerCase());
    if (mapped) return `${mapped}\\${rest}`;
    return ns ? `${ns}\\${raw}` : raw;
  }
  const mapped = uses.get(raw.toLowerCase());
  if (mapped) return mapped;
  return ns ? `${ns}\\${raw}` : raw;
}

/** resolution.py:2392 — desambigua targets PHP con namespace/use (#1923). Debe ir antes del rewire. */
export function resolvePhpTypeReferences(extractions, nodes, edges) {
  const nsByFile = new Map();
  const usesByFile = new Map();
  const rawByFile = new Map();
  for (const ex of extractions) {
    const f = ex.meta?.phpTypeFacts;
    if (!f) continue;
    const srcs = new Set(ex.nodes.filter((n) => n.source_file).map((n) => n.source_file));
    if (!srcs.size) continue;
    if (new Set(f.namespaces).size > 1) continue;
    const ns = f.namespaces[0] ?? '';
    const uses = new Map(f.uses);
    const raws = new Map(f.raws);
    for (const s of srcs) { nsByFile.set(s, ns); usesByFile.set(s, uses); rawByFile.set(s, raws); }
  }
  if (!nsByFile.size) return;

  const fqnToId = new Map();
  for (const n of nodes) {
    const { label, source_file: src, id } = n;
    if (!(label && src && id) || !nsByFile.has(src)) continue;
    if (label.endsWith(')') || label.includes('.')) continue;
    const ns = nsByFile.get(src);
    const k = (ns ? `${ns}\\${label}` : label).toLowerCase();
    if (!fqnToId.has(k)) fqnToId.set(k, id);
  }
  const nodeIds = new Set(nodes.filter((n) => n.id).map((n) => n.id));
  const stubLabel = new Map();
  for (const n of nodes) if (n.id && !n.source_file && n.label) stubLabel.set(n.id, n.label);

  const externalStubs = new Map();
  const newNodes = [];
  const externalStub = (fqn) => {
    const key = fqn.toLowerCase();
    const got = externalStubs.get(key);
    if (got) return got;
    const nid = makeId(fqn);
    if (!nodeIds.has(nid)) {
      newNodes.push({ id: nid, label: fqn, file_type: 'code', source_file: '', source_location: '' });
      nodeIds.add(nid);
    }
    externalStubs.set(key, nid);
    return nid;
  };

  const repointedFrom = new Set();
  for (const e of edges) {
    if (!PHP_REPOINT.has(e.relation)) continue;
    const refFile = e.source_file ?? '';
    if (!nsByFile.has(refFile)) continue;
    const tgt = e.target;
    const label = stubLabel.get(tgt);
    if (!label) continue;
    const bare = label.trim().toLowerCase();
    const ns = nsByFile.get(refFile);
    const uses = usesByFile.get(refFile) ?? new Map();
    let raw = null;
    if (PHP_SUPERTYPE.includes(e.relation)) raw = rawByFile.get(refFile)?.get(`${e.relation}\u0000${bare}`) ?? null;
    let fqn;
    let explicit = false;
    if (raw && raw.includes('\\')) { fqn = phpFqnFromRaw(raw, ns, uses); explicit = true; }
    else if (uses.has(bare)) { fqn = uses.get(bare); explicit = true; }
    else if (ns) fqn = `${ns}\\${label}`;
    else continue;
    const resolved = fqnToId.get(fqn.toLowerCase());
    if (resolved && resolved !== tgt) { e.target = resolved; repointedFrom.add(tgt); }
    else if (explicit && resolved === undefined) { e.target = externalStub(fqn); repointedFrom.add(tgt); }
  }
  nodes.push(...newNodes);
  if (!repointedFrom.size) return;
  const referenced = new Set();
  for (const e of edges) { referenced.add(e.source); referenced.add(e.target); }
  const keep = nodes.filter((n) => !repointedFrom.has(n.id) || referenced.has(n.id));
  nodes.length = 0;
  nodes.push(...keep);
}

const labelKey = (n, fold = false) => {
  const k = String(n.label ?? '').trim().replace(/[^a-zA-Z0-9]+/g, '');
  return fold ? k.toLowerCase() : k;
};
const isTypeLike = (n) => {
  if (n.type === 'namespace') return false;
  const label = String(n.label ?? '').trim();
  if (!label || label.endsWith(')') || label.startsWith('.') || label.includes('.')) return false;
  return n.file_type === 'code';
};
const isTopLevelFunction = (n) => {
  const label = String(n.label ?? '').trim();
  return n.file_type === 'code' && label.endsWith(')') && !label.startsWith('.') && !label.includes('.');
};

/** extract.py:1893 — stubs sin source_file se funden con la única definición real homónima. */
export function rewireUniqueStubNodes(nodes, edges) {
  const realByLabel = new Map();
  const realByLabelCi = new Map();
  const funcByLabel = new Map();
  const stubs = [];
  const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  for (const n of nodes) {
    const key = labelKey(n);
    if (!key) continue;
    if (n.source_file) {
      if (isTypeLike(n)) {
        push(realByLabel, key, n);
        if (isCaseInsensitive(n.source_file)) push(realByLabelCi, labelKey(n, true), n);
      } else if (isTopLevelFunction(n)) push(funcByLabel, key, n);
      continue;
    }
    stubs.push(n);
  }
  const stubIds = new Set(stubs.filter((s) => s.id).map((s) => String(s.id)));
  const stubFamilies = new Map();
  const supertypeStubs = new Set();
  for (const e of edges) {
    for (const end of ['source', 'target']) {
      const nid = e[end];
      if (!stubIds.has(nid)) continue;
      const fam = langFamily(e.source_file);
      if (fam !== null) { if (!stubFamilies.has(nid)) stubFamilies.set(nid, new Set()); stubFamilies.get(nid).add(fam); }
      if (end === 'target' && ['inherits', 'implements', 'extends'].includes(e.relation)) supertypeStubs.add(String(nid));
    }
  }
  const remap = new Map();
  for (const stub of stubs) {
    const stubId = String(stub.id ?? '');
    if (!stubId) continue;
    let cands = realByLabel.get(labelKey(stub)) ?? [];
    if (cands.length !== 1) cands = realByLabelCi.get(labelKey(stub, true)) ?? [];
    if (cands.length !== 1) {
      const fc = funcByLabel.get(labelKey(stub)) ?? [];
      if (fc.length === 1 && !supertypeStubs.has(stubId)) {
        const fams = stubFamilies.get(stubId) ?? new Set();
        const candFam = langFamily(fc[0].source_file);
        if (!fams.size || candFam === null || fams.has(candFam)) cands = fc;
      }
    }
    if (cands.length !== 1) continue;
    const tid = cands[0].id;
    if (typeof tid === 'string' && tid && tid !== stubId) remap.set(stubId, tid);
  }
  if (!remap.size) return;
  for (const e of edges) {
    if (remap.has(e.source)) e.source = remap.get(e.source);
    if (remap.has(e.target)) e.target = remap.get(e.target);
  }
  const referenced = new Set();
  for (const e of edges) { referenced.add(e.source); referenced.add(e.target); }
  const drop = new Set([...remap.keys()].filter((id) => !referenced.has(id)));
  const keep = nodes.filter((n) => !drop.has(n.id));
  nodes.length = 0;
  nodes.push(...keep);
}

/** resolution.py:1853 — aristas `uses` INFERRED clase → entidad importada (solo Python). */
export function resolveCrossFileImports(extractions) {
  const py = extractions.filter((ex) => suffixLower(ex.file) === '.py' && ex.meta?.pyFromImports);
  const stemToEntities = new Map();
  const bareToQualified = new Map();
  for (const ex of py) {
    for (const n of ex.nodes) {
      const src = n.source_file;
      if (!src) continue;
      const label = n.label ?? '';
      if (label && !label.endsWith(')') && !label.endsWith('.py') && label[0] !== '_' && n.file_type !== 'rationale') {
        const fq = fileStem(src);
        if (!stemToEntities.has(fq)) stemToEntities.set(fq, new Map());
        stemToEntities.get(fq).set(label, n.id);
        const bare = baseName(fq);
        if (!bareToQualified.has(bare)) bareToQualified.set(bare, fq);
      }
    }
  }
  const out = [];
  for (const ex of py) {
    const fid = fileNodeId(ex.file);
    const localClasses = ex.nodes
      .filter((n) => n.source_file === ex.file && !String(n.label).endsWith(')') && !String(n.label).endsWith('.py')
        && n.id !== fid && n.file_type !== 'rationale')
      .map((n) => n.id);
    if (!localClasses.length) continue;
    for (const imp of ex.meta.pyFromImports) {
      let targetFq = null;
      if (imp.relDotted !== null) {
        if (imp.relDotted) targetFq = fileStem(posixJoin(posixDirname(ex.file), `${imp.relDotted}.py`));
      } else {
        for (const bare of imp.absBares) {
          if (targetFq === null) targetFq = bareToQualified.get(bare) ?? null;
        }
      }
      if (!targetFq || !stemToEntities.has(targetFq)) continue;
      for (const name of imp.names) {
        const tgt = stemToEntities.get(targetFq).get(name);
        if (!tgt) continue;
        for (const src of localClasses) {
          out.push({
            source: src, target: tgt, relation: 'uses', confidence: 'INFERRED', confidence_score: 0.5,
            source_file: ex.file, source_location: `L${imp.line}`, weight: 0.8,
          });
        }
      }
    }
  }
  return out;
}

/**
 * Aplica las pasadas de corpus en el orden de Graphify y devuelve las listas finales.
 * @param {object[]} extractions por archivo (ordenadas); se mutan nodos/aristas/rawCalls en memoria.
 * @param {{nodes:object[], edges:object[]}} facts salida de applySymbolFacts
 * @param {{root:string, files:string[]}} ctx
 */
export function applyCorpusPasses(extractions, facts, { root, files }) {
  const nodes = [...extractions.flatMap((x) => x.nodes), ...facts.nodes];
  const edges = [...extractions.flatMap((x) => x.edges), ...facts.edges];
  const rawCalls = extractions.flatMap((x) => (x.rawCalls ?? []).map((rc) => { rc.sourceFile ??= x.file; return rc; }));
  repointPythonPackageImports(files, nodes, edges, root);
  disambiguateCollidingNodeIds(nodes, edges, rawCalls);
  resolvePhpTypeReferences(extractions, nodes, edges);
  rewireUniqueStubNodes(nodes, edges);
  edges.push(...resolveCrossFileImports(extractions));
  return { nodes, edges };
}

const TS_MEMBER_SUFFIXES = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx']);
const alnumKey = (label) => String(label).replace(/[^a-zA-Z0-9]+/g, '').toLowerCase();
const startsUpper = (s) => { const c = s.slice(0, 1); return c !== '' && c !== c.toLowerCase(); };

/**
 * extract.py:2343 _resolve_typescript_member_calls — llamadas `this.repo.find()` / `svc.load()` vía la tabla
 * de tipos de receptores. Corre tras el paso compartido de llamadas; devuelve solo las aristas nuevas.
 * @param {object[]} extractions
 * @param {{nodes:object[], edges:object[]}} corpus listas finales de applyCorpusPasses
 * @param {object[]} callEdges aristas del paso compartido (cuentan para `existingPairs`)
 */
export function resolveTypescriptMemberCalls(extractions, { nodes, edges }, callEdges = []) {
  if (!extractions.some((x) => TS_MEMBER_SUFFIXES.has(suffixLower(x.file)))) return [];
  const tableByFile = new Map();
  for (const x of extractions) if (x.meta?.tsTypeTable) tableByFile.set(x.file, new Map(x.meta.tsTypeTable));
  if (!tableByFile.size) return [];

  const contained = new Set(edges.filter((e) => e.relation === 'contains').map((e) => e.target));
  const typeDefs = new Map();
  const nodeById = new Map();
  for (const n of nodes) {
    nodeById.set(n.id, n);
    if (n.source_file && contained.has(n.id) && isTypeLike(n)) {
      const k = alnumKey(n.label ?? '');
      if (!typeDefs.has(k)) typeDefs.set(k, []);
      typeDefs.get(k).push(n.id);
    }
  }
  const methodIndex = new Map();
  for (const e of edges) {
    if (e.relation !== 'method') continue;
    const t = nodeById.get(e.target);
    if (t) methodIndex.set(`${e.source}\u0000${alnumKey(t.label ?? '')}`, e.target);
  }
  const pairs = new Set([...edges, ...callEdges].map((e) => `${e.source}\u0000${e.target}`));
  const out = [];
  for (const x of extractions) {
    for (const rc of x.rawCalls ?? []) {
      if (!rc.isMember || !rc.receiver || !rc.callee || !rc.callerId) continue;
      const sf = rc.sourceFile ?? x.file;
      const typeName = startsUpper(rc.receiver) ? rc.receiver : tableByFile.get(sf)?.get(rc.receiver);
      if (!typeName || BUILTIN_GLOBALS.has(typeName)) continue;
      const defs = typeDefs.get(alnumKey(typeName)) ?? [];
      if (defs.length !== 1) continue;
      const typeNid = defs[0];
      const methodNid = methodIndex.get(`${typeNid}\u0000${alnumKey(rc.callee)}`);
      const target = methodNid || typeNid;
      if (target === rc.callerId || pairs.has(`${rc.callerId}\u0000${target}`)) continue;
      pairs.add(`${rc.callerId}\u0000${target}`);
      out.push({
        source: rc.callerId, target, relation: methodNid ? 'calls' : 'references', context: 'call',
        confidence: 'EXTRACTED', confidence_score: 1.0, source_file: sf,
        source_location: rc.line != null ? `L${rc.line}` : null, weight: 1.0,
      });
    }
  }
  return out;
}
