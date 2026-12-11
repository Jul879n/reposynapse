// Suggests a conventional-commit type and scope from the changed files. Heuristics decide the clear cases;
// for ambiguous code changes a tde server may answer through POST /v1/ask with the `commit_type` task
// (verified in typed-decision-engine: serve.rs `ask` and tools/agent/tde-client.mjs `classify`).
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ensureLocal } from './semantic.js';
import { redact } from './redact.js';

export const TYPES = ['feat', 'fix', 'docs', 'test', 'refactor', 'chore', 'perf', 'build', 'ci', 'style'];
const TDE_TIMEOUT_MS = 2000;
const MAX_LISTED = 50;
const DEFAULT_THRESHOLD = 0.6; // tde's own default when the answer carries none

const CI = /(^|\/)(\.github\/workflows\/|\.circleci\/|\.gitlab-ci\.ya?ml$|Jenkinsfile$|azure-pipelines\.ya?ml$|\.travis\.yml$)/;
const TEST = /(^|\/)(tests?|__tests__|spec)\/|[._](test|spec)\.\w+$/;
const DOCS = /(^|\/)docs?\/|\.(md|mdx|rst|txt)$|(^|\/)(README|LICENSE|CHANGELOG|CONTRIBUTING)(\.\w+)?$/i;
const MANIFEST = /(^|\/)(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.(toml|lock)|composer\.(json|lock)|pyproject\.toml|poetry\.lock|requirements[\w.-]*\.txt|go\.(mod|sum)|Gemfile(\.lock)?|Dockerfile|Makefile)$/;
const CONFIG = /(^|\/)\.[\w.-]+$|\.config\.\w+$|(^|\/)tsconfig[\w.-]*\.json$/;
const STYLE = /\.(css|scss|sass|less)$/;
const GENERIC_DIRS = new Set(['src', 'lib', 'app', 'tests', 'test', '__tests__', 'spec', 'docs', 'doc', '.github']);
const WORKSPACES = new Set(['packages', 'apps', 'crates', 'modules']);

function kindOf(file) {
  if (CI.test(file)) return 'ci';
  if (TEST.test(file)) return 'test';
  if (MANIFEST.test(file)) return 'manifest';
  if (DOCS.test(file)) return 'docs';
  if (STYLE.test(file)) return 'style';
  if (CONFIG.test(file)) return 'config';
  return 'code';
}

const SINGLE = { test: 'test', docs: 'docs', ci: 'ci', manifest: 'build', config: 'chore', style: 'style' };

/** classifyFiles([{status, file}]) -> {type, decisive}. decisive=false means a model may do better than the guess. */
export function classifyFiles(entries) {
  const kinds = new Set(entries.map((e) => kindOf(e.file)));
  if (!kinds.has('code')) return { type: kinds.size === 1 ? SINGLE[[...kinds][0]] : 'chore', decisive: true };
  const added = entries.some((e) => e.status === 'A' && kindOf(e.file) === 'code');
  return { type: added ? 'feat' : 'fix', decisive: false };
}

function tokenOf(file) {
  const parts = file.split('/');
  if (parts.length === 1 && MANIFEST.test(file)) return 'deps';
  if (WORKSPACES.has(parts[0]) && parts.length > 2) return parts[1];
  while (parts.length > 1 && GENERIC_DIRS.has(parts[0])) parts.shift();
  if (parts.length > 1) return parts[0];
  return parts[0].replace(/\.(test|spec)(?=\.\w+$)/, '').replace(/\.\w+$/, '').toLowerCase();
}

/** The most common area among the changed files; ties go to the alphabetically first. */
export function scopeOf(files) {
  const counts = new Map();
  for (const f of files) counts.set(tokenOf(f), (counts.get(tokenOf(f)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? '';
}

/** Changed files as [{status, file}] from git; [] outside a repo. */
export function changedEntries(root, staged) {
  try {
    const out = execFileSync('git', ['diff', ...(staged ? ['--cached'] : []), '--name-status', '-z', '--no-renames'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
    const tokens = out.split('\0');
    const entries = [];
    for (let i = 0; i + 1 < tokens.length; i += 2) entries.push({ status: tokens[i][0], file: tokens[i + 1] });
    return entries;
  } catch {
    return [];
  }
}

async function askTde(client, entries) {
  try {
    await ensureLocal(client, 0);
    const state = redact(`changed files:\n${entries.slice(0, MAX_LISTED).map((e) => `${e.status} ${e.file}`).join('\n')}`);
    const res = await fetch(`${client.url}/v1/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(client.token ? { authorization: `Bearer ${client.token}` } : {}) },
      body: JSON.stringify({ state, task: 'commit_type', options: TYPES }),
      signal: AbortSignal.timeout(TDE_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const j = await res.json();
    const answer = j.choice ?? [...(j.probs ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0];
    const sure = !j.abstain && j.confidence >= (j.threshold ?? DEFAULT_THRESHOLD);
    return sure && TYPES.includes(answer) ? answer : null;
  } catch {
    return null;
  }
}

/** suggestCommit({root, staged, tde}) -> {type|null, scope, source, files}. Never throws. */
export async function suggestCommit({ root, staged = false, tde = null }) {
  const entries = changedEntries(root, staged);
  const files = entries.map((e) => e.file);
  if (!entries.length) return { type: null, scope: '', source: 'heuristic', files };
  const guess = classifyFiles(entries);
  const answer = !guess.decisive && tde ? await askTde(tde, entries) : null;
  return { type: answer ?? guess.type, scope: scopeOf(files), source: answer ? 'tde' : 'heuristic', files };
}

export const formatCommitKind = (r) => (r.type
  ? `${r.type}${r.scope ? `(${r.scope})` : ''}: \n(${r.source})`
  : 'sin cambios (usa --staged para lo que está en el índice)');
