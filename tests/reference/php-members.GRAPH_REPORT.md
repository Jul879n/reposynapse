# Graph Report - php-members  (2026-10-07)

## Corpus Check
- 4 files · ~101 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 18 nodes · 22 edges · 4 communities (2 shown, 2 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- .run
- Ext
- Repo
- Repo

## God Nodes (most connected - your core abstractions)
1. `Repo` - 7 edges
2. `Ext` - 4 edges
3. `Repo` - 3 edges
4. `Service` - 3 edges
5. `Base` - 2 edges
6. `helper()` - 2 edges

## Surprising Connections (you probably didn't know these)
- None detected - all connections are within the same source files.

## Import Cycles
- None detected.

## Communities (4 total, 2 thin omitted)

### Community 0 - ".run"
Cohesion: 0.47
Nodes (4): Repo, Base, helper(), Service

### Community 1 - "Ext"
Cohesion: 0.50
Nodes (3): Countable, Ext, Vendor\Lib\Missing

## Knowledge Gaps
- **2 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Repo` connect `Repo` to `.run`, `Ext`?**
  _High betweenness centrality (0.678) - this node is a cross-community bridge._
- **Why does `Repo` connect `Repo` to `.run`?**
  _High betweenness centrality (0.228) - this node is a cross-community bridge._