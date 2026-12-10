# Graph Report - mini-ts  (2026-10-07)

## Corpus Check
- 14 files · ~383 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 54 nodes · 94 edges · 8 communities (5 shown, 3 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- service.ts
- BaseSvc
- tsconfig.json
- compilerOptions
- main.ts
- runner.ts
- Svc
- table

## God Nodes (most connected - your core abstractions)
1. `Svc` - 8 edges
2. `helper()` - 8 edges
3. `BaseSvc` - 6 edges
4. `Repo` - 6 edges
5. `main()` - 5 edges
6. `Runner` - 5 edges
7. `clamp()` - 4 edges
8. `table()` - 4 edges
9. `Saver` - 4 edges
10. `format()` - 3 edges

## Surprising Connections (you probably didn't know these)
- `main()` --calls--> `format()`  [EXTRACTED]
  src/app/main.ts → src/lib/format.ts
- `Svc` --inherits--> `BaseSvc`  [EXTRACTED]
  src/core/service.ts → src/core/base.ts
- `Svc` --implements--> `Saver`  [EXTRACTED]
  src/core/service.ts → src/types.ts
- `table()` --calls--> `pad()`  [EXTRACTED]
  src/lib/math.ts → src/lib/format.ts
- `BaseSvc` --references--> `Id`  [EXTRACTED]
  src/core/base.ts → src/types.ts

## Import Cycles
- None detected.

## Communities (8 total, 3 thin omitted)

### Community 0 - "service.ts"
Cohesion: 0.32
Nodes (4): Repo, clamp(), helper(), kept

### Community 1 - "BaseSvc"
Cohesion: 0.28
Nodes (4): BaseSvc, Id, Named, Saver

### Community 2 - "tsconfig.json"
Cohesion: 0.25
Nodes (7): src, ./tsconfig.base.json, compilerOptions, strict, target, extends, include

### Community 3 - "compilerOptions"
Cohesion: 0.25
Nodes (7): src/core/index.ts, src/lib/*, compilerOptions, baseUrl, paths, @core, @lib/*

### Community 4 - "main.ts"
Cohesion: 0.60
Nodes (3): format(), pad(), sum()

## Knowledge Gaps
- **10 isolated node(s):** `kept`, `Named`, `baseUrl`, `src/lib/*`, `src/core/index.ts` (+5 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **3 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Svc` connect `Svc` to `service.ts`, `BaseSvc`, `main.ts`, `runner.ts`?**
  _High betweenness centrality (0.096) - this node is a cross-community bridge._
- **Why does `BaseSvc` connect `BaseSvc` to `service.ts`, `Svc`?**
  _High betweenness centrality (0.062) - this node is a cross-community bridge._
- **Why does `helper()` connect `service.ts` to `main.ts`?**
  _High betweenness centrality (0.061) - this node is a cross-community bridge._
- **What connects `kept`, `Named`, `baseUrl` to the rest of the system?**
  _10 weakly-connected nodes found - possible documentation gaps or missing edges._