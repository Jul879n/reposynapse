# Banco de medicion contra Graphify 0.9.29

- `tests/fixtures/*` (`mini-*`, `*-members`, `json-config`, `manifests-{py,go,java}`): proyectos pequenos con casos borde (ver cada arbol).
- `tests/reference/`: salida del oraculo (`*.graph.json`, `*.GRAPH_REPORT.md`) y `PROVENANCE.md` (comandos y versiones).
- `tools/run-oracle.sh [fixture...]`: regenera las referencias de los fixtures (copia a `/tmp/ref/<n>`, `nice graphify update`, sin red ni LLM). Una a la vez.
- `tools/compare-graphs.mjs <ref.json> <nuestro.json> [--json] [--profile fixture|real] [--exclude-ext json,md]`

Sale con codigo 0 si cumple todos los umbrales del perfil, 1 si no, 2 por uso incorrecto.

## Metricas
- **Nodos**: precision y recall por id, en total y por tipo derivado (`file`, `class`, `function`, `method`, `other`; Graphify no emite `type`: se deduce de `method`/`contains` entrantes, etiqueta `x()` y nombre de archivo; si el nodo trae `type`, se usa).
- **Aristas**: clave = par no ordenado de ids + `relation` (la confianza y la direccion no entran en la clave). Precision/recall total y por relacion.
- **Grupos de aceptacion**: `containsMethod` (contains, method), `imports` (imports, imports_from, re_exports), `inherits` (inherits, implements, extends, mixes_in), `callsExtracted` (calls EXTRACTED), `callsInferred` (calls e indirect_call INFERRED). Un grupo pasa si precision Y recall superan el umbral. Un grupo vacio en ambos lados cuenta como 100 %.
- **Confianza** y **direccion**: porcentaje de aristas coincidentes con igual `confidence` e igual `_src/_tgt` (si falta, `source/target`).
- **NMI**: informacion mutua normalizada (media aritmetica) entre `community` de ref y nuestro, sobre los nodos comunes.
- **God nodes**: solapamiento del top 10 por grado (grafo simple por pares unicos; excluye nodos archivo, stubs `.m()` y claves de archivos `.json`).
- Falsos positivos/negativos: primeros 20 por tipo (nodos y cada relacion), mas las diferencias de confianza y direccion.

## Umbrales de aceptacion

| Metrica | fixture | real |
|---|---|---|
| Nodos | >= 99 % | >= 95 % |
| contains/method | >= 99 % | >= 97 % |
| imports | >= 97 % | >= 93 % |
| inherits | >= 97 % | >= 93 % |
| calls EXTRACTED | >= 95 % | >= 88 % |
| calls INFERRED | >= 85 % | >= 80 % |
| Confianza | >= 95 % | >= 95 % |
| Direccion | 100 % | 100 % |
| NMI | >= 0.80 | >= 0.80 |
| Top 10 god nodes | >= 8/10 | >= 8/10 |

## Uso
    node tests/tools/compare-graphs.mjs tests/reference/mini-ts.graph.json out/mini-ts.json
    node tests/tools/compare-graphs.mjs <ref.json> out/repo.json --profile real --json

Autoprueba: cada referencia contra si misma da 100 % (ACEPTADO); contra una copia con 1 de cada 5 aristas borrada, el recall baja a ~80 % y el resultado es NO ACEPTADO (el NMI sigue en 1.0 porque las comunidades son atributos de nodo).
