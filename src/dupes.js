// Near-duplicate finder over recent commit subjects and symbols. Embeddings through the tde client when there is one,
// normalized-word Jaccard otherwise. Past questions are not covered: the learning module keeps only their vectors.
import { execFileSync } from 'node:child_process';
import { openIndex } from './index-db.js';
import { symbolsOf } from './outline.js';
import { embedTexts, symbolText } from './semantic.js';
import { redact } from './redact.js';
import { cosine, jaccard, wordSet } from './similarity.js';

const MAX_PAIRS = 20;
const MAX_COMMITS = 200;
const MAX_SYMBOLS = 1000; // pairwise comparison is quadratic

function commitSubjects(root) {
  try {
    const out = execFileSync('git', ['log', '--format=%s', '-n', String(MAX_COMMITS)], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
    return out.split('\n').map((l) => l.trim()).filter(Boolean).map((text) => ({ kind: 'commit', label: text, text }));
  } catch {
    return []; // not a git repo, or no git
  }
}

function symbolItems(root, outDir) {
  let db;
  try {
    db = openIndex(outDir);
    return symbolsOf(db, root).slice(0, MAX_SYMBOLS).map((s) => ({
      kind: 'symbol',
      label: `${s.file}:${s.line} ${s.label}`,
      text: symbolText(s.label, s.file, s.lines[s.line - 1] ?? '', s.rawDoc.split('\n')[0] ?? ''),
    }));
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

/** findDupes({root, outDir, tde, threshold}) -> {method, threshold, pairs: [{kind, a, b, sim}]}. Never throws. */
export async function findDupes({ root, outDir, tde, threshold = 0.9 }) {
  const items = [...commitSubjects(root), ...symbolItems(root, outDir)].map((i) => ({ ...i, text: redact(i.text) }));
  const vectors = tde ? await embedTexts(tde, items.map((i) => i.text)) : null;
  const method = vectors ? 'embeddings' : 'words';
  const sets = vectors ? null : items.map((i) => wordSet(i.text));
  const pairs = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (items[i].kind !== items[j].kind) continue;
      const sim = vectors ? cosine(vectors[i], vectors[j]) : jaccard(sets[i], sets[j]);
      if (sim >= threshold) pairs.push({ kind: items[i].kind, a: items[i].label, b: items[j].label, sim: Math.round(sim * 1000) / 1000 });
    }
  }
  pairs.sort((x, y) => y.sim - x.sim);
  return { method, threshold, pairs: pairs.slice(0, MAX_PAIRS) };
}

export const formatDupes = (r) => (r.pairs.length
  ? [`duplicados (${r.method}, umbral ${r.threshold}):`, ...r.pairs.map((p) => `  ${p.sim} [${p.kind}] ${p.a}  ~  ${p.b}`)].join('\n')
  : `sin duplicados sobre ${r.threshold} (${r.method})`);
