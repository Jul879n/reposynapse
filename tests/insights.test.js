import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { build } from '../src/pipeline.js';
import { openIndex } from '../src/index-db.js';
import { projectMap, impact, relatedTests, history } from '../src/insights.js';

const bin = fileURLToPath(new URL('../bin/reposynapse.js', import.meta.url));

function project() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-insights-')));
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  write('package.json', '{"type":"module"}');
  write('src/price.js', 'export function tax(x) {\n  return x * 0.19;\n}\n');
  write('src/cart.js', "import { tax } from './price.js';\nexport function total(items) {\n  return items.reduce((s, i) => s + i.price + tax(i.price), 0);\n}\n");
  write('src/checkout.js', "import { total } from './cart.js';\nexport function checkout(items) {\n  return total(items);\n}\n");
  write('tests/cart.test.js', "import { total } from '../src/cart.js';\nexport function testTotal() {\n  return total([]);\n}\n");
  return { root, write };
}

test('map, impact and related tests come from the graph', async () => {
  const { root } = project();
  try {
    await build(root);
    const db = openIndex(path.join(root, '.reposynapse'));
    const map = projectMap(db);
    assert.match(map, /src\/ .*3 files/);
    assert.match(map, /total\(\)/);
    assert.ok(map.length <= 2000);

    const hit = impact(db, 'tax');
    assert.deepEqual(hit.callers.filter((c) => !c.file.startsWith('tests/')).map((c) => [c.label, c.depth]), [['total()', 1], ['checkout()', 2]]);
    assert.equal(impact(db, 'nothingLikeThis'), null);

    assert.deepEqual(relatedTests(db, root, 'tax').map((t) => t.file), ['tests/cart.test.js']);
    db.close();
    assert.match(execFileSync('node', [bin, 'impact', 'tax'], { cwd: root, encoding: 'utf8' }), /checkout\(\)/);
    assert.match(execFileSync('node', [bin, 'map'], { cwd: root, encoding: 'utf8' }), /src\//);
    assert.match(execFileSync('node', [bin, 'tests', 'tax'], { cwd: root, encoding: 'utf8' }), /cart\.test\.js/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('history lists the commits that touched a symbol', async () => {
  const { root, write } = project();
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: root });
  try {
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'first version');
    write('src/price.js', 'export function tax(x) {\n  return x * 0.21;\n}\n');
    git('commit', '-qam', 'raise tax');
    await build(root);
    const db = openIndex(path.join(root, '.reposynapse'));
    const log = history(db, root, 'tax');
    assert.match(log, /src\/price\.js:L1-3/);
    assert.match(log, /raise tax[\s\S]*first version/);
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
