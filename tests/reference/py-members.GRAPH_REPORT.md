# Graph Report - py-members  (2026-10-07)

## Corpus Check
- 6 files · ~112 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 29 nodes · 31 edges · 7 communities (3 shown, 4 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- main.py
- models.py
- Account
- Dup
- Dup

## God Nodes (most connected - your core abstractions)
1. `Account` - 4 edges
2. `slugify()` - 4 edges
3. `Ledger` - 3 edges
4. `Dup` - 2 edges
5. `Dup` - 2 edges
6. `open_account()` - 2 edges
7. `clean()` - 2 edges
8. `long_alias()` - 2 edges
9. `unimported_class()` - 2 edges
10. `repeated()` - 2 edges

## Surprising Connections (you probably didn't know these)
- `clean()` --calls--> `slugify()`  [EXTRACTED]
  app/main.py → app/util.py
- `long_alias()` --calls--> `slugify()`  [EXTRACTED]
  app/main.py → app/util.py
- `repeated()` --calls--> `slugify()`  [EXTRACTED]
  app/main.py → app/util.py

## Import Cycles
- None detected.

## Communities (7 total, 4 thin omitted)

### Community 0 - "main.py"
Cohesion: 0.24
Nodes (4): clean(), long_alias(), repeated(), slugify()

## Knowledge Gaps
- **4 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Account` connect `Account` to `main.py`, `models.py`?**
  _High betweenness centrality (0.081) - this node is a cross-community bridge._
- **Why does `unimported_class()` connect `models.py` to `main.py`?**
  _High betweenness centrality (0.041) - this node is a cross-community bridge._