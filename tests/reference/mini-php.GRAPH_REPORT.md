# Graph Report - mini-php  (2026-10-07)

## Corpus Check
- 12 files · ~258 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 38 nodes · 45 edges · 10 communities (4 shown, 6 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 1 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Order
- Controller.php
- OrderService
- autoload
- Model
- helper_fmt
- Customer
- Mailer.php

## God Nodes (most connected - your core abstractions)
1. `Customer` - 9 edges
2. `Order` - 8 edges
3. `OrderService` - 6 edges
4. `Model` - 5 edges
5. `helper_fmt()` - 3 edges
6. `ReportService` - 3 edges
7. `autoload` - 2 edges
8. `psr-4` - 2 edges
9. `helper_log()` - 2 edges
10. `Controller` - 2 edges

## Surprising Connections (you probably didn't know these)
- `Customer` --inherits--> `Model`  [EXTRACTED]
  src/Models/Customer.php → src/Models/Model.php
- `Order` --inherits--> `Model`  [EXTRACTED]
  src/Models/Order.php → src/Models/Model.php
- `ReportService` --inherits--> `OrderService`  [EXTRACTED]
  src/Services/ReportService.php → src/Services/OrderService.php

## Import Cycles
- None detected.

## Communities (10 total, 6 thin omitted)

### Community 0 - "Order"
Cohesion: 0.32
Nodes (3): Auditable, Order, ReportService

### Community 3 - "autoload"
Cohesion: 0.50
Nodes (3): autoload, psr-4, App\\

## Knowledge Gaps
- **1 isolated node(s):** `App\\`
  These have ≤1 connection - possible missing edges or undocumented components.
- **6 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Order` connect `Order` to `OrderService`, `Model`?**
  _High betweenness centrality (0.266) - this node is a cross-community bridge._
- **Why does `Customer` connect `Customer` to `Controller.php`, `OrderService`, `Model`, `Mailer.php`?**
  _High betweenness centrality (0.234) - this node is a cross-community bridge._
- **Why does `OrderService` connect `OrderService` to `Order`, `Controller.php`?**
  _High betweenness centrality (0.172) - this node is a cross-community bridge._
- **What connects `App\\` to the rest of the system?**
  _1 weakly-connected nodes found - possible documentation gaps or missing edges._