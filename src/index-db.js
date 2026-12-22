// Índice SQLite (<out>/index.db): las consultas leen solo las filas que tocan, sin cargar el grafo.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIDENCE_SCORE_DEFAULTS } from './build.js';
import { toNodeLinkData } from './export.js';

// node:sqlite avisa "experimental" al cargarse en Node 22; se descarta solo ese aviso.
const emitWarning = process.emitWarning;
process.emitWarning = function (w, ...rest) {
  if (String(w?.message ?? w).includes('SQLite')) return;
  emitWarning.call(this, w, ...rest);
};
const { DatabaseSync } = await import('node:sqlite');
process.emitWarning = emitWarning;

const SCHEMA = '1';
const MAX_CANDIDATES = 20000;

/** sha256 de `rel\tsize\tmtimeMs` de los archivos recolectados: cambia si se toca, agrega o borra alguno. */
export function filesSig(files) {
  const h = crypto.createHash('sha256');
  for (const f of files.map((x) => x).sort((a, b) => (a.rel < b.rel ? -1 : 1))) {
    const st = fs.statSync(f.abs);
    h.update(`${f.rel}\t${st.size}\t${st.mtimeMs}\n`);
  }
  return h.digest('hex');
}

const hubOf = (degrees) => {
  degrees.sort((a, b) => a - b);
  return Math.max(50, degrees[Math.floor(degrees.length * 0.99)] ?? 0);
};

const lineOfLocation = (loc) => {
  const m = /^L(\d+)$/.exec(loc ?? '');
  return m ? Number(m[1]) : null;
};

const json = (o) => (Object.keys(o).length ? JSON.stringify(o) : null);

/** writeIndex(G, communities, labels, file, {filesSig, builtMs, root, vendor}): escribe en un temporal y renombra. */
export function writeIndex(G, communities, labels, file, meta = {}) {
  const data = toNodeLinkData(G, communities, { labels });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.rmSync(tmp, { force: true });
  const db = new DatabaseSync(tmp);
  try {
    db.exec(`
      PRAGMA page_size = 1024;
      PRAGMA journal_mode = OFF;
      PRAGMA synchronous = OFF;
      BEGIN;
      CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID;
      CREATE TABLE nodes(n INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, label TEXT, norm TEXT, file TEXT, line INTEGER,
        end_line INTEGER, kind TEXT, callable INTEGER, community INTEGER, degree INTEGER, extra TEXT);
      CREATE TABLE edges(a INTEGER, b INTEGER, rel TEXT, conf TEXT, file TEXT, line INTEGER, extra TEXT);
      CREATE TABLE communities(id INTEGER PRIMARY KEY, name TEXT);
      CREATE VIRTUAL TABLE fts USING fts5(norm, file, content='nodes', content_rowid='n', tokenize='trigram');
    `);
    const insNode = db.prepare('INSERT INTO nodes VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
    const rowOf = new Map();
    const degrees = [];
    const names = new Map();
    data.nodes.forEach((node, i) => {
      const { id, label, norm_label, source_file, source_location, end_line, file_type, _callable, community, community_name, ...extra } = node;
      const line = lineOfLocation(source_location);
      if (line === null && source_location) extra.source_location = source_location;
      const degree = G.degree(id);
      degrees.push(degree);
      rowOf.set(id, i + 1);
      if (community !== null && community_name) names.set(community, community_name);
      insNode.run(i + 1, id, label ?? null, norm_label, source_file ?? null, line, end_line ?? null, file_type ?? null,
        _callable ? 1 : 0, community, degree, json(extra));
    });
    const insEdge = db.prepare('INSERT INTO edges VALUES(?,?,?,?,?,?,?)');
    for (const link of data.links) {
      const { source, target, relation, confidence, source_file, source_location, weight, confidence_score, ...extra } = link;
      const line = lineOfLocation(source_location);
      if (line === null && source_location) extra.source_location = source_location;
      if (weight !== undefined && weight !== 1) extra.weight = weight;
      if (confidence_score !== (CONFIDENCE_SCORE_DEFAULTS[confidence ?? 'EXTRACTED'] ?? 1.0)) extra.confidence_score = confidence_score;
      insEdge.run(rowOf.get(source), rowOf.get(target), relation ?? null, confidence ?? null, source_file ?? null, line, json(extra));
    }
    const insCom = db.prepare('INSERT INTO communities VALUES(?,?)');
    for (const [cid, name] of names) insCom.run(cid, name);
    const insMeta = db.prepare('INSERT INTO meta VALUES(?,?)');
    for (const [k, v] of Object.entries({
      schema: SCHEMA, hub: hubOf(degrees), nodes: data.nodes.length, edges: data.links.length,
      built_ms: meta.builtMs ?? Date.now(), files_sig: meta.filesSig ?? '', root: meta.root ?? '', vendor: meta.vendor === false ? 0 : 1, hyperedges: JSON.stringify(data.hyperedges),
    })) insMeta.run(k, String(v));
    db.exec(`
      CREATE INDEX nodes_file ON nodes(file, line);
      CREATE INDEX edges_a ON edges(a);
      CREATE INDEX edges_b ON edges(b);
      INSERT INTO fts(fts) VALUES('rebuild');
      COMMIT;
    `);
  } catch (e) {
    db.close();
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  db.close();
  fs.renameSync(tmp, file);
}

const likeEscape = (t) => `%${t.replace(/[\\%_]/g, '\\$&')}%`;
const ftsPhrase = (t) => `"${t.replaceAll('"', '""')}"`;
const isShort = (t) => [...t].length < 3; // trigram no indexa términos de 1–2 caracteres

/** Subconjunto de la interfaz de Graph que usa query.js, resuelto contra el índice. */
export class DbGraph {
  constructor(db) {
    this.db = db;
    this.statements = new Map();
    this.memo = new Map(); // id -> fila
    this.idByRow = new Map();
    this.meta = Object.fromEntries(db.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, r.value]));
    this.names = new Map(db.prepare('SELECT id, name FROM communities').all().map((r) => [r.id, r.name]));
  }

  sql(text) {
    let s = this.statements.get(text);
    if (!s) this.statements.set(text, (s = this.db.prepare(text)));
    return s;
  }

  remember(row) {
    this.memo.set(row.id, row);
    this.idByRow.set(row.n, row.id);
    return row;
  }

  row(id) {
    let r = this.memo.get(id);
    if (!r) {
      r = this.sql('SELECT * FROM nodes WHERE id = ?').get(id);
      if (r) this.remember(r);
    }
    return r;
  }

  idOf(n) {
    return this.idByRow.get(n) ?? this.remember(this.sql('SELECT * FROM nodes WHERE n = ?').get(n)).id;
  }

  get numberOfNodes() { return Number(this.meta.nodes); }
  get numberOfEdges() { return Number(this.meta.edges); }
  hubThreshold() { return Number(this.meta.hub); }

  node(id) {
    const r = this.row(id);
    if (!r) return undefined;
    r.attrs ??= attrsOf(r, this.names);
    return r.attrs;
  }

  degree(id) { return this.row(id)?.degree ?? 0; }

  neighbors(id) {
    const r = this.row(id);
    if (!r) return [];
    const rows = this.sql('SELECT b AS o, rowid AS r FROM edges WHERE a = ?1 UNION ALL SELECT a, rowid FROM edges WHERE b = ?1 AND a <> ?1 ORDER BY r').all(r.n);
    return [...new Set(rows.map((x) => this.idOf(x.o)))];
  }

  edgeData(u, v) {
    const a = this.row(u);
    const b = this.row(v);
    if (!a || !b) return undefined;
    const e = this.sql('SELECT * FROM edges WHERE a = ?1 AND b = ?2 UNION ALL SELECT * FROM edges WHERE a = ?2 AND b = ?1 LIMIT 1').get(a.n, b.n);
    if (!e) return undefined;
    return {
      relation: e.rel ?? undefined,
      confidence: e.conf ?? undefined,
      source_file: e.file ?? undefined,
      source_location: e.line === null ? '' : `L${e.line}`,
      _src: this.idOf(e.a),
      _tgt: this.idOf(e.b),
    };
  }

  /** Ids cuyo label, ruta o id podrían calzar con algún término (en orden de nodo, como Graph.nodes()). */
  candidates(terms) {
    const found = new Map();
    const take = (rows) => { for (const r of rows) found.set(r.n, r); };
    for (const t of new Set(terms)) {
      if (isShort(t)) take(this.sql("SELECT * FROM nodes WHERE norm LIKE ? ESCAPE '\\' ORDER BY length(norm) LIMIT ?").all(likeEscape(t), MAX_CANDIDATES));
      else take(this.sql('SELECT nodes.* FROM fts JOIN nodes ON nodes.n = fts.rowid WHERE fts MATCH ? ORDER BY length(nodes.norm) LIMIT ?').all(ftsPhrase(t), MAX_CANDIDATES));
      take(this.sql('SELECT * FROM nodes WHERE id >= ?1 AND id < ?1 || char(1114111) LIMIT ?2').all(t, MAX_CANDIDATES));
    }
    return [...found.values()].sort((a, b) => a.n - b.n).slice(0, MAX_CANDIDATES).map((r) => (this.memo.get(r.id) ?? this.remember(r)).id);
  }

  /** Cuántos labels contienen el término (para IDF). */
  docFreq(term) {
    const r = isShort(term)
      ? this.sql("SELECT count(*) AS c FROM nodes WHERE norm LIKE ? ESCAPE '\\'").get(likeEscape(term))
      : this.sql('SELECT count(*) AS c FROM fts WHERE fts MATCH ?').get(`norm : ${ftsPhrase(term)}`);
    return r.c;
  }

  /** Grafo completo con la forma de graph.json (solo para report y html). */
  toNodeLink() {
    const ids = [];
    const nodes = this.db.prepare('SELECT * FROM nodes ORDER BY n').all().map((r) => {
      ids[r.n] = r.id;
      return { ...attrsOf(r, this.names), id: r.id };
    });
    const links = this.db.prepare('SELECT * FROM edges ORDER BY rowid').all().map((e) => ({
      relation: e.rel ?? undefined,
      confidence: e.conf ?? undefined,
      source_file: e.file ?? undefined,
      source_location: e.line === null ? '' : `L${e.line}`,
      weight: 1.0,
      confidence_score: CONFIDENCE_SCORE_DEFAULTS[e.conf ?? 'EXTRACTED'] ?? 1.0,
      ...(e.extra ? JSON.parse(e.extra) : {}),
      source: ids[e.a],
      target: ids[e.b],
    }));
    return { directed: false, multigraph: false, graph: {}, nodes, links, hyperedges: JSON.parse(this.meta.hyperedges ?? '[]') };
  }

  /** Suelta las filas memorizadas (el servidor MCP lo llama tras cada petición). */
  clearMemo() {
    this.memo.clear();
    this.idByRow.clear();
  }

  close() {
    this.statements.clear();
    this.clearMemo();
    this.db.close();
  }
}

function attrsOf(r, names) {
  const a = {
    label: r.label ?? undefined,
    norm_label: r.norm,
    file_type: r.kind ?? undefined,
    source_file: r.file ?? undefined,
    source_location: r.line === null ? '' : `L${r.line}`,
    community: r.community,
  };
  if (r.end_line !== null) a.end_line = r.end_line;
  if (r.callable) a._callable = true;
  if (r.community !== null && names.has(r.community)) a.community_name = names.get(r.community);
  if (r.extra) Object.assign(a, JSON.parse(r.extra));
  return a;
}

/** openIndex(outDir) -> DbGraph. Lanza con exitCode 4 si el índice falta o no se puede leer. */
export function openIndex(outDir) {
  const file = path.join(outDir, 'index.db');
  const fail = (message) => Object.assign(new Error(message), { exitCode: 4 });
  if (!fs.existsSync(file)) throw fail(`no se encontró ${file}; ejecuta: reposynapse build ${path.dirname(path.resolve(outDir))}`);
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const g = new DbGraph(db);
    if (g.meta.schema !== SCHEMA) throw new Error(`esquema ${g.meta.schema} no soportado`);
    return g;
  } catch (e) {
    try { db?.close(); } catch { /* ya cerrado */ }
    throw fail(`índice ilegible (${file}): ${e.message}; ejecuta: reposynapse build ${path.dirname(path.resolve(outDir))}`);
  }
}
