import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collectFiles, parseIgnoreLine } from '../src/detect.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-detect-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function project(name, files) {
  const root = path.join(tmp, name);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return root;
}
const rels = (root, opts) => collectFiles(root, opts).map((f) => f.rel);

test('extensiones → lang y orden determinista', () => {
  const root = project('langs', {
    '.git/HEAD': '', 'b.ts': '', 'a.js': '', 'c.jsx': '', 'd.mjs': '', 'e.cjs': '', 'f.mts': '', 'g.cts': '',
    'h.tsx': '', 'i.py': '', 'j.php': '', 'Upper.PY': '', 'view.blade.php': '', 'README.md': '', 'x.go': '', 'notes.txt': '',
  });
  const got = collectFiles(root);
  assert.deepEqual(got.map((f) => [f.rel, f.lang]), [
    ['README.md', 'markdown'], ['Upper.PY', 'python'], ['a.js', 'javascript'], ['b.ts', 'typescript'], ['c.jsx', 'javascript'],
    ['d.mjs', 'javascript'], ['e.cjs', 'javascript'], ['f.mts', 'typescript'], ['g.cts', 'typescript'],
    ['h.tsx', 'tsx'], ['i.py', 'python'], ['j.php', 'php'],
    ['x.go', 'go'],
  ]);
  assert.equal(got[1].abs, path.join(fs.realpathSync(root), 'Upper.PY'));
});

test('_SKIP_DIRS, venv con marcadores, sensibles y symlinks', () => {
  const root = project('skips', {
    '.git/HEAD': '',
    'node_modules/x/index.js': '', 'dist/out.js': '', 'pkg.egg-info/a.py': '', 'my_venv/a.py': '',
    '.claude/worktrees/w/a.ts': '', '.github/scripts/ok.js': '',
    'env/pyvenv.cfg': '', 'env/lib.py': '', 'tools/env/real.py': '',
    '__tests__/snapshots/a.ts': '', 'app/snapshots/real.ts': '',
    '.env.js': '', '.ssh/tool.py': '', 'secrets/handler.py': '', 'src/main.ts': '',
  });
  fs.symlinkSync(path.join(root, 'src'), path.join(root, 'linked'));
  assert.deepEqual(rels(root), [
    '.github/scripts/ok.js', 'app/snapshots/real.ts', 'secrets/handler.py', 'src/main.ts', 'tools/env/real.py',
  ]);
});

test('.gitignore anidado, negación, exclusión del padre, info/exclude, .reposynapseignore y extraIgnore', () => {
  const root = project('ignores', {
    '.git/info/exclude': 'local-only.py\n',
    '.gitignore': 'generated/\n*.tmp.js\n!important.tmp.js\n!generated/keep.ts\n',
    '.reposynapseignore': 'scratch.ts  # comentario en línea\n',
    'a.ts': '', 'x.tmp.js': '', 'important.tmp.js': '', 'local-only.py': '', 'scratch.ts': '',
    'generated/keep.ts': '', 'generated/other.ts': '',
    'sub/.gitignore': '*.gen.ts\n/only-here.ts\n',
    'sub/a.gen.ts': '', 'sub/only-here.ts': '', 'sub/deep/only-here.ts': '', 'sub/deep/b.gen.ts': '',
    'a.gen.ts': '', 'only-here.ts': '', 'drop/me.py': '', 'keep.py': '',
  });
  assert.deepEqual(rels(root, { extraIgnore: ['drop/'] }), [
    'a.gen.ts', 'a.ts', 'important.tmp.js', 'keep.py', 'only-here.ts', 'sub/deep/only-here.ts',
  ]);
});

test('.gitignore de ancestros hasta la raíz VCS', () => {
  const repo = project('ancestors', {
    '.git/HEAD': '', '.gitignore': 'ignored-*.ts\npkg/skip/\n',
    'pkg/ok.ts': '', 'pkg/ignored-1.ts': '', 'pkg/skip/x.ts': '',
  });
  assert.deepEqual(rels(path.join(repo, 'pkg')), ['ok.ts']);
});

test('parseIgnoreLine replica _parse_gitignore_line', () => {
  assert.equal(parseIgnoreLine('# comentario'), '');
  assert.equal(parseIgnoreLine('   '), '');
  assert.equal(parseIgnoreLine('  foo/ # nota'), 'foo/');
  assert.equal(parseIgnoreLine('path#hash.py'), 'path#hash.py');
  assert.equal(parseIgnoreLine('\\#lit'), '#lit');
  assert.equal(parseIgnoreLine('trail   '), 'trail');
  assert.equal(parseIgnoreLine('esc\\ '), 'esc\\ ');
});

test('ignora .reposynapse (salida propia) y .reposynapse-graph (versiones anteriores)', () => {
  const root = project('own-out', { 'a.ts': '', '.reposynapse-graph/x.js': '', '.reposynapse/y.js': '' });
  assert.deepEqual(rels(root), ['a.ts']);
});

test('excluye terceros por defecto; la negación en .reposynapseignore y vendor:false los reactivan', () => {
  const root = new URL('./fixtures/vendor/', import.meta.url).pathname;
  assert.deepEqual(rels(root), ['app/main.js', 'wp-content/plugins/propio/q.php']);
  assert.deepEqual(rels(root, { vendor: false }), [
    'app/main.js', 'app/x.min.js', 'vendor/acme/a.php', 'wp-content/plugins/propio/q.php', 'wp-content/plugins/tercero/p.php',
  ]);
});
