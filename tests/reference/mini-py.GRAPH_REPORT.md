# Graph Report - mini-py  (2026-10-07)

## Corpus Check
- 14 files · ~246 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 44 nodes · 87 edges · 10 communities (5 shown, 5 thin omitted)
- Extraction: 89% EXTRACTED · 11% INFERRED · 0% AMBIGUOUS · INFERRED: 10 edges (avg confidence: 0.53)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- checkout.py
- cart.py
- pricing.py
- text.py
- Product
- product.py
- Model
- Cart

## God Nodes (most connected - your core abstractions)
1. `Model` - 9 edges
2. `Product` - 8 edges
3. `User` - 8 edges
4. `Admin` - 8 edges
5. `Cart` - 8 edges
6. `AdminCheckout` - 8 edges
7. `Checkout` - 7 edges
8. `apply()` - 4 edges
9. `base_price()` - 4 edges
10. `on()` - 4 edges

## Surprising Connections (you probably didn't know these)
- `build()` --calls--> `AdminCheckout`  [EXTRACTED]
  scripts/seed.py → shop/services/checkout.py
- `banner()` --calls--> `title()`  [EXTRACTED]
  scripts/helpers.py → shop/utils/text.py
- `build()` --calls--> `Product`  [EXTRACTED]
  scripts/seed.py → shop/models/product.py
- `Product` --uses--> `Model`  [INFERRED]
  shop/models/product.py → shop/models/base.py
- `Admin` --uses--> `Model`  [INFERRED]
  shop/models/user.py → shop/models/base.py

## Import Cycles
- None detected.

## Communities (10 total, 5 thin omitted)

### Community 0 - "checkout.py"
Cohesion: 0.42
Nodes (4): Admin, User, AdminCheckout, Checkout

### Community 1 - "cart.py"
Cohesion: 0.48
Nodes (3): log_event(), emit(), on()

### Community 2 - "pricing.py"
Cohesion: 0.70
Nodes (3): apply(), base_price(), total()

## Knowledge Gaps
- **5 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Model` connect `Model` to `checkout.py`, `Product`, `product.py`?**
  _High betweenness centrality (0.200) - this node is a cross-community bridge._
- **Why does `Cart` connect `Cart` to `checkout.py`, `cart.py`?**
  _High betweenness centrality (0.135) - this node is a cross-community bridge._
- **Why does `Product` connect `Product` to `cart.py`, `product.py`, `Model`, `Cart`?**
  _High betweenness centrality (0.132) - this node is a cross-community bridge._
- **Are the 3 inferred relationships involving `Model` (e.g. with `Product` and `Admin`) actually correct?**
  _`Model` has 3 INFERRED edges - model-reasoned connections that need verification._
- **Are the 3 inferred relationships involving `User` (e.g. with `Model` and `AdminCheckout`) actually correct?**
  _`User` has 3 INFERRED edges - model-reasoned connections that need verification._
- **Are the 3 inferred relationships involving `Admin` (e.g. with `Model` and `AdminCheckout`) actually correct?**
  _`Admin` has 3 INFERRED edges - model-reasoned connections that need verification._
- **Are the 2 inferred relationships involving `Cart` (e.g. with `AdminCheckout` and `Checkout`) actually correct?**
  _`Cart` has 2 INFERRED edges - model-reasoned connections that need verification._