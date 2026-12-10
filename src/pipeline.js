import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

import { collectFiles } from './detect.js'
import { createImportResolver } from './resolve-imports.js'
import { extractFile, applySymbolFacts } from './extract.js'
import { workerCount, extractParallel } from './extract-pool.js'
import { resolveCalls } from './resolve-calls.js'
import { applyCorpusPasses, resolveTypescriptMemberCalls } from './corpus.js'
import { extractJsonConfig, isSensitiveJson } from './json-config.js'
import { extractManifest, isPackageManifestPath, MANIFEST_EXTRA_LANG } from './manifest.js'
import { resolvePythonMemberCalls } from './python-members.js'
import { buildGraph } from './build.js'
import { cluster } from './cluster.js'
import { godNodes, importCycles, surprisingConnections } from './analyze.js'
import { toJson } from './export.js'
import { writeIndex, filesSig } from './index-db.js'
import { generateReport } from './report.js'
import { CACHE_VERSION, DEFAULT_OUT_DIR, hashContent, loadCached, saveCached, recordingResolver, flushStatIndex, pruneStale } from './cache.js'

/** Hash de las fuentes del extractor: cambiar el extractor invalida la caché por archivo. */
function extractorHash() {
  const dir = path.dirname(fileURLToPath(import.meta.url))
  const h = crypto.createHash('sha256')
  for (const f of ['extract.js', 'parser.js', 'resolve-imports.js', 'lang/javascript.js', 'lang/typescript.js', 'lang/tsx.js', 'lang/python.js', 'lang/php.js']) {
    try { h.update(fs.readFileSync(path.join(dir, f))) } catch { /* opcional */ }
  }
  return h.digest('hex').slice(0, 8)
}

/**
 * build(root, {outDir, force, maxFiles, workers, vendor, graphJson}) -> {indexPath, graphPath, reportPath, nodes, edges, communities, parsed, cached, ms, written, reason}
 * Siempre escribe <out>/index.db; graph.json y GRAPH_REPORT.md solo con graphJson.
 */
export async function build(root, { outDir, force = false, workers, maxFiles, vendor = true, graphJson = false } = {}) {
  const t0 = Date.now()
  const timing = process.env.REPOSYNAPSE_TIMING ? {} : null
  let tl = t0
  const lap = (name) => { if (timing) { const n = Date.now(); timing[name] = n - tl; tl = n } }
  root = fs.realpathSync(path.resolve(root))
  outDir = path.resolve(outDir ?? path.join(root, DEFAULT_OUT_DIR))

  const allFiles = collectFiles(root, { extraLang: { '.json': 'json', ...MANIFEST_EXTRA_LANG }, vendor, maxBytes: 1_000_000 })
  const jsonFiles = allFiles.filter(f => f.lang === 'json' && !isSensitiveJson(f.rel))
  const manifestFiles = allFiles.filter(f => f.lang === 'manifest' && isPackageManifestPath(f.rel))
  const files = allFiles.filter(f => f.lang !== 'json' && f.lang !== 'manifest')
  lap('detect')
  if (maxFiles !== undefined && files.length > maxFiles) {
    const e = new Error(`proyecto grande: ${files.length} archivos (> ${maxFiles})`)
    e.exitCode = 7
    e.files = files.length
    throw e
  }
  const sig = filesSig(allFiles) // antes de parsear: un cambio durante el build queda como pendiente
  const resolver = createImportResolver(root, files)
  lap('resolver')
  const version = `${CACHE_VERSION}-${extractorHash()}`

  const extractions = new Array(files.length)
  const misses = []
  const keep = new Set()
  for (let i = 0; i < files.length; i++) {
    const f = files[i]
    const src = fs.readFileSync(f.abs)
    keep.add(hashContent(src, f.rel))
    const ex = loadCached(root, f.rel, src, { version, outDir, resolve: resolver })
    if (ex) extractions[i] = ex
    else misses.push({ i, rel: f.rel, abs: f.abs, lang: f.lang })
  }
  const cached = files.length - misses.length
  const parsed = misses.length
  const nWorkers = workerCount(misses.length, workers)
  if (misses.length) {
    // Solo se cargan las gramáticas de los lenguajes que hay que parsear.
    const langs = [...new Set(misses.map(m => m.lang))]
    if (nWorkers > 0) {
      const results = await extractParallel(misses, nWorkers, { root, files, version, outDir, langs })
      for (const [i, ex] of results) extractions[i] = ex
    } else {
      const { initParser } = await import('./parser.js')
      await initParser(langs)
      for (const m of misses) {
        const src = fs.readFileSync(m.abs)
        const rec = recordingResolver(resolver)
        const ex = extractFile({ rel: m.rel, src: src.toString('utf8'), lang: m.lang, resolveImport: rec.resolve })
        saveCached(root, m.rel, src, ex, { version, outDir, deps: rec.deps })
        extractions[m.i] = ex
      }
    }
  }
  pruneStale(root, { version, outDir, keep })
  flushStatIndex(root, { outDir })
  lap('parse/cache')

  for (const f of jsonFiles) extractions.push(extractJsonConfig({ rel: f.rel, src: fs.readFileSync(f.abs) }))
  for (const f of manifestFiles) extractions.push(extractManifest({ rel: f.rel, src: fs.readFileSync(f.abs) }))
  extractions.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
  const facts = applySymbolFacts(extractions)
  lap('sort')
  const corpus = applyCorpusPasses(extractions, facts, { root, files: files.map(f => f.rel) })
  lap('corpus')
  const callEdges = resolveCalls(extractions, { nodes: corpus.nodes, edges: corpus.edges })
  callEdges.push(...resolvePythonMemberCalls(extractions, corpus, callEdges))
  callEdges.push(...resolveTypescriptMemberCalls(extractions, corpus, callEdges))
  lap('resolveCalls')
  const G = buildGraph([{ file: '', nodes: corpus.nodes, edges: corpus.edges }], callEdges)
  lap('buildGraph')
  const { communities, labels } = cluster(G)
  lap('cluster')
  const indexPath = path.join(outDir, 'index.db')
  writeIndex(G, communities, labels, indexPath, { filesSig: sig, builtMs: t0, root, vendor })
  lap('index')

  let graphPath = null
  let reportPath = null
  let out = { written: true }
  if (graphJson) {
    graphPath = path.join(outDir, 'graph.json')
    out = toJson(G, communities, graphPath, { force, labels })
    lap('toJson')
    if (out.written) {
      reportPath = path.join(outDir, 'GRAPH_REPORT.md')
      const report = generateReport(G, communities, {
        labels,
        root,
        detection: { totalFiles: files.length },
        godNodes: godNodes(G, 10),
        surprises: surprisingConnections(G, communities, 5),
        cycles: importCycles(G),
      })
      fs.writeFileSync(reportPath, report)
    }
    lap('report')
  }

  if (timing) process.stderr.write(JSON.stringify(timing) + '\n')
  return {
    indexPath,
    graphPath,
    reportPath,
    nodes: G.numberOfNodes,
    edges: G.numberOfEdges,
    communities: communities.size,
    parsed,
    cached,
    ms: Date.now() - t0,
    written: out.written,
    reason: out.reason,
  }
}
