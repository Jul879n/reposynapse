// Questions the graph answers without reading code: what is in the project, what a change reaches,
// which tests cover a symbol and how it got here.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const MAP_CHARS = 2000; // about 500 tokens
const DEPENDS = "('calls','references','imports','uses','extends','implements','inherits')";
const isTest = (file) => /(^|\/)(tests?|__tests__|spec)\/|[._](test|spec)\.\w+$/.test(file);
const bare = (label) => String(label).replace(/\(\)$/, '').replace(/^\./, '');

const definitions = (db, name) => db.db
  .prepare('SELECT n, label, file, line, end_line FROM nodes WHERE label IN (?, ?, ?, ?) AND end_line IS NOT NULL')
  .all(name, `${name}()`, `.${name}()`, `.${name}`);

/** Folders by size and the most connected symbols. */
export function projectMap(db) {
  const folders = db.db.prepare("SELECT file, COUNT(*) AS symbols FROM nodes WHERE file <> '' AND line IS NOT NULL GROUP BY file").all();
  const byDir = new Map();
  for (const f of folders) {
    if (isTest(f.file)) continue;
    const dir = f.file.includes('/') ? `${path.posix.dirname(f.file)}/` : './';
    const d = byDir.get(dir) ?? { files: 0, symbols: 0 };
    byDir.set(dir, { files: d.files + 1, symbols: d.symbols + f.symbols });
  }
  const dirs = [...byDir].sort((a, b) => b[1].symbols - a[1].symbols).slice(0, 12)
    .map(([dir, d]) => `  ${dir} ${d.symbols} symbols in ${d.files} files`);
  const top = db.db.prepare('SELECT label, file, line FROM nodes WHERE end_line > line AND callable = 1 ORDER BY degree DESC LIMIT 60').all()
    .filter((s) => !isTest(s.file)).slice(0, 15).map((s) => `  ${s.label} ${s.file}:${s.line}`);
  return `folders:\n${dirs.join('\n')}\nmost connected:\n${top.join('\n')}`.slice(0, MAP_CHARS);
}

/** Everything that depends on a symbol, directly or through others. -> {targets, callers} | null */
export function impact(db, name, { depth = 3, limit = 40 } = {}) {
  const targets = definitions(db, bare(name));
  if (!targets.length) return null;
  const incoming = db.db.prepare(`SELECT s.n, s.label, s.file, s.line FROM edges e JOIN nodes s ON s.n = e.a WHERE e.b = ? AND e.rel IN ${DEPENDS}`);
  const seen = new Set(targets.map((t) => t.n));
  const callers = [];
  let frontier = [...seen];
  for (let d = 1; d <= depth && frontier.length && callers.length < limit; d++) {
    const next = [];
    for (const n of frontier) {
      for (const c of incoming.all(n)) {
        // a file importing the symbol is already represented by the functions in it that call it
        if (seen.has(c.n) || c.label === path.posix.basename(c.file)) continue;
        seen.add(c.n);
        next.push(c.n);
        if (callers.length < limit) callers.push({ label: c.label, file: c.file, line: c.line, depth: d });
      }
    }
    frontier = next;
  }
  return { targets, callers };
}

/** Test files that exercise a symbol: through the graph, or by naming it or one of its direct callers. */
export function relatedTests(db, root, name) {
  const hit = impact(db, name, { depth: 2, limit: 200 });
  if (!hit) return [];
  const names = [bare(name), ...hit.callers.filter((c) => c.depth === 1 && !isTest(c.file)).map((c) => bare(c.label))];
  const mentions = new RegExp(`\\b(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`);
  const linked = new Set(hit.callers.filter((c) => isTest(c.file)).map((c) => c.file));
  const found = [];
  for (const { file } of db.db.prepare("SELECT DISTINCT file FROM nodes WHERE file <> ''").all()) {
    if (!isTest(file)) continue;
    let lines;
    try { lines = fs.readFileSync(path.join(root, file), 'utf8').split('\n'); } catch { continue; }
    const at = lines.findIndex((l) => !/^\s*import /.test(l) && mentions.test(l));
    if (at >= 0 || linked.has(file)) found.push({ file, line: at + 1 || 1 });
  }
  return found.sort((a, b) => a.file.localeCompare(b.file));
}

/** Commits that touched the lines of a symbol, newest first. */
export function history(db, root, name, { limit = 10 } = {}) {
  const blocks = definitions(db, bare(name)).slice(0, 3).map((d) => {
    const head = `${d.file}:L${d.line}-${d.end_line} ${d.label}`;
    try {
      const log = execFileSync('git', ['log', `-L${d.line},${d.end_line}:${d.file}`, '-s', '--format=%h %ad %an: %s', '--date=short', '-n', String(limit)], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      return `${head}\n${log.trim().split('\n').filter(Boolean).map((l) => `  ${l}`).join('\n')}`;
    } catch {
      return `${head}\n  no git history (not committed yet, or not a git repository)`;
    }
  });
  return blocks.join('\n\n');
}
