// Portado de Graphify 0.9.29 (Apache-2.0): resolución cross-file de llamadas,
// graphify/extract.py:5203-5471, con _lang_family/_lang_is_case_insensitive
// (extract.py:1808-1868), _LANGUAGE_BUILTIN_GLOBALS (extractors/base.py) y
// disambiguate_ambiguous_candidates/_is_test_path (paths.py:99-270). Ver NOTICE.
import path from 'node:path';
import { fileNodeId } from './ids.js';

// extractors/base.py:_LANGUAGE_BUILTIN_GLOBALS
export const BUILTIN_GLOBALS = new Set([
  'String', 'Number', 'Boolean', 'Object', 'Array', 'Symbol', 'BigInt',
  'Date', 'RegExp', 'Error', 'TypeError', 'RangeError', 'SyntaxError',
  'ReferenceError', 'EvalError', 'URIError',
  'Promise', 'Map', 'Set', 'WeakMap', 'WeakSet', 'JSON', 'Math',
  'Reflect', 'Proxy', 'Intl',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite',
  'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI',
  'URL', 'URLSearchParams', 'FormData', 'Blob', 'File',
  'Headers', 'Request', 'Response', 'AbortController', 'AbortSignal',
  'TextEncoder', 'TextDecoder', 'console',
  'str', 'int', 'float', 'bool', 'list', 'dict', 'set', 'tuple', 'bytes',
  'len', 'range', 'enumerate', 'zip', 'map', 'filter', 'sum', 'min', 'max',
  'print', 'open', 'isinstance', 'type', 'super', 'sorted', 'reversed',
  'any', 'all', 'abs', 'round', 'next', 'iter', 'hash', 'id', 'repr',
  'callable', 'getattr', 'setattr', 'hasattr', 'delattr', 'vars', 'dir',
  'Int', 'Int8', 'Int16', 'Int32', 'Int64',
  'UInt', 'UInt8', 'UInt16', 'UInt32', 'UInt64',
  'Double', 'Float', 'Bool', 'Character',
  'Sendable', 'Codable', 'Decodable', 'Encodable', 'Equatable', 'Hashable',
  'Identifiable', 'Comparable', 'CaseIterable', 'RawRepresentable',
  'CustomStringConvertible', 'CustomDebugStringConvertible', 'AnyObject',
  'LocalizedError',
  'Data', 'UUID', 'Decimal', 'Calendar', 'Locale', 'TimeZone', 'Bundle',
  'IndexPath', 'IndexSet', 'NotificationCenter', 'UserDefaults',
  'FileManager', 'URLSession', 'URLRequest', 'URLComponents',
  'JSONDecoder', 'JSONEncoder', 'DateFormatter', 'NumberFormatter',
  'ISO8601DateFormatter',
  'NSObject', 'NSString', 'NSError', 'NSLock', 'NSAttributedString',
  'DispatchQueue', 'DispatchGroup', 'OperationQueue', 'RunLoop',
  'View', 'Color', 'Font',
]);

// extract.py:_CASE_INSENSITIVE_EXTS / _LANG_FAMILY_BY_EXT (subconjunto de los
// lenguajes soportados aquí + los que comparten familia con ellos).
const CASE_INSENSITIVE_EXTS = new Set(['.php', '.phtml', '.php3', '.php4', '.php5', '.php7', '.phps', '.sql', '.nim', '.nims', '.nimble']);
const FAMILY_BY_EXT = {
  '.js': 'jsts', '.jsx': 'jsts', '.mjs': 'jsts', '.cjs': 'jsts',
  '.ts': 'jsts', '.tsx': 'jsts', '.mts': 'jsts', '.cts': 'jsts',
  '.vue': 'jsts', '.svelte': 'jsts', '.astro': 'jsts',
  '.py': 'python',
  '.php': 'php', '.phtml': 'php', '.php3': 'php', '.php4': 'php', '.php5': 'php', '.php7': 'php', '.phps': 'php',
};
const JS_TS_CALL_SUFFIXES = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

const extOf = (sf) => {
  const name = path.posix.basename(String(sf).replace(/\\/g, '/'));
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot).toLowerCase() : '';
};
export const isCaseInsensitive = (sf) => !!sf && CASE_INSENSITIVE_EXTS.has(extOf(sf));
export const langFamily = (sf) => (sf ? FAMILY_BY_EXT[extOf(sf)] ?? null : null);

// paths.py:_TEST_DIR_SEGMENTS / _TEST_FILENAME_PATTERNS / _is_test_path
const TEST_DIR_SEGMENTS = new Set(['tests', 'test', 'spec', 'specs', '__tests__']);
const TEST_FILENAME_PATTERNS = [
  /^test_.*/i, /^.*_test\..+$/i, /^.*\.test\..+$/i, /^.*\.spec\..+$/i, /^.*_spec\..+$/i,
  /^.*\.tests\.ps1$/i, /^.*Test\.java$/, /^.*Tests\.java$/, /^.*Tests\.cs$/,
];
export function isTestPath(p) {
  if (!p) return false;
  const segments = String(p).replace(/\\/g, '/').split('/').filter((s) => s && s !== '.');
  if (segments.some((s) => TEST_DIR_SEGMENTS.has(s.toLowerCase()))) return true;
  const filename = segments[segments.length - 1];
  return !!filename && TEST_FILENAME_PATTERNS.some((re) => re.test(filename));
}

/** PurePosixPath(p).parent.parts */
const parentParts = (p) => {
  const parts = String(p).replace(/\\/g, '/').split('/').filter((s) => s && s !== '.');
  return parts.slice(0, -1);
};
const sameParts = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// paths.py:_path_proximity_winner
function pathProximityWinner(callSiteFile, candidateFiles) {
  if (!callSiteFile) return null;
  const callNorm = String(callSiteFile).replace(/\\/g, '/');
  const entries = [...candidateFiles];
  const sameFile = entries.filter(([, f]) => String(f).replace(/\\/g, '/') === callNorm).map(([c]) => c);
  if (sameFile.length === 1) return sameFile[0];
  if (sameFile.length > 1) return null;
  const callDir = parentParts(callNorm);
  const sameDir = entries.filter(([, f]) => sameParts(parentParts(f), callDir)).map(([c]) => c);
  if (sameDir.length === 1) return sameDir[0];
  if (sameDir.length > 1) return null;
  const common = (f) => {
    const parts = parentParts(f);
    let n = 0;
    while (n < callDir.length && n < parts.length && callDir[n] === parts[n]) n++;
    return n;
  };
  if (!entries.length) return null;
  const scored = entries.map(([c, f]) => [c, common(f)]);
  const best = Math.max(...scored.map(([, s]) => s));
  const winners = scored.filter(([, s]) => s === best);
  return winners.length === 1 && best > 0 ? winners[0][0] : null;
}

/**
 * paths.py:disambiguate_ambiguous_candidates — desempate de un nombre ambiguo:
 * 1) preferencia no-test (o test-local si quien llama es test); 2) proximidad de ruta.
 * @param {string[]} candidates
 * @param {Map<string,string>} candidateFiles id → source_file
 * @param {string} callSiteFile
 * @returns {string|null}
 */
export function disambiguateAmbiguousCandidates(candidates, candidateFiles, callSiteFile) {
  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0];
  const fileOf = (c) => candidateFiles.get(c) ?? '';
  const callIsTest = isTestPath(callSiteFile);
  const testCands = candidates.filter((c) => isTestPath(fileOf(c)));
  const testSet = new Set(testCands);
  const nontestCands = candidates.filter((c) => !testSet.has(c));
  let survivors;
  if (callIsTest) {
    const callNorm = String(callSiteFile).replace(/\\/g, '/');
    const sameFileTest = testCands.filter((c) => String(fileOf(c)).replace(/\\/g, '/') === callNorm);
    if (sameFileTest.length === 1) return sameFileTest[0];
    survivors = testCands.length ? testCands : nontestCands.length ? nontestCands : candidates;
  } else {
    survivors = nontestCands;
  }
  if (survivors.length === 1) return survivors[0];
  if (!survivors.length) return null;
  return pathProximityWinner(callSiteFile, new Map(survivors.map((c) => [c, fileOf(c)])));
}

const isCallable = (n) => n._callable === true || (n._callable === undefined && ['function', 'method', 'class'].includes(n.type));
const isCallableClass = (n) => n._callable_class === true || (n._callable_class === undefined && n.type === 'class');

/**
 * Resolución cross-file de `rawCalls` (extract.py:5203-5471).
 * @param {Array<{file:string, lang:string, nodes:object[], edges:object[], rawCalls:object[]}>} extractions
 * @param {{importEdgesByFile?: Map<string, object[]>|Record<string, object[]>, nodes?: object[], edges?: object[]}} [opts]
 *   `nodes`/`edges`: listas finales del corpus (tras las pasadas de corpus.js); reemplazan las de `extractions`.
 *   aristas imports/imports_from adicionales (p. ej. ya resueltas); se suman a las de `extractions`.
 * @returns {object[]} aristas nuevas `calls` / `indirect_call`
 */
export function resolveCalls(extractions, { importEdgesByFile, nodes, edges } = {}) {
  const exs = [...extractions].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  const allNodes = nodes ?? exs.flatMap((x) => x.nodes ?? []);
  const extraEdges = !importEdgesByFile ? []
    : importEdgesByFile instanceof Map ? [...importEdgesByFile.values()].flat()
      : Object.values(importEdgesByFile).flat();
  const allEdges = [...(edges ?? exs.flatMap((x) => x.edges ?? [])), ...extraEdges];

  const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  const labelIdx = new Map();
  const labelIdxCi = new Map();
  for (const n of allNodes) {
    if (n.file_type === 'rationale' || n.type === 'namespace') continue;
    const norm = String(n.label ?? '').replace(/^[()]+|[()]+$/g, '').replace(/^\.+/, '');
    if (!norm) continue;
    push(labelIdx, norm, n.id);
    if (isCaseInsensitive(n.source_file)) push(labelIdxCi, norm.toLowerCase(), n.id);
  }
  const callableIds = new Set(allNodes.filter(isCallable).map((n) => n.id));
  const classIds = new Set(allNodes.filter(isCallableClass).map((n) => n.id));

  const symbolImports = new Map();
  const moduleImports = new Map();
  const addSet = (m, k, v) => { if (!m.has(k)) m.set(k, new Set()); m.get(k).add(v); };
  for (const e of allEdges) {
    if (e.relation === 'imports') addSet(symbolImports, e.source, e.target);
    else if (e.relation === 'imports_from') addSet(moduleImports, e.source, e.target);
  }

  // Nodo archivo = el que tiene como label el basename de su source_file.
  const sfToFileId = new Map();
  for (const n of allNodes) {
    const sf = n.source_file;
    if (sf && n.label === path.posix.basename(String(sf)) && !sfToFileId.has(String(sf))) sfToFileId.set(String(sf), n.id);
  }
  const idToFileId = new Map();
  const idToSourceFile = new Map();
  for (const n of allNodes) {
    if (!n.source_file) continue;
    idToSourceFile.set(n.id, String(n.source_file));
    // Sin nodo archivo para ese source_file: se deriva el id como antes (fallback de Graphify).
    idToFileId.set(n.id, sfToFileId.get(String(n.source_file)) ?? fileNodeId(n.source_file));
  }

  const pairKey = (s, t) => `${s}\u0000${t}`;
  const existingPairs = new Set(allEdges.map((e) => pairKey(e.source, e.target)));
  const callLikePairs = new Set(allEdges.filter((e) => e.relation === 'calls' || e.relation === 'indirect_call').map((e) => pairKey(e.source, e.target)));

  const out = [];
  for (const x of exs) {
    for (const rc of x.rawCalls ?? []) {
      const callee = rc.callee ?? '';
      if (!callee || BUILTIN_GLOBALS.has(callee) || rc.isMember) continue;
      const sourceFile = rc.sourceFile ?? x.file;
      let candidates = labelIdx.get(callee) ?? [];
      if (!candidates.length && isCaseInsensitive(sourceFile)) candidates = labelIdxCi.get(callee.toLowerCase()) ?? [];
      if (!candidates.length) continue;
      const callerFamily = langFamily(sourceFile);
      if (callerFamily !== null) {
        candidates = candidates.filter((c) => {
          const fam = langFamily(idToSourceFile.get(c));
          return fam === null || fam === callerFamily;
        });
        if (!candidates.length) continue;
      }
      const caller = rc.callerId;
      const callerFileId = sfToFileId.get(String(sourceFile)) ?? idToFileId.get(caller);
      const importedSymbols = symbolImports.get(callerFileId) ?? new Set();
      const importedModules = moduleImports.get(callerFileId) ?? new Set();
      const inImportedModule = (c) => {
        const cf = idToFileId.get(c);
        return cf !== undefined && importedModules.has(cf);
      };

      let tgt;
      let hasEvidence;
      if (candidates.length === 1) {
        tgt = candidates[0];
        hasEvidence = importedSymbols.has(tgt) || inImportedModule(tgt);
      } else {
        const symbolMatches = candidates.filter((c) => importedSymbols.has(c));
        const moduleMatches = symbolMatches.length === 1 ? [] : candidates.filter(inImportedModule);
        if (symbolMatches.length === 1) { tgt = symbolMatches[0]; hasEvidence = true; }
        else if (moduleMatches.length === 1) { tgt = moduleMatches[0]; hasEvidence = true; }
        else {
          tgt = disambiguateAmbiguousCandidates(
            candidates, new Map(candidates.map((c) => [c, idToSourceFile.get(c) ?? ''])), sourceFile,
          );
          if (tgt === null) continue;
          hasEvidence = false;
        }
      }
      const location = rc.line != null ? `L${rc.line}` : rc.sourceLocation ?? null;

      if (rc.kind === 'indirect') {
        // Callback pasado por nombre: siempre INFERRED 0.8, solo a callables no-clase.
        const key = pairKey(caller, tgt);
        if (tgt !== caller && !callLikePairs.has(key) && callableIds.has(tgt) && !classIds.has(tgt)) {
          callLikePairs.add(key);
          out.push({
            source: caller, target: tgt, relation: 'indirect_call',
            confidence: 'INFERRED', confidence_score: 0.8,
            source_file: sourceFile, source_location: location, weight: 1.0,
          });
        }
        continue;
      }
      // #1659: llamada directa JS/TS sin evidencia de import → se descarta.
      if (!hasEvidence && JS_TS_CALL_SUFFIXES.some((s) => String(sourceFile).endsWith(s))) continue;
      const key = pairKey(caller, tgt);
      if (tgt !== caller && !existingPairs.has(key)) {
        existingPairs.add(key);
        out.push({
          source: caller, target: tgt, relation: 'calls',
          confidence: hasEvidence ? 'EXTRACTED' : 'INFERRED',
          confidence_score: hasEvidence ? 1.0 : 0.8,
          source_file: sourceFile, source_location: location, weight: 1.0,
        });
      }
    }
  }
  return out;
}
