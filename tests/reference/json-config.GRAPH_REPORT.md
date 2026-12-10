# Graph Report - json-config  (2026-10-07)

## Corpus Check
- 14 files · ~218 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 65 nodes · 55 edges · 12 communities (11 shown, 1 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- package.json
- fs
- b
- extends
- .eslintrc.json
- dependencies
- pkg/package.json
- types.json
- tsconfig.app.json
- fs
- custom-name.json

## God Nodes (most connected - your core abstractions)
1. `fs` - 4 edges
2. `fs` - 3 edges
3. `extends` - 3 edges
4. `fetch` - 3 edges
5. `scripts` - 3 edges
6. `rules` - 2 edges
7. `compilerOptions` - 2 edges
8. `left-pad` - 2 edges
9. `@scope/util` - 2 edges
10. `typescript` - 2 edges

## Surprising Connections (you probably didn't know these)
- None detected - all connections are within the same source files.

## Import Cycles
- None detected.

## Communities (12 total, 1 thin omitted)

### Community 0 - "package.json"
Cohesion: 0.18
Nodes (10): devDependencies, typescript, extends, ./base.json, name, scripts, build, test:unit (+2 more)

### Community 1 - "fs"
Cohesion: 0.25
Nodes (7): API_KEY, uvx, npx, fs, @modelcontextprotocol/server-filesystem, fetch, mcp-server-fetch

### Community 2 - "b"
Cohesion: 0.29
Nodes (7): b, c, d, e, deep, a, f

### Community 3 - "extends"
Cohesion: 0.33
Nodes (5): compilerOptions, strict, extends, ./a.json, ./b.json

### Community 4 - ".eslintrc.json"
Cohesion: 0.40
Nodes (4): extends, rules, semi, eslint:recommended

### Community 5 - "dependencies"
Cohesion: 0.40
Nodes (5): dependencies, left-pad, @scope/util, left-pad, @scope/util

### Community 6 - "pkg/package.json"
Cohesion: 0.40
Nodes (4): dependencies, left-pad, left-pad, name

### Community 7 - "types.json"
Cohesion: 0.40
Nodes (4): compilerOptions, definitions, Item, $ref

### Community 8 - "tsconfig.app.json"
Cohesion: 0.40
Nodes (4): compilerOptions, paths, extends, ./base.json

### Community 9 - "fs"
Cohesion: 0.50
Nodes (3): npx, fs, @modelcontextprotocol/server-filesystem

## Knowledge Gaps
- **32 isolated node(s):** `extends`, `eslint:recommended`, `semi`, `npx`, `@modelcontextprotocol/server-filesystem` (+27 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `deep` connect `b` to `package.json`?**
  _High betweenness centrality (0.048) - this node is a cross-community bridge._
- **Why does `dependencies` connect `dependencies` to `package.json`?**
  _High betweenness centrality (0.038) - this node is a cross-community bridge._
- **What connects `extends`, `eslint:recommended`, `semi` to the rest of the system?**
  _32 weakly-connected nodes found - possible documentation gaps or missing edges._