#!/usr/bin/env node
// Tokens (≈ bytes/4) de dos tareas con las herramientas nativas vs. con reposynapse.
// uso: node tests/tools/token-bench.mjs --root <proyecto> [--dir <subcarpeta>] --out <archivo.json>   (requiere rg y un build previo)
// Tareas, deterministas: los 2 invocables más largos de cada uno de los 5 archivos de código más largos.
//  - leer:      base = Read del archivo completo          · nuevo = outline + symbol
//  - encontrar: base = rg del nombre + Read del archivo   · nuevo = query + symbol
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectFiles } from '../../src/detect.js';
import { openIndex } from '../../src/index-db.js';

const arg = (name) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : undefined);
const root = fs.realpathSync(path.resolve(arg('root')));
const dir = arg('dir') ? `${arg('dir').replace(/\/$/, '')}/` : '';
const out = path.resolve(arg('out'));
const cli = fileURLToPath(new URL('../../bin/reposynapse.js', import.meta.url));

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: root, maxBuffer: 1 << 28 });
  if (r.error || r.status > 1) throw new Error(`${cmd} ${args.join(' ')}: ${r.error?.message ?? r.stderr}`);
  return r.stdout.toString();
}
const rs = (...args) => run(process.execPath, [cli, ...args]);

const files = collectFiles(root)
  .filter((f) => f.rel.startsWith(dir))
  .map((f) => {
    const src = fs.readFileSync(f.abs);
    return { rel: f.rel, bytes: src.length, lines: src.toString().split('\n').length };
  })
  .sort((a, b) => b.lines - a.lines || (a.rel < b.rel ? -1 : 1))
  .slice(0, 5);
const db = openIndex(path.join(root, '.reposynapse'));
const pick = db.db.prepare("SELECT label, line, end_line FROM nodes WHERE file = ? AND end_line IS NOT NULL AND (callable = 1 OR label LIKE '%()') ORDER BY end_line - line DESC, line LIMIT 2");

const tasks = [];
const bytes = (s) => Buffer.byteLength(s);
for (const f of files) {
  const read = f.bytes + 7 * f.lines; // Read numera cada línea
  for (const s of pick.all(f.rel)) {
    const name = s.label.replace(/^\./, '').replace(/\(\)$/, '');
    const symbol = rs('symbol', s.label, '--file', f.rel);
    const delivered = symbol.startsWith(`${f.rel}:L`);
    const add = (flow, base, parts) => tasks.push({
      task: `${flow} ${f.rel} ${s.label}`, flow, delivered,
      base_tokens: Math.round(base / 4), new_tokens: Math.round(Object.values(parts).reduce((a, b) => a + b, 0) / 4),
      parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v / 4)])),
    });
    add('leer', read, { outline: bytes(rs('outline', f.rel)), symbol: bytes(symbol) });
    add('encontrar', bytes(run('rg', ['-n', '-i', '--', name, root])) + read, { query: bytes(rs('query', name)), symbol: bytes(symbol) });
  }
}
db.close();

const total = (list) => {
  const base = list.reduce((s, t) => s + t.base_tokens, 0);
  const neu = list.reduce((s, t) => s + t.new_tokens, 0);
  return { base, new: neu, reduction_pct: Math.round((1 - neu / base) * 1000) / 10 };
};
const totals = { leer: total(tasks.filter((t) => t.flow === 'leer')), encontrar: total(tasks.filter((t) => t.flow === 'encontrar')), combinado: total(tasks) };
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ root, dir, tasks, totals }, null, 2));
console.table(tasks.map((t) => ({ tarea: t.task, base: t.base_tokens, nuevo: t.new_tokens, entregado: t.delivered })));
console.table(totals);
