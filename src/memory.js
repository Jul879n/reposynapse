// Session memory: short summaries (redacted, max 500 chars) with an int8 embedding, in <outDir>/memory.db.
// Recall ranks by cosine similarity, or by word overlap when there is no tde. Everything stays on this machine
// except the redacted text sent to the configured tde client.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { embedTexts } from './semantic.js';
import { redact } from './redact.js';
import { cosine, jaccard, wordSet } from './similarity.js';

const MAX_CHARS = 500;
const MAX_ROWS = 500;
const memoryFile = (outDir) => path.join(outDir, 'memory.db');

/** remember(outDir, summary, tde) -> {id, embedded}. Throws only when the summary is empty. */
export async function remember(outDir, summary, tde) {
  const text = redact(String(summary ?? '')).trim().slice(0, MAX_CHARS);
  if (!text) throw Object.assign(new Error('remember necesita un resumen'), { exitCode: 2 });
  const [vec] = (await embedTexts(tde, [text])) ?? [];
  fs.mkdirSync(outDir, { recursive: true });
  const store = new DatabaseSync(memoryFile(outDir));
  try {
    store.exec('CREATE TABLE IF NOT EXISTS memory(id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER, text TEXT, v BLOB)');
    const { lastInsertRowid } = store.prepare('INSERT INTO memory(t, text, v) VALUES (?, ?, ?)').run(Date.now(), text, vec ? new Uint8Array(vec.buffer) : null);
    store.prepare('DELETE FROM memory WHERE id NOT IN (SELECT id FROM memory ORDER BY id DESC LIMIT ?)').run(MAX_ROWS);
    return { id: Number(lastInsertRowid), embedded: !!vec };
  } finally {
    store.close();
  }
}

function readRows(outDir, sql) {
  if (!fs.existsSync(memoryFile(outDir))) return [];
  let store;
  try {
    store = new DatabaseSync(memoryFile(outDir), { readOnly: true });
    return store.prepare(sql).all();
  } catch {
    return [];
  } finally {
    store?.close();
  }
}

export const memoryCount = (outDir) => readRows(outDir, 'SELECT COUNT(*) AS n FROM memory')[0]?.n ?? 0;

/** recall(outDir, question, tde, k) -> [{id, t, text, sim}], best first. Empty on any failure. */
export async function recall(outDir, question, tde, k = 3) {
  const q = String(question ?? '').slice(0, MAX_CHARS);
  const rows = readRows(outDir, 'SELECT id, t, text, v FROM memory');
  if (!q.trim() || !rows.length) return [];
  const [qv] = (await embedTexts(tde, [q])) ?? [];
  const qw = wordSet(q);
  return rows.map(({ v, ...r }) => ({
    ...r,
    sim: qv && v ? cosine(qv, new Int8Array(v.buffer, v.byteOffset, v.byteLength)) : jaccard(qw, wordSet(r.text)),
  })).filter((r) => r.sim > 0).sort((a, b) => b.sim - a.sim || b.id - a.id).slice(0, k)
    .map((r) => ({ ...r, sim: Math.round(r.sim * 1000) / 1000 }));
}
