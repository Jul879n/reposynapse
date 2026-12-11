// Optional second opinion: when ranking is not sure, a small LLM picks the symbol that answers the question.
// Off by default (it costs tokens and a few seconds). Enable with `reposynapse config rerank haiku`.
import fs from 'node:fs';
import path from 'node:path';
import { configFile, readConfig } from './config.js';
import { execFile } from 'node:child_process';

export const MODES = ['off', 'haiku'];

export function rerankMode(env = process.env) {
  const mode = env.REPOSYNAPSE_RERANK ?? readConfig(env).rerank;
  return MODES.includes(mode) ? mode : 'off';
}

export function setRerankMode(mode, env = process.env) {
  const file = configFile(env);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ ...readConfig(env), rerank: mode }, null, 2)}\n`);
  return file;
}

/** pickWith(ask) -> rerank(question, candidates) -> index of the chosen candidate, or -1. */
export const pickWith = (ask) => async (question, candidates) => {
  const list = candidates.map((c, i) => `${i + 1}. ${c.label} — ${c.file} — ${c.signature.trim().slice(0, 120)}`).join('\n');
  try {
    const answer = await ask(`Which symbol answers the question? Reply with its number only, or 0 if none or if the message is not a question about code.\n\nQuestion: ${question.slice(0, 500)}\n\n${list}`);
    const n = Number(/^\s*(\d+)/.exec(answer)?.[1] ?? 0);
    return n >= 1 && n <= candidates.length ? n - 1 : -1;
  } catch {
    return -1;
  }
};

// No project settings, hooks or MCP in the child: its own prompt hook would call the reranker again.
const askHaiku = (prompt) => new Promise((resolve, reject) => {
  const args = ['-p', prompt, '--model', 'haiku', '--setting-sources', '', '--strict-mcp-config'];
  const child = execFile('claude', args, { timeout: 4000, env: { ...process.env, REPOSYNAPSE_RERANK: 'off' } }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  child.stdin?.end();
});

export const reranker = (env = process.env) => (rerankMode(env) === 'haiku' ? pickWith(askHaiku) : undefined);
