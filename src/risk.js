// Change risk: scores files 0..1 from sensitive names, how much depends on them, test coverage and size.
// Purely local: reads the index and the working tree, sends nothing anywhere.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openIndex } from './index-db.js';
import { impact, relatedTests } from './insights.js';

const SENSITIVE = /auth|login|password|passwd|token|session|payment|checkout|billing|invoice|migration|schema|permission|secret|crypto/i;
const MAX_SYMBOLS = 8; // symbols probed per file; each probe walks the graph and scans test files
const FAN_IN_CAP = 10; // files depending on this one beyond which the signal is full
const SIZE_CAP = 40; // symbols
const isTestFile = (file) => /(^|\/)(tests?|__tests__|spec)\/|[._](test|spec)\.\w+$/.test(file);
const bare = (label) => String(label).replace(/\(\)$/, '').replace(/^\./, '');

export const levelOf = (score) => (score >= 0.6 ? 'high' : score >= 0.3 ? 'medium' : 'low');

/** Files changed against HEAD (relative to root). Empty outside a git repo or without commits. */
export function changedFiles(root) {
  try {
    const out = execFileSync('git', ['diff', '--name-only', '--relative', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
    return out.split('\n').map((l) => l.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function scoreOne(db, root, file) {
  const reasons = [];
  let score = 0;
  const symbols = db
    ? db.db.prepare("SELECT label, line, end_line, callable FROM nodes WHERE file = ? AND line IS NOT NULL AND end_line IS NOT NULL").all(file)
    : [];
  const named = symbols.filter((s) => s.label !== path.posix.basename(file));
  const pathHit = SENSITIVE.exec(file);
  const symHit = named.map((s) => SENSITIVE.exec(bare(s.label))).find(Boolean);
  if (pathHit || symHit) {
    score += (pathHit ? 0.4 : 0) + (symHit ? 0.2 : 0);
    reasons.push(`zona sensible (${pathHit ? `ruta: ${pathHit[0].toLowerCase()}` : `símbolo: ${symHit[0].toLowerCase()}`})`);
  }
  if (!db || !named.length) return { file, score: Math.min(1, score), reasons };

  const probes = named.filter((s) => s.callable).slice(0, MAX_SYMBOLS);
  const dependents = new Set();
  for (const s of probes) {
    const hit = impact(db, s.label, { depth: 2, limit: 100 });
    if (!hit || !hit.targets.some((t) => t.file === file)) continue; // same name defined elsewhere
    for (const c of hit.callers) if (c.file !== file && !isTestFile(c.file)) dependents.add(c.file);
  }
  if (dependents.size) {
    score += (Math.min(dependents.size, FAN_IN_CAP) / FAN_IN_CAP) * 0.3;
    reasons.push(`${dependents.size} archivos dependen de él`);
  }

  if (!isTestFile(file) && probes.length) {
    const tests = new Set();
    for (const s of probes) for (const t of relatedTests(db, root, s.label)) tests.add(t.file);
    if (!tests.size) {
      score += 0.2;
      reasons.push('sin tests relacionados');
    }
  }

  if (named.length > 1) {
    const size = (Math.min(named.length, SIZE_CAP) / SIZE_CAP) * 0.1;
    score += size;
    if (named.length >= 20) reasons.push(`${named.length} símbolos`);
  }
  return { file, score: Math.min(1, score), reasons };
}

/** scoreFiles({root, outDir, files}) -> [{file, score, label, reasons}] sorted by score. Never throws. */
export function scoreFiles({ root, outDir, files }) {
  let db = null;
  try { db = openIndex(outDir); } catch { db = null; }
  try {
    return files.map((file) => {
      let r;
      try { r = scoreOne(db, root, file); } catch { r = { file, score: 0, reasons: [] }; }
      const score = Math.round(r.score * 100) / 100;
      return { file, score, label: levelOf(score), reasons: r.reasons };
    }).sort((a, b) => b.score - a.score);
  } finally {
    db?.close();
  }
}

export const formatRisk = (results) => (results.length
  ? results.map((r) => `${r.label} ${r.score.toFixed(2)} ${r.file}${r.reasons.length ? ` — ${r.reasons.join('; ')}` : ''}`).join('\n')
  : 'sin archivos que evaluar');

/** The note --hook line for a high-risk file, or '' when it is not high. */
export function riskHookLine({ root, outDir, file }) {
  const [r] = scoreFiles({ root, outDir, files: [file] });
  return r?.label === 'high' ? `reposynapse: riesgo alto en ${file}: ${r.reasons.join('; ')}; revisa tests relacionados` : '';
}
