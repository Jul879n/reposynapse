// eval: scores retrieval against a set of questions with known answers, without calling any LLM.
// <dir>/repos.json maps a name to a project path; <dir>/<name>.jsonl holds its questions:
//   {"q": "...", "set": "tuned"|"new", "expect": [{"file": "src/a.js", "symbol": "fn"}]}   (expect: [] = nothing should be attached)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from './pipeline.js';
import { openIndex } from './index-db.js';
import { context, locate } from './context.js';
import { scoreNodes, queryTerms } from './query.js';
import { indexVectors } from './semantic.js';
import { DEFAULT_OUT_DIR } from './out-dir.js';

const bare = (label) => String(label ?? '').replace(/\(\)$/, '').split('.').pop();
const matches = (found, expected) => expected.some((e) => found.file === e.file && (!e.symbol || bare(found.label) === bare(e.symbol)));
const expand = (p, base) => path.resolve(base, p.replace(/^~(?=\/|$)/, os.homedir()));

function exists(db, { file, symbol }) {
  const labels = db.db.prepare('SELECT label FROM nodes WHERE file = ?').all(file);
  return labels.length > 0 && (!symbol || labels.some((r) => bare(r.label) === bare(symbol)));
}

async function ask(db, root, { q, expect }, options) {
  const text = await context(db, root, q, options);
  const ranked = (await locate(db, root, q, options)).slice(0, 5);
  const query = scoreNodes(db, queryTerms(q)).ranked.slice(0, 5).map(([, id]) => {
    const n = db.node(id);
    return { file: n.source_file, label: n.label };
  });
  return {
    recall1: ranked.slice(0, 1).some((r) => matches(r, expect)),
    recall5: ranked.some((r) => matches(r, expect)),
    query5: query.some((r) => matches(r, expect)),
    attached: text !== '',
    correct: expect.some((e) => text.includes(e.file) && (!e.symbol || text.includes(bare(e.symbol)))),
    chars: text.length,
  };
}

function summarize(results) {
  const positives = results.filter((r) => r.expect.length);
  const negatives = results.filter((r) => !r.expect.length);
  const share = (list, key) => (list.length ? list.filter((r) => r[key]).length / list.length : 0);
  const attached = results.filter((r) => r.attached);
  return {
    questions: positives.length,
    recall1: share(positives, 'recall1'),
    recall5: share(positives, 'recall5'),
    query5: share(positives, 'query5'),
    attached: share(positives, 'attached'),
    correct: share(positives, 'correct'),
    avgChars: attached.length ? Math.round(attached.reduce((n, r) => n + r.chars, 0) / attached.length) : 0,
    negatives: negatives.length,
    irrelevant: share(negatives, 'attached'),
  };
}

/** evaluate(target) -> {sets, repos, missing, results}. `target` is a questions directory or one .jsonl file inside it. */
export async function evaluate(target, { tde } = {}) {
  const isFile = target.endsWith('.jsonl');
  const dir = path.resolve(isFile ? path.dirname(target) : target);
  const files = isFile ? [path.basename(target)] : fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort();
  const repos = JSON.parse(fs.readFileSync(path.join(dir, 'repos.json'), 'utf8'));
  const results = [];
  const missing = [];
  for (const file of files) {
    const name = path.basename(file, '.jsonl');
    if (!repos[name]) throw new Error(`repos.json has no path for "${name}"`);
    const root = fs.realpathSync(expand(repos[name], dir));
    await build(root);
    const outDir = path.join(root, DEFAULT_OUT_DIR);
    const db = openIndex(outDir);
    if (tde) {
      const vectors = await indexVectors(db, root, outDir, tde);
      if (vectors.error) throw new Error(`tde: ${vectors.error}`);
    }
    for (const line of fs.readFileSync(path.join(dir, file), 'utf8').split('\n').filter(Boolean)) {
      const question = JSON.parse(line);
      for (const e of question.expect) if (!exists(db, e)) missing.push(`${name}: ${e.file} ${e.symbol ?? ''}`.trim());
      results.push({ ...question, repo: name, ...(await ask(db, root, question, { tde, outDir })) });
    }
    db.close();
  }
  const group = (key) => Object.fromEntries([...new Set(results.map((r) => r[key]))].map((v) => [v, summarize(results.filter((r) => r[key] === v))]));
  return { sets: group('set'), repos: group('repo'), missing, results };
}

const pct = (n) => `${Math.round(n * 100)} %`;
const COLUMNS = [
  ['questions', (s) => s.questions], ['recall@1', (s) => pct(s.recall1)], ['recall@5', (s) => pct(s.recall5)],
  ['query@5', (s) => pct(s.query5)], ['attached', (s) => pct(s.attached)], ['correct', (s) => pct(s.correct)],
  ['chars', (s) => s.avgChars], ['irrelevant', (s) => (s.negatives ? `${pct(s.irrelevant)} of ${s.negatives}` : '-')],
];

export function formatReport({ sets, repos, missing }) {
  const table = (title, groups) => [
    `| ${title} | ${COLUMNS.map(([h]) => h).join(' | ')} |`,
    `|---|${COLUMNS.map(() => '---').join('|')}|`,
    ...Object.entries(groups).map(([name, s]) => `| ${name} | ${COLUMNS.map(([, cell]) => cell(s)).join(' | ')} |`),
  ].join('\n');
  const parts = [table('set', sets), table('repo', repos)];
  if (missing.length) parts.push(`targets not found in the index:\n  ${missing.join('\n  ')}`);
  return parts.join('\n\n');
}
