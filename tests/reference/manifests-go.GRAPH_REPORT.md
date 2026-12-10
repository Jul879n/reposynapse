# Graph Report - manifests-go  (2026-10-07)

## Corpus Check
- 2 files · ~31 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 2 nodes · 1 edges · 1 communities (0 shown, 1 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- example.com/app

## God Nodes (most connected - your core abstractions)
1. `example.com/app` - 1 edges
2. `example.com/lib` - 1 edges

## Surprising Connections (you probably didn't know these)
- `example.com/app` --depends_on--> `example.com/lib`  [EXTRACTED]
  go.mod → lib/go.mod

## Import Cycles
- None detected.

## Communities (1 total, 1 thin omitted)

## Knowledge Gaps
- **2 isolated node(s):** `example.com/app`, `example.com/lib`
  These have ≤1 connection - possible missing edges or undocumented components.
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **What connects `example.com/app`, `example.com/lib` to the rest of the system?**
  _2 weakly-connected nodes found - possible documentation gaps or missing edges._