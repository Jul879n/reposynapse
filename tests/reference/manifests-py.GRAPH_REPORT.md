# Graph Report - manifests-py  (2026-10-07)

## Corpus Check
- 8 files · ~130 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 9 nodes · 8 edges · 3 communities (2 shown, 1 thin omitted)
- Extraction: 88% EXTRACTED · 12% INFERRED · 0% AMBIGUOUS · INFERRED: 1 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- main.py
- acme-agent

## God Nodes (most connected - your core abstractions)
1. `run()` - 2 edges
2. `slugify()` - 2 edges
3. `acme-utils` - 2 edges
4. `acme-core` - 2 edges
5. `acme-agent` - 2 edges

## Surprising Connections (you probably didn't know these)
- `run()` --calls--> `slugify()`  [INFERRED]
  app/main.py → libs/utils/acme_utils/helpers.py
- `acme-agent` --depends_on--> `acme-utils`  [EXTRACTED]
  tools/apm.yml → libs/utils/pyproject.toml
- `acme-core` --depends_on--> `acme-utils`  [EXTRACTED]
  pyproject.toml → libs/utils/pyproject.toml
- `acme-agent` --depends_on--> `acme-core`  [EXTRACTED]
  tools/apm.yml → pyproject.toml

## Import Cycles
- None detected.

## Communities (3 total, 1 thin omitted)

### Community 1 - "acme-agent"
Cohesion: 1.00
Nodes (3): acme-agent, acme-core, acme-utils

## Knowledge Gaps
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Not enough signal to generate questions. This usually means the corpus has no AMBIGUOUS edges, no bridge nodes, no INFERRED relationships, and all communities are tightly cohesive. Add more files or run with --mode deep to extract richer edges._