# reposynapse

Índice de código sin IA ni red (tree-sitter wasm) con CLI y servidor MCP, para que un agente lea solo el código que necesita. Cero dependencias de npm: ~1,1 MB descargados.

## Instalación

Requiere Node >= 22.13 (`node:sqlite`).

    npm i -g reposynapse
    reposynapse setup      # Claude Code: servidor MCP, hooks y mod; --agent cursor|gemini|codex para otros
    reposynapse doctor     # revisa la instalación

`setup` termina mostrando el resultado de `doctor`. Búsqueda por significado (opcional): `reposynapse config tde <off|local|url>` la cambia sin repetir `setup`; `reposynapse setup --tde local` descarga un modelo local (~55 MB, por ahora solo macOS Intel; pesos CC BY-NC 4.0), `--tde <url>` usa un servidor propio (token en `REPOSYNAPSE_TDE_TOKEN`) y `--tde off` la desactiva.

`setup` respalda cada archivo que modifica en `~/.reposynapse/backup/` y `setup --undo` quita solo lo que agregó.

## Comandos

    reposynapse build [raíz]              # crea o refresca <raíz>/.reposynapse/index.db (solo reparsea lo que cambió)
    reposynapse search "cart checkout"    # los símbolos más probables; varias consultas con "a | b" (--budget N)
    reposynapse query "cart checkout"     # símbolos por archivo con líneas y relaciones (--budget N, 800 tokens por defecto)
    reposynapse outline src/cart.ts       # símbolos de un archivo con sus rangos, sin leerlo entero
    reposynapse symbol addItem --refs     # solo el código de ese símbolo; --refs: quién lo usa y qué usa (--file F)
    reposynapse symbol addItem Cart       # hasta 8 nombres (o addItem,Cart); con varias definiciones muestra la que no es de tests
    reposynapse outline cart.ts           # basta el nombre del archivo si es único en el proyecto
    reposynapse path main.ts BaseSvc      # camino más corto entre dos símbolos
    reposynapse explain Cart              # un nodo y sus conexiones
    reposynapse report [--write]          # resumen del proyecto; --write guarda el informe completo
    reposynapse html [--open]             # visor offline en <out>/graph.html
    reposynapse mcp                       # servidor MCP por stdio
    reposynapse map                       # carpetas y símbolos más conectados (también al abrir sesión)
    reposynapse impact addItem            # quién depende de un símbolo, de forma transitiva
    reposynapse tests addItem             # tests relacionados
    reposynapse history addItem           # commits que tocaron ese símbolo
    reposynapse stats                     # qué adjuntó el hook, cuánto se usó y cuántas veces se llamó search/symbol/outline
    reposynapse triage "¿cómo funciona el carrito?"  # ruta index|llm: ¿alcanza el índice o hace falta un LLM/web?
    reposynapse dupes [--threshold 0.9]   # pares casi duplicados entre commits recientes y símbolos (máx. 20)
    reposynapse risk [archivo...]         # riesgo de cambio low|medium|high (zonas sensibles, dependientes, tests); sin argumentos usa git diff HEAD; el hook note avisa si un archivo editado es high
    reposynapse errors app.log            # agrupa errores de un log o stack traces (- lee stdin) por causa; embeddings con tde, Jaccard sin él
    reposynapse commit-kind [--staged]    # tipo y alcance de commit convencional según los archivos cambiados (tde solo en casos dudosos)
    reposynapse remember "<resumen>"      # guarda un resumen corto (500 caracteres, claves ocultas) en .reposynapse/memory.db
    reposynapse recall "<pregunta>"       # los 3 resúmenes más cercanos; al abrir sesión se avisa cuántos hay
    reposynapse query "cart" --all        # busca también en los repos de .reposynapse/links.json ({"repos": ["../otro"]})

No hace falta `build` antes: sin `--out`, `search`, `symbol`, `query`, `path` y `explain` buscan el índice subiendo desde el directorio actual y lo crean o actualizan si falta o está atrasado (el aviso va a stderr). `--json` da salida estable para scripts. `reposynapse --help` muestra lo esencial y `reposynapse help --all` todas las opciones y códigos de salida.

## Servidor MCP

Una sola herramienta, `search`, para que su esquema pese poco en cada turno: `q` acepta palabras clave en inglés (varias consultas separadas por `|`; devuelve el código de las mejores coincidencias), nombres de símbolos (`a,b`: su código y dónde se usan) o la ruta de un archivo (su estructura). `outline`, `symbol`, `path` y el resto siguen en la CLI. Antes de responder reindexa si algún archivo cambió (revisa como mucho cada 20 s), en un proceso aparte para no retener memoria. Nunca indexa `$HOME` ni `/`; `REPOSYNAPSE_ROOT` fija la raíz.

## Hook de contexto (responder en un turno)

`reposynapse context "<pregunta>"` entrega el código relevante a una pregunta. Como hook `UserPromptSubmit` de Claude Code lo adjunta solo, en proyectos que ya tienen índice. En `~/.claude/settings.json`:

```json
{ "hooks": { "UserPromptSubmit": [ { "hooks": [ { "type": "command", "command": "reposynapse context --hook", "timeout": 5 } ] } ] } }
```

Medido contra Claude Code solo con sus herramientas (Sonnet, 12 preguntas × 2): −50 % tokens, −34 % tiempo, −40 % costo. La ventaja varía: en preguntas que no se usaron para ajustar el buscador va de −39 % a −6 % en tokens, y algunas respuestas traen menos detalle.

Con `--named-only` el hook solo adjunta cuando la pregunta nombra un archivo (basta su nombre si es único) o un símbolo; las preguntas por concepto quedan para `search`.

Seguridad y ahorro:

- Lo que parece una clave escrita en el código se oculta antes de entregarlo.
- El mod `read-guard` trata como código TS/JS, Python, PHP, Go, Rust, Swift, Java y C#.
- `REPOSYNAPSE_HOOK_DIRS="$HOME/dev:$HOME/Documents"` limita el hook a proyectos dentro de esas carpetas.
- No repite código ya adjuntado en la conversación. Registra el mismo comando también como hook `PreCompact`, para que lo vuelva a enviar tras compactar.
- Las herramientas MCP solo leen archivos del proyecto donde se abrió la sesión.

## Búsqueda por significado (opcional)

Con un servidor [tde](https://github.com/Jul879n/typed-decision-engine) la búsqueda combina palabras y significado, así una pregunta en español encuentra nombres en inglés que no comparten letras. Está **apagada salvo que la configures**: `reposynapse config tde local` usa un tde instalado en `~/.tde/models/` y no envía nada fuera del equipo; `reposynapse config tde <url>` usa ese servidor (token en `REPOSYNAPSE_TDE_TOKEN`); `REPOSYNAPSE_TDE` manda sobre lo configurado. Apagada, o si no responde, la búsqueda es solo por palabras. **Con una URL, el nombre, la firma y el comentario de cada símbolo, y las preguntas, se envían a ese servidor** (con las claves ocultas); `REPOSYNAPSE_TDE=off` lo desactiva. `triage`, `dupes`, `remember` y `recall` usan el mismo servidor (texto con las claves ocultas, lotes de hasta 64); sin él comparan por palabras.

**Aprende de tu uso**: cuando el agente abre un archivo poco después de una pregunta, reposynapse asocia esa pregunta con el archivo (en `.reposynapse/learned.json`, solo en esta máquina) y la próxima vez parecida lo sube en el ranking. No modifica el modelo.

`reposynapse config rerank haiku` agrega una segunda opinión (Claude Haiku vía `claude -p`) solo cuando la búsqueda duda. Cuesta tokens y unos segundos; viene apagado.

Cifras de recuperación y lo que falta por medir: `bench/README.md`.

## Qué se indexa

TS/JS, Python y PHP con símbolos y relaciones; Go, Rust, Swift, Java, C# y Markdown solo con símbolos (sin grafo de llamadas).

Se respetan `.gitignore`, `.graphifyignore` y `.reposynapseignore`. Por defecto se excluye el código de terceros (`vendor/*/`, `bower_components/`, `wp-admin/`, `wp-includes/`, `wp-content/plugins/*/`, temas `twenty*`, `*.min.js`, `*.bundle.js`) y los archivos de más de 1 MB. Para reactivar algo propio, una negación en `.reposynapseignore`:

    !wp-content/plugins/mi-plugin/

`--include-vendor` incluye todo.

## Resultados

Tokens (≈ bytes/4) para leer una función, y para encontrarla y leerla, frente a `rg` + lectura del archivo completo (`tests/tools/token-bench.mjs`):

| Proyecto | Reducción |
|----------|-----------|
| Este repo (`src/`) | 88 % |
| Tema WordPress con plugins de terceros | 91 % |

Frente a la versión anterior (reposynapse-graph 0.1), en un WordPress cuyo código era 98 % de terceros:

| | Antes | Ahora |
|---|---|---|
| `query`: tiempo | 5 274 ms | 349 ms |
| `query`: memoria máxima | 826 MB | 40 MB |
| `query`: salida | 6 238 bytes | 1 311 bytes |
| `report`: salida | 472 kB | 2,4 kB |
| Disco por proyecto | ~290 MB | 2 MB |

Servidor MCP en reposo: ~35 MB de RAM.

## Visor HTML (`html`)

`html` lee `<out>/index.db` (sale con código 4 si no existe, como `query`) y escribe `<out>/graph.html` (por defecto `.reposynapse/graph.html`): una sola página autocontenida y offline (grafo embebido, sin librerías, sin red ni URLs externas), dibujada en `<canvas>` con layout de fuerzas propio; se abre con doble clic. No forma parte de `build`. `--open` la abre con el navegador del sistema (`open` en macOS) y `--json` imprime `{ok, htmlPath, nodes, edges, communities, partial, bytes, totalNodes, totalEdges}` (`nodes`/`edges` son los embebidos).

- Barra superior: buscador de símbolo, filtros por relación y por confianza (EXTRACTED/INFERRED), reiniciar vista, pantalla completa y tema (automático/claro/oscuro). Lienzo con color = comunidad y tamaño = grado, panel lateral con el nodo seleccionado (archivo:línea, comunidad y vecinos clicables) y leyenda de comunidades.
- Con más de ~1500 nodos la vista inicial son burbujas de comunidades (tamaño = nodos, grosor de arista = enlaces entre comunidades); un clic despliega los nodos de la comunidad y sus vecinos, y la búsqueda cubre todo lo embebido.
- Tope: si el grafo tiene más de `--max-nodes` nodos (8000 por defecto) o más de 5x esa cantidad de aristas, se embebe solo el resumen de todas las comunidades más los 60 nodos de mayor grado por comunidad (de las mayores a las menores, hasta el tope) y sus aristas, con el aviso visible «vista parcial: N de M nodos». El HTML nunca supera ~15 MB (si lo hiciera se reduce el tope).
- Accesibilidad (WCAG 2.2 AA): respeta `prefers-color-scheme` y `prefers-reduced-motion` (sin animación: layout estático), foco visible, todo operable con teclado (`/` buscar, `+`/`-` zoom, flechas mover, `[`/`]` nodo anterior/siguiente, `Enter` seleccionar, `R` reiniciar, `F` pantalla completa, `T` tema, `Esc` volver), botones de al menos 44 px, panel y resultados como texto real.
- Seguridad: las etiquetas vienen de código arbitrario; el JSON embebido escapa `<`, `>`, `&`, U+2028, U+2029 y `://`, y la página inserta datos solo con `textContent`.

## Cobertura

- Código: TypeScript, JavaScript (JSX/MJS/CJS), TSX, Python y PHP: archivos, clases, funciones, métodos, imports, herencia, llamadas, comentarios de justificación y comunidades.
- Configuración JSON como Graphify: `tsconfig.json`, `package.json`, `composer.json`, configs MCP, etc. (`src/json-config.js`).
- Manifiestos de paquetes: `pyproject.toml` (PEP 621 y Poetry), `go.mod`, `pom.xml` y `apm.yml`/`apm.yaml`: un nodo `pkg_<nombre>` por paquete y aristas `depends_on` hacia los paquetes presentes en el corpus (`src/manifest.js`). Graphify no indexa `requirements.txt`.

## Salida y caché

Tras un `build`, si el directorio de salida queda dentro de un repositorio git, se agrega al `.gitignore` (`--no-gitignore` lo desactiva).

`<raíz>/.reposynapse/` contiene `index.db` (SQLite) y `cache/` (extracción por archivo, gzip). Agregar, borrar o cambiar archivos solo reparsea los afectados.

## Compatibilidad con Graphify

`build --graph-json` escribe además `graph.json` (formato `node_link_data` de Graphify 0.9.29, determinístico byte a byte) y `GRAPH_REPORT.md`. Para medir paridad contra Graphify se construye con `--include-vendor --graph-json`:

    reposynapse build <corpus> --out <salida> --force --include-vendor --graph-json
    node tests/tools/compare-graphs.mjs tests/reference/manifests-py.graph.json <salida>/graph.json

## Límites conocidos

- Cubre TS/JS, Python y PHP; no documentos ni otros lenguajes (Go, Java, etc. solo aportan su manifiesto).
- `weight` se serializa como `1` en vez de `1.0` en `graph.json`.

## Desarrollo

    npm test

Licencia MIT; ver `NOTICE` para el código portado de Graphify (Apache-2.0) y las librerías incluidas.
