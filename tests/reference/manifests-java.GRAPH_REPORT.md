# Graph Report - manifests-java  (2026-10-07)

## Corpus Check
- 3 files · ~68 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 3 nodes · 1 edges · 2 communities (0 shown, 2 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- com.acme:app
- core

## God Nodes (most connected - your core abstractions)
1. `com.acme:app` - 1 edges
2. `com.acme:parent` - 1 edges
3. `core` - 0 edges

## Surprising Connections (you probably didn't know these)
- `com.acme:app` --depends_on--> `com.acme:parent`  [EXTRACTED]
  app/pom.xml → pom.xml

## Import Cycles
- None detected.

## Communities (2 total, 2 thin omitted)

## Knowledge Gaps
- **3 isolated node(s):** `com.acme:app`, `core`, `com.acme:parent`
  These have ≤1 connection - possible missing edges or undocumented components.
- **2 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **What connects `com.acme:app`, `core`, `com.acme:parent` to the rest of the system?**
  _3 weakly-connected nodes found - possible documentation gaps or missing edges._