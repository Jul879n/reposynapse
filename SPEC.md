# reposynapse: contrato entre módulos

Paquete ESM (`"type":"module"`), Node ≥22.13, **cero dependencias de npm** (sin `node_modules`). Vendorizado en `vendor/`: `web-tree-sitter` 0.25.10 (`vendor/web-tree-sitter/tree-sitter.js`, ESM, exporta `Parser`, `Language`, `Node`, más `tree-sitter.wasm.br`; `Parser.init({wasmBinary})`) e `ignore` 7.0.12 (`vendor/ignore/index.cjs`); licencias MIT en cada carpeta y en `NOTICE`. Gramáticas wasm en `grammars/tree-sitter-{javascript,typescript,tsx,python,php}.wasm.br` (Brotli calidad 11, `zlib.brotliDecompressSync`). Nada de IA ni red. Ultraliviano: no agregar dependencias. `package.json#files`: `src`, `vendor`, `grammars`, `bin`, `NOTICE`, `LICENSE`, `README.md`.

Objetivo: reproducir el grafo de código de Graphify 0.9.29 (referencia, solo lectura) en `site-packages/graphify/` (extract.py, extractors/engine.py, extractors/resolution.py, build.py, cluster.py, analyze.py, export.py, cache.py, detect.py, ids.py, report.py). Lenguajes: JS/JSX/MJS/CJS (`javascript`), TS (`typescript`), TSX (`tsx`), Python (`python`), PHP (`php`). Además, como Graphify: JSON de configuración (`json-config.js`) y manifiestos de paquetes `pyproject.toml`, `go.mod`, `pom.xml`, `apm.yml` (`manifest.js`; Graphify no indexa `requirements.txt`, `composer.json` ni `package.json` como manifiestos). No cubre docs/PDF/imágenes ni otros lenguajes. Verificar siempre contra el código de Graphify; no asumir.

Licencia: lógica portada de Graphify (Apache-2.0): conservar el aviso en `NOTICE`.

## Formas de datos
- Nodo: `{id, label, file_type:'code', source_file(rel posix), source_location:'L<n>', type?}`
- Arista: `{source, target, relation, confidence:'EXTRACTED'|'INFERRED', confidence_score:number, source_file, source_location, weight:1.0}`. Relaciones: `contains`, `method`, `imports`, `imports_from`, `re_exports`, `calls`, `inherits`, `implements`, `mixes_in`, `indirect_call`, `references` (la última fase 3b).
- `Extraction`: `{file:rel, lang, nodes:[Nodo], edges:[Arista], rawCalls:[RawCall], meta:{}}`
- `RawCall`: `{callerId, callee:string, receiver?:string, isMember:boolean, line:number, kind:'call'|'indirect'}` (lo que Graphify deja en `raw_calls`, ver `engine.py:4204-4236` y `extract.py:5203-5471`).

## Módulos (todos en `src/`, un dueño por archivo; nadie edita archivos ajenos)

| Archivo | Exporta | Dueño |
|---|---|---|
| `ids.js` | `normalizeId(s)`, `makeId(...parts)`, `fileNodeId(rel)` (port de `ids.py` y `extract.py:177-184`) | A2 |
| `detect.js` | `collectFiles(root, {extraIgnore?, extraLang?}) → [{rel, abs, lang}]` (`extraLang`: ext → lang opt-in, p. ej. `.json`, `.toml`, `.xml`, `.yml`, `.yaml`, `.mod`) (`.gitignore` anidados, `.git/info/exclude`, `.reposynapseignore`, `_SKIP_DIRS`/`_SKIP_FILES` de `detect.py`) | A2 |
| `resolve-imports.js` | `createImportResolver(root, files) → resolveImport({fromRel, raw, lang}) → {targetRel:string\|null, external:boolean}` (tsconfig/jsconfig paths/baseUrl/extends, workspaces, extensiones, `index.*`; Python relativo/absoluto; PHP `use`/`require`) | A2 |
| `resolve-calls.js` | `resolveCalls(extractions, {importEdgesByFile}) → [Arista]` (port de `extract.py:5203-5471`: EXTRACTED con evidencia de import, INFERRED 0.8 sin ella, descarta en JS/TS sin import, omite miembros/builtins/cruces de lenguaje) | A2 |
| `parser.js` | `initParser(langs = todas)` (importa el runtime y carga solo esas gramáticas; `tsx` arrastra `typescript`), `getParser(lang)`, `parse(src, lang) → Tree` (cachea `Language`; importar el módulo no carga wasm) | A1 |
| `out-dir.js` | `DEFAULT_OUT_DIR` (módulo mínimo para que el CLI no cargue la caché) | integración |
| `lang/*.js` | un `LanguageConfig` por lenguaje (port de `extract.py:721-1011`) | A1 |
| `extract.js` | `extractFile({rel, src, lang, resolveImport}) → Extraction` (port de `_extract_generic`, `engine.py:2180-4610`: nodos archivo/clase/función/método, `contains`, `method`, `imports`, `imports_from`, `re_exports`, `inherits`, `implements`, `calls` intra-archivo, `rawCalls`) | A1 |
| `build.js` | `buildGraph(extractions, callEdges) → Graph` (grafo simple no dirigido, `_src/_tgt`, descartes de `build.py:840-968`) | A3 |
| `cluster.js` | `cluster(graph) → {communities: Map<id, nodeId[]>, labels}` (Louvain determinista seed 42 + post-proceso de `cluster.py`) | A3 |
| `analyze.js` | `godNodes(graph, n)`, `importCycles(graph)` (`analyze.py`) | A3 |
| `export.js` | `toJson(graph, communities, outPath, {force})` (formato `node_link_data` de `export.py`, escritura atómica, guarda contra grafos más chicos) | A3 |
| `report.js` | `generateReport(graph, communities, ...) → string` (`report.py`) | A3 |
| `cache.js` | `loadCached(root, rel, content)`, `saveCached(...)`, `pruneStale(root, {version, outDir})` (sha256 de contenido + ruta en minúsculas, versión del extractor en la ruta; entradas `<hash>.json.gz` en gzip nivel 6, `CACHE_VERSION = 'v3'`; cada entrada guarda las consultas de imports y se invalida si resuelven distinto; `<out>/cache/ast/<versión>/` más `<out>/cache/stat-index.json`; bajo el directorio de salida, nunca en la raíz del proyecto salvo que `--out` apunte allí) | A3 |
| `query.js` | `query(graph, q, {dfs, budget})`, `findPath(graph, a, b)`, `explain(graph, x)` (formato de `graphify/references/query.md`) | A3 |
| `rng.js` | `PyRandom` (MT19937 bit a bit con `random.Random` de CPython 3.11), `setPyHashSeed`, `PySet` (orden de iteración de `set` de Python) para reproducir networkx/Louvain | A3 |
| `corpus.js` | `applyCorpusPasses(extractions, facts, {root, files}) → {nodes, edges}` (pasadas de corpus de `extract.py`: imports de paquetes Python, ids colisionantes, referencias PHP, stubs únicos, imports entre archivos) y `resolveTypescriptMemberCalls` | integración |
| `rationale.js` | `pythonRationale`, `jsRationale`, `shortenRationaleLabel` (nodos y aristas `rationale_for` desde docstrings/comentarios) | integración |
| `python-members.js` | `resolvePythonMemberCalls(extractions, corpus, callEdges)` (`Clase.metodo()`, `modulo.func()`) | integración |
| `json-config.js` | `extractJsonConfig({rel, src})`, `isSensitiveJson(rel)` (port de `json_config.py` y `mcp_ingest.py`: tsconfig/package/composer/MCP) | integración |
| `manifest.js` | `extractManifest({rel, src})`, `isPackageManifestPath(rel)`, `MANIFEST_EXTRA_LANG` (port de `manifest_ingest.py`: nodo `pkg_<nombre>` con `type:'package'`, `ecosystem`, `version?` y aristas `depends_on` EXTRACTED 1.0; lectores TOML y XML mínimos propios; `apm.yml` con el parser de líneas) | integración |
| `extract-pool.js` | `workerCount(pending, requested)`, `extractParallel(jobs, n, ctx)` (workers para extraer en paralelo; 2 por defecto, `--workers`/`REPOSYNAPSE_WORKERS` fuerzan la cantidad, tope 4; cada worker carga solo las gramáticas de `ctx.langs`; `maxYoungGenerationSizeMb: 4`) | integración |
| `pipeline.js` | `build(root, opts) → {graphPath, reportPath, nodes, edges, communities, parsed, cached, ms}` une todo: recorre con `extraLang` (`.json` + manifiestos), extrae con caché y workers, agrega JSON y manifiestos (sin caché), corre las pasadas de corpus, resuelve llamadas, construye, agrupa y exporta | integración |
| `index-db.js` | `writeIndex(G, communities, labels, file, meta)`, `openIndex(outDir) → DbGraph` (subconjunto de `Graph` más `candidates`, `docFreq`, `hubThreshold`, `toNodeLink`; SQLite + FTS5 trigram), `filesSig(files)` | 2.0 |
| `format.js` | texto compacto: `formatQuery`, `formatExplain`, `formatConnections`, `formatPath`; presupuesto en tokens ≈ bytes/4 (800 por defecto) | 2.0 |
| `outline.js` | `outline(abs, {depth}) → {file, lines, total, symbols, text}` (parsea solo ese archivo) | 2.0 |
| `symbol.js` | `symbol(db, root, name, {file, refs})`: código del símbolo; recalcula el rango si el archivo cambió desde el build | 2.0 |
| `root.js` | `findProjectRoot(start)`: índice o marcador más cercano; nunca `$HOME` ni `/`; `REPOSYNAPSE_ROOT` lo fija | 2.0 |
| `mcp.js` | `serve()`: JSON-RPC por stdio con `search`, `outline`, `symbol`, `path`; reindexa en un proceso aparte | 2.0 |
| `gitignore.js` | `ensureIgnored(root, outDir) → 'added'\|'already'\|'no-repo'\|'skipped'` (tras un build exitoso con `outDir` dentro de `root` y dentro de un repo git: agrega `<rel>/` al final de `<root>/.gitignore` si `git check-ignore -q` (respaldo: línea exacta) dice que no está ignorado; conserva byte a byte lo existente, respeta CRLF; nunca `git add`; `--no-gitignore` lo omite y `--json` lleva `gitignore`) | A3 |
| `html.js` + `html-data.js` | `buildHtml(graphData, {maxNodes=8000}) → {html, bytes, partial, nodes, edges, communities, totalNodes, totalEdges}` (pura; plantilla HTML/CSS/JS inline, canvas, sin red), `buildPayload(graphData, {maxNodes, maxEdges, topPerCommunity=60})` (datos compactos; parcial si > maxNodes nodos o > 5·maxNodes aristas: K nodos de mayor grado por comunidad y aristas entre ellos), `safeJson(v)` (escapa `<>&` U+2028 U+2029 y `://` para ir dentro de `<script>`); vista de burbujas de comunidades sobre ~1500 nodos; tope ~15 MB | integración |
| `cli.js` + `bin/reposynapse.js` | `build [root] [--out] [--force] [--check] [--max-files N] [--workers N] [--json]` (importa cada comando de forma diferida: solo `build` toca parser/extractores; baja su prioridad con `os.setPriority(10)`; `--max-files`: tras `collectFiles`, si hay más de N archivos de código sale con código 7 y `{ok:false,error:{code:7,message},files}`, sin parsear; códigos: 0 ok, 1 sin resultado, 2 uso, 3 lock, 4 sin index.db, 5 no escribió, 6 interno, 7 proyecto grande), `query "<q>" [--dfs] [--budget N] [--json]`, `path A B [--json]`, `explain X [--json]`, `report`, `html [--out] [--max-nodes N] [--open] [--json]` (escribe `<out>/graph.html` leyendo `<out>/index.db`; código 4 si falta; `--json` → `{ok,htmlPath,nodes,edges,communities,partial,bytes,totalNodes,totalEdges}`); salidas `--json` estables; salida por defecto `<root>/.reposynapse` (`--out`); lockfile `<out>/.build.lock`; `detect.js` ignora `.reposynapse` y `.reposynapse-graph` | A3 |

Convenciones: rutas `rel` siempre posix y relativas a la raíz; todo determinista (ordenar antes de iterar; sin `Math.random`/fechas dentro de nodos y aristas); tests en `tests/<modulo>.test.js` con `node --test`.
