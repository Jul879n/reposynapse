// Caché de extracciones por archivo (graphify/cache.py:324-402, file_hash + atajo por stat).
// Clave: sha256(contenido + '\0' + ruta rel en minúsculas). Ruta: <out>/cache/ast/<versión>/<hash>.json.gz, gzip nivel 6 (out = directorio de salida; por defecto <root>/.reposynapse)
// Lógica portada de Graphify 0.9.29 (Apache-2.0); ver NOTICE.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { DEFAULT_OUT_DIR } from './out-dir.js';

export const CACHE_VERSION = 'v3';

export { DEFAULT_OUT_DIR };

const outOf = (root, outDir) => outDir ?? path.join(root, DEFAULT_OUT_DIR);
const astRoot = (out) => path.join(out, 'cache', 'ast');
const cacheDir = (out, version = CACHE_VERSION) => path.join(astRoot(out), version);
const entryFile = (out, version, digest) => path.join(cacheDir(out, version), `${digest}.json.gz`);
const statIndexPath = (out) => path.join(out, 'cache', 'stat-index.json');

const statIndexes = new Map(); // outDir -> {data, dirty}

function getStatIndex(out) {
  let s = statIndexes.get(out);
  if (!s) {
    let data = {};
    try {
      const parsed = JSON.parse(fs.readFileSync(statIndexPath(out), 'utf8'));
      if (parsed && typeof parsed === 'object') data = parsed;
    } catch { /* sin índice previo o ilegible: se reconstruye */ }
    s = { data, dirty: false };
    statIndexes.set(out, s);
  }
  return s;
}

const saltOf = (rel) => String(rel).toLowerCase();

/** sha256(contenido + 0x00 + rel en minúsculas). */
export function hashContent(content, rel) {
  const h = crypto.createHash('sha256');
  h.update(typeof content === 'string' ? Buffer.from(content, 'utf8') : content);
  h.update(Buffer.from([0]));
  h.update(saltOf(rel));
  return h.digest('hex');
}

/**
 * Hash de un archivo. Con `content` hashea directo; sin él usa el atajo por stat
 * (size + mtimeNs, memoizado por ruta rel en minúsculas) y solo lee el archivo si cambió.
 */
export function fileHash(root, rel, content, { outDir } = {}) {
  if (content !== undefined && content !== null) return hashContent(content, rel);
  const abs = path.join(root, rel);
  const salt = saltOf(rel);
  const st = fs.statSync(abs, { bigint: true });
  const idx = getStatIndex(outOf(root, outDir));
  const entry = idx.data[rel];
  if (entry && entry.size === String(st.size) && entry.mtimeNs === String(st.mtimeNs) && typeof entry.hashes?.[salt] === 'string') {
    return entry.hashes[salt];
  }
  const digest = hashContent(fs.readFileSync(abs), rel);
  idx.data[rel] = { size: String(st.size), mtimeNs: String(st.mtimeNs), hashes: { [salt]: digest } };
  idx.dirty = true;
  return digest;
}

function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* nada que limpiar */ }
    throw e;
  }
}

/** Persiste el índice de stat si cambió (llamar al terminar el build). */
export function flushStatIndex(root, { outDir } = {}) {
  const out = outOf(root, outDir);
  const idx = statIndexes.get(out);
  if (!idx?.dirty) return;
  const sorted = Object.fromEntries(Object.keys(idx.data).sort().map((k) => [k, idx.data[k]]));
  writeAtomic(statIndexPath(out), JSON.stringify(sorted));
  idx.dirty = false;
}

/**
 * Envuelve el resolvedor de imports y anota cada consulta: es lo único del resto del proyecto de lo que
 * depende una extracción, así que basta revalidarlo para saber si la entrada sigue vigente.
 */
export function recordingResolver(resolve) {
  const seen = new Map();
  const deps = [];
  return {
    deps,
    resolve: (q) => {
      const key = JSON.stringify(q);
      const r = resolve(q) ?? null;
      if (!seen.has(key)) {
        seen.set(key, true);
        deps.push([key, JSON.stringify(r)]);
      }
      return r;
    },
  };
}

/** loadCached(root, rel, content?) -> Extraction | null. Sin `content` usa el atajo por stat. Con `resolve`, exige que los imports sigan resolviendo igual. */
export function loadCached(root, rel, content, { version = CACHE_VERSION, outDir, resolve } = {}) {
  let digest;
  try {
    digest = fileHash(root, rel, content, { outDir });
  } catch {
    return null;
  }
  try {
    const entry = JSON.parse(zlib.gunzipSync(fs.readFileSync(entryFile(outOf(root, outDir), version, digest))));
    if (resolve && entry.deps.some(([q, r]) => JSON.stringify(resolve(JSON.parse(q)) ?? null) !== r)) return null;
    return entry.ex;
  } catch {
    return null;
  }
}

/** saveCached(root, rel, content, extraction) -> ruta escrita. Escritura atómica. */
export function saveCached(root, rel, content, extraction, { version = CACHE_VERSION, outDir, deps = [] } = {}) {
  const digest = fileHash(root, rel, content, { outDir });
  const file = entryFile(outOf(root, outDir), version, digest);
  writeAtomic(file, zlib.gzipSync(JSON.stringify({ ex: extraction, deps }), { level: 6 }));
  return file;
}

/** Borra las versiones de caché distintas de `version` y, con `keep` (hashes vigentes), las entradas de archivos que cambiaron o ya no están. */
export function pruneStale(root, { version = CACHE_VERSION, outDir, keep } = {}) {
  const base = astRoot(outOf(root, outDir));
  let names;
  try { names = fs.readdirSync(base); } catch { return; }
  for (const n of names) if (n !== version) fs.rmSync(path.join(base, n), { recursive: true, force: true });
  if (!keep) return;
  let entries;
  try { entries = fs.readdirSync(path.join(base, version)); } catch { return; }
  for (const n of entries) if (!keep.has(n.slice(0, n.indexOf('.')))) fs.rmSync(path.join(base, version, n), { force: true });
}
