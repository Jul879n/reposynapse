import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { classifyFiles, scopeOf, suggestCommit, formatCommitKind } from '../src/commitkind.js';
import { main } from '../src/cli.js';

const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, stdio: 'ignore' });
const mod = (...files) => files.map((file) => ({ status: 'M', file }));

// Fake tde /v1/ask: records request bodies and answers with a fixed decision.
function fakeTde(answer) {
  const bodies = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      bodies.push({ url: req.url, ...JSON.parse(body) });
      res.end(JSON.stringify({ choice: answer.choice, confidence: answer.confidence, abstain: !!answer.abstain, threshold: 0.6, probs: [[answer.choice, answer.confidence]] }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, bodies, url: `http://127.0.0.1:${server.address().port}` })));
}

function repo(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-ck-')));
  git(root, 'init', '-q');
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'init');
  return root;
}

test('heuristics: single-kind changes map to their conventional type', () => {
  assert.equal(classifyFiles(mod('tests/a.test.js', 'src/__tests__/b.js')).type, 'test');
  assert.equal(classifyFiles(mod('README.md', 'docs/guide.md')).type, 'docs');
  assert.equal(classifyFiles(mod('.github/workflows/ci.yml')).type, 'ci');
  assert.equal(classifyFiles(mod('package.json', 'package-lock.json')).type, 'build');
  assert.equal(classifyFiles(mod('.gitignore')).type, 'chore');
  assert.equal(classifyFiles(mod('src/ui.css')).type, 'style');
  const feat = classifyFiles([{ status: 'A', file: 'src/new.js' }, { status: 'M', file: 'tests/new.test.js' }]);
  assert.equal(feat.type, 'feat');
  assert.equal(feat.decisive, false);
  assert.equal(classifyFiles(mod('src/a.js')).type, 'fix');
  assert.equal(classifyFiles(mod('README.md', 'package.json')).type, 'chore');
});

test('scope: most common top-level area, with src/<file> naming the file', () => {
  assert.equal(scopeOf(['src/cli.js']), 'cli');
  assert.equal(scopeOf(['src/lang/x.js', 'src/lang/y.js', 'src/cli.js']), 'lang');
  assert.equal(scopeOf(['packages/web/src/a.js', 'packages/web/b.js']), 'web');
  assert.equal(scopeOf(['tests/risk.test.js']), 'risk');
  assert.equal(scopeOf(['package.json', 'package-lock.json']), 'deps');
  assert.equal(scopeOf(['README.md']), 'readme');
  assert.equal(scopeOf([]), '');
});

test('suggestCommit reads git diff, --staged reads the index, and non-repos give nothing', async () => {
  const root = repo({ 'src/cli.js': 'a\n', 'tests/cli.test.js': 'a\n' });
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-ck-plain-'));
  try {
    fs.appendFileSync(path.join(root, 'tests/cli.test.js'), 'b\n');
    fs.appendFileSync(path.join(root, 'src/cli.js'), 'b\n');
    git(root, 'add', 'tests/cli.test.js');
    const staged = await suggestCommit({ root, staged: true, tde: null });
    assert.deepEqual([staged.type, staged.scope, staged.source], ['test', 'cli', 'heuristic']);
    const unstaged = await suggestCommit({ root, staged: false, tde: null });
    assert.deepEqual(unstaged.files, ['src/cli.js']);
    assert.equal(formatCommitKind(staged), 'test(cli): \n(heuristic)');
    const none = await suggestCommit({ root: plain, staged: false, tde: null });
    assert.equal(none.type, null);
    assert.match(formatCommitKind(none), /sin cambios/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(plain, { recursive: true, force: true });
  }
});

test('tde: only ambiguous changes are classified, via /v1/ask with the commit_type task; a doubtful answer is ignored', async () => {
  const root = repo({ 'src/a.js': 'a\n', 'README.md': 'a\n' });
  const sure = await fakeTde({ choice: 'perf', confidence: 0.9 });
  const unsure = await fakeTde({ choice: 'perf', confidence: 0.3 });
  try {
    fs.appendFileSync(path.join(root, 'src/a.js'), 'b\n');
    const r = await suggestCommit({ root, staged: false, tde: { url: sure.url, token: '' } });
    assert.deepEqual([r.type, r.source], ['perf', 'tde']);
    assert.equal(sure.bodies[0].url, '/v1/ask');
    assert.equal(sure.bodies[0].task, 'commit_type');
    assert.ok(sure.bodies[0].options.includes('perf') && sure.bodies[0].options.length === 10);
    assert.match(sure.bodies[0].state, /src\/a\.js/);
    const doubt = await suggestCommit({ root, staged: false, tde: { url: unsure.url, token: '' } });
    assert.deepEqual([doubt.type, doubt.source], ['fix', 'heuristic']);
    const dead = await suggestCommit({ root, staged: false, tde: { url: 'http://127.0.0.1:1', token: '' } });
    assert.deepEqual([dead.type, dead.source], ['fix', 'heuristic']);
    // decisive heuristics never call the server
    fs.appendFileSync(path.join(root, 'README.md'), 'b\n');
    git(root, 'add', 'README.md');
    const calls = sure.bodies.length;
    const docs = await suggestCommit({ root, staged: true, tde: { url: sure.url, token: '' } });
    assert.deepEqual([docs.type, docs.source], ['docs', 'heuristic']);
    assert.equal(sure.bodies.length, calls);
  } finally {
    sure.server.close();
    unsure.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('tde: an API key in a file name never reaches the server', async () => {
  const key = `sk-ant-api03-${'a1B2c3D4'.repeat(6)}`;
  const root = repo({ 'src/a.js': 'a\n' });
  const tde = await fakeTde({ choice: 'feat', confidence: 0.9 });
  try {
    fs.writeFileSync(path.join(root, 'src', `${key}.js`), 'x\n');
    git(root, 'add', '.');
    const r = await suggestCommit({ root, staged: true, tde: { url: tde.url, token: '' } });
    assert.equal(tde.bodies.length, 1);
    assert.ok(!JSON.stringify(tde.bodies).includes(key));
    assert.equal(r.source, 'tde');
  } finally {
    tde.server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('commit-kind CLI prints the conventional prefix and exits 1 when nothing changed', async () => {
  const root = repo({ 'src/cli.js': 'a\n' });
  try {
    assert.equal(await main(['commit-kind'], { cwd: root, stdout: () => {} }), 1);
    fs.appendFileSync(path.join(root, 'src/cli.js'), 'b\n');
    git(root, 'add', '.');
    let text = '';
    assert.equal(await main(['commit-kind', '--staged'], { cwd: root, stdout: (s) => { text += s; } }), 0);
    assert.equal(text, 'fix(cli): \n(heuristic)\n');
    let json = '';
    await main(['commit-kind', '--staged', '--json'], { cwd: root, stdout: (s) => { json += s; } });
    assert.equal(JSON.parse(json).source, 'heuristic');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
