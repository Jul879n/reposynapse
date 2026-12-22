#!/usr/bin/env node
// A/B token benchmark: the same questions answered by `claude -p` with and without the reposynapse MCP server.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const LINES = [2, 4, 8, 10, 13, 15, 18, 20];
const repo = path.join(os.homedir(), 'Documents/herramientas/rsg-bench/repos/requests');
const all = fs.readFileSync(new URL('./questions/requests.jsonl', import.meta.url), 'utf8').split('\n');
const questions = LINES.map((n) => JSON.parse(all[n - 1]));

// Variables set by the calling session (plugins, hooks) must not leak into either arm.
const env = { ...process.env };
delete env.CLAUDECODE;
delete env.CLAUDE_CODE_PLUGIN_DIRS;

// AB_ARMS="old,new" compares two MCP builds (OLD_BIN = bin/reposynapse.js of the old one); AB_ROUNDS repeats the set.
const mcp = (command, args) => ['mcp__reposynapse', '--mcp-config', JSON.stringify({ mcpServers: { reposynapse: { command, args } } })];
const every = { without: [], with: mcp('reposynapse', ['mcp']), old: mcp('node', [process.env.OLD_BIN, 'mcp']), new: mcp('reposynapse', ['mcp']) };
// The prompt hook answers from the attached code: with the MCP server as a fallback, or without it.
const hook = ['--settings', JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'reposynapse context --hook --code', timeout: 10 }] }] } })];
every.hook = [...every.new, ...hook];
every.hookonly = hook;
const arms = Object.fromEntries((process.env.AB_ARMS ?? 'without,with').split(',').map((a) => [a, every[a]]));
const rounds = Number(process.env.AB_ROUNDS ?? 1);
let isolation = ['--setting-sources', 'project,local'];

function run(question, extra) {
  const args = ['-p', `${question} Answer with the file path and function name.`, '--model', 'sonnet', '--output-format', 'json',
    ...isolation, '--strict-mcp-config', '--allowedTools', 'Read', 'Grep', 'Glob', ...extra];
  let out;
  try {
    out = execFileSync('claude', args, { cwd: repo, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 600_000, maxBuffer: 1 << 26 });
  } catch (e) {
    out = e.stdout || JSON.stringify({ is_error: true, result: String(e.stderr || e.message) });
  }
  const r = JSON.parse(out);
  if (r.is_error && isolation.length && /authenticat|log ?in|api key/i.test(r.result)) {
    console.log('note: --setting-sources fails to authenticate; removed from both arms');
    isolation = [];
    return run(question, extra);
  }
  return r;
}

const totals = {};
for (const q of Array(rounds).fill(questions).flat()) {
  for (const [arm, extra] of Object.entries(arms)) {
    const r = run(q.q, extra);
    const answer = String(r.result);
    const hit = q.expect.some((e) => answer.includes(e.symbol) && answer.includes(path.basename(e.file)));
    const u = r.usage ?? {};
    const tokens = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0);
    const t = (totals[arm] ??= { runs: 0, errors: 0, hits: 0, tokens: 0, cost: 0, turns: 0, ms: 0 });
    t.runs++;
    t.errors += r.is_error ? 1 : 0;
    t.hits += hit ? 1 : 0;
    t.tokens += tokens;
    t.cost += r.total_cost_usd ?? 0;
    t.turns += r.num_turns ?? 0;
    t.ms += r.duration_ms ?? 0;
    console.error(`${arm}: ${hit ? 'hit ' : 'miss'} ${tokens} tokens — ${q.q}`);
  }
}

console.log('| arm | runs | errors | hits | tokens | cost USD | turns | duration s |');
console.log('|---|---|---|---|---|---|---|---|');
for (const [arm, t] of Object.entries(totals)) {
  console.log(`| ${arm} | ${t.runs} | ${t.errors} | ${t.hits} | ${t.tokens} | ${t.cost.toFixed(3)} | ${t.turns} | ${Math.round(t.ms / 1000)} |`);
}
