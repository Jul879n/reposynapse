# Procedencia de las referencias (oraculo Graphify)

- Herramienta: Graphify 0.9.29 (`graphify --version`), instalada con uv: `~/.local/bin/graphify` (Python 3.11).
- Modo: `graphify update <ruta>` (`cli.py:1870` -> `watch._rebuild_code`): extraccion AST con tree-sitter local, sin LLM ni red. Se ejecuta con las claves de API vaciadas y `GRAPHIFY_NO_TIPS=1`. Escribe solo en `<ruta>/graphify-out/` (dentro de la copia en `/tmp/ref`).
- Fecha de generacion: 2026-10-07.
- Archivos por referencia: `<nombre>.graph.json` y `<nombre>.GRAPH_REPORT.md` (el `graph.html` y la cache no se guardan).
- Formato: `node_link_data` (`nodes`, `links`, no dirigido). Los nodos no traen `type`; la direccion de cada arista esta en `source`/`target` (export.py restaura `_src/_tgt` en esos campos). Graphify tambien indexa `tsconfig*.json` como codigo (nodos `compilerOptions`, `paths`, `ref_*`); `src/json-config.js` lo cubre (port de `json_config.py` y `mcp_ingest.py`), asi que el comparador ya no necesita `--exclude-ext json`.

## Fixtures (`tests/fixtures/<nombre>`)

Comando: `tests/tools/run-oracle.sh` (equivale a, por fixture):

    rm -rf /tmp/ref/<n>; cp -R tests/fixtures/<n> /tmp/ref/<n>
    nice graphify update /tmp/ref/<n>
    cp /tmp/ref/<n>/graphify-out/graph.json tests/reference/<n>.graph.json
    cp /tmp/ref/<n>/graphify-out/GRAPH_REPORT.md tests/reference/<n>.GRAPH_REPORT.md

| Referencia | Nodos | Aristas | Comunidades |
|---|---|---|---|
| mini-ts | 54 | 94 | 8 |
| mini-py | 44 | 87 | 10 |
| mini-php | 38 | 45 | 10 |
| py-members | 29 | 31 | 7 |
| ts-members | 22 | 30 | 5 |
| php-members | 18 | 22 | 4 |
| json-config | 65 | 55 | 12 |
| manifests-py | 9 | 8 | 3 |
| manifests-go | 2 | 1 | 1 |
| manifests-java | 3 | 1 | 2 |

Fixtures nuevos (mismo comando: `tests/tools/run-oracle.sh py-members ts-members php-members json-config`):

- `py-members`: `_resolve_python_member_calls` (`Clase.metodo()`, `modulo.func()` con y sin alias, clase ambigua, miembro inexistente).
- `ts-members`: `_resolve_typescript_member_calls` (receptor tipado por campo, parametro, `new`, clase estatica, clase ambigua).
- `php-members`: `_resolve_php_type_references` y desambiguacion de clases homonimas por `use`.
- `json-config`: `json_config.py` (tsconfig/package/jsonc, JSON de datos omitido, `extends` en arreglo, `$ref`, limite de profundidad, claves vacias) y `mcp_ingest.py` (`mcp.json`, `.mcp.json`); archivos sensibles (`secrets/`, `*token.json`) fuera.

Fixtures de manifiestos (`manifest_ingest.py`, solo `pyproject.toml`, `go.mod`, `pom.xml`, `apm.yml`; Graphify no indexa `requirements.txt`, `composer.json` ni `package.json` como manifiestos): `tests/tools/run-oracle.sh manifests-py manifests-go manifests-java`. El oraculo corre sin PyYAML, por lo que `apm.yml` usa el parser de lineas de respaldo. Comparacion: `node bin/reposynapse.js build /tmp/ref/<n> --out /tmp/ours/<n> --force --json` y `node tests/tools/compare-graphs.mjs tests/reference/<n>.graph.json /tmp/ours/<n>/graph.json`.

- `manifests-py`: pyproject PEP 621 (dependencias multilinea, extras, marcadores, duplicados, autorreferencia) y Poetry (tablas inline, claves punteadas, `python` excluido), `apm.yml`, un pyproject malformado y otro sin nombre (sin nodos), mas codigo Python.
- `manifests-go`: `go.mod` raiz y `lib/go.mod` (require simple y en bloque, `// indirect`), `go.sum` ignorado.
- `manifests-java`: `pom.xml` con namespace, `dependencyManagement`, dependencia sin `groupId`, modulo sin `groupId` propio.

Graphify respeta `.gitignore` aun sin `.git` (`mini-ts/ignored/` y `src/nested/gen/` quedan fuera del grafo).
