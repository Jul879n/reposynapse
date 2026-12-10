# Graph Report - ts-members  (2026-10-07)

## Corpus Check
- 4 files · ~134 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 22 nodes · 30 edges · 5 communities (1 shown, 4 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- service.ts
- .find
- UserRepo
- Shared
- Shared

## God Nodes (most connected - your core abstractions)
1. `UserRepo` - 8 edges
2. `Service` - 5 edges
3. `Logger` - 3 edges
4. `Shared` - 2 edges
5. `Shared` - 2 edges
6. `typedParam()` - 2 edges
7. `viaNew()` - 2 edges
8. `unknownMethod()` - 2 edges
9. `log` - 1 edges

## Surprising Connections (you probably didn't know these)
- `unknownMethod()` --references--> `UserRepo`  [EXTRACTED]
  src/service.ts → src/repo.ts
- `Service` --references--> `UserRepo`  [EXTRACTED]
  src/service.ts → src/repo.ts

## Import Cycles
- None detected.

## Communities (5 total, 4 thin omitted)

### Community 0 - "service.ts"
Cohesion: 0.40
Nodes (3): Logger, log, unknownMethod()

## Knowledge Gaps
- **1 isolated node(s):** `log`
  These have ≤1 connection - possible missing edges or undocumented components.
- **4 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `UserRepo` connect `UserRepo` to `service.ts`, `.find`?**
  _High betweenness centrality (0.153) - this node is a cross-community bridge._
- **Why does `Service` connect `UserRepo` to `service.ts`, `.find`?**
  _High betweenness centrality (0.074) - this node is a cross-community bridge._
- **Why does `Logger` connect `service.ts` to `.find`?**
  _High betweenness centrality (0.034) - this node is a cross-community bridge._
- **What connects `log` to the rest of the system?**
  _1 weakly-connected nodes found - possible documentation gaps or missing edges._