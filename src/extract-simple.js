// Symbols (definitions with their line ranges) for languages without a full extractor: no call or import graph.
import path from 'node:path';
import { parse } from './parser.js';
import { makeId, fileNodeId } from './ids.js';

const GRAMMARS = {
  go: { containers: ['type_spec'], functions: ['function_declaration', 'method_declaration'] },
  rust: { containers: ['struct_item', 'enum_item', 'trait_item', 'impl_item'], functions: ['function_item'] },
  swift: { containers: ['class_declaration', 'protocol_declaration'], functions: ['function_declaration'] },
  java: { containers: ['class_declaration', 'interface_declaration', 'enum_declaration', 'record_declaration'], functions: ['method_declaration', 'constructor_declaration'] },
  c_sharp: { containers: ['class_declaration', 'interface_declaration', 'struct_declaration', 'record_declaration', 'enum_declaration'], functions: ['method_declaration', 'constructor_declaration'] },
};

export const SIMPLE_LANGS = new Set([...Object.keys(GRAMMARS), 'markdown']);

function collector(rel, lines) {
  const fileNid = fileNodeId(rel);
  const nodes = [{ id: fileNid, label: path.posix.basename(rel), file_type: 'code', source_file: rel, source_location: 'L1', end_line: lines }];
  const edges = [];
  const add = (owner, name, label, line, end, relation) => {
    let id = makeId(owner, name);
    // same name twice in a file (overloads, repeated headings): the line keeps ids unique
    if (nodes.some((n) => n.id === id)) id = makeId(owner, name, String(line));
    nodes.push({ id, label, file_type: 'code', source_file: rel, source_location: `L${line}`, end_line: end });
    edges.push({ source: owner, target: id, relation, confidence: 'EXTRACTED', confidence_score: 1.0, source_file: rel, source_location: `L${line}`, weight: 1.0 });
    return id;
  };
  return { fileNid, add, result: { file: rel, nodes, edges, rawCalls: [], meta: {} } };
}

function markdown(rel, src) {
  const lines = src.split('\n');
  const { fileNid, add, result } = collector(rel, lines.length);
  const headings = [];
  let fenced = false;
  lines.forEach((text, i) => {
    if (/^\s*(```|~~~)/.test(text)) fenced = !fenced;
    const m = !fenced && /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(text);
    if (m) headings.push({ level: m[1].length, title: m[2], line: i + 1 });
  });
  const last = src.endsWith('\n') ? lines.length - 1 : lines.length;
  headings.forEach((h, i) => {
    const next = headings.slice(i + 1).find((x) => x.level <= h.level);
    add(fileNid, h.title, h.title.slice(0, 80), h.line, next ? next.line - 1 : last, 'contains');
  });
  return result;
}

export function extractSimple({ rel, src, lang }) {
  if (lang === 'markdown') return markdown(rel, src);
  const { containers, functions } = GRAMMARS[lang];
  const tree = parse(src, lang);
  try {
    const { fileNid, add, result } = collector(rel, tree.rootNode.endPosition.row + 1);
    const owners = new Map(); // container name -> id, so `impl X` joins `struct X`
    const walk = (node, owner) => {
      const isContainer = containers.includes(node.type);
      const isFunction = functions.includes(node.type);
      let inside = owner;
      if (isContainer || isFunction) {
        const name = (node.childForFieldName('name') ?? node.childForFieldName('type'))?.text;
        if (name) {
          const line = node.startPosition.row + 1;
          const end = node.endPosition.row + 1;
          if (isContainer) {
            if (!owners.has(name)) owners.set(name, add(fileNid, name, name, line, end, 'contains'));
            inside = owners.get(name);
          } else {
            add(owner ?? fileNid, name, owner ? `.${name}()` : `${name}()`, line, end, owner ? 'method' : 'contains');
          }
        }
      }
      for (const child of node.namedChildren) walk(child, isFunction ? null : inside);
    };
    walk(tree.rootNode, null);
    return result;
  } finally {
    tree.delete();
  }
}
