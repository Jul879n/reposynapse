// What gets attached and what the agent ends up opening, per project and only on this machine.
// It feeds `stats` and nudges ranking toward the files that proved useful.
import fs from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 1_000_000;
const statsFile = (outDir) => path.join(outDir, 'stats.jsonl');

export function record(outDir, event) {
  try {
    const file = statsFile(outDir);
    // old events are dropped rather than letting the log grow forever
    if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) {
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      fs.writeFileSync(file, lines.slice(lines.length >> 1).join('\n'));
    }
    fs.appendFileSync(file, `${JSON.stringify({ t: Date.now(), ...event })}\n`);
  } catch { /* statistics never get in the way */ }
}

/** Counts one use of search, symbol or outline, only for projects that have an index. */
export function countCall(outDir, tool) {
  if (fs.existsSync(path.join(outDir, 'index.db'))) record(outDir, { type: 'call', tool });
}

function events(outDir) {
  let text = '';
  try { text = fs.readFileSync(statsFile(outDir), 'utf8'); } catch { return []; }
  return text.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}

export function summary(outDir) {
  const all = events(outDir);
  const attach = all.map((e, i) => ({ ...e, i })).filter((e) => e.type === 'attach');
  const used = attach.filter((a) => all.slice(a.i + 1).some((e) => e.type === 'use' && e.session === a.session && a.files.includes(e.file)));
  const calls = { search: 0, symbol: 0, outline: 0 };
  for (const e of all) if (e.type === 'call' && Object.hasOwn(calls, e.tool)) calls[e.tool]++;
  return {
    calls,
    attachments: attach.length,
    used: used.length,
    avgChars: attach.length ? Math.round(attach.reduce((n, a) => n + a.chars, 0) / attach.length) : 0,
    reads: all.filter((e) => e.type === 'use').length,
  };
}

/** Map file -> multiplier in [1, 1.3] by how often it was opened. */
export function fileWeights(outDir) {
  const counts = new Map();
  for (const e of events(outDir)) if (e.type === 'use') counts.set(e.file, (counts.get(e.file) ?? 0) + 1);
  return new Map([...counts].map(([file, n]) => [file, 1 + Math.min(0.3, Math.log1p(n) / 10)]));
}

export function linkedRepos(outDir, root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(outDir, 'links.json'), 'utf8')).repos.map((r) => path.resolve(root, r)).filter((r) => fs.existsSync(r));
  } catch {
    return [];
  }
}
