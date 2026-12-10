import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createImportResolver, stripJsonc } from '../src/resolve-imports.js';
import { collectFiles } from '../src/detect.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-imports-'));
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
const resolverFor = (root) => createImportResolver(root, collectFiles(root));

const JS = project('js', {
  '.git/HEAD': '',
  // `extends` sin extensión → se agrega .json; los paths del padre son relativos a SU dir.
  'configs/base.json': JSON.stringify({ compilerOptions: { baseUrl: '..', paths: { '@lib/*': ['src/lib/*'], '@/*': ['src/*'], '~shared': ['src/missing', 'src/shared'] } } }),
  'tsconfig.json': `{
    // JSONC: comentarios y coma final
    "extends": "./configs/base",
    "compilerOptions": {
      /* el hijo agrega un alias más específico */
      "paths": { "@lib/special": ["src/special/impl.ts"], "url": ["src/http://x"], },
    },
  }`,
  'src/lib/util.ts': '', 'src/lib/index.ts': "export * from './util';", 'src/special/impl.ts': '',
  'src/shared/index.ts': '', 'src/app/main.ts': '', 'src/esm.ts': '', 'src/comp.tsx': '',
  'src/dir/index.ts': '', 'src/helper.mjs': '', 'src/both.ts': '', 'src/both/index.ts': '',
  'legacy/jsconfig.json': JSON.stringify({ compilerOptions: { baseUrl: 'lib' } }),
  'legacy/lib/old.js': '', 'legacy/app.js': '',
  'mixed/tsconfig.json': JSON.stringify({ compilerOptions: { paths: { '#t/*': ['ts/*'] } } }),
  'mixed/jsconfig.json': JSON.stringify({ compilerOptions: { paths: { '#j/*': ['js/*'] } } }),
  'mixed/ts/a.ts': '', 'mixed/js/b.js': '', 'mixed/main.ts': '',
});

test('relativos: .js→.ts, .jsx→.tsx, extensiones, index.* y archivo antes que dir', () => {
  const r = resolverFor(JS);
  const q = (raw) => r({ fromRel: 'src/app/main.ts', raw, lang: 'typescript' });
  assert.deepEqual(q('../esm.js'), { targetRel: 'src/esm.ts', external: false, targetId: 'src_esm' });
  assert.equal(q('../comp.jsx').targetRel, 'src/comp.tsx');
  assert.equal(q('../helper').targetRel, 'src/helper.mjs');
  assert.equal(q('../dir').targetRel, 'src/dir/index.ts');
  assert.equal(q('../both').targetRel, 'src/both.ts');
  assert.equal(q('../lib').targetRel, 'src/lib/index.ts'); // barrel
  assert.deepEqual(q('./nope'), { targetRel: null, external: false, targetId: null });
});

test('tsconfig paths con extends (JSONC), patrón más específico y fallbacks', () => {
  const r = resolverFor(JS);
  const q = (raw) => r({ fromRel: 'src/app/main.ts', raw, lang: 'typescript' }).targetRel;
  assert.equal(q('@lib/util'), 'src/lib/util.ts');
  assert.equal(q('@lib/special'), 'src/special/impl.ts'); // exacto gana a comodín
  assert.equal(q('@/lib'), 'src/lib/index.ts');
  assert.equal(q('~shared'), 'src/shared/index.ts'); // segundo target
  // Paridad: el baseUrl de último recurso solo se lee del config más cercano, no de `extends`.
  assert.equal(q('src/esm'), null);
});

test('paridad: extends "./tsconfig.base" (sufijo .base) no se sigue, igual que Graphify', () => {
  const root = project('ext-dot', {
    '.git/HEAD': '', 'tsconfig.base.json': JSON.stringify({ compilerOptions: { paths: { '@x/*': ['src/*'] } } }),
    'tsconfig.json': JSON.stringify({ extends: './tsconfig.base' }), 'src/a.ts': '',
  });
  assert.equal(resolverFor(root)({ fromRel: 'src/a.ts', raw: '@x/a', lang: 'typescript' }).external, true);
});

test('jsconfig baseUrl; tsconfig gana a jsconfig en el mismo dir', () => {
  const r = resolverFor(JS);
  assert.equal(r({ fromRel: 'legacy/app.js', raw: 'old', lang: 'javascript' }).targetRel, 'legacy/lib/old.js');
  assert.equal(r({ fromRel: 'mixed/main.ts', raw: '#t/a', lang: 'typescript' }).targetRel, 'mixed/ts/a.ts');
  assert.deepEqual(r({ fromRel: 'mixed/main.ts', raw: '#j/b', lang: 'typescript' }), { targetRel: null, external: true, targetId: 'ref_j_b' });
});

test('externos → external:true con id ref_*', () => {
  const r = resolverFor(JS);
  assert.deepEqual(r({ fromRel: 'src/esm.ts', raw: 'react', lang: 'typescript' }), { targetRel: null, external: true, targetId: 'ref_react' });
  assert.equal(r({ fromRel: 'src/esm.ts', raw: 'tailwindcss/colors', lang: 'tsx' }).targetId, 'ref_tailwindcss_colors');
  assert.deepEqual(r({ fromRel: 'src/esm.ts', raw: '', lang: 'typescript' }), { targetRel: null, external: false, targetId: null });
});

test('especificador de un import multilínea se resuelve igual', () => {
  // `import {\n  a,\n  b,\n} from "@lib/util";` → el extractor entrega solo el string.
  const r = resolverFor(JS);
  assert.equal(r({ fromRel: 'src/app/main.ts', raw: '@lib/util', lang: 'typescript' }).targetRel, 'src/lib/util.ts');
});

test('workspaces npm y pnpm (exports, main, subpath)', () => {
  const npm = project('ws-npm', {
    '.git/HEAD': '',
    'package.json': JSON.stringify({ name: 'root', workspaces: ['packages/*'] }),
    'packages/ui/package.json': JSON.stringify({ name: '@acme/ui', exports: { '.': { import: './src/index.ts' }, './button': './src/button.ts', './icons/*': './src/icons/*.ts' } }),
    'packages/ui/src/index.ts': '', 'packages/ui/src/button.ts': '', 'packages/ui/src/icons/star.ts': '',
    'packages/core/package.json': JSON.stringify({ name: 'core', main: 'lib/main.js' }),
    'packages/core/lib/main.ts': '', 'packages/core/lib/extra.ts': '',
    'apps/web/app.ts': '',
  });
  const r = resolverFor(npm);
  const q = (raw) => r({ fromRel: 'apps/web/app.ts', raw, lang: 'typescript' }).targetRel;
  assert.equal(q('@acme/ui'), 'packages/ui/src/index.ts');
  assert.equal(q('@acme/ui/button'), 'packages/ui/src/button.ts');
  assert.equal(q('@acme/ui/icons/star'), 'packages/ui/src/icons/star.ts');
  assert.equal(q('core'), 'packages/core/lib/main.ts');
  assert.equal(q('core/lib/extra'), 'packages/core/lib/extra.ts');

  const pnpm = project('ws-pnpm', {
    '.git/HEAD': '',
    'pnpm-workspace.yaml': "packages:\n  - 'libs/*'\n  - '!libs/ignored'\nother: 1\n",
    'libs/a/package.json': JSON.stringify({ name: 'a' }), 'libs/a/src/index.ts': '',
    'main.ts': '',
  });
  assert.equal(resolverFor(pnpm)({ fromRel: 'main.ts', raw: 'a', lang: 'typescript' }).targetRel, 'libs/a/src/index.ts');
});

test('Python relativo, absoluto y raíz de paquete anidada (src/)', () => {
  const root = project('py', {
    '.git/HEAD': '',
    'pkg/__init__.py': '', 'pkg/mod.py': '', 'pkg/sub/x.py': '', 'top.py': '',
    'srcpy/src/app/__init__.py': '', 'srcpy/src/app/core.py': '',
  });
  const r = resolverFor(root);
  const q = (fromRel, raw) => r({ fromRel, raw, lang: 'python' });
  assert.equal(q('pkg/sub/x.py', '..mod').targetRel, 'pkg/mod.py');
  assert.equal(q('pkg/mod.py', '.').targetRel, 'pkg/__init__.py');
  assert.deepEqual(q('pkg/sub/x.py', '.'), { targetRel: null, external: false, targetId: null });
  assert.equal(q('top.py', 'pkg.mod').targetRel, 'pkg/mod.py');
  assert.equal(q('top.py', 'pkg.mod as m').targetRel, 'pkg/mod.py');
  assert.equal(q('top.py', 'app.core').targetRel, 'srcpy/src/app/core.py');
  assert.equal(q('top.py', 'app').targetRel, 'srcpy/src/app/__init__.py');
  assert.deepEqual(q('top.py', 'os.path'), { targetRel: null, external: true, targetId: 'os_path' });
});

test('PHP: use → último segmento; require/include sin resolver (como Graphify)', () => {
  const root = project('php', { '.git/HEAD': '', 'User.php': '', 'index.php': '', 'lib/helpers.php': '' });
  const r = resolverFor(root);
  assert.deepEqual(r({ fromRel: 'index.php', raw: 'App\\Models\\User', lang: 'php' }), { targetRel: 'User.php', external: false, targetId: 'user' });
  assert.deepEqual(r({ fromRel: 'index.php', raw: 'Illuminate\\Support\\Str', lang: 'php' }), { targetRel: null, external: true, targetId: 'str' });
  assert.deepEqual(r({ fromRel: 'index.php', raw: 'lib/helpers.php', lang: 'php', kind: 'require' }), { targetRel: null, external: false, targetId: null });
});

test('stripJsonc respeta strings', () => {
  assert.deepEqual(JSON.parse(stripJsonc('{"a": "http://x/*y*/", /* c */ "b": [1,2,],}')), { a: 'http://x/*y*/', b: [1, 2] });
});
