import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveCalls, disambiguateAmbiguousCandidates, isTestPath } from '../src/resolve-calls.js';
import { fileNodeId, makeId } from '../src/ids.js';

// Mini-extracciones sintéticas con la forma de SPEC.md.
function ex(file, defs = [], { edges = [], rawCalls = [] } = {}) {
  const fid = fileNodeId(file);
  const lang = file.endsWith('.py') ? 'python' : file.endsWith('.php') ? 'php' : 'typescript';
  const nodes = [{ id: fid, label: file.split('/').pop(), file_type: 'code', source_file: file, source_location: 'L1', type: 'file' }];
  for (const d of defs) {
    const [name, type = 'function'] = Array.isArray(d) ? d : [d];
    nodes.push({
      id: makeId(fid, name), label: type === 'class' || type === 'variable' ? name : `${name}()`, file_type: 'code',
      source_file: file, source_location: 'L2', type,
      ...(type === 'variable' ? {} : { _callable: true }), ...(type === 'class' ? { _callable_class: true } : {}),
    });
  }
  return {
    file, lang, nodes, meta: {},
    edges: edges.map(([relation, target]) => ({ source: fid, target, relation, confidence: 'EXTRACTED', confidence_score: 1, source_file: file, source_location: 'L1', weight: 1 })),
    rawCalls: rawCalls.map((rc) => ({ callerId: fid, isMember: false, line: 5, kind: 'call', ...rc })),
  };
}
const brief = (edges) => edges.map((e) => `${e.source}->${e.target}:${e.relation}:${e.confidence}:${e.confidence_score}`);

test('JS/TS: EXTRACTED con import de módulo o símbolo; sin import se descarta', () => {
  const out = resolveCalls([
    ex('src/a.ts', ['helper', 'other']),
    ex('src/b.ts', [], { edges: [['imports_from', 'src_a']], rawCalls: [{ callee: 'helper' }] }),
    ex('src/c.ts', [], { rawCalls: [{ callee: 'helper' }] }),
    // Llamada desde una función (desde el nodo archivo la bloquearía el par `imports` existente).
    ex('src/d.ts', ['main'], { edges: [['imports', 'src_a_other']], rawCalls: [{ callee: 'other', line: 9, callerId: 'src_d_main' }] }),
  ]);
  assert.deepEqual(brief(out), ['src_b->src_a_helper:calls:EXTRACTED:1', 'src_d_main->src_a_other:calls:EXTRACTED:1']);
  assert.equal(out[1].source_location, 'L9');
  assert.equal(out[1].source_file, 'src/d.ts');
  assert.equal(out[1].weight, 1);
});

test('importEdgesByFile aporta evidencia de import', () => {
  const out = resolveCalls(
    [ex('src/a.ts', ['helper']), ex('src/c.ts', [], { rawCalls: [{ callee: 'helper' }] })],
    { importEdgesByFile: new Map([['src/c.ts', [{ source: 'src_c', target: 'src_a', relation: 'imports_from' }]]]) },
  );
  assert.deepEqual(brief(out), ['src_c->src_a_helper:calls:EXTRACTED:1']);
});

test('Python: INFERRED 0.8 sin import, EXTRACTED con import', () => {
  const out = resolveCalls([
    ex('pkg/x.py', ['run']),
    ex('pkg/y.py', [], { rawCalls: [{ callee: 'run' }] }),
    ex('pkg/z.py', [], { edges: [['imports_from', 'pkg_x']], rawCalls: [{ callee: 'run' }] }),
  ]);
  assert.deepEqual(brief(out), ['pkg_y->pkg_x_run:calls:INFERRED:0.8', 'pkg_z->pkg_x_run:calls:EXTRACTED:1']);
});

test('omite miembros, builtins, cruces de lenguaje, autollamadas y duplicados', () => {
  const out = resolveCalls([
    ex('a.ts', ['helper', 'String']),
    ex('m.py', ['len', 'go'], {
      rawCalls: [
        { callee: 'helper' }, // solo existe en TS → cruce de lenguaje
        { callee: 'go', isMember: true, receiver: 'obj' },
        { callee: 'len' }, // builtin
        { callee: 'go', callerId: 'm_go' }, // autollamada
      ],
    }),
    ex('n.py', [], { rawCalls: [{ callee: 'go' }, { callee: 'go', line: 7 }] }),
  ]);
  assert.deepEqual(brief(out), ['n->m_go:calls:INFERRED:0.8']);
  assert.equal(out[0].source_location, 'L5');
});

test('un par existente (p. ej. contains/imports) bloquea la llamada', () => {
  const out = resolveCalls([
    ex('m.py', ['go']),
    ex('n.py', [], { edges: [['imports', 'm_go']], rawCalls: [{ callee: 'go' }] }),
  ]);
  assert.deepEqual(out, []);
});

test('PHP: case-insensitive', () => {
  const out = resolveCalls([ex('lib.php', ['helper']), ex('index.php', [], { rawCalls: [{ callee: 'HELPER' }] })]);
  assert.deepEqual(brief(out), ['index->lib_helper:calls:INFERRED:0.8']);
  const py = resolveCalls([ex('lib.py', ['helper']), ex('main.py', [], { rawCalls: [{ callee: 'HELPER' }] })]);
  assert.deepEqual(py, []);
});

test('ambiguos: import de símbolo/módulo, preferencia no-test y proximidad', () => {
  const defs = [ex('src/util/log.py', ['log']), ex('tests/mock_log.py', ['log']), ex('lib/other/log2.py', ['log'])];
  // Tres candidatos; quitando el test quedan dos en dirs distintos → proximidad de prefijo.
  let out = resolveCalls([...defs, ex('src/util/sub/app.py', [], { rawCalls: [{ callee: 'log' }] })]);
  assert.deepEqual(brief(out), ['src_util_sub_app->src_util_log_log:calls:INFERRED:0.8']);
  // Sin prefijo común único → se omite (guarda #543).
  out = resolveCalls([...defs, ex('main.py', [], { rawCalls: [{ callee: 'log' }] })]);
  assert.deepEqual(out, []);
  // Import de módulo desambigua → EXTRACTED.
  out = resolveCalls([...defs, ex('main.py', [], { edges: [['imports_from', 'lib_other_log2']], rawCalls: [{ callee: 'log' }] })]);
  assert.deepEqual(brief(out), ['main->lib_other_log2_log:calls:EXTRACTED:1']);
  // Desde un test se prefiere el candidato test.
  out = resolveCalls([...defs, ex('tests/test_x.py', [], { rawCalls: [{ callee: 'log' }] })]);
  assert.deepEqual(brief(out), ['tests_test_x->tests_mock_log_log:calls:INFERRED:0.8']);
});

test('indirect_call: siempre INFERRED 0.8, solo callables no-clase, sin duplicar calls', () => {
  const out = resolveCalls([
    ex('src/h.ts', ['cb', ['Model', 'class'], ['CONF', 'variable']]),
    ex('src/u.ts', [], {
      edges: [['imports', 'src_h_cb']],
      rawCalls: [{ callee: 'cb', kind: 'indirect' }, { callee: 'Model', kind: 'indirect' }, { callee: 'CONF', kind: 'indirect' }, { callee: 'cb', kind: 'indirect' }],
    }),
    // Sin import también resuelve (no aplica el filtro JS/TS #1659).
    ex('src/v.ts', [], { rawCalls: [{ callee: 'cb', kind: 'indirect' }] }),
  ]);
  assert.deepEqual(brief(out), ['src_u->src_h_cb:indirect_call:INFERRED:0.8', 'src_v->src_h_cb:indirect_call:INFERRED:0.8']);
});

test('disambiguateAmbiguousCandidates e isTestPath (paths.py)', () => {
  const files = new Map([['a', 'src/x/a.py'], ['b', 'src/y/b.py'], ['t', 'tests/t.py']]);
  assert.equal(disambiguateAmbiguousCandidates(['a', 'b'], files, 'src/x/main.py'), 'a'); // mismo dir
  assert.equal(disambiguateAmbiguousCandidates(['a', 'b'], files, 'src/main.py'), null); // empate
  assert.equal(disambiguateAmbiguousCandidates(['a', 't'], files, 'other/main.py'), 'a'); // no-test
  assert.equal(disambiguateAmbiguousCandidates(['a', 't'], files, 'tests/test_m.py'), 't');
  assert.equal(disambiguateAmbiguousCandidates([], files, 'x.py'), null);
  for (const p of ['tests/a.py', 'src/__tests__/a.ts', 'test_a.py', 'a_test.go', 'a.spec.ts', 'FooTest.java']) assert.ok(isTestPath(p), p);
  for (const p of ['latest.py', 'src/contest.py', 'src/greatest/x.py', 'footest.java', '']) assert.ok(!isTestPath(p), p);
});
