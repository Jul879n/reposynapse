import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { build } from '../src/pipeline.js';
import { scoreFiles, changedFiles, formatRisk } from '../src/risk.js';
import { main } from '../src/cli.js';

const bin = fileURLToPath(new URL('../bin/reposynapse.js', import.meta.url));
const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, stdio: 'ignore' });

const FILES = {
  'package.json': '{}',
  'src/auth.js': 'export function loginUser(user) {\n  return user;\n}\n',
  'src/a.js': 'import { loginUser } from "./auth.js";\nexport function pageA() {\n  return loginUser(1);\n}\n',
  'src/b.js': 'import { loginUser } from "./auth.js";\nexport function pageB() {\n  return loginUser(2);\n}\n',
  'src/c.js': 'import { loginUser } from "./auth.js";\nexport function pageC() {\n  return loginUser(3);\n}\n',
  'src/util.js': 'export function addNumbers(a, b) {\n  return a + b;\n}\n',
  'tests/util.test.js': 'import { addNumbers } from "../src/util.js";\naddNumbers(1, 2);\n',
};

async function project() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-risk-')));
  for (const [file, text] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  await build(root);
  return { root, outDir: path.join(root, '.reposynapse') };
}

test('risk: sensitive, untested, widely used files score high; covered plain files score low', async () => {
  const { root, outDir } = await project();
  try {
    const [auth, util] = scoreFiles({ root, outDir, files: ['src/auth.js', 'src/util.js'] });
    assert.equal(auth.label, 'high');
    assert.equal(util.label, 'low');
    assert.ok(auth.score > util.score && auth.score <= 1 && util.score >= 0);
    assert.ok(auth.reasons.some((r) => /sensible|sensitive/i.test(r)));
    assert.ok(auth.reasons.some((r) => /sin tests/.test(r)));
    assert.ok(auth.reasons.some((r) => /3 archivos/.test(r)), auth.reasons.join('|'));
    assert.ok(!util.reasons.some((r) => /sin tests/.test(r)));
    assert.match(formatRisk([auth, util]), /high .*src\/auth\.js/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('risk: without an index it degrades to the path signal and never throws', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-risk-noidx-'));
  try {
    const [r] = scoreFiles({ root, outDir: path.join(root, '.reposynapse'), files: ['src/payment/checkout.js'] });
    assert.ok(r.score > 0);
    assert.ok(r.reasons.some((x) => /sensible|sensitive/i.test(x)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('risk: changedFiles reads git diff HEAD and is silent outside a repo', async () => {
  const { root } = await project();
  try {
    assert.deepEqual(changedFiles(root), []);
    git(root, 'init', '-q');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'init');
    fs.appendFileSync(path.join(root, 'src/auth.js'), '// touched\n');
    assert.deepEqual(changedFiles(root), ['src/auth.js']);
    let text = '';
    assert.equal(await main(['risk'], { cwd: root, stdout: (s) => { text += s; } }), 0);
    assert.match(text, /src\/auth\.js/);
    let json = '';
    await main(['risk', 'src/util.js', '--json'], { cwd: root, stdout: (s) => { json += s; } });
    assert.equal(JSON.parse(json).results[0].file, 'src/util.js');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('risk: note --hook adds a high-risk line next to the twin-file message in one JSON output', async () => {
  const { root } = await project();
  const twin = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-risk-twin-')));
  try {
    fs.mkdirSync(path.join(twin, 'src'));
    fs.writeFileSync(path.join(twin, 'src/auth.js'), 'export function other() {}\n');
    fs.writeFileSync(path.join(twin, 'package.json'), '{}');
    fs.writeFileSync(path.join(root, '.reposynapse', 'links.json'), JSON.stringify({ repos: [twin] }));
    const file = path.join(root, 'src/auth.js');
    const input = JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: file }, cwd: root, session_id: 's' });
    const out = execFileSync('node', [bin, 'note', '--hook'], { input, cwd: root, encoding: 'utf8' });
    const ctx = JSON.parse(out).hookSpecificOutput.additionalContext;
    assert.match(ctx, /riesgo alto en src\/auth\.js: .*; revisa tests relacionados/);
    assert.match(ctx, /repo enlazado/);
    // a low-risk edit adds nothing
    const calm = execFileSync('node', [bin, 'note', '--hook'], { input: JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: path.join(root, 'src/util.js') }, cwd: root }), cwd: root, encoding: 'utf8' });
    assert.equal(calm, '');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(twin, { recursive: true, force: true });
  }
});
