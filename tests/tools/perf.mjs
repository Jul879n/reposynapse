#!/usr/bin/env node
// Mide un comando del CLI 3 veces: mediana de reloj, RSS máximo y bytes de stdout.
// uso: node tests/tools/perf.mjs --cli <bin> --root <proyecto> --cmd "<args>" [--rm <dir>]   (--rm: borra <dir> antes de cada corrida, para medir en frío; macOS: usa /usr/bin/time -l)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const arg = (name) => process.argv[process.argv.indexOf(`--${name}`) + 1];
const cli = path.resolve(arg('cli'));
const root = path.resolve(arg('root'));
const cmd = arg('cmd');
const args = (cmd.match(/"[^"]*"|\S+/g) ?? []).map((a) => a.replace(/^"(.*)"$/, '$1'));

const rm = process.argv.includes('--rm') ? path.resolve(arg('rm')) : null;

const runs = [];
for (let i = 0; i < 3; i++) {
  if (rm) fs.rmSync(rm, { recursive: true, force: true });
  const t0 = process.hrtime.bigint();
  const r = spawnSync('/usr/bin/time', ['-l', process.execPath, cli, ...args], { cwd: root, maxBuffer: 1 << 28 });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  if (r.status !== 0) throw new Error(`falló (${r.status}): ${r.stderr}`);
  const rss = Number(/(\d+)\s+maximum resident set size/.exec(String(r.stderr))[1]) / 1048576;
  runs.push({ ms, rss, bytes: r.stdout.length });
}
const ms = runs.map((r) => r.ms).sort((a, b) => a - b)[1];
console.log(JSON.stringify({ cmd, ms_median: Math.round(ms), rss_mb_max: Math.round(Math.max(...runs.map((r) => r.rss))), stdout_bytes: runs[2].bytes }));
