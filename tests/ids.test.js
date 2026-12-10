import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeId, makeId, fileNodeId, casefold, fileStem } from '../src/ids.js';

// Valores esperados obtenidos ejecutando graphify.ids / extract._file_node_id
// (graphifyy 0.9.29, Python 3.11): [normalize_id(s), make_id('_x.', s, ''), _file_node_id(Path(s))]
const GOLDEN = {
  'Straße.py': ['strasse_py', 'x_strasse_py', 'strasse'],
  'ΣΑΣ': ['σασ', 'x_σασ', 'σασ'],
  'ﬁle—name': ['file_name', 'x_file_name', 'file_name'],
  'src/Ünïcode/Café.TS': ['src_ünïcode_café_ts', 'x_src_ünïcode_café_ts', 'src_ünïcode_café'],
  '__init__.py': ['init_py', 'x_init_py', 'init'],
  'a/b.tar.gz': ['a_b_tar_gz', 'x_a_b_tar_gz', 'a_b_tar'],
  '.env': ['env', 'x_env', 'env'],
  'x/.bashrc': ['x_bashrc', 'x_x_bashrc', 'x_bashrc'],
  '..x': ['x', 'x_x', ''],
  '日本語/ファイル.py': ['日本語_ファイル_py', 'x_日本語_ファイル_py', '日本語_ファイル'],
  'ᏚᎢᎵ': ['ᏚᎢᎵ', 'x_ᏚᎢᎵ', 'ᏚᎢᎵ'],
  'İstanbul': ['i̇stanbul', 'x_i̇stanbul', 'i̇stanbul'],
  'ǅungla': ['džungla', 'x_džungla', 'džungla'],
  'ﾊﾝｶｸ': ['ハンカク', 'x_ハンカク', 'ハンカク'],
  '①②': ['12', 'x_12', '12'],
  'a..b__c': ['a_b_c', 'x_a_b_c', 'a'],
  'résumé()': ['résumé', 'x_résumé', 'résumé'],
};

test('normalizeId/makeId/fileNodeId coinciden con Graphify (Unicode)', () => {
  for (const [s, [n, m, f]] of Object.entries(GOLDEN)) {
    assert.equal(normalizeId(s), n, `normalizeId(${s})`);
    assert.equal(makeId('_x.', s, ''), m, `makeId(${s})`);
    assert.equal(fileNodeId(s), f, `fileNodeId(${s})`);
  }
});

test('casefold ≠ toLowerCase', () => {
  assert.equal(casefold('Straße'), 'strasse');
  assert.equal(casefold('ẞ'), 'ss');
  assert.equal(casefold('ΣΑΣ'), 'σασ'); // sin sigma final contextual
  assert.equal(casefold('ς'), 'σ');
  assert.equal(casefold('ꭰ'), 'Ꭰ'); // Cherokee pliega a mayúscula
  assert.equal(casefold('ᾈ'), 'ἀι');
  assert.equal(casefold('\u01F0'), 'j\u030C'); // ǰ → j + carón combinante
  assert.equal(casefold('ABC'), 'abc');
});

test('normalizeId es idempotente y colapsa separadores', () => {
  for (const s of ['--Foo..Bar__', 'a b\tc', '__x__', 'Ünï/cödé.ts']) {
    assert.equal(normalizeId(normalizeId(s)), normalizeId(s));
  }
  assert.equal(normalizeId('--Foo..Bar__'), 'foo_bar');
  assert.equal(normalizeId(''), '');
});

test('makeId omite partes vacías y quita _/. de los bordes', () => {
  assert.equal(makeId('src/app', 'MyClass'), 'src_app_myclass');
  assert.equal(makeId('', '.foo.', null, '_bar_'), 'foo_bar');
  assert.equal(makeId('ref', '@scope/pkg'), 'ref_scope_pkg');
});

test('fileStem replica Path.with_suffix("")', () => {
  assert.equal(fileStem('setup.py'), 'setup');
  assert.equal(fileStem('src/a.d.ts'), 'src/a.d');
  assert.equal(fileStem('src/.eslintrc'), 'src/.eslintrc');
  assert.equal(fileStem('src/name.'), 'src/name.');
  assert.equal(fileStem('.'), '');
  assert.equal(fileNodeId('docs/v1/api/README.md'), 'docs_v1_api_readme');
});
