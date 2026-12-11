// Optional meaning-based layer on top of keyword search, using a tde server (typed-decision-engine) for embeddings.
// A configured remote server is the only place code is sent; without one, a locally installed tde is used;
// without either, everything here returns nothing and keyword search works alone.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { symbolsOf } from './outline.js';
import { redact } from './redact.js';
import { readConfig } from './config.js';
import { bonuses, rememberQuestion } from './learn.js';

const BATCH = 64; // server limit per request
const INDEX_TIMEOUT_MS = 30_000;
const QUERY_TIMEOUT_MS = 1500; // a prompt hook cannot wait longer
const MAX_QUERY_CHARS = 500;
const PROBE = 'reposynapse model fingerprint';

/** tdeClient(env) -> {url, token, bin?, model?} | null */
export function tdeClient(env = process.env) {
  const saved = readConfig(env); // `reposynapse setup --tde`
  const own = env.REPOSYNAPSE_TDE ?? saved.tde;
  if (own === 'off') return null;
  const clean = (url) => String(url).replace(/\/+$/, '');
  const localOnly = own === 'local';
  if (own && !localOnly) return { url: clean(own), token: env.REPOSYNAPSE_TDE_TOKEN ?? saved.tdeToken ?? '' };
  const home = env.TDE_HOME ?? path.join(os.homedir(), '.tde');
  let config = {};
  try { config = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')); } catch { /* not configured */ }
  const url = localOnly ? '' : env.TDE_URL || config.url;
  if (url === 'off') return null;
  if (url) return { url: clean(url), token: env.TDE_TOKEN || config.token || '' };
  let models = [];
  try { models = fs.readdirSync(path.join(home, 'models')); } catch { return null; }
  for (const name of models) {
    const model = path.join(home, 'models', name);
    const bin = path.join(model, 'bin', process.platform === 'win32' ? 'tde.exe' : 'tde');
    if (fs.existsSync(bin)) return { url: `http://127.0.0.1:${config.port ?? 8787}`, token: '', bin, model };
  }
  return null;
}

/** Starts a locally installed tde if it is not answering. Remote servers are left alone. */
export async function ensureLocal(client, waitMs = 0) {
  if (!client?.bin) return;
  const healthy = () => fetch(`${client.url}/health`, { signal: AbortSignal.timeout(300) }).then((r) => r.ok, () => false);
  if (await healthy()) return;
  spawn(client.bin, ['serve', '--port', new URL(client.url).port, '--model', client.model], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  for (const until = Date.now() + waitMs; Date.now() < until;) {
    await new Promise((r) => setTimeout(r, 250));
    if (await healthy()) return;
  }
}

export async function embed(client, texts, timeout) {
  const res = await fetch(`${client.url}/v1/embeddings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(client.token ? { authorization: `Bearer ${client.token}` } : {}) },
    body: JSON.stringify({ input: texts }),
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw new Error(`tde HTTP ${res.status}`);
  // int8 keeps a symbol at 384 bytes; ranking only needs the direction.
  return (await res.json()).data.map((d) => Int8Array.from(d.embedding, (x) => Math.round(x * 127)));
}

/** Embeds free texts (redacted first) in batches of BATCH. -> Int8Array[] or null on any failure; never throws. */
export async function embedTexts(client, texts, timeout = INDEX_TIMEOUT_MS) {
  if (!client || !texts.length) return client ? [] : null;
  try {
    await ensureLocal(client, 0);
    const out = [];
    for (let i = 0; i < texts.length; i += BATCH) out.push(...await embed(client, texts.slice(i, i + BATCH).map((t) => redact(t)), timeout));
    return out;
  } catch {
    return null;
  }
}

const words = (name) => (name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? []).join(' ').toLowerCase();

/** Text embedded for a symbol. The model was trained on this exact shape (tde tools/train_code_colab.py). */
export function symbolText(label, file, signature, doc) {
  const stem = path.basename(file).replace(/\.\w+$/, '');
  return `${words(label)} (${words(stem)}) ${signature.trim().slice(0, 160)} ${doc.trim().slice(0, 200)}`.trim();
}

const vecsFile = (outDir) => path.join(outDir, 'vecs.db');

/** Embeds the symbols that are new or changed. -> {embedded, total, error?}; never throws. */
export async function indexVectors(db, root, outDir, client) {
  // a signature line can hold a hardcoded key: nothing leaves the machine unredacted
  const symbols = symbolsOf(db, root).map((s) => ({ ...s, text: redact(symbolText(s.label, s.file, s.lines[s.line - 1] ?? '', s.rawDoc.split('\n')[0] ?? '')) }));
  let store;
  try {
    await ensureLocal(client, 15_000);
    const [probe] = await embed(client, [PROBE], INDEX_TIMEOUT_MS);
    const model = crypto.createHash('sha1').update(Buffer.from(probe.buffer)).digest('hex');
    store = new DatabaseSync(vecsFile(outDir));
    store.exec('CREATE TABLE IF NOT EXISTS vecs(h TEXT, file TEXT, line INTEGER, label TEXT, v BLOB)');
    const known = new Map(store.prepare('SELECT h, v FROM vecs').all().map((r) => [r.h, r.v]));
    for (const s of symbols) s.h = crypto.createHash('sha1').update(`${model}\n${s.text}`).digest('hex');
    const missing = symbols.filter((s) => !known.has(s.h));
    for (let i = 0; i < missing.length; i += BATCH) {
      const chunk = missing.slice(i, i + BATCH);
      const vectors = await embed(client, chunk.map((s) => s.text), INDEX_TIMEOUT_MS);
      chunk.forEach((s, k) => known.set(s.h, new Uint8Array(vectors[k].buffer)));
    }
    store.exec('BEGIN');
    store.exec('DELETE FROM vecs');
    const insert = store.prepare('INSERT INTO vecs VALUES (?, ?, ?, ?, ?)');
    for (const s of symbols) insert.run(s.h, s.file, s.line, s.label, known.get(s.h));
    store.exec('COMMIT');
    return { embedded: missing.length, total: symbols.length };
  } catch (e) {
    return { embedded: 0, total: symbols.length, error: e.message };
  } finally {
    store?.close();
  }
}

/** Symbols closest in meaning to the prompt: [{file, line, label, sim}], best first. Empty on any failure. */
export async function semanticRank(outDir, client, prompt, limit = 40, { session } = {}) {
  if (!client || !fs.existsSync(vecsFile(outDir))) return [];
  let store;
  try {
    await ensureLocal(client);
    const [q] = await embed(client, [redact(prompt.slice(0, MAX_QUERY_CHARS))], QUERY_TIMEOUT_MS);
    const norm = (v) => Math.hypot(...v) || 1;
    const qn = norm(q);
    if (session) rememberQuestion(outDir, session, q);
    const learned = bonuses(outDir, q);
    store = new DatabaseSync(vecsFile(outDir), { readOnly: true });
    return store.prepare('SELECT file, line, label, v FROM vecs').all().map(({ v, ...s }) => {
      const d = new Int8Array(v.buffer, v.byteOffset, v.byteLength);
      let dot = 0;
      let dd = 0;
      for (let i = 0; i < d.length; i++) {
        dot += d[i] * q[i];
        dd += d[i] * d[i];
      }
      return { ...s, sim: dot / (qn * (Math.sqrt(dd) || 1)) + (learned.get(s.file) ?? 0) };
    }).sort((a, b) => b.sim - a.sim).slice(0, limit);
  } catch {
    return [];
  } finally {
    store?.close();
  }
}
