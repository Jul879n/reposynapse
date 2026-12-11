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

const VALUE_FLAGS = new Set(['--out', '--budget', '--depth', '--max-files', '--max-nodes', '--workers', '--file']);
const BOOL_FLAGS = new Set(['--force', '--check', '--json', '--dfs', '--write', '--no-gitignore', '--include-vendor', '--graph-json', '--refs', '--hook', '--open', '--help', '-h']);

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
          const payload = {
            command: 'build', indexPath: r.indexPath, graphPath: r.graphPath, reportPath: r.reportPath, nodes: r.nodes, edges: r.edges,
            communities: r.communities, parsed: r.parsed, cached: r.cached, ms: r.ms, gitignore,
          };
          emit(payload, `${r.nodes} nodos · ${r.edges} aristas · ${r.communities} comunidades (${r.parsed} parseados, ${r.cached} en caché, ${r.ms} ms)\n${r.indexPath}` + (r.graphPath ? `\n${r.graphPath}` : '') + (gitignore === 'added' ? '\nagregado al .gitignore' : ''));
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
            if (prompt.startsWith('/')) return EXIT.OK;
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
          const text = await context(db, root, prompt, { seen: memory?.seen });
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
          emit({ command: 'query', query: args[0], ...r }, r.text);
          return r.found ? EXIT.OK : EXIT.NOT_FOUND;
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
