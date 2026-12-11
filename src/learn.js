// Learns, per project and only on this machine, which question led to which file: when the agent opens a file
// shortly after a question, that question's embedding is added to the file's centroid. At search time symbols in
// files whose centroid is close to the question get a bonus. The encoder is never touched.
import fs from 'node:fs';
import path from 'node:path';

const FRESH_MS = 10 * 60_000; // a file opened later than this is not an answer to that question
const MAX_FILES = 2000;
const MAX_PENDING = 20;
const BONUS = 0.25;
const MIN_SIM = 0.6;
const pendingFile = (outDir) => path.join(outDir, 'learn-pending.json');
const learnedFile = (outDir) => path.join(outDir, 'learned.json');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

/** Remembers the question embedding of a session. Never throws. */
export function rememberQuestion(outDir, session, vector, now = Date.now()) {
  try {
    const pending = readJson(pendingFile(outDir), {});
    pending[session ?? 'cli'] = { t: now, v: Array.from(vector) };
    const newest = Object.entries(pending).sort((a, b) => b[1].t - a[1].t).slice(0, MAX_PENDING);
    fs.writeFileSync(pendingFile(outDir), JSON.stringify(Object.fromEntries(newest)));
  } catch { /* learning never gets in the way */ }
}

/** The agent opened `file`: credit it to the session's latest question. */
export function learnUse(outDir, session, file, { now = Date.now() } = {}) {
  try {
    const pending = readJson(pendingFile(outDir), {});
    const question = pending[session ?? 'cli'];
    if (!question || now - question.t > FRESH_MS) return;
    const learned = readJson(learnedFile(outDir), {});
    const entry = learned[file] ?? { n: 0, sum: new Array(question.v.length).fill(0) };
    const norm = Math.hypot(...question.v) || 1;
    entry.sum = entry.sum.map((x, i) => Math.round((x + question.v[i] / norm) * 1e4) / 1e4);
    entry.n += 1;
    learned[file] = entry;
    const keep = Object.entries(learned).sort((a, b) => b[1].n - a[1].n).slice(0, MAX_FILES);
    fs.writeFileSync(learnedFile(outDir), JSON.stringify(Object.fromEntries(keep)));
  } catch { /* learning never gets in the way */ }
}

export const learnedFiles = (outDir) => readJson(learnedFile(outDir), {});

/** bonuses(outDir, question vector) -> Map file -> extra similarity (0..BONUS). */
export function bonuses(outDir, vector) {
  const learned = learnedFiles(outDir);
  const out = new Map();
  const qn = Math.hypot(...vector) || 1;
  for (const [file, { n, sum }] of Object.entries(learned)) {
    const sn = Math.hypot(...sum) || 1;
    let dot = 0;
    for (let i = 0; i < sum.length; i++) dot += sum[i] * vector[i];
    const sim = dot / (sn * qn);
    if (sim > MIN_SIM) out.set(file, BONUS * ((sim - MIN_SIM) / (1 - MIN_SIM)) * Math.min(1, n / 2));
  }
  return out;
}
