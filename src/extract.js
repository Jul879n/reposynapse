// Extractor AST por archivo (JS/TS/TSX/Python/PHP).
// Portado de Graphify 0.9.29 (Apache-2.0): graphify/extractors/engine.py
// (_extract_generic y helpers JS/TS/Python/PHP), graphify/extract.py (_import_*)
// y graphify/extractors/resolution.py (hechos de resolución de símbolos y
// _apply_symbol_resolution_facts). Ver NOTICE.
//
// Uso: `await initParser()` (de ./parser.js) antes de llamar a extractFile.
import { parse } from './parser.js';
import { makeId, normalizeId, fileNodeId, fileStem } from './ids.js';
import { extractSimple, SIMPLE_LANGS } from './extract-simple.js';
import JS_CONFIG from './lang/javascript.js';
import TS_CONFIG from './lang/typescript.js';
import TSX_CONFIG from './lang/tsx.js';
import PY_CONFIG from './lang/python.js';
import PHP_CONFIG from './lang/php.js';
import { pythonRationale, jsRationale } from './rationale.js';

export const CONFIGS = Object.freeze({
  javascript: JS_CONFIG, typescript: TS_CONFIG, tsx: TSX_CONFIG, python: PY_CONFIG, php: PHP_CONFIG,
});

// extractors/base.py:_LANGUAGE_BUILTIN_GLOBALS
const LANGUAGE_BUILTIN_GLOBALS = new Set([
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

// engine.py:_PYTHON_TYPE_CONTAINERS / _PYTHON_ANNOTATION_NOISE / _PYTHON_DECORATOR_NOISE
const PYTHON_TYPE_CONTAINERS = new Set([
  'list', 'dict', 'set', 'tuple', 'frozenset', 'type',
  'List', 'Dict', 'Set', 'Tuple', 'FrozenSet', 'Type',
  'Optional', 'Union', 'Sequence', 'Iterable', 'Mapping', 'MutableMapping',
  'Iterator', 'Callable', 'Awaitable', 'AsyncIterable', 'AsyncIterator', 'Coroutine',
  'Generator', 'AsyncGenerator', 'ContextManager', 'AsyncContextManager',
  'Annotated', 'ClassVar', 'Final', 'Literal', 'Concatenate', 'ParamSpec', 'TypeVar',
  'None', 'Ellipsis',
]);
const PYTHON_ANNOTATION_NOISE = new Set([
  'str', 'int', 'float', 'bool', 'bytes', 'bytearray', 'complex', 'object',
  'True', 'False',
  'MagicMock', 'Mock', 'AsyncMock', 'NonCallableMock',
  'NonCallableMagicMock', 'PropertyMock', 'patch', 'sentinel',
]);
const PYTHON_DECORATOR_NOISE = new Set([
  'property', 'staticmethod', 'classmethod', 'abstractmethod',
  'abstractproperty', 'cached_property', 'wraps', 'lru_cache', 'cache',
  'singledispatch', 'singledispatchmethod', 'total_ordering',
  'contextmanager', 'asynccontextmanager', 'overload', 'override',
  'final', 'no_type_check', 'runtime_checkable', 'dataclass',
]);
// resolution.py:_JS_PRIMITIVE_TYPES
const JS_PRIMITIVE_TYPES = new Set([
  'string', 'number', 'boolean', 'any', 'unknown', 'void', 'never',
  'object', 'null', 'undefined', 'bigint', 'symbol', 'this',
]);
// engine.py:_JS_SCOPE_BOUNDARY / _JS_FUNCTION_VALUE_TYPES
const JS_SCOPE_BOUNDARY = new Set([
  'function_declaration', 'function_expression', 'function', 'arrow_function',
  'method_definition', 'class_declaration', 'class', 'generator_function',
  'generator_function_declaration',
]);
const JS_FUNCTION_VALUE_TYPES = new Set(['arrow_function', 'function_expression', 'function', 'generator_function']);
const JS_CLOSURE_TYPES = new Set(['arrow_function', 'function_expression']);
const PHP_TYPE_NODES = new Set(['named_type', 'primitive_type', 'nullable_type', 'union_type', 'intersection_type', 'optional_type']);
// models.py:_JS_CACHE_BYPASS_SUFFIXES (archivos que entran a los hechos de símbolos JS)
const JS_RATIONALE_SUFFIXES = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts']);
const JS_FACT_SUFFIXES = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts', '.vue', '.svelte']);

const IMPORT_RELATIONS = new Set(['imports', 'imports_from', 're_exports']);

// ── helpers genéricos ─────────────────────────────────────────────────────────

const text = (n) => n.text;
const lineOf = (n) => n.startPosition.row + 1;
// endPosition en la columna 0 significa que el nodo terminó con el salto de línea anterior.
const endOf = (n) => n.endPosition.row + (n.endPosition.column === 0 && n.endPosition.row > n.startPosition.row ? 0 : 1);
const fieldOf = (n, f) => n.childForFieldName(f);
const kids = (n) => n.children;

/** Python `s.strip(chars)`. */
function stripChars(s, chars) {
  let a = 0;
  let b = s.length;
  while (a < b && chars.includes(s[a])) a++;
  while (b > a && chars.includes(s[b - 1])) b--;
  return s.slice(a, b);
}
const lstripDots = (s) => s.replace(/^\.+/, '');
const basename = (rel) => rel.slice(rel.lastIndexOf('/') + 1);
const suffixOf = (rel) => {
  const name = basename(rel);
  const dot = name.lastIndexOf('.');
  return dot <= 0 || dot === name.length - 1 ? '' : name.slice(dot);
};
/** Pila de nodos en preorden (resolution.py:_walk_js_tree / _walk_python_tree). */
function* preorder(root) {
  const stack = [root];
  while (stack.length) {
    const n = stack.pop();
    yield n;
    const ch = n.children;
    for (let i = ch.length - 1; i >= 0; i--) stack.push(ch[i]);
  }
}
/** Une segmentos posix normalizando `.`/`..` (los `..` sobre la raíz se conservan). */
function joinPosix(...parts) {
  const out = [];
  for (const seg of parts.join('/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..' && out.length && out[out.length - 1] !== '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}
const dirnamePosix = (rel) => {
  const i = rel.lastIndexOf('/');
  return i < 0 ? '' : rel.slice(0, i);
};

function safeResolve(resolveImport, fromRel, raw, lang) {
  if (typeof resolveImport !== 'function') return { targetRel: null, external: true };
  const r = resolveImport({ fromRel, raw, lang }) || {};
  return { targetRel: r.targetRel ?? null, external: !!r.external };
}

/** Consulta al resolvedor (modos Python `module`/`exists`) → targetRel o null. */
function pyResolve(resolveImport, q) {
  if (typeof resolveImport !== 'function') return null;
  return (resolveImport(q) || {}).targetRel ?? null;
}

function findBody(node, config) {
  const b = fieldOf(node, config.bodyField);
  if (b) return b;
  for (const c of kids(node)) if (config.bodyFallbackChildTypes.includes(c.type)) return c;
  return null;
}

function nameNodeOf(node, config) {
  const n = fieldOf(node, config.nameField);
  if (n) return n;
  for (const c of kids(node)) if (config.nameFallbackChildTypes.includes(c.type)) return c;
  return null;
}

// ── colectores de tipos (references) ──────────────────────────────────────────

function pythonCollectTypeRefs(node, generic, out) {
  if (!node) return;
  const t = node.type;
  const role = generic ? 'generic_arg' : 'type';
  const ok = (name) => name && !PYTHON_TYPE_CONTAINERS.has(name) && !PYTHON_ANNOTATION_NOISE.has(name);
  if (t === 'type') {
    for (const c of kids(node)) if (c.isNamed) pythonCollectTypeRefs(c, generic, out);
    return;
  }
  if (t === 'identifier') {
    const name = text(node);
    if (ok(name)) out.push([name, role]);
    return;
  }
  if (t === 'attribute') {
    const tail = text(node).split('.').pop();
    if (ok(tail)) out.push([tail, role]);
    return;
  }
  if (t === 'generic_type') {
    for (const c of kids(node)) {
      if (c.type === 'identifier') {
        const container = text(c);
        if (ok(container)) out.push([container, role]);
      } else if (c.type === 'type_parameter') {
        for (const sub of kids(c)) if (sub.isNamed) pythonCollectTypeRefs(sub, true, out);
      }
    }
    return;
  }
  if (t === 'subscript') {
    const value = fieldOf(node, 'value');
    if (value) pythonCollectTypeRefs(value, generic, out);
    // Graphify compara `c is value`; en py-tree-sitter cada acceso crea un objeto
    // nuevo, así que la comparación nunca es verdadera y `value` se recorre de nuevo.
    for (const c of kids(node)) {
      if (!c.isNamed) continue;
      pythonCollectTypeRefs(c, true, out);
    }
    return;
  }
  if (node.isNamed) for (const c of kids(node)) if (c.isNamed) pythonCollectTypeRefs(c, generic, out);
}

function pythonCollectParamRefs(params) {
  const out = [];
  if (!params) return out;
  for (const c of kids(params)) {
    if (c.type === 'typed_parameter' || c.type === 'typed_default_parameter') {
      pythonCollectTypeRefs(fieldOf(c, 'type'), false, out);
    }
  }
  return out;
}

function pythonDecoratorName(deco) {
  for (const child of kids(deco)) {
    if (!child.isNamed) continue;
    let target = child;
    if (target.type === 'call') target = fieldOf(target, 'function') || target;
    if (target.type === 'attribute') {
      const attr = fieldOf(target, 'attribute');
      return attr ? text(attr) : null;
    }
    if (target.type === 'identifier') return text(target);
    return null;
  }
  return null;
}

const phpNameText = (n) => (n ? text(n).split('\\').pop() || null : null);

function phpCollectTypeRefs(node, generic, out) {
  if (!node) return;
  const t = node.type;
  const role = generic ? 'generic_arg' : 'type';
  if (t === 'primitive_type') return;
  if (t === 'named_type') {
    for (const c of kids(node)) {
      if (c.type === 'name' || c.type === 'qualified_name') {
        const s = phpNameText(c);
        if (s) out.push([s, role]);
        return;
      }
    }
    return;
  }
  if (t === 'name' || t === 'qualified_name') {
    const s = phpNameText(node);
    if (s) out.push([s, role]);
    return;
  }
  if (t === 'nullable_type' || t === 'union_type' || t === 'intersection_type' || t === 'optional_type') {
    for (const c of kids(node)) if (c.isNamed) phpCollectTypeRefs(c, generic, out);
    return;
  }
  if (node.isNamed) for (const c of kids(node)) if (c.isNamed) phpCollectTypeRefs(c, generic, out);
}

function phpMethodReturnTypeNode(method) {
  let sawParams = false;
  for (const c of kids(method)) {
    if (c.type === 'formal_parameters') { sawParams = true; continue; }
    if (sawParams && c.isNamed && c.type !== 'compound_statement' && PHP_TYPE_NODES.has(c.type)) return c;
  }
  return null;
}

function tsCollectTypeRefs(node, generic, out) {
  if (!node) return;
  const t = node.type;
  const role = generic ? 'generic_arg' : 'type';
  if (t === 'type_annotation') {
    for (const c of kids(node)) if (c.isNamed) tsCollectTypeRefs(c, generic, out);
    return;
  }
  if (t === 'type_identifier' || t === 'identifier') {
    const name = text(node);
    if (name && !JS_PRIMITIVE_TYPES.has(name)) out.push([name, role]);
    return;
  }
  if (t === 'nested_type_identifier') {
    const tail = text(node).split('.').pop();
    if (tail && !JS_PRIMITIVE_TYPES.has(tail)) out.push([tail, role]);
    return;
  }
  if (t === 'generic_type') {
    const nameNode = fieldOf(node, 'name');
    if (nameNode) {
      const s = text(nameNode).split('.').pop();
      if (s && !JS_PRIMITIVE_TYPES.has(s)) out.push([s, role]);
    } else {
      for (const c of kids(node)) {
        if (c.type === 'type_identifier' || c.type === 'nested_type_identifier') {
          const s = text(c).split('.').pop();
          if (s && !JS_PRIMITIVE_TYPES.has(s)) out.push([s, role]);
          break;
        }
      }
    }
    for (const c of kids(node)) {
      if (c.type === 'type_arguments') for (const sub of kids(c)) if (sub.isNamed) tsCollectTypeRefs(sub, true, out);
    }
    return;
  }
  if (node.isNamed) for (const c of kids(node)) if (c.isNamed) tsCollectTypeRefs(c, generic, out);
}

function tsHeritageClauseEntries(clause) {
  const out = [];
  for (const child of kids(clause)) {
    if (!child.isNamed) continue;
    if (child.type === 'identifier' || child.type === 'type_identifier') {
      const s = text(child);
      if (s) out.push(s);
    } else if (child.type === 'generic_type') {
      let nameNode = fieldOf(child, 'name');
      if (!nameNode) {
        for (const sub of kids(child)) {
          if (sub.type === 'type_identifier' || sub.type === 'nested_type_identifier' || sub.type === 'identifier') { nameNode = sub; break; }
        }
      }
      if (nameNode) {
        const s = text(nameNode).split('.').pop();
        if (s) out.push(s);
      }
    } else if (child.type === 'nested_type_identifier') {
      const s = text(child).split('.').pop();
      if (s) out.push(s);
    }
  }
  return out;
}

function tsDecoratorName(deco) {
  for (const child of kids(deco)) {
    if (!child.isNamed) continue;
    let target = child;
    if (target.type === 'call_expression') target = fieldOf(target, 'function') || target;
    if (target.type === 'member_expression') {
      const prop = fieldOf(target, 'property');
      return prop ? text(prop) : null;
    }
    if (target.type === 'identifier') return text(target);
    return null;
  }
  return null;
}

function tsDescendantDecorators(node) {
  const out = [];
  const rec = (n, top) => {
    for (const child of kids(n)) {
      const ct = child.type;
      if (ct === 'decorator') out.push(child);
      else if (ct === 'class_declaration' || ct === 'abstract_class_declaration') continue;
      else if (ct === 'method_definition' && !top) continue;
      else rec(child, false);
    }
  };
  rec(node, true);
  return out;
}

// ── nombres ligados localmente (guardas de indirect_call) ─────────────────────

function pythonParamNames(params) {
  const out = new Set();
  if (!params) return out;
  for (const c of kids(params)) {
    if (c.type === 'identifier') out.add(text(c));
    else if (['typed_parameter', 'default_parameter', 'typed_default_parameter', 'list_splat_pattern', 'dictionary_splat_pattern'].includes(c.type)) {
      let n = fieldOf(c, 'name');
      if (!n) n = kids(c).find((x) => x.type === 'identifier') || null;
      if (n) out.add(text(n));
    }
  }
  return out;
}

function pythonCollectAssignmentTargets(node, out) {
  if (!node) return;
  if (node.type === 'identifier') { out.add(text(node)); return; }
  if (node.type === 'pattern_list' || node.type === 'tuple_pattern' || node.type === 'list_pattern') {
    for (const c of kids(node)) pythonCollectAssignmentTargets(c, out);
  }
}

function pythonLocalBoundNames(fn) {
  const bound = pythonParamNames(fieldOf(fn, 'parameters'));
  const walk = (n) => {
    for (const child of kids(n)) {
      const t = child.type;
      if (t === 'function_definition' || t === 'class_definition' || t === 'lambda') continue;
      if (t === 'assignment') pythonCollectAssignmentTargets(fieldOf(child, 'left'), bound);
      else if (t === 'for_statement' || t === 'for_in_clause') pythonCollectAssignmentTargets(fieldOf(child, 'left'), bound);
      else if (t === 'with_statement') {
        for (const item of kids(child)) {
          if (item.type !== 'with_clause') continue;
          for (const wi of kids(item)) if (wi.type === 'with_item') pythonCollectAssignmentTargets(fieldOf(wi, 'alias'), bound);
        }
      } else if (t === 'named_expression') pythonCollectAssignmentTargets(fieldOf(child, 'name'), bound);
      walk(child);
    }
  };
  const body = fieldOf(fn, 'body');
  if (body) walk(body);
  return bound;
}

function pythonModuleBoundNames(root) {
  const bound = new Set();
  const walk = (n) => {
    for (const child of kids(n)) {
      const t = child.type;
      if (t === 'function_definition' || t === 'class_definition' || t === 'lambda') continue;
      if (t === 'assignment') pythonCollectAssignmentTargets(fieldOf(child, 'left'), bound);
      else if (t === 'for_statement' || t === 'for_in_clause') pythonCollectAssignmentTargets(fieldOf(child, 'left'), bound);
      else if (t === 'named_expression') pythonCollectAssignmentTargets(fieldOf(child, 'name'), bound);
      walk(child);
    }
  };
  walk(root);
  return bound;
}

function jsCollectPatternIdents(node, bound) {
  const t = node.type;
  if (t === 'identifier' || t === 'shorthand_property_identifier_pattern') { bound.add(text(node)); return; }
  if (t === 'type_annotation') return;
  if (t === 'assignment_pattern') {
    const left = fieldOf(node, 'left');
    if (left) jsCollectPatternIdents(left, bound);
    return;
  }
  if (t === 'pair_pattern') {
    const val = fieldOf(node, 'value');
    if (val) jsCollectPatternIdents(val, bound);
    return;
  }
  for (const c of kids(node)) if (c.isNamed) jsCollectPatternIdents(c, bound);
}

function jsLocalBoundNames(fn) {
  const bound = new Set();
  const params = fieldOf(fn, 'parameters');
  if (params) jsCollectPatternIdents(params, bound);
  const walk = (n) => {
    for (const c of kids(n)) {
      if (JS_SCOPE_BOUNDARY.has(c.type)) continue;
      if (c.type === 'variable_declarator') {
        const name = fieldOf(c, 'name');
        if (name) jsCollectPatternIdents(name, bound);
      }
      walk(c);
    }
  };
  const body = fieldOf(fn, 'body');
  if (body) walk(body);
  return bound;
}

function jsModuleBoundNames(root) {
  const bound = new Set();
  const walk = (n) => {
    for (const c of kids(n)) {
      if (JS_SCOPE_BOUNDARY.has(c.type)) continue;
      if (c.type === 'variable_declarator') {
        const value = fieldOf(c, 'value');
        if (!value || !JS_FUNCTION_VALUE_TYPES.has(value.type)) {
          const name = fieldOf(c, 'name');
          if (name) jsCollectPatternIdents(name, bound);
        }
      }
      walk(c);
    }
  };
  walk(root);
  return bound;
}

function* jsDispatchValueIdents(coll) {
  if (coll.type === 'object') {
    for (const c of kids(coll)) {
      if (c.type === 'pair') {
        const val = fieldOf(c, 'value');
        if (val && val.type === 'identifier') yield val;
      } else if (c.type === 'shorthand_property_identifier') yield c;
    }
  } else {
    for (const el of kids(coll)) if (el.type === 'identifier') yield el;
  }
}

function* pythonDispatchValueIdents(coll) {
  if (coll.type === 'dictionary') {
    for (const pair of kids(coll)) {
      if (pair.type !== 'pair') continue;
      const val = fieldOf(pair, 'value');
      if (val && val.type === 'identifier') yield val;
    }
  } else {
    for (const el of kids(coll)) if (el.type === 'identifier') yield el;
  }
}

function* pythonRefValueIdents(value) {
  if (!value) return;
  if (value.type === 'identifier') yield value;
  else if (value.type === 'expression_list') for (const ch of kids(value)) if (ch.type === 'identifier') yield ch;
}

function jsMemberAssignmentTarget(left) {
  if (!left || left.type !== 'member_expression') return null;
  const prop = fieldOf(left, 'property');
  if (!prop) return null;
  const memberName = text(prop);
  if (!memberName) return null;
  const obj = fieldOf(left, 'object');
  if (!obj) return null;
  if (obj.type === 'this') return ['this', null, memberName];
  if (obj.type === 'identifier') return text(obj) === 'exports' ? ['exports', null, memberName] : null;
  if (obj.type === 'member_expression') {
    const innerObj = fieldOf(obj, 'object');
    const innerProp = fieldOf(obj, 'property');
    if (!innerObj || !innerProp) return null;
    const innerPropName = text(innerProp);
    if (innerObj.type === 'identifier') {
      const innerObjName = text(innerObj);
      if (innerObjName === 'module' && innerPropName === 'exports') return ['exports', null, memberName];
      if (innerPropName === 'prototype') return ['prototype', innerObjName, memberName];
    }
  }
  return null;
}

function findRequireCall(value) {
  if (!value) return null;
  if (value.type === 'call_expression') {
    const fn = fieldOf(value, 'function');
    if (fn && fn.type === 'identifier') return value;
  }
  if (value.type === 'member_expression') return findRequireCall(fieldOf(value, 'object'));
  return null;
}

// ── extracción por archivo ────────────────────────────────────────────────────

/**
 * Extrae nodos/aristas de un archivo (port de `_extract_generic`).
 * @param {{rel:string, src:string, lang:string, resolveImport?:Function}} args
 * @returns {{file:string, lang:string, nodes:object[], edges:object[], rawCalls:object[], meta:object}}
 */
export function extractFile({ rel, src, lang, resolveImport }) {
  if (SIMPLE_LANGS.has(lang)) return extractSimple({ rel, src, lang });
  const config = CONFIGS[lang];
  if (!config) throw new Error(`lenguaje no soportado: ${lang}`);
  let tree = parse(src, lang);
  try {
    const out = extractTree(tree.rootNode, { rel, lang, config, resolveImport });
    // extract_python / extract_js: la pasada de rationale va después de _extract_generic
    const sfx = suffixOf(rel).toLowerCase();
    const ids = new Set(out.nodes.map((n) => n.id));
    const rationale = lang === 'python' && sfx === '.py' ? pythonRationale(rel, src, tree.rootNode, ids)
      : JS_RATIONALE_SUFFIXES.has(sfx) && lang !== 'php' ? jsRationale(rel, src, ids) : null;
    if (rationale) { out.nodes.push(...rationale.nodes); out.edges.push(...rationale.edges); }
    const facts = lang === 'tsx' ? null : collectSymbolFacts(rel, lang, src, tree, resolveImport);
    if (facts) out.meta.symbolFacts = facts;
    if (lang === 'python' && suffixOf(rel) === '.py') out.meta.pyFromImports = collectPythonFromImports(tree.rootNode);
    if (lang === 'php' && PHP_TYPE_REF_EXTS.has(suffixOf(rel).toLowerCase()) && !rel.toLowerCase().endsWith('.blade.php')) {
      out.meta.phpTypeFacts = collectPhpTypeFacts(tree.rootNode);
    }
    if (lang === 'tsx') {
      tree.delete(); // libera el árbol tsx antes de parsear la segunda gramática
      tree = null;
      const tsFacts = collectSymbolFacts(rel, lang, src, null, resolveImport);
      if (tsFacts) out.meta.symbolFacts = tsFacts;
    }
    return out;
  } finally {
    tree?.delete();
  }
}

function extractTree(root, { rel, lang, config, resolveImport }) {
  const fam = config.family;
  const isJs = fam === 'javascript' || fam === 'typescript';
  const isTs = fam === 'typescript';
  const isPy = fam === 'python';
  const isPhp = fam === 'php';
  const stem = fileStem(rel);
  const strPath = rel;
  const nodes = [];
  const edges = [];
  const seenIds = new Set();
  const tsTypeTable = new Map(); // receptor → tipo (engine.py type_table; solo JS/TS)
  const functionBodies = []; // [nid, bodyNode]
  const callableDefNids = new Set();
  const callableClassNids = new Set();
  const localBoundNames = new Map();
  const pendingListenEdges = [];

  const pushEdge = (e) => {
    if (e.confidence_score === undefined) e.confidence_score = e.confidence === 'INFERRED' ? 0.5 : 1.0;
    edges.push(e);
  };
  const addNode = (nid, label, line, nodeType, endLine) => {
    if (seenIds.has(nid)) return;
    seenIds.add(nid);
    const node = { id: nid, label, file_type: 'code', source_file: strPath, source_location: `L${line}` };
    if (nodeType) node.type = nodeType;
    if (typeof endLine === 'number') node.end_line = endLine;
    nodes.push(node);
  };
  const addEdge = (srcId, tgt, relation, line, { confidence = 'EXTRACTED', weight = 1.0, context } = {}) => {
    const e = { source: srcId, target: tgt, relation, confidence, source_file: strPath, source_location: `L${line}`, weight };
    if (context) e.context = context;
    pushEdge(e);
  };
  const ensureNamedNode = (name) => {
    let nid = makeId(stem, '', name);
    if (seenIds.has(nid)) return nid;
    nid = makeId(name);
    if (!seenIds.has(nid)) {
      seenIds.add(nid);
      nodes.push({ id: nid, label: name, file_type: 'code', source_file: '', source_location: '', origin_file: strPath });
    }
    return nid;
  };
  const addStub = (name) => { // variante sin origin_file (bases PHP)
    let nid = makeId(stem, name);
    if (!seenIds.has(nid)) {
      nid = makeId(name);
      if (!seenIds.has(nid)) {
        nodes.push({ id: nid, label: name, file_type: 'code', source_file: '', source_location: '' });
        seenIds.add(nid);
      }
    }
    return nid;
  };
  const referenceEdge = (srcId, tgt, context, line) => pushEdge({
    source: srcId, target: tgt, relation: 'references', context, confidence: 'EXTRACTED',
    source_file: strPath, source_location: `L${line}`, weight: 1.0,
  });

  const fileNid = fileNodeId(rel);
  addNode(fileNid, basename(rel), 1, undefined, endOf(root));

  // ── manejadores de import (extract.py:_import_*) ──
  const jsResolveTarget = (raw) => {
    if (!raw) return null;
    const r = safeResolve(resolveImport, rel, raw, lang);
    if (r.targetRel) return [fileNodeId(r.targetRel), r.targetRel];
    const moduleName = raw.split('/').pop();
    if (!moduleName) return null;
    return [makeId('ref', raw), null];
  };

  function importJs(node) {
    const isReexport = node.type === 'export_statement';
    if (isReexport) {
      let hasFrom = kids(node).some((c) => (c.type === 'from' || c.type === 'identifier') && (c.type === 'from' || text(c) === 'from'));
      if (!hasFrom) hasFrom = kids(node).some((c) => c.type === 'string');
      if (!hasFrom) return;
    }
    let resolvedPath = null;
    let moduleString = null;
    for (const c of kids(node)) {
      if (c.type === 'string') { moduleString = c; break; }
      if (c.type === 'import_require_clause') {
        moduleString = kids(c).find((s) => s.type === 'string') || null;
        break;
      }
    }
    if (moduleString) {
      const raw = stripChars(text(moduleString), '\'"` ');
      const resolved = jsResolveTarget(raw);
      if (resolved) {
        const [tgt, rp] = resolved;
        resolvedPath = rp;
        const e = {
          source: fileNid, target: tgt, relation: 'imports_from', context: isReexport ? 're-export' : 'import',
          confidence: 'EXTRACTED', source_file: strPath, source_location: `L${lineOf(node)}`, weight: 1.0,
        };
        if (rp) e.target_file = rp;
        pushEdge(e);
      }
    }
    if (!resolvedPath) return;
    const targetStem = fileStem(resolvedPath);
    const line = lineOf(node);
    if (isReexport) {
      for (const c of kids(node)) {
        if (c.type !== 'export_clause') continue;
        for (const spec of kids(c)) {
          if (spec.type !== 'export_specifier') continue;
          const nameNode = fieldOf(spec, 'name');
          if (!nameNode) continue;
          const sym = text(nameNode);
          if (sym === 'default') continue;
          pushEdge({
            source: fileNid, target: makeId(targetStem, sym), relation: 're_exports', context: 're-export',
            confidence: 'EXTRACTED', source_file: strPath, source_location: `L${line}`, weight: 1.0, target_file: resolvedPath,
          });
        }
      }
    } else {
      for (const c of kids(node)) {
        if (c.type !== 'import_clause') continue;
        for (const sub of kids(c)) {
          if (sub.type !== 'named_imports') continue;
          for (const spec of kids(sub)) {
            if (spec.type !== 'import_specifier') continue;
            const nameNode = fieldOf(spec, 'name');
            if (!nameNode) continue;
            pushEdge({
              source: fileNid, target: makeId(targetStem, text(nameNode)), relation: 'imports', context: 'import',
              confidence: 'EXTRACTED', source_file: strPath, source_location: `L${line}`, weight: 1.0, target_file: resolvedPath,
            });
          }
        }
      }
    }
  }

  function importPython(node) {
    if (node.type === 'import_statement') {
      for (const c of kids(node)) {
        if (c.type !== 'dotted_name' && c.type !== 'aliased_import') continue;
        const raw = text(c);
        const idx = raw.indexOf(' as ');
        const rawModule = idx < 0 ? raw : raw.slice(0, idx);
        const rawAlias = idx < 0 ? '' : raw.slice(idx + 4);
        const moduleName = lstripDots(rawModule.trim());
        const e = {
          source: fileNid, target: makeId(moduleName), relation: 'imports', context: 'import',
          confidence: 'EXTRACTED', source_file: strPath, source_location: `L${lineOf(node)}`, weight: 1.0,
        };
        const r = safeResolve(resolveImport, rel, moduleName, lang);
        if (r.targetRel) e.target_file = r.targetRel;
        if (rawAlias) e.local_alias = rawAlias.trim();
        pushEdge(e);
      }
    } else if (node.type === 'import_from_statement') {
      const moduleNode = fieldOf(node, 'module_name');
      if (!moduleNode) return;
      const raw = text(moduleNode);
      let tgt;
      let targetFile = null;
      const r = safeResolve(resolveImport, rel, raw, lang);
      if (raw.startsWith('.')) {
        const dots = raw.length - lstripDots(raw).length;
        const moduleName = lstripDots(raw);
        const ups = Array(Math.max(0, dots - 1)).fill('..');
        const relFile = moduleName ? `${moduleName.replace(/\./g, '/')}.py` : '__init__.py';
        const candidate = joinPosix(dirnamePosix(rel), ...ups, relFile);
        if (r.targetRel && r.targetRel === candidate) {
          tgt = fileNodeId(candidate);
          targetFile = candidate;
        } else {
          tgt = makeId(candidate); // destino inexistente: queda colgando, como en Graphify
        }
      } else {
        tgt = makeId(raw);
        if (r.targetRel) targetFile = r.targetRel;
      }
      const e = {
        source: fileNid, target: tgt, relation: 'imports_from', context: 'import',
        confidence: 'EXTRACTED', source_file: strPath, source_location: `L${lineOf(node)}`, weight: 1.0,
      };
      if (targetFile) e.target_file = targetFile;
      pushEdge(e);
    }
  }

  function importPhp(node) {
    for (const c of kids(node)) {
      if (c.type !== 'qualified_name' && c.type !== 'name' && c.type !== 'identifier') continue;
      const raw = text(c);
      const moduleName = raw.split('\\').pop().trim();
      if (moduleName) {
        const e = {
          source: fileNid, target: makeId(moduleName), relation: 'imports', context: 'import',
          confidence: 'EXTRACTED', source_file: strPath, source_location: `L${lineOf(node)}`, weight: 1.0,
        };
        const r = safeResolve(resolveImport, rel, raw, lang);
        if (r.targetRel) e.target_file = r.targetRel;
        pushEdge(e);
      }
      break;
    }
  }

  const importHandler = { js: importJs, python: importPython, php: importPhp }[config.importHandler];

  // ── engine.py:_require_imports_js ──
  function requireImportsJs(node) {
    let found = false;
    for (const child of kids(node)) {
      if (child.type !== 'variable_declarator') continue;
      const value = fieldOf(child, 'value');
      const call = findRequireCall(value);
      if (!call) continue;
      const fn = fieldOf(call, 'function');
      if (!fn || text(fn) !== 'require') continue;
      const args = fieldOf(call, 'arguments');
      if (!args) continue;
      let raw = null;
      for (const arg of kids(args)) {
        if (arg.type === 'string') { raw = stripChars(text(arg), '\'"` '); break; }
      }
      if (!raw) continue;
      const resolved = jsResolveTarget(raw);
      if (!resolved) continue;
      const [tgt, rp] = resolved;
      const line = lineOf(node);
      const e = {
        source: fileNid, target: tgt, relation: 'imports_from', context: 'import',
        confidence: 'EXTRACTED', source_file: strPath, source_location: `L${line}`, weight: 1.0,
      };
      if (rp) e.target_file = rp;
      pushEdge(e);
      found = true;
      const targetStem = rp ? fileStem(rp) : null;
      const nameNode = fieldOf(child, 'name');
      const syms = [];
      if (nameNode && nameNode.type === 'object_pattern') {
        for (const prop of kids(nameNode)) {
          if (prop.type === 'shorthand_property_identifier_pattern') syms.push(text(prop));
          else if (prop.type === 'pair_pattern') {
            const key = fieldOf(prop, 'key');
            if (key) syms.push(text(key));
          }
        }
      } else if (value && value.type === 'member_expression') {
        const prop = fieldOf(value, 'property');
        if (prop) syms.push(text(prop));
      }
      if (targetStem !== null) {
        for (const sym of syms) {
          pushEdge({
            source: fileNid, target: makeId(targetStem, sym), relation: 'imports', context: 'import',
            confidence: 'EXTRACTED', source_file: strPath, source_location: `L${line}`, weight: 1.0,
          });
        }
      }
    }
    return found;
  }

  function addAssignedFunction(nid, label, node, value) {
    addNode(nid, label, lineOf(node), undefined, endOf(node));
    addEdge(fileNid, nid, 'contains', lineOf(node));
    callableDefNids.add(nid);
    localBoundNames.set(nid, jsLocalBoundNames(value));
    const body = fieldOf(value, 'body');
    if (body) functionBodies.push([nid, body]);
  }

  // Module-level `app.init = function () {}` and `define(obj, 'name', function name() {})`.
  function jsRegisteredFunction(node) {
    if (node.parent?.type !== 'program') return false;
    const expr = node.namedChildren[0];
    if (expr?.type === 'assignment_expression') {
      const left = fieldOf(expr, 'left');
      const value = fieldOf(expr, 'right');
      if (left?.type !== 'member_expression' || !value || !JS_FUNCTION_VALUE_TYPES.has(value.type)) return false;
      const owner = fieldOf(left, 'object');
      const member = fieldOf(left, 'property');
      if (owner?.type !== 'identifier' || !member || !normalizeId(text(member))) return false;
      addAssignedFunction(makeId(stem, text(owner), text(member)), `.${text(member)}()`, node, value);
      return true;
    }
    if (expr?.type !== 'call_expression') return false;
    const args = fieldOf(expr, 'arguments')?.namedChildren ?? [];
    const value = args.find((a) => JS_FUNCTION_VALUE_TYPES.has(a.type));
    const name = value && fieldOf(value, 'name');
    if (!name || !args.some((a) => a.type === 'string' && text(a).slice(1, -1) === text(name))) return false;
    addAssignedFunction(makeId(stem, text(name)), `${text(name)}()`, node, value);
    return true;
  }

  // ── engine.py:_js_extra_walk ──
  function jsExtraWalk(node, parentClassNid) {
    if (node.type === 'expression_statement') {
      const assign = kids(node).find((c) => c.type === 'assignment_expression');
      if (assign) {
        const value = fieldOf(assign, 'right');
        if (value && JS_FUNCTION_VALUE_TYPES.has(value.type)) {
          const target = jsMemberAssignmentTarget(fieldOf(assign, 'left'));
          if (target) {
            const [kind, ownerName, memberName] = target;
            const line = lineOf(node);
            let nid = null;
            if (kind === 'exports') {
              nid = makeId(stem, memberName);
              addNode(nid, `${memberName}()`, line, undefined, endOf(node));
              addEdge(fileNid, nid, 'contains', line);
            } else if (kind === 'prototype') {
              const ownerNid = makeId(stem, ownerName);
              nid = makeId(ownerNid, memberName);
              addNode(nid, `.${memberName}()`, line, undefined, endOf(node));
              addEdge(ownerNid, nid, 'method', line);
            }
            if (nid) {
              callableDefNids.add(nid);
              localBoundNames.set(nid, jsLocalBoundNames(value));
              const body = fieldOf(value, 'body');
              if (body) functionBodies.push([nid, body]);
              return true;
            }
          }
        }
      }
      if (jsRegisteredFunction(node)) return true;
    }
    if (parentClassNid && (node.type === 'field_definition' || node.type === 'public_field_definition')) {
      const prop = fieldOf(node, 'property') || fieldOf(node, 'name');
      const value = fieldOf(node, 'value');
      if (prop && value && JS_FUNCTION_VALUE_TYPES.has(value.type)) {
        const fieldName = text(prop);
        if (fieldName) {
          const line = lineOf(node);
          const nid = makeId(parentClassNid, fieldName);
          addNode(nid, `.${fieldName}()`, line, undefined, endOf(node));
          addEdge(parentClassNid, nid, 'method', line);
          callableDefNids.add(nid);
          localBoundNames.set(nid, jsLocalBoundNames(value));
          const body = fieldOf(value, 'body');
          if (body) functionBodies.push([nid, body]);
          return true;
        }
      }
    }
    if (node.type === 'lexical_declaration' || node.type === 'variable_declaration') {
      const requireFound = requireImportsJs(node);
      const parent = node.parent;
      const isModuleLevel = !!parent && (parent.type === 'program'
        || (parent.type === 'export_statement' && !!parent.parent && parent.parent.type === 'program'));
      let arrowFound = false;
      let constFound = false;
      if (node.type === 'lexical_declaration' && isModuleLevel) {
        for (const child of kids(node)) {
          if (child.type !== 'variable_declarator') continue;
          const value = fieldOf(child, 'value');
          if (value && JS_FUNCTION_VALUE_TYPES.has(value.type)) {
            const nameNode = fieldOf(child, 'name');
            if (!nameNode) continue;
            const funcName = text(nameNode);
            const line = lineOf(child);
            if (!normalizeId(funcName)) continue;
            const funcNid = makeId(stem, funcName);
            addNode(funcNid, `${funcName}()`, line, undefined, endOf(child));
            addEdge(fileNid, funcNid, 'contains', line);
            callableDefNids.add(funcNid);
            localBoundNames.set(funcNid, jsLocalBoundNames(value));
            const body = fieldOf(value, 'body');
            if (body) functionBodies.push([funcNid, body]);
            arrowFound = true;
          } else if (value && ['object', 'array', 'as_expression', 'call_expression', 'new_expression'].includes(value.type)) {
            const nameNode = fieldOf(child, 'name');
            if (!nameNode) continue;
            const constName = text(nameNode);
            const line = lineOf(child);
            const constNid = makeId(stem, constName);
            addNode(constNid, constName, line, undefined, endOf(child));
            addEdge(fileNid, constNid, 'contains', line);
            constFound = true;
          }
        }
      }
      if (arrowFound || constFound || requireFound) return true;
    }
    return false;
  }

  // ── engine.py:_ts_extra_walk ──
  function tsExtraWalk(node, parentClassNid) {
    if (!(node.isNamed && (node.type === 'internal_module' || node.type === 'module'))) return false;
    let nameNode = fieldOf(node, 'name');
    if (!nameNode) {
      nameNode = kids(node).find((c) => c.isNamed && ['identifier', 'nested_identifier', 'string'].includes(c.type)) || null;
    }
    let body = fieldOf(node, 'body');
    if (!body) body = kids(node).find((c) => c.type === 'statement_block') || null;
    if (nameNode) {
      let nsName = text(nameNode);
      if (nameNode.type === 'string') nsName = stripChars(nsName, '\'"`');
      if (nsName) {
        const nsNid = makeId(stem, nsName);
        const line = lineOf(node);
        addNode(nsNid, nsName, line, undefined, endOf(node));
        addEdge(fileNid, nsNid, 'contains', line);
      }
    }
    if (body) for (const c of kids(body)) walk(c, parentClassNid);
    return true;
  }

  // ── engine.py:_ts_emit_decorator_edges ──
  function tsEmitDecoratorEdges(classNode, classNid) {
    const emit = (deco, ownerNid) => {
      const name = tsDecoratorName(deco);
      if (!name) return;
      const line = lineOf(deco);
      const target = ensureNamedNode(name);
      if (target !== ownerNid) addEdge(ownerNid, target, 'references', line, { context: 'decorator' });
    };
    for (const c of kids(classNode)) if (c.type === 'decorator') emit(c, classNid);
    const parent = classNode.parent;
    if (parent && parent.type === 'export_statement') {
      for (const c of kids(parent)) {
        if (c.type === 'decorator') emit(c, classNid);
        else if (c.type === 'class_declaration' || c.type === 'abstract_class_declaration') break;
      }
    }
    const body = kids(classNode).find((c) => c.type === 'class_body');
    if (!body) return;
    for (const member of kids(body)) {
      const mt = member.type;
      if (mt === 'decorator') {
        let owner = classNid;
        let sib = member.nextNamedSibling;
        while (sib && sib.type === 'decorator') sib = sib.nextNamedSibling;
        if (sib && sib.type === 'method_definition') {
          const nn = fieldOf(sib, 'name');
          const mname = nn ? text(nn) : null;
          if (mname) owner = makeId(classNid, mname);
        }
        emit(member, owner);
      } else if (mt === 'method_definition') {
        const nn = fieldOf(member, 'name');
        const mname = nn ? text(nn) : null;
        const mNid = mname ? makeId(classNid, mname) : classNid;
        for (const d of tsDescendantDecorators(member)) emit(d, mNid);
      } else {
        for (const d of tsDescendantDecorators(member)) emit(d, classNid);
      }
    }
  }

  // ── recorrido principal ──
  function walk(node, parentClassNid = null) {
    const t = node.type;

    if (config.importTypes.has(t)) {
      if (importHandler) importHandler(node);
      if (t === 'export_statement') {
        const hasSource = kids(node).some((c) => c.type === 'string');
        if (!hasSource) for (const c of kids(node)) walk(c, parentClassNid);
      }
      return;
    }

    if (config.classTypes.has(t)) {
      const nameNode = nameNodeOf(node, config);
      if (!nameNode) return;
      const className = text(nameNode);
      const classNid = makeId(stem, '', className);
      const line = lineOf(node);
      addNode(classNid, className, line, undefined, endOf(node));
      callableDefNids.add(classNid);
      callableClassNids.add(classNid);
      if (parentClassNid && parentClassNid !== classNid) addEdge(parentClassNid, classNid, 'contains', line);
      else addEdge(fileNid, classNid, 'contains', line);

      if (isJs) tsEmitDecoratorEdges(node, classNid);

      if (isPy) {
        const args = fieldOf(node, 'superclasses');
        if (args) {
          for (const arg of kids(args)) {
            if (arg.type !== 'identifier') continue;
            const baseNid = ensureNamedNode(text(arg));
            addEdge(classNid, baseNid, 'inherits', line);
          }
        }
      }

      if (isPhp) {
        const emitBase = (baseName, relation, atLine) => {
          if (!baseName) return;
          addEdge(classNid, addStub(baseName), relation, atLine);
        };
        for (const c of kids(node)) {
          if (c.type === 'base_clause') {
            for (const sub of kids(c)) if (sub.type === 'name' || sub.type === 'qualified_name') emitBase(phpNameText(sub) || '', 'inherits', lineOf(c));
          } else if (c.type === 'class_interface_clause') {
            for (const sub of kids(c)) if (sub.type === 'name' || sub.type === 'qualified_name') emitBase(phpNameText(sub) || '', 'implements', lineOf(c));
          }
        }
        let body = fieldOf(node, 'body');
        if (!body) body = kids(node).find((c) => c.type === 'declaration_list') || null;
        if (body) {
          for (const member of kids(body)) {
            if (member.type !== 'use_declaration') continue;
            for (const sub of kids(member)) if (sub.type === 'name' || sub.type === 'qualified_name') emitBase(phpNameText(sub) || '', 'mixes_in', lineOf(member));
          }
        }
      }

      const body = findBody(node, config);
      if (body) for (const c of kids(body)) walk(c, classNid);
      return;
    }

    // PHP: arrays $listen/$subscribe de listeners de eventos
    if (t === 'property_declaration' && parentClassNid && config.eventListenerProperties.size) {
      let handled = false;
      for (const element of kids(node)) {
        if (element.type !== 'property_element') continue;
        let propName = null;
        let arrayNode = null;
        for (const c of kids(element)) {
          if (c.type === 'variable_name') {
            const sc = kids(c).find((x) => x.type === 'name');
            if (sc) propName = text(sc);
          } else if (c.type === 'array_creation_expression') arrayNode = c;
        }
        if (propName === null || !config.eventListenerProperties.has(propName) || !arrayNode) continue;
        handled = true;
        for (const entry of kids(arrayNode)) {
          if (entry.type !== 'array_element_initializer') continue;
          let eventCls = null;
          let listenerArr = null;
          for (const sub of kids(entry)) {
            if (sub.type === 'class_constant_access_expression' && eventCls === null) {
              const sc = kids(sub).find((x) => x.isNamed && (x.type === 'name' || x.type === 'qualified_name'));
              if (sc) eventCls = text(sc);
            } else if (sub.type === 'array_creation_expression') listenerArr = sub;
          }
          if (!eventCls || !listenerArr) continue;
          for (const le of kids(listenerArr)) {
            if (le.type !== 'array_element_initializer') continue;
            for (const item of kids(le)) {
              if (item.type !== 'class_constant_access_expression') continue;
              const sc = kids(item).find((x) => x.isNamed && (x.type === 'name' || x.type === 'qualified_name'));
              if (sc) pendingListenEdges.push([eventCls, text(sc), lineOf(item)]);
              break;
            }
          }
        }
      }
      if (handled) return;
    }

    if (isPhp && t === 'property_declaration' && parentClassNid) {
      for (const c of kids(node)) {
        if (!PHP_TYPE_NODES.has(c.type)) continue;
        const line = lineOf(node);
        const refs = [];
        phpCollectTypeRefs(c, false, refs);
        for (const [refName, role] of refs) {
          const ctx = role === 'generic_arg' ? 'generic_arg' : 'field';
          const target = ensureNamedNode(refName);
          if (target !== parentClassNid) addEdge(parentClassNid, target, 'references', line, { context: ctx });
        }
        break;
      }
      return;
    }

    if (config.functionTypes.has(t)) {
      const nameNode = nameNodeOf(node, config);
      const funcName = nameNode ? text(nameNode) : null;
      if (!funcName) return;
      if (!normalizeId(funcName)) return;
      const line = lineOf(node);
      let funcNid;
      if (parentClassNid) {
        funcNid = makeId(parentClassNid, funcName);
        addNode(funcNid, `.${funcName}()`, line, undefined, endOf(node));
        addEdge(parentClassNid, funcNid, 'method', line);
      } else {
        funcNid = makeId(stem, funcName);
        addNode(funcNid, `${funcName}()`, line, undefined, endOf(node));
        addEdge(fileNid, funcNid, 'contains', line);
      }
      callableDefNids.add(funcNid);
      if (isPy) localBoundNames.set(funcNid, pythonLocalBoundNames(node));
      else if (isJs) localBoundNames.set(funcNid, jsLocalBoundNames(node));

      if (isPy) {
        for (const [refName, role] of pythonCollectParamRefs(fieldOf(node, 'parameters'))) {
          const ctx = role === 'generic_arg' ? 'generic_arg' : 'parameter_type';
          const target = ensureNamedNode(refName);
          if (target !== funcNid) referenceEdge(funcNid, target, ctx, line);
        }
        const ret = fieldOf(node, 'return_type');
        if (ret) {
          const refs = [];
          pythonCollectTypeRefs(ret, false, refs);
          for (const [refName, role] of refs) {
            const ctx = role === 'generic_arg' ? 'generic_arg' : 'return_type';
            const target = ensureNamedNode(refName);
            if (target !== funcNid) referenceEdge(funcNid, target, ctx, line);
          }
        }
      }

      if (isPhp) {
        const params = kids(node).find((c) => c.type === 'formal_parameters');
        if (params) {
          for (const p of kids(params)) {
            if (p.type !== 'simple_parameter' && p.type !== 'property_promotion_parameter') continue;
            const isPromoted = p.type === 'property_promotion_parameter';
            const typeNode = kids(p).find((s) => PHP_TYPE_NODES.has(s.type)) || null;
            const refs = [];
            phpCollectTypeRefs(typeNode, false, refs);
            for (const [refName, role] of refs) {
              const ctx = role === 'generic_arg' ? 'generic_arg' : 'parameter_type';
              const target = ensureNamedNode(refName);
              if (target !== funcNid) addEdge(funcNid, target, 'references', line, { context: ctx });
              if (isPromoted && parentClassNid && target !== parentClassNid) {
                addEdge(parentClassNid, target, 'references', line, { context: role === 'generic_arg' ? 'generic_arg' : 'field' });
              }
            }
          }
        }
        const ret = phpMethodReturnTypeNode(node);
        if (ret) {
          const refs = [];
          phpCollectTypeRefs(ret, false, refs);
          for (const [refName, role] of refs) {
            const ctx = role === 'generic_arg' ? 'generic_arg' : 'return_type';
            const target = ensureNamedNode(refName);
            if (target !== funcNid) addEdge(funcNid, target, 'references', line, { context: ctx });
          }
        }
      }

      if (isJs && funcName === 'constructor') {
        const params = fieldOf(node, 'parameters');
        if (params) {
          for (const p of kids(params)) {
            if (p.type !== 'required_parameter') continue;
            if (!kids(p).some((c) => c.type === 'accessibility_modifier' || c.type === 'readonly')) continue;
            const nameN = fieldOf(p, 'pattern');
            const typeN = fieldOf(p, 'type');
            if (!nameN || !typeN) continue;
            const pname = text(nameN);
            const tc = kids(typeN).find((c) => c.type === 'type_identifier');
            if (tc && pname && text(tc)) tsTypeTable.set(pname, text(tc));
          }
        }
      }

      const body = findBody(node, config);
      if (body && isJs) {
        const thisOwner = parentClassNid || funcNid;
        for (const stmt of kids(body)) {
          if (stmt.type !== 'expression_statement') continue;
          const assign = kids(stmt).find((c) => c.type === 'assignment_expression');
          if (!assign) continue;
          const val = fieldOf(assign, 'right');
          if (!val || !JS_FUNCTION_VALUE_TYPES.has(val.type)) continue;
          const tgt = jsMemberAssignmentTarget(fieldOf(assign, 'left'));
          if (!tgt || tgt[0] !== 'this') continue;
          const mName = tgt[2];
          const mLine = lineOf(stmt);
          const mNid = makeId(thisOwner, mName);
          addNode(mNid, `.${mName}()`, mLine, undefined, endOf(stmt));
          addEdge(thisOwner, mNid, 'method', mLine);
          const mBody = fieldOf(val, 'body');
          if (mBody) functionBodies.push([mNid, mBody]);
        }
      }
      if (body) functionBodies.push([funcNid, body]);
      return;
    }

    if (isJs && jsExtraWalk(node, parentClassNid)) return;
    if (isTs && tsExtraWalk(node, parentClassNid)) return;

    if (t === 'decorated_definition') {
      if (isPy) {
        const inner = fieldOf(node, 'definition');
        let innerName = null;
        if (inner) {
          const nn = fieldOf(inner, 'name');
          innerName = nn ? text(nn) : null;
        }
        if (innerName && normalizeId(innerName)) {
          let ownerNid;
          if (config.classTypes.has(inner.type)) ownerNid = makeId(stem, '', innerName);
          else if (parentClassNid) ownerNid = makeId(parentClassNid, innerName);
          else ownerNid = makeId(stem, innerName);
          for (const c of kids(node)) {
            if (c.type !== 'decorator') continue;
            const decoName = pythonDecoratorName(c);
            if (!decoName || PYTHON_DECORATOR_NOISE.has(decoName)) continue;
            const decoLine = lineOf(c);
            const target = ensureNamedNode(decoName);
            if (target !== ownerNid) addEdge(ownerNid, target, 'references', decoLine, { context: 'decorator' });
          }
        }
      }
      for (const c of kids(node)) walk(c, parentClassNid);
      return;
    }

    for (const c of kids(node)) walk(c, null);
  }

  walk(root);

  // ── pasada de llamadas ──
  const labelToNid = new Map();
  const labelToNidCi = new Map();
  const nidToSf = new Map();
  for (const n of nodes) {
    nidToSf.set(n.id, String(n.source_file || ''));
    if (n.type === 'namespace') continue;
    const normalised = lstripDots(stripChars(n.label, '()'));
    labelToNid.set(normalised, n.id);
    labelToNidCi.set(normalised.toLowerCase(), n.id);
  }

  const seenCallPairs = new Set();
  const seenIndirectPairs = new Set();
  const seenDynImportPairs = new Set();
  const seenStaticRefPairs = new Set();
  const seenHelperRefPairs = new Set();
  const seenBindPairs = new Set();
  const rawCalls = [];
  const pairKey = (...a) => a.join('\u0000');

  function emitIndirectByName(identName, locNode, scopeNid, context) {
    const refNid = labelToNid.get(identName);
    if (refNid === undefined || (!callableDefNids.has(refNid) && (nidToSf.get(refNid) ?? '') !== strPath)) {
      rawCalls.push({ callerId: scopeNid, callee: identName, isMember: false, line: lineOf(locNode), kind: 'indirect', context });
      return;
    }
    if (refNid === scopeNid || !callableDefNids.has(refNid)) return;
    if (callableClassNids.has(refNid)) return;
    const k = pairKey(scopeNid, refNid);
    if (seenCallPairs.has(k) || seenIndirectPairs.has(k)) return;
    seenIndirectPairs.add(k);
    pushEdge({
      source: scopeNid, target: refNid, relation: 'indirect_call', context, confidence: 'INFERRED',
      source_file: strPath, source_location: `L${lineOf(locNode)}`, weight: 1.0,
    });
  }

  function emitIndirectRef(ident, scopeNid, enclosingLocals, context) {
    if (!ident || (ident.type !== 'identifier' && ident.type !== 'shorthand_property_identifier')) return;
    const name = text(ident);
    if (enclosingLocals.has(name) || name === 'self' || name === 'cls') return;
    emitIndirectByName(name, ident, scopeNid, context);
  }

  function getattrRefName(call) {
    const fn = fieldOf(call, 'function');
    if (!fn || fn.type !== 'identifier' || text(fn) !== 'getattr') return null;
    const args = fieldOf(call, 'arguments');
    if (!args) return null;
    const positional = kids(args).filter((c) => c.isNamed && c.type !== 'keyword_argument' && c.type !== 'comment');
    if (positional.length < 2) return null;
    const nameNode = positional[1];
    if (nameNode.type !== 'string' || kids(nameNode).some((ch) => ch.type === 'interpolation')) return null;
    const content = kids(nameNode).find((ch) => ch.type === 'string_content');
    if (!content) return null;
    return [text(content), nameNode];
  }

  function phpClassConstScope(n) {
    let scope = fieldOf(n, 'scope');
    if (!scope) scope = kids(n).find((c) => c.isNamed && ['name', 'qualified_name', 'identifier'].includes(c.type)) || null;
    return scope ? text(scope) : null;
  }

  // engine.py:_dynamic_import_js
  function dynamicImportJs(node, callerNid) {
    let funcNode = fieldOf(node, 'function');
    if (!funcNode) {
      const ch = kids(node);
      if (ch.length && text(ch[0]) === 'import') funcNode = ch[0];
      else return false;
    }
    if (text(funcNode) !== 'import') return false;
    const args = fieldOf(node, 'arguments');
    if (!args) return true;
    for (const arg of kids(args)) {
      let raw;
      if (arg.type === 'template_string') {
        if (kids(arg).some((c) => c.type === 'template_substitution')) break;
        raw = stripChars(text(arg), '`');
      } else if (arg.type === 'string') {
        raw = stripChars(text(arg), '\'" ');
      } else continue;
      if (!raw) break;
      const resolved = jsResolveTarget(raw);
      if (!resolved) break;
      const [tgt, rp] = resolved;
      const k = pairKey(callerNid, tgt);
      if (!seenDynImportPairs.has(k)) {
        seenDynImportPairs.add(k);
        const e = {
          source: callerNid, target: tgt, relation: 'imports_from', context: 'import', deferred: true,
          confidence: 'EXTRACTED', source_file: strPath, source_location: `L${lineOf(node)}`, weight: 1.0,
        };
        if (rp) e.target_file = rp;
        pushEdge(e);
      }
      break;
    }
    return true;
  }

  const EMPTY = new Set();
  const union = (a, b) => {
    if (!b.size) return a;
    if (!a.size) return b;
    const s = new Set(a);
    for (const x of b) s.add(x);
    return s;
  };

  function walkCalls(node, callerNid, extraLocals = EMPTY) {
    if (config.functionBoundaryTypes.has(node.type)) {
      if (isJs && JS_CLOSURE_TYPES.has(node.type)) {
        // Graphify guarda id(body) de objetos py-tree-sitter, que son nuevos en cada
        // acceso: la guarda nunca coincide y siempre desciende (dedup por seenCallPairs).
        const body = fieldOf(node, 'body');
        if (body) {
          const closureLocals = union(extraLocals, jsLocalBoundNames(node));
          for (const c of kids(node)) walkCalls(c, callerNid, closureLocals);
        }
      }
      return;
    }

    if (config.callTypes.has(node.type)) {
      if (isJs && dynamicImportJs(node, callerNid)) {
        for (const c of kids(node)) walkCalls(c, callerNid, extraLocals);
        return;
      }
      let calleeName = null;
      let isMemberCall = false;
      let isThisFieldCall = false;
      let memberReceiver = null;

      if (isPhp) {
        if (node.type === 'function_call_expression') {
          const f = fieldOf(node, 'function');
          if (f) calleeName = text(f);
        } else if (node.type === 'scoped_call_expression') {
          const s = fieldOf(node, 'scope');
          if (s) calleeName = text(s);
        } else {
          isMemberCall = true;
          const nn = fieldOf(node, 'name');
          if (nn) calleeName = text(nn);
        }
      } else {
        const funcNode = config.callFunctionField ? fieldOf(node, config.callFunctionField) : null;
        if (funcNode) {
          if (funcNode.type === 'identifier') calleeName = text(funcNode);
          else if (config.callAccessorNodeTypes.has(funcNode.type)) {
            isMemberCall = true;
            if (config.callAccessorField) {
              const attr = fieldOf(funcNode, config.callAccessorField);
              if (attr) calleeName = text(attr);
            }
            if (config.callAccessorObjectField) {
              const obj = fieldOf(funcNode, config.callAccessorObjectField);
              if (obj && obj.type === 'identifier') memberReceiver = text(obj);
              else if (obj && config.callAccessorNodeTypes.has(obj.type)) {
                const innerObj = fieldOf(obj, config.callAccessorObjectField);
                if (innerObj && innerObj.type === 'this') {
                  const innerProp = fieldOf(obj, config.callAccessorField);
                  if (innerProp) { memberReceiver = text(innerProp); isThisFieldCall = true; }
                }
              }
            }
          } else {
            calleeName = text(funcNode);
          }
        }
      }

      if (calleeName && !LANGUAGE_BUILTIN_GLOBALS.has(calleeName)) {
        let tgtNid;
        const firstCh = memberReceiver ? memberReceiver.slice(0, 1) : '';
        const isUpper = firstCh !== '' && firstCh !== firstCh.toLowerCase() && firstCh === firstCh.toUpperCase();
        if (isMemberCall && memberReceiver && (isUpper || isThisFieldCall)) tgtNid = undefined;
        else tgtNid = labelToNid.get(calleeName);
        if (tgtNid && tgtNid !== callerNid) {
          const k = pairKey(callerNid, tgtNid);
          if (!seenCallPairs.has(k)) {
            seenCallPairs.add(k);
            pushEdge({
              source: callerNid, target: tgtNid, relation: 'calls', context: 'call', confidence: 'EXTRACTED',
              source_file: strPath, source_location: `L${lineOf(node)}`, weight: 1.0,
            });
          }
        } else if (!tgtNid) {
          const rc = { callerId: callerNid, callee: calleeName, isMember: isMemberCall, line: lineOf(node), kind: 'call' };
          if (memberReceiver) rc.receiver = memberReceiver;
          rawCalls.push(rc);
        }
      }

      if (isPy) {
        const args = fieldOf(node, 'arguments');
        if (args) {
          const locals = union(localBoundNames.get(callerNid) || EMPTY, extraLocals);
          for (const arg of kids(args)) {
            if (arg.type === 'identifier') emitIndirectRef(arg, callerNid, locals, 'argument');
            else if (arg.type === 'keyword_argument') emitIndirectRef(fieldOf(arg, 'value'), callerNid, locals, 'argument');
          }
        }
        const ga = getattrRefName(node);
        if (ga) emitIndirectByName(ga[0], ga[1], callerNid, 'getattr');
      } else if (isJs) {
        const args = fieldOf(node, 'arguments');
        if (args) {
          const locals = union(localBoundNames.get(callerNid) || EMPTY, extraLocals);
          for (const arg of kids(args)) if (arg.type === 'identifier') emitIndirectRef(arg, callerNid, locals, 'argument');
        }
      }

      if (calleeName && config.helperFnNames.has(calleeName)) {
        const args = fieldOf(node, 'arguments');
        let firstKey = null;
        if (args) {
          for (const arg of kids(args)) {
            if (arg.type !== 'argument') continue;
            for (const inner of kids(arg)) {
              if (inner.type === 'string') {
                const sc = kids(inner).find((x) => x.type === 'string_content');
                if (sc) firstKey = text(sc);
                break;
              }
            }
            if (firstKey) break;
          }
        }
        if (firstKey) {
          const segment = firstKey.split('.')[0];
          const tgtNid = labelToNidCi.get(segment.toLowerCase()) || labelToNidCi.get(`${segment}.php`.toLowerCase());
          if (tgtNid && tgtNid !== callerNid) {
            const relation = `uses_${calleeName}`;
            const k = pairKey(callerNid, tgtNid, relation);
            if (!seenHelperRefPairs.has(k)) {
              seenHelperRefPairs.add(k);
              pushEdge({
                source: callerNid, target: tgtNid, relation, confidence: 'EXTRACTED', confidence_score: 1.0,
                source_file: strPath, source_location: `L${lineOf(node)}`, weight: 1.0,
              });
            }
          }
        }
      }

      if (node.type === 'member_call_expression' && calleeName && config.containerBindMethods.has(calleeName)) {
        const args = fieldOf(node, 'arguments');
        const classArgs = [];
        if (args) {
          for (const arg of kids(args)) {
            if (arg.type !== 'argument') continue;
            for (const inner of kids(arg)) {
              if (inner.type === 'class_constant_access_expression') {
                const cls = phpClassConstScope(inner);
                if (cls) classArgs.push(cls);
              }
              break;
            }
            if (classArgs.length >= 2) break;
          }
        }
        if (classArgs.length === 2) {
          const contractNid = labelToNidCi.get(classArgs[0].toLowerCase());
          const implNid = labelToNidCi.get(classArgs[1].toLowerCase());
          if (contractNid && implNid && contractNid !== implNid) {
            const k = pairKey(contractNid, implNid, 'bound_to');
            if (!seenBindPairs.has(k)) {
              seenBindPairs.add(k);
              pushEdge({
                source: contractNid, target: implNid, relation: 'bound_to', confidence: 'EXTRACTED', confidence_score: 1.0,
                source_file: strPath, source_location: `L${lineOf(node)}`, weight: 1.0,
              });
            }
          }
        }
      }
    }

    if (config.staticPropTypes.has(node.type)) {
      let scopeNode = fieldOf(node, 'scope');
      if (!scopeNode) scopeNode = kids(node).find((c) => c.isNamed && ['name', 'qualified_name', 'identifier'].includes(c.type)) || null;
      if (scopeNode) {
        const tgtNid = labelToNidCi.get(text(scopeNode).toLowerCase());
        if (tgtNid && tgtNid !== callerNid) {
          const k = pairKey(callerNid, tgtNid, 'uses_static_prop');
          if (!seenStaticRefPairs.has(k)) {
            seenStaticRefPairs.add(k);
            pushEdge({
              source: callerNid, target: tgtNid, relation: 'uses_static_prop', confidence: 'EXTRACTED', confidence_score: 1.0,
              source_file: strPath, source_location: `L${lineOf(node)}`, weight: 1.0,
            });
          }
        }
      }
    }

    if (isPhp && node.type === 'class_constant_access_expression') {
      const className = phpClassConstScope(node);
      if (className) {
        const tgtNid = labelToNidCi.get(className.toLowerCase());
        if (tgtNid && tgtNid !== callerNid) {
          const k = pairKey(callerNid, tgtNid, 'references_constant');
          if (!seenStaticRefPairs.has(k)) {
            seenStaticRefPairs.add(k);
            pushEdge({
              source: callerNid, target: tgtNid, relation: 'references_constant', confidence: 'EXTRACTED', confidence_score: 1.0,
              source_file: strPath, source_location: `L${lineOf(node)}`, weight: 1.0,
            });
          }
        }
      }
    }

    if (isPy && ['dictionary', 'list', 'set', 'tuple'].includes(node.type)) {
      const locals = union(localBoundNames.get(callerNid) || EMPTY, extraLocals);
      for (const ident of pythonDispatchValueIdents(node)) emitIndirectRef(ident, callerNid, locals, 'collection');
    } else if (isJs && (node.type === 'object' || node.type === 'array')) {
      const locals = union(localBoundNames.get(callerNid) || EMPTY, extraLocals);
      for (const ident of jsDispatchValueIdents(node)) emitIndirectRef(ident, callerNid, locals, 'collection');
    }

    if (isPy && node.type === 'assignment') {
      const locals = union(localBoundNames.get(callerNid) || EMPTY, extraLocals);
      for (const ident of pythonRefValueIdents(fieldOf(node, 'right'))) emitIndirectRef(ident, callerNid, locals, 'assignment');
    } else if (isPy && node.type === 'return_statement') {
      const locals = union(localBoundNames.get(callerNid) || EMPTY, extraLocals);
      const value = kids(node).find((c) => c.isNamed) || null;
      for (const ident of pythonRefValueIdents(value)) emitIndirectRef(ident, callerNid, locals, 'return');
    }

    for (const c of kids(node)) walkCalls(c, callerNid, extraLocals);
  }

  for (const [callerNid, body] of functionBodies) walkCalls(body, callerNid);

  // listeners de eventos (PHP)
  const seenListenPairs = new Set();
  for (const [eventName, listenerName, line] of pendingListenEdges) {
    const eventNid = labelToNidCi.get(eventName.toLowerCase());
    const listenerNid = labelToNidCi.get(listenerName.toLowerCase());
    if (!eventNid || !listenerNid || eventNid === listenerNid) continue;
    const k = pairKey(eventNid, listenerNid);
    if (seenListenPairs.has(k)) continue;
    seenListenPairs.add(k);
    pushEdge({
      source: eventNid, target: listenerNid, relation: 'listened_by', confidence: 'EXTRACTED', confidence_score: 1.0,
      source_file: strPath, source_location: `L${line}`, weight: 1.0,
    });
  }

  // tablas de despacho a nivel de módulo (#1566)
  if (isPy) {
    const moduleBound = pythonModuleBoundNames(root);
    const scan = (n) => {
      if (n.type === 'function_definition' || n.type === 'class_definition') return;
      if (['dictionary', 'list', 'set', 'tuple'].includes(n.type)) {
        for (const ident of pythonDispatchValueIdents(n)) emitIndirectRef(ident, fileNid, moduleBound, 'collection');
      } else if (n.type === 'assignment') {
        for (const ident of pythonRefValueIdents(fieldOf(n, 'right'))) emitIndirectRef(ident, fileNid, moduleBound, 'assignment');
      } else if (n.type === 'call') {
        const ga = getattrRefName(n);
        if (ga) emitIndirectByName(ga[0], ga[1], fileNid, 'getattr');
      }
      for (const c of kids(n)) scan(c);
    };
    scan(root);
  } else if (isJs) {
    const moduleBound = jsModuleBoundNames(root);
    const scan = (n) => {
      if (JS_SCOPE_BOUNDARY.has(n.type)) return;
      if (n.type === 'object' || n.type === 'array') {
        for (const ident of jsDispatchValueIdents(n)) emitIndirectRef(ident, fileNid, moduleBound, 'collection');
      } else if (n.type === 'call_expression' || n.type === 'new_expression') {
        const margs = fieldOf(n, 'arguments');
        if (margs) for (const a of kids(margs)) if (a.type === 'identifier') emitIndirectRef(a, fileNid, moduleBound, 'argument');
      }
      for (const c of kids(n)) scan(c);
    };
    scan(root);
  }

  const cleanEdges = edges.filter((e) => seenIds.has(e.source) && (seenIds.has(e.target) || IMPORT_RELATIONS.has(e.relation)));
  for (const n of nodes) {
    if (callableDefNids.has(n.id)) {
      n._callable = true;
      if (callableClassNids.has(n.id)) n._callable_class = true;
    }
  }
  const meta = {};
  if (isJs) {
    tsReceiverTypeTable(root, tsTypeTable);
    if (tsTypeTable.size) meta.tsTypeTable = [...tsTypeTable];
  }
  return { file: rel, lang, nodes, edges: cleanEdges, rawCalls, meta };
}

/** engine.py:_ts_receiver_type_table — `const x = new Foo()` y parámetros `(x: Foo)`; primer binding gana. */
function tsReceiverTypeTable(root, table) {
  const bareTypeIdent = (ann) => {
    const idents = kids(ann).filter((c) => c.type === 'type_identifier');
    const others = kids(ann).filter((c) => c.isNamed && c.type !== 'type_identifier');
    return idents.length === 1 && !others.length ? text(idents[0]) : null;
  };
  const stack = [root];
  while (stack.length) {
    const n = stack.pop();
    if (n.type === 'variable_declarator') {
      const nameN = fieldOf(n, 'name');
      const value = fieldOf(n, 'value');
      if (nameN && nameN.type === 'identifier' && value && value.type === 'new_expression') {
        const ctor = fieldOf(value, 'constructor');
        if (ctor && (ctor.type === 'identifier' || ctor.type === 'type_identifier')) {
          const name = text(nameN);
          const tname = text(ctor);
          if (name && tname && !table.has(name)) table.set(name, tname);
        }
      }
    } else if (n.type === 'required_parameter' || n.type === 'optional_parameter') {
      const pat = fieldOf(n, 'pattern');
      const ann = fieldOf(n, 'type');
      if (pat && pat.type === 'identifier' && ann) {
        const tname = bareTypeIdent(ann);
        const name = text(pat);
        if (name && tname && !table.has(name)) table.set(name, tname);
      }
    }
    for (const c of kids(n)) stack.push(c);
  }
}

// ── hechos de resolución de símbolos (resolution.py) ──────────────────────────

function jsModuleSpecifier(node) {
  let s = fieldOf(node, 'source');
  if (!s) s = kids(node).find((c) => c.type === 'string') || null;
  if (!s) return null;
  return stripChars(text(s).trim(), '\'"`') || null;
}

function jsNamedSpecifiers(node, specType) {
  const pairs = [];
  for (const child of preorder(node)) {
    if (child.type !== specType) continue;
    const nameNode = fieldOf(child, 'name');
    if (!nameNode) continue;
    const aliasNode = fieldOf(child, 'alias');
    const name = text(nameNode);
    const exposed = aliasNode ? text(aliasNode) : name;
    if (name && exposed) pairs.push([name, exposed]);
  }
  return pairs;
}

function jsLexicalAliases(node) {
  const out = [];
  if (node.type !== 'lexical_declaration') return out;
  for (const c of kids(node)) {
    if (c.type !== 'variable_declarator') continue;
    const n = fieldOf(c, 'name');
    const v = fieldOf(c, 'value');
    if (n && v && (v.type === 'identifier' || v.type === 'type_identifier')) out.push([text(n), text(v)]);
  }
  return out;
}

function jsExportedDeclarationNames(node) {
  const decl = fieldOf(node, 'declaration');
  if (!decl) return [];
  if (decl.type === 'lexical_declaration') return jsLexicalAliases(decl).map(([a]) => a);
  if (['class_declaration', 'abstract_class_declaration', 'interface_declaration', 'type_alias_declaration', 'function_declaration'].includes(decl.type)) {
    const n = fieldOf(decl, 'name');
    if (n) return [text(n)];
  }
  return [];
}

function jsDefaultImportName(node) {
  for (const c of kids(node)) {
    if (c.type !== 'import_clause') continue;
    for (const sub of kids(c)) if (sub.type === 'identifier') return text(sub);
  }
  return null;
}

function jsDefaultExportName(node) {
  if (!kids(node).some((c) => c.type === 'default')) return null;
  const decl = fieldOf(node, 'declaration');
  if (decl) {
    const n = fieldOf(decl, 'name');
    return n ? text(n) : null;
  }
  const v = fieldOf(node, 'value');
  if (v && v.type === 'identifier') return text(v);
  return null;
}

function tsWalkClassMembers(classNode, classNid, uses) {
  for (const child of kids(classNode)) {
    if (child.type === 'class_heritage') {
      for (const clause of kids(child)) {
        if (clause.type === 'extends_clause') {
          for (const name of tsHeritageClauseEntries(clause)) uses.push({ sourceId: classNid, localName: name, relation: 'inherits', context: 'type', line: lineOf(clause) });
        } else if (clause.type === 'implements_clause') {
          for (const name of tsHeritageClauseEntries(clause)) uses.push({ sourceId: classNid, localName: name, relation: 'implements', context: 'type', line: lineOf(clause) });
        }
      }
    } else if (child.type === 'extends_type_clause') {
      for (const name of tsHeritageClauseEntries(child)) uses.push({ sourceId: classNid, localName: name, relation: 'inherits', context: 'type', line: lineOf(child) });
    }
  }
  const body = fieldOf(classNode, 'body');
  if (!body) return;
  for (const member of kids(body)) {
    const mLine = lineOf(member);
    if (['method_definition', 'method_signature', 'abstract_method_signature'].includes(member.type)) {
      const nameNode = fieldOf(member, 'name');
      if (!nameNode) continue;
      const methodNid = makeId(classNid, text(nameNode));
      const params = fieldOf(member, 'parameters');
      if (params) {
        for (const p of kids(params)) {
          if (p.type !== 'required_parameter' && p.type !== 'optional_parameter') continue;
          const anno = fieldOf(p, 'type');
          if (!anno) continue;
          const refs = [];
          tsCollectTypeRefs(anno, false, refs);
          for (const [name, role] of refs) uses.push({ sourceId: methodNid, localName: name, relation: 'references', context: role === 'generic_arg' ? 'generic_arg' : 'parameter_type', line: mLine });
        }
      }
      const ret = fieldOf(member, 'return_type');
      if (ret) {
        const refs = [];
        tsCollectTypeRefs(ret, false, refs);
        for (const [name, role] of refs) uses.push({ sourceId: methodNid, localName: name, relation: 'references', context: role === 'generic_arg' ? 'generic_arg' : 'return_type', line: mLine });
      }
    } else if (member.type === 'public_field_definition' || member.type === 'property_signature') {
      const anno = kids(member).find((c) => c.type === 'type_annotation');
      if (!anno) continue;
      const refs = [];
      tsCollectTypeRefs(anno, false, refs);
      for (const [name, role] of refs) uses.push({ sourceId: classNid, localName: name, relation: 'references', context: role === 'generic_arg' ? 'generic_arg' : 'field', line: mLine });
    }
  }
}

function collectJsFacts(rel, root, resolveImport, lang) {
  const stem = fileStem(rel);
  const f = { group: 'js', declarations: [], imports: [], aliases: [], exports: [], starExports: [], namespaceExports: [], usesCalls: [], usesClass: [], moduleImports: [] };
  const resolveTarget = (raw) => safeResolve(resolveImport, rel, raw, lang).targetRel;

  for (const node of preorder(root)) {
    if (node.type === 'export_statement') {
      for (const name of jsExportedDeclarationNames(node)) f.declarations.push({ name, line: lineOf(node) });
    }
    if (node.type !== 'import_statement') continue;
    const raw = jsModuleSpecifier(node);
    if (raw === null) continue;
    const target = resolveTarget(raw);
    if (!target) continue;
    for (const [imported, local] of jsNamedSpecifiers(node, 'import_specifier')) {
      f.imports.push({ localName: local, targetRel: target, importedName: imported, line: lineOf(node) });
    }
    const def = jsDefaultImportName(node);
    if (def !== null) f.imports.push({ localName: def, targetRel: target, importedName: 'default', line: lineOf(node) });
  }
  for (const node of preorder(root)) {
    for (const [alias, target] of jsLexicalAliases(node)) f.aliases.push({ alias, targetName: target, line: lineOf(node) });
  }
  for (const node of preorder(root)) {
    if (node.type !== 'export_statement') continue;
    const line = lineOf(node);
    const raw = jsModuleSpecifier(node);
    const clause = kids(node).find((c) => c.type === 'export_clause') || null;
    if (raw !== null) {
      const target = resolveTarget(raw);
      if (!target) continue;
      const nsChild = kids(node).find((c) => c.type === 'namespace_export');
      const nsIdent = nsChild ? kids(nsChild).find((s) => s.type === 'identifier') : null;
      const nsName = nsIdent ? text(nsIdent) || null : null;
      if (nsName !== null) f.namespaceExports.push({ exportedName: nsName, targetRel: target, line });
      else if (kids(node).some((c) => c.type === '*')) f.starExports.push({ targetRel: target, line });
      if (clause) {
        for (const [orig, exported] of jsNamedSpecifiers(clause, 'export_specifier')) {
          f.exports.push({ exportedName: exported, line, targetRel: target, targetName: orig });
        }
      }
      continue;
    }
    if (clause) {
      for (const [local, exported] of jsNamedSpecifiers(clause, 'export_specifier')) f.exports.push({ exportedName: exported, line, localName: local });
      continue;
    }
    for (const name of jsExportedDeclarationNames(node)) f.exports.push({ exportedName: name, line, localName: name });
    const def = jsDefaultExportName(node);
    if (def !== null) f.exports.push({ exportedName: 'default', line, localName: def });
  }
  // cuerpos de funciones de nivel superior → usos `calls`
  for (const node of kids(root)) {
    const bodies = [];
    if (node.type === 'function_declaration') {
      const n = fieldOf(node, 'name');
      const b = fieldOf(node, 'body');
      if (n && b) bodies.push([makeId(stem, text(n)), b]);
    } else if (node.type === 'lexical_declaration') {
      for (const c of kids(node)) {
        if (c.type !== 'variable_declarator') continue;
        const n = fieldOf(c, 'name');
        const v = fieldOf(c, 'value');
        if (n && v && v.type === 'arrow_function') bodies.push([makeId(stem, text(n)), v]);
      }
    }
    for (const [sourceId, body] of bodies) {
      for (const sub of preorder(body)) {
        if (sub.type !== 'call_expression') continue;
        let fn = fieldOf(sub, 'function');
        if (!fn) fn = kids(sub).find((c) => c.isNamed) || null;
        if (fn && (fn.type === 'identifier' || fn.type === 'type_identifier')) {
          f.usesCalls.push({ sourceId, localName: text(fn), relation: 'calls', context: 'call', line: lineOf(sub) });
        }
      }
    }
  }
  for (const node of preorder(root)) {
    if (!['class_declaration', 'abstract_class_declaration', 'interface_declaration'].includes(node.type)) continue;
    const n = fieldOf(node, 'name');
    if (!n) continue;
    const className = text(n);
    if (!className) continue;
    tsWalkClassMembers(node, makeId(stem, className), f.usesClass);
  }
  return f;
}

function collectPythonFacts(rel, root, resolveImport) {
  const stem = fileStem(rel);
  const f = { group: 'python', declarations: [], imports: [], aliases: [], exports: [], starExports: [], namespaceExports: [], usesCalls: [], usesClass: [], moduleImports: [] };
  const isInit = basename(rel) === '__init__.py';
  for (const node of preorder(root)) {
    if (node.type !== 'import_from_statement') continue;
    // _python_import_from_module
    let level = 0;
    let moduleName = '';
    for (const c of kids(node)) {
      if (c.type === 'import') break;
      if (c.type === 'relative_import') {
        const raw = text(c);
        level = raw.length - lstripDots(raw).length;
        const rem = lstripDots(raw);
        if (rem) moduleName = rem;
        for (const sub of kids(c)) if (sub.type === 'dotted_name') moduleName = text(sub);
      } else if (c.type === 'dotted_name') moduleName = text(c);
    }
    if (level === 0 && !moduleName) continue;
    const target = pyResolve(resolveImport, { fromRel: rel, raw: moduleName, lang: 'python', kind: 'module', level });
    if (!target) continue;
    const pkgDir = basename(target) === '__init__.py' ? dirnamePosix(target) : null;
    // _python_imported_names
    const names = [];
    let pastImport = false;
    for (const c of kids(node)) {
      if (c.type === 'import') { pastImport = true; continue; }
      if (!pastImport) continue;
      if (c.type === 'dotted_name') {
        const name = text(c);
        names.push([name, name.split('.').pop()]);
      } else if (c.type === 'aliased_import') {
        const nn = fieldOf(c, 'name');
        const an = fieldOf(c, 'alias');
        if (!nn) continue;
        const name = text(nn);
        names.push([name, an ? text(an) : name.split('.').pop()]);
      }
    }
    const line = lineOf(node);
    for (const [importedName, localName] of names) {
      if (pkgDir !== null) {
        const subPy = joinPosix(pkgDir, `${importedName}.py`);
        const subPkg = joinPosix(pkgDir, importedName, '__init__.py');
        const exists = (p) => pyResolve(resolveImport, { fromRel: rel, raw: p, lang: 'python', kind: 'exists' }) !== null;
        const subTarget = exists(subPy) ? subPy : exists(subPkg) ? subPkg : null;
        if (subTarget !== null) {
          f.moduleImports.push({ targetRel: subTarget, line, localName });
          continue;
        }
      }
      f.imports.push({ localName, targetRel: target, importedName, line });
      if (isInit) f.exports.push({ exportedName: localName, line, targetRel: target, targetName: importedName });
    }
  }
  for (const node of kids(root)) {
    if (node.type !== 'function_definition') continue;
    const n = fieldOf(node, 'name');
    const b = fieldOf(node, 'body');
    if (!n || !b) continue;
    const sourceId = makeId(stem, text(n));
    for (const sub of preorder(b)) {
      if (sub.type !== 'call') continue;
      const fn = fieldOf(sub, 'function');
      if (fn && fn.type === 'identifier') f.usesCalls.push({ sourceId, localName: text(fn), relation: 'calls', context: 'call', line: lineOf(sub) });
    }
  }
  return f;
}

const PHP_TYPE_REF_EXTS = new Set(['.php', '.phtml', '.php3', '.php4', '.php5', '.php7', '.phps']);

/**
 * Hechos para resolution.py:_resolve_cross_file_imports: por cada
 * `import_from_statement` (preorden) guarda lo que esa pasada lee del árbol.
 * - relDotted: último segmento del dotted_name dentro de relative_import ('' si no hay; null si no es relativo)
 * - absBares: últimos segmentos de los dotted_name hijos, en orden (Graphify prueba cada uno mientras no resuelva)
 * - names: nombres importados (dotted_name completo o `name` de aliased_import)
 */
function collectPythonFromImports(root) {
  const out = [];
  for (const node of preorder(root)) {
    if (node.type !== 'import_from_statement') continue;
    let relDotted = null;
    const absBares = [];
    for (const c of kids(node)) {
      if (c.type === 'relative_import') {
        relDotted = '';
        for (const sub of kids(c)) if (sub.type === 'dotted_name') { relDotted = text(sub).split('.').pop(); break; }
        break;
      }
      if (c.type === 'dotted_name') absBares.push(text(c).split('.').pop());
    }
    const names = [];
    let past = false;
    for (const c of kids(node)) {
      if (c.type === 'import') { past = true; continue; }
      if (!past) continue;
      if (c.type === 'dotted_name') names.push(text(c));
      else if (c.type === 'aliased_import') { const nn = fieldOf(c, 'name'); if (nn) names.push(text(nn)); }
    }
    out.push({ relDotted, absBares, names, line: lineOf(node) });
  }
  return out;
}

/** Hechos de namespace/use/bases de resolution.py:_resolve_php_type_references (walk). */
function collectPhpTypeFacts(root) {
  const namespaces = [];
  const uses = new Map();
  const raws = new Map(); // `${relation}\0${bare}` → raw | null
  const recordRaw = (relation, raw) => {
    const bare = raw.split('\\').pop().trim().toLowerCase();
    if (!bare) return;
    const k = `${relation}\u0000${bare}`;
    if (raws.has(k) && raws.get(k) !== raw) raws.set(k, null);
    else if (!raws.has(k)) raws.set(k, raw);
  };
  const recordClause = (clause, prefix) => {
    let target = null;
    let alias = null;
    let sawAs = false;
    for (const c of kids(clause)) {
      if (c.type === 'function' || c.type === 'const') return;
      if (c.type === 'as') sawAs = true;
      else if (c.type === 'qualified_name' || c.type === 'name') {
        if (sawAs) alias = text(c);
        else if (target === null) target = text(c);
      }
    }
    if (!target) return;
    const fqn = (prefix ? `${prefix}\\${target}` : target).replace(/^\\+/, '');
    const key = (alias || fqn.split('\\').pop()).trim().toLowerCase();
    if (key && !uses.has(key)) uses.set(key, fqn);
  };
  const walk = (n) => {
    const t = n.type;
    if (t === 'namespace_definition') {
      for (const c of kids(n)) if (c.type === 'namespace_name') { namespaces.push(text(c)); break; }
    } else if (t === 'namespace_use_declaration') {
      let prefix = '';
      let group = null;
      for (const c of kids(n)) {
        if (c.type === 'namespace_name') prefix = text(c);
        else if (c.type === 'namespace_use_group') group = c;
        else if (c.type === 'namespace_use_clause') recordClause(c, '');
      }
      if (group) for (const c of kids(group)) if (c.type === 'namespace_use_clause') recordClause(c, prefix);
      return;
    } else if (t === 'class_declaration') {
      for (const child of kids(n)) {
        if (child.type === 'base_clause') {
          for (const sub of kids(child)) if (sub.type === 'name' || sub.type === 'qualified_name') recordRaw('inherits', text(sub));
        } else if (child.type === 'class_interface_clause') {
          for (const sub of kids(child)) if (sub.type === 'name' || sub.type === 'qualified_name') recordRaw('implements', text(sub));
        } else if (child.type === 'declaration_list') {
          for (const m of kids(child)) {
            if (m.type !== 'use_declaration') continue;
            for (const sub of kids(m)) if (sub.type === 'name' || sub.type === 'qualified_name') recordRaw('mixes_in', text(sub));
          }
        }
      }
    }
    for (const c of kids(n)) walk(c);
  };
  walk(root);
  return { namespaces, uses: [...uses], raws: [...raws] };
}

function collectSymbolFacts(rel, lang, src, tree, resolveImport) {
  if (lang === 'python') return suffixOf(rel) === '.py' ? collectPythonFacts(rel, tree.rootNode, resolveImport) : null;
  if (lang === 'javascript' || lang === 'typescript' || lang === 'tsx') {
    if (!JS_FACT_SUFFIXES.has(suffixOf(rel))) return null;
    // resolution.py:_parse_js_tree usa la gramática typescript (no tsx) para .tsx
    if (lang === 'tsx') {
      const t2 = parse(src, 'typescript');
      try { return collectJsFacts(rel, t2.rootNode, resolveImport, lang); } finally { t2.delete(); }
    }
    return collectJsFacts(rel, tree.rootNode, resolveImport, lang);
  }
  return null;
}

/**
 * Pasada de corpus que aplica los hechos de símbolos (port de
 * resolution.py:_apply_symbol_resolution_facts). Recibe TODAS las extracciones en
 * el orden de rutas y devuelve los nodos/aristas nuevos que Graphify agrega tras las
 * aristas por archivo (re_exports archivo→archivo, imports/inherits/implements/
 * references/calls resueltos vía import o barrel, imports_from submodule_import).
 */
export function applySymbolFacts(extractions) {
  const allNodes = [];
  const allEdges = [];
  for (const ex of extractions) { allNodes.push(...ex.nodes); allEdges.push(...ex.edges); }
  const sourceFileId = new Map(extractions.map((ex) => [ex.file, fileNodeId(ex.file)]));
  const key = (p, name) => `${p}\u0000${name}`;
  const symbolNodes = new Map();
  for (const n of allNodes) {
    if (!n.source_file) continue;
    const label = lstripDots(stripChars(String(n.label ?? '').trim(), '()'));
    if (label && n.id) symbolNodes.set(key(n.source_file, label), String(n.id));
  }
  const newNodes = [];
  const newEdges = [];
  const ensureSymbolNode = (path, name, line) => {
    const existing = symbolNodes.get(key(path, name));
    if (existing !== undefined) return existing;
    const id = makeId(fileStem(path), name);
    symbolNodes.set(key(path, name), id);
    newNodes.push({ id, label: name, file_type: 'code', source_file: path, source_location: `L${line}` });
    return id;
  };
  const existing = new Set(allEdges.map((e) => [e.source, e.target, e.relation, e.context || ''].join('\u0000')));
  const addEdge = (source, target, relation, context, line, sourcePath, { targetFile, localAlias } = {}) => {
    const k = [source, target, relation, context || ''].join('\u0000');
    if (existing.has(k)) return;
    existing.add(k);
    const e = { source, target, relation, context, confidence: 'EXTRACTED', confidence_score: 1.0, source_file: sourcePath, source_location: `L${line}`, weight: 1.0 };
    if (targetFile !== undefined) e.target_file = targetFile;
    if (localAlias !== undefined) e.local_alias = localAlias;
    newEdges.push(e);
  };

  // orden de recolección de Graphify: hechos JS (todos los archivos) y luego Python
  const groups = ['js', 'python'].map((g) => extractions
    .filter((ex) => ex.meta?.symbolFacts?.group === g)
    .map((ex) => [ex.file, ex.meta.symbolFacts]));
  const flat = (field) => groups.flatMap((g) => g.flatMap(([file, f]) => (f[field] || []).map((x) => ({ ...x, file }))));
  const declarations = flat('declarations');
  const imports = flat('imports');
  const aliases = flat('aliases');
  const exportsF = flat('exports');
  const starExports = flat('starExports');
  const namespaceExports = flat('namespaceExports');
  const moduleImports = flat('moduleImports');
  const uses = [...groups[0].flatMap(([file, f]) => f.usesCalls.map((x) => ({ ...x, file }))),
    ...groups[0].flatMap(([file, f]) => f.usesClass.map((x) => ({ ...x, file }))),
    ...groups[1].flatMap(([file, f]) => f.usesCalls.map((x) => ({ ...x, file })))];

  if (!(declarations.length || imports.length || aliases.length || exportsF.length || starExports.length
    || namespaceExports.length || uses.length || moduleImports.length)) return { nodes: [], edges: [] };

  for (const d of declarations) ensureSymbolNode(d.file, d.name, d.line);

  const localAliasesByFile = new Map();
  const aliasesOf = (file) => {
    let m = localAliasesByFile.get(file);
    if (!m) { m = new Map(); localAliasesByFile.set(file, m); }
    return m;
  };
  for (const i of imports) aliasesOf(i.file).set(i.localName, [i.targetRel, i.importedName]);

  const pendingAliases = new Map();
  for (const a of aliases) {
    if (!pendingAliases.has(a.file)) pendingAliases.set(a.file, []);
    pendingAliases.get(a.file).push(a);
  }
  for (const [file, list] of pendingAliases) {
    const local = aliasesOf(file);
    let changed = true;
    while (changed) {
      changed = false;
      for (const a of list) {
        if (local.has(a.alias)) continue;
        const origin = local.get(a.targetName);
        if (origin !== undefined) { local.set(a.alias, origin); changed = true; }
      }
    }
  }

  const namedExportsByFile = new Map();
  const exportsOf = (file) => {
    let m = namedExportsByFile.get(file);
    if (!m) { m = new Map(); namedExportsByFile.set(file, m); }
    return m;
  };
  const starExportsByFile = new Map();

  for (const s of starExports) {
    if (!starExportsByFile.has(s.file)) starExportsByFile.set(s.file, []);
    starExportsByFile.get(s.file).push(s.targetRel);
    const sid = sourceFileId.get(s.file);
    if (sid !== undefined) addEdge(sid, fileNodeId(s.targetRel), 're_exports', 'export', s.line, s.file, { targetFile: s.targetRel });
  }
  for (const ns of namespaceExports) {
    const nsId = ensureSymbolNode(ns.file, ns.exportedName, ns.line);
    exportsOf(ns.file).set(ns.exportedName, [ns.file, ns.exportedName]);
    const sid = sourceFileId.get(ns.file);
    if (sid !== undefined) {
      addEdge(sid, nsId, 'contains', 'namespace_export', ns.line, ns.file);
      addEdge(sid, fileNodeId(ns.targetRel), 're_exports', 'export', ns.line, ns.file, { targetFile: ns.targetRel });
    }
  }
  for (const ef of exportsF) {
    let origin = null;
    if (ef.targetRel != null && ef.targetName != null) origin = [ef.targetRel, ef.targetName];
    else if (ef.localName != null) {
      origin = aliasesOf(ef.file).get(ef.localName) || null;
      if (!origin && symbolNodes.has(key(ef.file, ef.localName))) origin = [ef.file, ef.localName];
    }
    if (!origin) continue;
    exportsOf(ef.file).set(ef.exportedName, origin);
    if (origin[0] !== ef.file) {
      const sid = sourceFileId.get(ef.file);
      if (sid !== undefined) addEdge(sid, fileNodeId(origin[0]), 're_exports', 'export', ef.line, ef.file, { targetFile: origin[0] });
    }
  }

  const resolveExportedOrigin = (targetPath, importedName, seen = new Set()) => {
    const k = key(targetPath, importedName);
    if (seen.has(k)) return [targetPath, importedName];
    seen.add(k);
    const origin = namedExportsByFile.get(targetPath)?.get(importedName);
    if (origin) return resolveExportedOrigin(origin[0], origin[1], seen);
    for (const starTarget of starExportsByFile.get(targetPath) || []) {
      if (symbolNodes.has(key(starTarget, importedName))) return [starTarget, importedName];
      const resolved = resolveExportedOrigin(starTarget, importedName, seen);
      if (symbolNodes.has(key(resolved[0], resolved[1]))) return resolved;
    }
    return [targetPath, importedName];
  };

  for (const i of imports) {
    const sid = sourceFileId.get(i.file);
    if (sid === undefined) continue;
    const [op, os] = resolveExportedOrigin(i.targetRel, i.importedName);
    const tid = symbolNodes.get(key(op, os));
    if (tid === undefined) continue;
    addEdge(sid, tid, 'imports', 'import', i.line, i.file);
  }

  for (const m of moduleImports) {
    const toStem = basename(fileStem(m.targetRel));
    addEdge(fileNodeId(m.file), fileNodeId(m.targetRel), 'imports_from', 'submodule_import', m.line, m.file,
      { localAlias: m.localName !== toStem ? m.localName : undefined });
  }

  for (const u of uses) {
    let tid;
    const unresolved = localAliasesByFile.get(u.file)?.get(u.localName);
    if (unresolved) {
      const [op, os] = resolveExportedOrigin(unresolved[0], unresolved[1]);
      tid = symbolNodes.get(key(op, os));
    }
    if (tid === undefined && (u.relation === 'inherits' || u.relation === 'implements')) tid = symbolNodes.get(key(u.file, u.localName));
    if (tid === undefined) continue;
    addEdge(u.sourceId, tid, u.relation, u.context, u.line, u.file);
  }
  return { nodes: newNodes, edges: newEdges };
}
