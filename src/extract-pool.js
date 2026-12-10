// Extracción de archivos en paralelo con worker_threads (2 por defecto, máx. 4 con --workers / REPOSYNAPSE_WORKERS). El worker es este mismo módulo.
// Cada worker inicializa wasm, su propio resolvedor de imports y guarda la caché por archivo.
import fs from 'node:fs';
import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

export const MAX_WORKERS = 4;
export const DEFAULT_WORKERS = 2;
const BATCH = 8;

/** Cantidad de workers: 0 = en línea. `REPOSYNAPSE_WORKERS` fuerza el valor (tope MAX_WORKERS). */
export function workerCount(pending, requested) {
  const env = process.env.REPOSYNAPSE_WORKERS;
  const want = requested ?? (env !== undefined && env !== '' ? Number(env) : null);
  if (want !== null) return Math.max(0, Math.min(MAX_WORKERS, Math.floor(want), pending));
  if (pending < 48) return 0;
  const cpus = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  return Math.max(0, Math.min(DEFAULT_WORKERS, cpus - 1, Math.ceil(pending / BATCH)));
}

/**
 * Extrae `jobs` ({i, rel, abs, lang}) en `n` workers. Devuelve Map<i, Extraction>.
 * `ctx`: {root, files, version, outDir, langs} (`langs`: gramáticas que cada worker carga).
 */
export function extractParallel(jobs, n, ctx) {
  const results = new Map();
  let next = 0;
  return new Promise((resolve, reject) => {
    let live = n;
    let failed = false;
    const workers = [];
    const stop = (err) => {
      if (failed) return;
      failed = true;
      for (const w of workers) w.terminate();
      reject(err);
    };
    const feed = (w) => {
      if (next >= jobs.length) { w.postMessage(null); return; }
      w.postMessage(jobs.slice(next, next += BATCH));
    };
    for (let k = 0; k < n; k++) {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: ctx, resourceLimits: { maxYoungGenerationSizeMb: 4 } });
      workers.push(w);
      w.on('message', (m) => {
        if (m.ready) return feed(w);
        if (m.error) return stop(new Error(m.error));
        for (const [i, ex] of m.done) results.set(i, ex);
        feed(w);
      });
      w.on('error', stop);
      w.on('exit', () => { if (!failed && --live === 0) resolve(results); });
    }
  });
}

if (!isMainThread && workerData?.root) {
  const [{ initParser }, { createImportResolver }, { extractFile }, { saveCached, recordingResolver }] = await Promise.all([
    import('./parser.js'), import('./resolve-imports.js'), import('./extract.js'), import('./cache.js'),
  ]);
  const { root, files, version, outDir, langs } = workerData;
  await initParser(langs);
  const resolver = createImportResolver(root, files);
  parentPort.on('message', (batch) => {
    if (batch === null) { parentPort.close(); return; }
    try {
      const done = [];
      for (const j of batch) {
        const src = fs.readFileSync(j.abs);
        const rec = recordingResolver(resolver);
        const ex = extractFile({ rel: j.rel, src: src.toString('utf8'), lang: j.lang, resolveImport: rec.resolve });
        saveCached(root, j.rel, src, ex, { version, outDir, deps: rec.deps });
        done.push([j.i, ex]);
      }
      parentPort.postMessage({ done });
    } catch (e) {
      parentPort.postMessage({ error: e.stack ?? String(e) });
    }
  });
  parentPort.postMessage({ ready: true });
}
