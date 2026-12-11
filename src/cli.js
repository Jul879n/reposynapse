// CLI: build | query | outline | symbol | path | explain | report | html. Salidas --json estables, códigos de salida estables.
//
// Códigos de salida: 0 ok · 1 sin resultado / --check desactualizado · 2 uso incorrecto ·
// 3 build en curso (lockfile) · 4 index.db ausente o ilegible · 5 build no escribió (guarda contra grafo más chico) ·
// 6 error interno · 7 proyecto grande (más archivos de código que --max-files; no se parseó nada).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_OUT_DIR } from './out-dir.js';

// Cada comando importa solo lo que usa (en particular, solo `build` toca parser, wasm y extractores).

export const EXIT = { OK: 0, NOT_FOUND: 1, USAGE: 2, LOCKED: 3, NO_GRAPH: 4, REFUSED: 5, INTERNAL: 6, TOO_BIG: 7 };

const USAGE = `uso: reposynapse <comando> [opciones]
  build [root] [--out DIR] [--force] [--check] [--max-files N] [--workers N] [--no-gitignore] [--include-vendor] [--graph-json] [--json]
  query "<pregunta>" [--dfs] [--budget N] [--depth N] [--out DIR] [--json]
  outline <archivo> [--depth N] [--json]
  symbol <nombre> [--file F] [--refs] [--out DIR] [--json]
  path <A> <B> [--out DIR] [--json]
  explain <X> [--out DIR] [--json]
  report [--out DIR] [--write] [--json]
  html [--out DIR] [--max-nodes N] [--open] [--json]
  context "<pregunta>" [--hook]   código relevante para una pregunta; --hook lo usa como hook UserPromptSubmit de Claude Code
  map                           carpetas y símbolos más conectados (resumen corto)
  impact <símbolo>              quién depende de un símbolo, de forma transitiva
  tests <símbolo>               tests relacionados con un símbolo
  history <símbolo>             commits que tocaron un símbolo
  note --hook                   hook PostToolUse: actualiza el índice tras editar y anota qué se abrió
  stats                         qué se adjuntó y cuánto se usó después
  triage "<pregunta>"           ¿alcanza el índice o hace falta un LLM/web/herramientas? (ruta index|llm)
  dupes [--threshold 0.9]       pares casi duplicados entre commits recientes y símbolos (máx. 20)
  risk [archivo...]             riesgo de cambio (low|medium|high) por archivo; sin argumentos usa git diff HEAD
  errors <log|->                agrupa errores de un log o stack traces (- lee stdin) por causa, con el símbolo del frame principal
  commit-kind [--staged]        sugiere tipo y alcance de commit convencional según los archivos cambiados (heurística; tde si dudoso)
  remember "<resumen>"          guarda un resumen corto de la sesión (máx. 500 caracteres, claves ocultas)
  recall "<pregunta>"           los 3 resúmenes guardados más cercanos a la pregunta
  query "<pregunta>" --all      busca también en los repos de .reposynapse/links.json
  setup [--agent claude|cursor|gemini|codex] [--undo]   instala (o quita) reposynapse en un agente
        [--tde local|<url>|off]                         búsqueda por significado: tde local, un servidor o nada
  doctor                        revisa la instalación
  session --hook                hook SessionStart: mapa del proyecto al abrir una sesión
  config rerank haiku|off       segunda opinión de un LLM cuando la búsqueda duda (apagado por defecto)
  eval <carpeta|archivo.jsonl>  mide la búsqueda contra preguntas con respuesta conocida, sin LLM
  mcp                      servidor MCP por stdio (search, outline, symbol, path)
--out es el directorio de salida (por defecto <root>/.reposynapse), con index.db y la caché.
outline muestra los símbolos de un archivo con sus líneas; symbol imprime solo el código de uno (--refs: quién lo usa y qué usa).
Sin --out, query/symbol/path/explain buscan el índice subiendo desde el directorio actual.
--graph-json (build): además escribe graph.json (formato Graphify) y GRAPH_REPORT.md.
--include-vendor (build): incluye código de terceros (vendor/, plugins de WordPress, *.min.js); por defecto se excluye y se reactiva con negaciones en .reposynapseignore.
--max-files N (build): si hay más de N archivos de código sale con código 7 sin parsear nada.
--workers N (build): hilos de extracción (0 en línea, tope 4; 2 por defecto; REPOSYNAPSE_WORKERS equivale).
html escribe <out>/graph.html (página única, offline, dibujada en canvas) leyendo <out>/index.db; con más de --max-nodes nodos (8000 por defecto) o 5x aristas embebe una vista parcial. --open la abre con el navegador del sistema.
build agrega el directorio de salida al .gitignore del proyecto (si está en un repo git y no está ya ignorado); --no-gitignore lo desactiva.
Códigos de salida: 0 ok · 1 sin resultado · 2 uso · 3 build en curso · 4 sin índice · 5 no escribió · 6 interno · 7 proyecto grande.`;

const VALUE_FLAGS = new Set(['--agent', '--tde', '--out', '--budget', '--depth', '--max-files', '--max-nodes', '--workers', '--file', '--threshold']);
const BOOL_FLAGS = new Set(['--force', '--check', '--json', '--dfs', '--write', '--no-gitignore', '--include-vendor', '--graph-json', '--refs', '--staged', '--hook', '--all', '--undo', '--open', '--help', '-h']);

function parseArgs(argv) {
  const flags = {};
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && a.includes('=')) {
      const [k, ...v] = a.split('=');
      if (!VALUE_FLAGS.has(k)) throw usageError(`opción desconocida: ${k}`);
      flags[k.slice(2)] = v.join('=');
    } else if (VALUE_FLAGS.has(a)) {
      if (i + 1 >= argv.length) throw usageError(`falta el valor de ${a}`);
      flags[a.slice(2)] = argv[++i];
    } else if (BOOL_FLAGS.has(a)) flags[a.replace(/^-+/, '')] = true;
    else if (a.startsWith('--')) throw usageError(`opción desconocida: ${a}`);
    else pos.push(a);
  }
  return { flags, pos };
}

function usageError(message) {
  const e = new Error(message);
  e.exitCode = EXIT.USAGE;
  return e;
}

function intFlag(flags, name, def) {
  if (flags[name] === undefined) return def;
  const n = Number(flags[name]);
  if (!Number.isInteger(n) || n <= 0) throw usageError(`--${name} debe ser un entero positivo`);
  return n;
}

/** Lockfile exclusivo; recupera locks huérfanos (pid muerto). Devuelve función de liberación o null. */
export function acquireLock(dir) {
  const lock = path.join(dir, '.build.lock');
  fs.mkdirSync(dir, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lock, 'wx');
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        try { fs.unlinkSync(lock); } catch { /* ya liberado */ }
      };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let pid = NaN;
      try { pid = Number(fs.readFileSync(lock, 'utf8')); } catch { /* carrera: lo liberaron */ }
      let alive = false;
      if (Number.isInteger(pid) && pid > 0) {
        try { process.kill(pid, 0); alive = true; } catch (err) { alive = err.code === 'EPERM'; }
      }
      if (alive) return null;
      try { fs.unlinkSync(lock); } catch { /* otro proceso lo limpió */ }
    }
  }
  return null;
}

/** Abre un archivo con el navegador del sistema (open en macOS, start en Windows, xdg-open en el resto). */
async function openInBrowser(file) {
  const { spawn } = await import('node:child_process');
  const [cmd, args] = process.platform === 'darwin' ? ['open', [file]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', file]] : ['xdg-open', [file]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {});
  child.unref();
}

/** Firma del índice de `dir` (archivos + conteos), o null si no hay índice legible. */
async function indexSignature(dir) {
  const { openIndex } = await import('./index-db.js');
  try {
    const g = openIndex(dir);
    const { files_sig: sig, nodes, edges } = g.meta;
    g.close();
    return `${sig} ${nodes} ${edges}`;
  } catch {
    return null;
  }
}

/**
 * main(argv, {pipeline, stdout, stderr, cwd}) -> código de salida (Promise<number>).
 * `pipeline` inyectable ({build}); por defecto se importa ./pipeline.js de forma diferida.
 */
export async function main(argv, io = {}) {
  const out = io.stdout ?? ((s) => process.stdout.write(s));
  const err = io.stderr ?? ((s) => process.stderr.write(s));
  const cwd = io.cwd ?? process.cwd();
  let flags;
  let pos;
  try {
    ({ flags, pos } = parseArgs(argv));
  } catch (e) {
    err(`${e.message}\n${USAGE}\n`);
    return e.exitCode ?? EXIT.USAGE;
  }
  const [cmd, ...args] = pos;
  const json = !!flags.json;
  const fail = (code, message) => {
    if (json) out(JSON.stringify({ ok: false, error: { code, message } }) + '\n');
    else err(`${message}\n`);
    return code;
  };
  if (!cmd || flags.help || flags.h) {
    (cmd || flags.help || flags.h ? out : err)(USAGE + '\n');
    return cmd || flags.help || flags.h ? EXIT.OK : EXIT.USAGE;
  }
  const emit = (obj, text) => out(json ? JSON.stringify({ ok: true, ...obj }) + '\n' : text.endsWith('\n') ? text : text + '\n');

  try {
    switch (cmd) {
      case 'build': {
        if (args.length > 1) return fail(EXIT.USAGE, 'build acepta como máximo una raíz');
        const root = path.resolve(cwd, args[0] ?? '.');
        if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return fail(EXIT.USAGE, `raíz no es un directorio: ${root}`);
        const pipeline = io.pipeline ?? (await import('./pipeline.js'));
        const outDir = path.resolve(cwd, flags.out ?? path.join(root, DEFAULT_OUT_DIR));
        const maxFiles = intFlag(flags, 'max-files', undefined);
        let workers;
        if (flags.workers !== undefined) {
          workers = Number(flags.workers);
          if (!Number.isInteger(workers) || workers < 0) throw usageError('--workers debe ser un entero >= 0');
        }
        const release = acquireLock(outDir);
        if (!release) return fail(EXIT.LOCKED, `otro build está en curso (${path.join(outDir, '.build.lock')})`);
        let tmp = null;
        try {
          try { os.setPriority(10); } catch { /* sin permiso o no soportado: se sigue con la prioridad actual */ }
          const opts = { workers, vendor: !flags['include-vendor'] };
          if (flags.check) {
            // Reconstruye en un directorio temporal y compara archivos y conteos (SQLite no es determinista byte a byte).
            tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reposynapse-check-'));
            const r = await pipeline.build(root, { ...opts, outDir: tmp, force: true });
            const current = await indexSignature(outDir);
            const upToDate = current !== null && current === (await indexSignature(tmp));
            const payload = { command: 'build', check: true, upToDate, nodes: r.nodes, edges: r.edges };
            emit(payload, upToDate ? 'index.db está al día' : current === null ? 'index.db no existe' : 'index.db está desactualizado');
            return upToDate ? EXIT.OK : EXIT.NOT_FOUND;
          }
          const r = await pipeline.build(root, { ...opts, outDir, force: !!flags.force, maxFiles, graphJson: !!flags['graph-json'] });
          if (r.written === false) {
            return fail(EXIT.REFUSED, `no se sobrescribió graph.json (${r.reason ?? 'grafo más chico'}); usa --force para forzar`);
          }
          const gitignore = flags['no-gitignore'] ? 'skipped' : (await import('./gitignore.js')).ensureIgnored(root, outDir);
          const { tdeClient, indexVectors } = await import('./semantic.js');
          const tde = tdeClient();
          let vectors;
          if (tde) {
            const { openIndex } = await import('./index-db.js');
            const db = openIndex(outDir);
            vectors = await indexVectors(db, root, outDir, tde);
            db.close();
          }
          const payload = {
            vectors, command: 'build', indexPath: r.indexPath, graphPath: r.graphPath, reportPath: r.reportPath, nodes: r.nodes, edges: r.edges,
            communities: r.communities, parsed: r.parsed, cached: r.cached, ms: r.ms, gitignore,
          };
          emit(payload, `${r.nodes} nodos · ${r.edges} aristas · ${r.communities} comunidades (${r.parsed} parseados, ${r.cached} en caché, ${r.ms} ms)\n${r.indexPath}` + (r.graphPath ? `\n${r.graphPath}` : '') + (gitignore === 'added' ? '\nagregado al .gitignore' : '') + (vectors ? `\nsemántica: ${vectors.error ?? `${vectors.embedded} símbolos nuevos de ${vectors.total}`}` : ''));
          return EXIT.OK;
        } finally {
          release();
          if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
        }
      }
      case 'context': {
        const hook = !!flags.hook;
        try {
          let prompt = args.join(' ');
          let from = cwd;
          let input = {};
          if (hook) {
            input = JSON.parse(fs.readFileSync(0, 'utf8'));
            prompt = String(input.prompt ?? '');
            from = input.cwd ?? cwd;
            // slash commands and automatic harness notices are not user questions
            if (/^\s*(\/|<task-notification>|\[SYSTEM NOTIFICATION|<system-reminder>)/.test(prompt)) return EXIT.OK;
          } else if (!prompt) return fail(EXIT.USAGE, 'context necesita una pregunta');
          const [{ context }, { openIndex }, { findProjectRoot }] = await Promise.all([import('./context.js'), import('./index-db.js'), import('./root.js')]);
          const root = findProjectRoot(from);
          const outDir = flags.out ? path.resolve(cwd, flags.out) : path.join(root, DEFAULT_OUT_DIR);
          let memory;
          if (hook) {
            const { allowedRoot, sessionMemory } = await import('./hook.js');
            if (!allowedRoot(root)) return EXIT.OK;
            memory = sessionMemory(outDir, input.session_id);
            if (input.hook_event_name === 'PreCompact') {
              memory.forget(); // la compactación borra del contexto lo ya adjuntado
              return EXIT.OK;
            }
          }
          const db = openIndex(outDir);
          const { tdeClient } = await import('./semantic.js');
          const { reranker } = await import('./rerank.js');
          const { record, fileWeights } = await import('./usage.js');
          const text = await context(db, root, prompt, { seen: memory?.seen, tde: tdeClient(), outDir, rerank: reranker(), weights: fileWeights(outDir), session: hook ? input.session_id : undefined });
          if (hook && text) record(outDir, { type: 'attach', session: input.session_id, files: [...new Set(text.match(/^[^\s:()]+(?=:L\d)/gm) ?? [])], chars: text.length });
          db.close();
          memory?.save();
          if (!hook) {
            emit({ command: 'context', text }, text || 'sin contexto relevante');
            return text ? EXIT.OK : EXIT.NOT_FOUND;
          }
          if (text) out(`Código del proyecto relevante a la pregunta (reposynapse, leído ahora del disco). Si alcanza para responder, responde sin usar herramientas; si falta algo, búscalo.\n\n${text}\n`);
          return EXIT.OK;
        } catch (e) {
          if (hook) return EXIT.OK; // un hook nunca debe estorbar: sin índice o con error no adjunta nada
          throw e;
        }
      }
      case 'config': {
        const { setRerankMode, MODES } = await import('./rerank.js');
        if (args.length !== 2 || args[0] !== 'rerank' || !MODES.includes(args[1])) return fail(EXIT.USAGE, `uso: config rerank <${MODES.join('|')}>`);
        const file = setRerankMode(args[1]);
        emit({ command: 'config', rerank: args[1], file }, `rerank: ${args[1]} (${file})`);
        return EXIT.OK;
      }
      case 'session': {
        // SessionStart hook: a short map of the project, or a suggestion to index it.
        if (!flags.hook) return fail(EXIT.USAGE, 'session solo funciona como hook: session --hook');
        try {
          const input = JSON.parse(fs.readFileSync(0, 'utf8'));
          const [{ findProjectRoot }, { allowedRoot }, { openIndex }, { projectMap }] = await Promise.all([import('./root.js'), import('./hook.js'), import('./index-db.js'), import('./insights.js')]);
          const root = findProjectRoot(input.cwd ?? cwd);
          if (!allowedRoot(root) || root === os.homedir()) return EXIT.OK;
          const outDir = path.join(root, DEFAULT_OUT_DIR);
          if (!fs.existsSync(path.join(outDir, 'index.db'))) {
            if (['.git', 'package.json', 'composer.json', 'pyproject.toml'].some((m) => fs.existsSync(path.join(root, m)))) {
              out(`[reposynapse] El proyecto ${root} no tiene índice. Antes de explorar su código, ejecuta: reposynapse build "${root}"\n`);
            }
            return EXIT.OK;
          }
          const db = openIndex(outDir);
          out(`Mapa del proyecto (reposynapse):\n${projectMap(db)}\n`);
          db.close();
          const saved = (await import('./memory.js')).memoryCount(outDir);
          if (saved) out(`Memoria: ${saved} resúmenes (reposynapse recall "<pregunta>")\n`);
        } catch { /* a hook never gets in the way */ }
        return EXIT.OK;
      }
      case 'setup': {
        const { setup } = await import('./setup.js');
        const r = await setup({ agent: flags.agent, undo: !!flags.undo });
        if (flags.tde && !flags.undo) {
          const { installTde, setTde } = await import('./tde-install.js');
          if (flags.tde !== 'off' && flags.tde !== 'local' && !/^https?:\/\//.test(flags.tde)) throw usageError('--tde espera local, off o la URL de un servidor');
          if (flags.tde === 'local') r.steps.push(`tde instalado en ${(await installTde()).dir}`);
          setTde({ tde: flags.tde, tdeToken: process.env.REPOSYNAPSE_TDE_TOKEN });
          r.steps.push(`búsqueda por significado: ${flags.tde}`);
        }
        emit({ command: 'setup', ...r }, `${r.agent}:\n${r.steps.map((s) => `  ${s}`).join('\n') || '  ya estaba configurado'}\nReinicia el agente para que tome los cambios.`);
        return EXIT.OK;
      }
      case 'doctor': {
        const { doctor } = await import('./doctor.js');
        const checks = await doctor({ cwd });
        emit({ command: 'doctor', checks }, checks.map((c) => `${c.ok ? '✓' : '✗'} ${c.name}: ${c.detail}`).join('\n'));
        return checks.every((c) => c.ok) ? EXIT.OK : EXIT.NOT_FOUND;
      }
      case 'note': {
        // PostToolUse hook: remembers which files were opened and keeps the index fresh after edits.
        if (!flags.hook) return fail(EXIT.USAGE, 'note solo funciona como hook: note --hook');
        try {
          const input = JSON.parse(fs.readFileSync(0, 'utf8'));
          const file = fs.realpathSync(input.tool_input.file_path);
          const [{ findProjectRoot }, { allowedRoot }, { record, linkedRepos }] = await Promise.all([import('./root.js'), import('./hook.js'), import('./usage.js')]);
          const root = findProjectRoot(path.dirname(file));
          const outDir = path.join(root, DEFAULT_OUT_DIR);
          if (!fs.existsSync(path.join(outDir, 'index.db')) || !allowedRoot(root)) return EXIT.OK;
          const rel = path.relative(root, file).split(path.sep).join('/');
          record(outDir, { type: 'use', session: input.session_id, file: rel });
          (await import('./learn.js')).learnUse(outDir, input.session_id, rel);
          if (!/^(Edit|Write|MultiEdit)$/.test(input.tool_name)) return EXIT.OK;
          await main(['build', root, '--no-gitignore'], { ...io, stdout: () => {}, stderr: () => {} });
          const content = fs.readFileSync(file);
          const twins = linkedRepos(outDir, root).map((r) => path.join(r, rel)).filter((t) => fs.existsSync(t) && !fs.readFileSync(t).equals(content));
          const notes = [];
          if (twins.length) notes.push(`reposynapse: el mismo archivo existe en un repo enlazado y es distinto; revisa si el cambio también va ahí: ${twins.join(', ')}`);
          const risk = (await import('./risk.js')).riskHookLine({ root, outDir, file: rel });
          if (risk) notes.push(risk);
          if (notes.length) out(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: notes.join('\n') } }) + '\n');
        } catch { /* a hook never gets in the way */ }
        return EXIT.OK;
      }
      case 'stats': {
        const [{ summary }, { findProjectRoot }] = await Promise.all([import('./usage.js'), import('./root.js')]);
        const s = summary(path.join(findProjectRoot(cwd), DEFAULT_OUT_DIR));
        emit({ command: 'stats', ...s }, `adjuntos: ${s.attachments} (promedio ${s.avgChars} caracteres)\nusados después: ${s.used}\narchivos abiertos o editados: ${s.reads}`);
        return EXIT.OK;
      }
      case 'triage':
      case 'dupes':
      case 'remember':
      case 'recall': {
        if (cmd === 'dupes' ? args.length : !args.length) return fail(EXIT.USAGE, cmd === 'dupes' ? 'dupes no acepta argumentos' : `${cmd} necesita ${cmd === 'remember' ? 'un resumen' : 'una pregunta'}`);
        const [{ findProjectRoot }, { tdeClient }] = await Promise.all([import('./root.js'), import('./semantic.js')]);
        const root = findProjectRoot(cwd);
        const outDir = flags.out ? path.resolve(cwd, flags.out) : path.join(root, DEFAULT_OUT_DIR);
        const text = args.join(' ');
        if (cmd === 'triage') {
          const { triage, formatTriage } = await import('./triage.js');
          const r = await triage({ root, outDir, question: text, tde: tdeClient() });
          emit({ command: cmd, ...r }, formatTriage(r));
          return EXIT.OK;
        }
        if (cmd === 'dupes') {
          const threshold = flags.threshold === undefined ? 0.9 : Number(flags.threshold);
          if (!(threshold > 0 && threshold <= 1)) throw usageError('--threshold debe estar entre 0 y 1');
          const { findDupes, formatDupes } = await import('./dupes.js');
          const r = await findDupes({ root, outDir, tde: tdeClient(), threshold });
          emit({ command: cmd, ...r }, formatDupes(r));
          return r.pairs.length ? EXIT.OK : EXIT.NOT_FOUND;
        }
        const memory = await import('./memory.js');
        if (cmd === 'remember') {
          const r = await memory.remember(outDir, text, tdeClient());
          emit({ command: cmd, ...r }, `guardado #${r.id}${r.embedded ? '' : ' (sin significado: solo palabras)'}`);
          return EXIT.OK;
        }
        const hits = await memory.recall(outDir, text, tdeClient());
        emit({ command: cmd, hits }, hits.length ? hits.map((h) => `#${h.id} ${new Date(h.t).toISOString().slice(0, 10)} (${h.sim}) ${h.text}`).join('\n') : 'sin recuerdos relacionados');
        return hits.length ? EXIT.OK : EXIT.NOT_FOUND;
      }
      case 'risk': {
        const [{ findProjectRoot }, risk] = await Promise.all([import('./root.js'), import('./risk.js')]);
        const root = findProjectRoot(cwd);
        const outDir = flags.out ? path.resolve(cwd, flags.out) : path.join(root, DEFAULT_OUT_DIR);
        const files = args.length ? args.map((a) => path.relative(root, path.resolve(cwd, a)).split(path.sep).join('/')) : risk.changedFiles(root);
        const results = risk.scoreFiles({ root, outDir, files });
        emit({ command: cmd, results }, risk.formatRisk(results));
        return results.length ? EXIT.OK : EXIT.NOT_FOUND;
      }
      case 'errors': {
        if (args.length !== 1) return fail(EXIT.USAGE, 'errors necesita un archivo de log o - para leer de stdin');
        let text;
        try {
          text = args[0] === '-' ? (io.readStdin ?? (() => fs.readFileSync(0, 'utf8')))() : fs.readFileSync(path.resolve(cwd, args[0]), 'utf8');
        } catch {
          return fail(EXIT.USAGE, `no se pudo leer: ${args[0]}`);
        }
        const [{ findProjectRoot }, { tdeClient }, errors] = await Promise.all([import('./root.js'), import('./semantic.js'), import('./errors.js')]);
        const root = findProjectRoot(cwd);
        const outDir = flags.out ? path.resolve(cwd, flags.out) : path.join(root, DEFAULT_OUT_DIR);
        const r = await errors.groupErrors({ text: text.slice(-5_000_000), root, outDir, tde: tdeClient() });
        emit({ command: cmd, ...r }, errors.formatErrors(r));
        return r.groups.length ? EXIT.OK : EXIT.NOT_FOUND;
      }
      case 'commit-kind': {
        if (args.length) return fail(EXIT.USAGE, 'commit-kind no acepta argumentos');
        const [{ findProjectRoot }, { tdeClient }, kind] = await Promise.all([import('./root.js'), import('./semantic.js'), import('./commitkind.js')]);
        const r = await kind.suggestCommit({ root: findProjectRoot(cwd), staged: !!flags.staged, tde: tdeClient() });
        emit({ command: cmd, ...r }, kind.formatCommitKind(r));
        return r.type ? EXIT.OK : EXIT.NOT_FOUND;
      }
      case 'map':
      case 'impact':
      case 'tests':
      case 'history': {
        if (cmd === 'map' ? args.length : args.length !== 1) return fail(EXIT.USAGE, cmd === 'map' ? 'map no acepta argumentos' : `${cmd} necesita el nombre de un símbolo`);
        const [insights, { openIndex }, { findProjectRoot }] = await Promise.all([import('./insights.js'), import('./index-db.js'), import('./root.js')]);
        const root = findProjectRoot(cwd);
        const db = openIndex(flags.out ? path.resolve(cwd, flags.out) : path.join(root, DEFAULT_OUT_DIR));
        try {
          if (cmd === 'map') {
            const text = insights.projectMap(db);
            emit({ command: cmd, text }, text);
            return EXIT.OK;
          }
          if (cmd === 'impact') {
            const hit = insights.impact(db, args[0]);
            if (!hit) return fail(EXIT.NOT_FOUND, `no existe el símbolo "${args[0]}"`);
            const lines = hit.callers.map((c) => `${'  '.repeat(c.depth)}${c.label} ${c.file}:${c.line}`);
            emit({ command: cmd, ...hit }, lines.length ? `quién depende de ${args[0]}:\n${lines.join('\n')}` : `nada depende de ${args[0]}`);
            return EXIT.OK;
          }
          if (cmd === 'tests') {
            const found = insights.relatedTests(db, root, args[0]);
            emit({ command: cmd, tests: found }, found.length ? found.map((t) => `${t.file}:${t.line}`).join('\n') : `sin tests relacionados con ${args[0]}`);
            return found.length ? EXIT.OK : EXIT.NOT_FOUND;
          }
          const text = insights.history(db, root, args[0]);
          if (!text) return fail(EXIT.NOT_FOUND, `no existe el símbolo "${args[0]}"`);
          emit({ command: cmd, text }, text);
          return EXIT.OK;
        } finally {
          db.close();
        }
      }
      case 'eval': {
        if (args.length !== 1) return fail(EXIT.USAGE, 'eval necesita una carpeta de preguntas o un archivo .jsonl');
        const { evaluate, formatReport } = await import('./eval.js');
        const { tdeClient } = await import('./semantic.js');
        const report = await evaluate(path.resolve(cwd, args[0]), { tde: tdeClient() });
        emit({ command: 'eval', ...report }, formatReport(report));
        return EXIT.OK;
      }
      case 'html': {
        if (args.length) return fail(EXIT.USAGE, 'html no acepta argumentos');
        const [{ buildHtml }, { DEFAULT_MAX_NODES }, { writeAtomic }] = await Promise.all([import('./html.js'), import('./html-data.js'), import('./export.js')]);
        const maxNodes = intFlag(flags, 'max-nodes', DEFAULT_MAX_NODES);
        const outDir = path.resolve(cwd, flags.out ?? DEFAULT_OUT_DIR);
        const { openIndex } = await import('./index-db.js');
        const db = openIndex(outDir);
        const data = db.toNodeLink();
        db.close();
        const r = buildHtml(data, { maxNodes });
        const htmlPath = path.join(outDir, 'graph.html');
        writeAtomic(htmlPath, r.html);
        if (flags.open) await (io.open ?? openInBrowser)(htmlPath);
        emit({ command: 'html', htmlPath, nodes: r.nodes, edges: r.edges, communities: r.communities, partial: r.partial, bytes: r.bytes, totalNodes: r.totalNodes, totalEdges: r.totalEdges },
          `${htmlPath}\n${r.nodes} de ${r.totalNodes} nodos · ${r.edges} aristas · ${r.communities} comunidades · ${(r.bytes / 1048576).toFixed(2)} MB` + (r.partial ? '\nvista parcial: el resto se consulta con "reposynapse query"' : ''));
        return EXIT.OK;
      }
      case 'mcp': {
        if (args.length) return fail(EXIT.USAGE, 'mcp no acepta argumentos');
        await (await import('./mcp.js')).serve();
        return EXIT.OK;
      }
      case 'outline': {
        if (args.length !== 1) return fail(EXIT.USAGE, 'outline requiere 1 argumento(s)');
        const { outline } = await import('./outline.js');
        const r = await outline(path.resolve(cwd, args[0]), { depth: intFlag(flags, 'depth', undefined), name: args[0] });
        emit({ command: 'outline', ...r }, r.text);
        return EXIT.OK;
      }
      case 'symbol': {
        if (args.length !== 1) return fail(EXIT.USAGE, 'symbol requiere 1 argumento(s)');
        const [{ openIndex }, { symbol }, { findProjectRoot }] = await Promise.all([import('./index-db.js'), import('./symbol.js'), import('./root.js')]);
        let root = flags.out ? null : findProjectRoot(cwd);
        const db = openIndex(flags.out ? path.resolve(cwd, flags.out) : path.join(root, DEFAULT_OUT_DIR));
        root ??= db.meta.root;
        const r = await symbol(db, root, args[0], { file: flags.file, refs: !!flags.refs });
        db.close();
        emit({ command: 'symbol', name: args[0], ...r }, r.text);
        return r.found ? EXIT.OK : EXIT.NOT_FOUND;
      }
      case 'query':
      case 'path':
      case 'explain':
      case 'report': {
        const need = { query: 1, path: 2, explain: 1, report: 0 }[cmd];
        if (args.length !== need) return fail(EXIT.USAGE, `${cmd} requiere ${need} argumento(s)`);
        const budget = intFlag(flags, 'budget', 800);
        const depth = intFlag(flags, 'depth', 3);
        const outDir = flags.out
          ? path.resolve(cwd, flags.out)
          : path.join(cmd === 'report' ? cwd : (await import('./root.js')).findProjectRoot(cwd), DEFAULT_OUT_DIR);
        const { openIndex } = await import('./index-db.js');
        let G = openIndex(outDir);
        if (cmd === 'report') {
          const { graphFromJson } = await import('./build.js');
          G = graphFromJson(G.toNodeLink()); // el informe recorre todo el grafo
        }
        const { query, findPath, explain } = cmd === 'report' ? {} : await import('./query.js');
        if (cmd === 'query') {
          const r = query(G, args[0], { dfs: !!flags.dfs, budget, depth });
          if (!flags.all) {
            emit({ command: 'query', query: args[0], ...r }, r.text);
            return r.found ? EXIT.OK : EXIT.NOT_FOUND;
          }
          const root = path.dirname(outDir);
          const { linkedRepos } = await import('./usage.js');
          const others = linkedRepos(outDir, root).map((repo) => {
            const g = openIndex(path.join(repo, DEFAULT_OUT_DIR));
            const found = query(g, args[0], { dfs: !!flags.dfs, budget, depth });
            g.close();
            return { repo, ...found };
          });
          const results = [{ repo: root, ...r }, ...others];
          emit({ command: 'query', query: args[0], results }, results.map((x) => `== ${x.repo}\n${x.text}`).join('\n\n'));
          return results.some((x) => x.found) ? EXIT.OK : EXIT.NOT_FOUND;
        }
        if (cmd === 'path') {
          const r = findPath(G, args[0], args[1]);
          emit({ command: 'path', from: args[0], to: args[1], ...r }, r.text);
          return r.found ? EXIT.OK : EXIT.NOT_FOUND;
        }
        if (cmd === 'explain') {
          const r = explain(G, args[0]);
          emit({ command: 'explain', target: args[0], ...r }, r.text);
          return r.found ? EXIT.OK : EXIT.NOT_FOUND;
        }
        const [{ generateReport, communitiesFromGraph }, { writeAtomic }] = await Promise.all([import('./report.js'), import('./export.js')]);
        const { communities, labels } = communitiesFromGraph(G);
        const opts = { labels, root: path.basename(path.dirname(outDir)) || '.' };
        const text = generateReport(G, communities, { ...opts, summary: true });
        let reportPath = null;
        if (flags.write) {
          reportPath = path.join(outDir, 'GRAPH_REPORT.md');
          writeAtomic(reportPath, generateReport(G, communities, opts));
        }
        emit({ command: 'report', reportPath, report: text }, text);
        return EXIT.OK;
      }
      default:
        return fail(EXIT.USAGE, `comando desconocido: ${cmd}\n${USAGE}`);
    }
  } catch (e) {
    if (e.exitCode === EXIT.TOO_BIG) {
      if (json) out(JSON.stringify({ ok: false, error: { code: EXIT.TOO_BIG, message: e.message }, files: e.files }) + '\n');
      else err(`${e.message}\n`);
      return EXIT.TOO_BIG;
    }
    return fail(e.exitCode ?? EXIT.INTERNAL, e.exitCode ? e.message : `error: ${e.stack ?? e.message}`);
  }
}
