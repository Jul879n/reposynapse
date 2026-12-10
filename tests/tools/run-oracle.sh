#!/usr/bin/env bash
# Regenera tests/reference/<fixture>.graph.json y .GRAPH_REPORT.md con Graphify (oraculo).
# Uso: tests/tools/run-oracle.sh [fixture ...]   (por defecto: mini-ts mini-py mini-php manifests-py manifests-go manifests-java)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
GRAPHIFY="${GRAPHIFY:-$HOME/.local/bin/graphify}"
[ $# -gt 0 ] && NAMES=("$@") || NAMES=(mini-ts mini-py mini-php manifests-py manifests-go manifests-java)
# Sin red ni LLM: se vacian las claves de API por si acaso.
unset GEMINI_API_KEY GOOGLE_API_KEY MOONSHOT_API_KEY DEEPSEEK_API_KEY ANTHROPIC_API_KEY OPENAI_API_KEY
export GRAPHIFY_NO_TIPS=1
for n in "${NAMES[@]}"; do
  src="$ROOT/tests/fixtures/$n"; dst="/tmp/ref/$n"
  [ -d "$src" ] || { echo "no existe $src" >&2; exit 1; }
  rm -rf "$dst"; mkdir -p /tmp/ref; cp -R "$src" "$dst"
  nice "$GRAPHIFY" update "$dst"
  cp "$dst/graphify-out/graph.json" "$ROOT/tests/reference/$n.graph.json"
  cp "$dst/graphify-out/GRAPH_REPORT.md" "$ROOT/tests/reference/$n.GRAPH_REPORT.md"
  echo "$n: ok"
done
