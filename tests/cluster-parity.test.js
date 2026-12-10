// Paridad exacta de cluster() con Graphify 0.9.29 sobre las referencias pequeñas
// (las reales se miden con tests/tools/cluster-parity.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { parity, ari, nmi } from './tools/cluster-parity.mjs';

for (const name of ['mini-ts', 'mini-py', 'mini-php']) {
  test(`cluster() reproduce las comunidades de Graphify en ${name}`, () => {
    const r = parity(name);
    assert.ok(Math.abs(r.ari - 1) < 1e-9, `ARI=${r.ari}`);
    assert.ok(Math.abs(r.nmi - 1) < 1e-9, `NMI=${r.nmi}`);
    assert.equal(r.idMismatches, 0, `ids distintos: ${r.sampleDiff.join(', ')}`);
    assert.equal(r.labelMismatches, 0);
  });
}

test('ARI/NMI: particiones iguales con ids permutados dan 1; distintas, menos', () => {
  const a = new Map([['x', 0], ['y', 0], ['z', 1], ['w', 1]]);
  const b = new Map([['x', 5], ['y', 5], ['z', 9], ['w', 9]]);
  const c = new Map([['x', 0], ['y', 1], ['z', 0], ['w', 1]]);
  assert.ok(Math.abs(ari(a, b) - 1) < 1e-12 && Math.abs(nmi(a, b) - 1) < 1e-12);
  assert.ok(ari(a, c) < 1 && nmi(a, c) < 1);
});
