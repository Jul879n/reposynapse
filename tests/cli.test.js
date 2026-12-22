import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main, acquireLock, EXIT } from '../src/cli.js';
import { buildGraph } from '../src/build.js';
import { cluster } from '../src/cluster.js';
import { toJson } from '../src/export.js';
import { writeIndex } from '../src/index-db.js';

const node = (id, file, label = id) => ({ id, label, file_type: 'code', source_file: file, source_location: 'L1' });
const edge = (source, target, relation) => ({ source, target, relation, confidence: 'EXTRACTED', confidence_score: 1, source_file: 'a.js', source_location: 'L2', weight: 1 });

function capture() {
  const buf = { out: '', err: '' };
  return { buf, io: { stdout: (s) => { buf.out += s; }, stderr: (s) => { buf.err += s; } } };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-cli-'));

function fakePipeline(calls = []) {
  return {
    async build(root, opts) {
      calls.push({ root, opts });
      const G = buildGraph([{ file: 'a.js', nodes: [node('a', 'a.js'), node('b', 'a.js', 'bee()')], edges: [edge('a', 'b', 'calls')] }], []);
      const { communities, labels } = cluster(G);
      const indexPath = path.join(opts.outDir, 'index.db');
      writeIndex(G, communities, labels, indexPath, { filesSig: 'fx' });
      const graphPath = path.join(opts.outDir, 'graph.json');
      const r = toJson(G, communities, graphPath, { force: opts.force, labels });
      return { indexPath, graphPath, reportPath: path.join(opts.outDir, 'GRAPH_REPORT.md'), nodes: r.nodes, edges: r.links, communities: communities.size, parsed: 1, cached: 0, ms: 1, written: r.written };
    },
  };
}

test('uso: sin comando -> 2; --help -> 0; comando desconocido -> 2', async () => {
  let c = capture();
  assert.equal(await main([], c.io), EXIT.USAGE);
  c = capture();
  assert.equal(await main(['--help'], c.io), EXIT.OK);
  c = capture();
  assert.equal(await main(['frobnicar'], c.io), EXIT.USAGE);
  assert.equal(c.buf.err, 'comando desconocido: frobnicar; ver reposynapse --help\n');
  c = capture();
  assert.equal(await main(['help'], c.io), EXIT.OK);
  assert.ok(c.buf.out.split('\n').length <= 15);
  c = capture();
  assert.equal(await main(['help', '--all'], c.io), EXIT.OK);
  assert.match(c.buf.out, /Códigos de salida/);
  c = capture();
  assert.equal(await main(['query', 'x', '--budget', 'abc'], c.io), EXIT.USAGE);
});

test('build con pipeline falso: JSON estable y opciones propagadas', async () => {
  const root = tmp();
  const calls = [];
  const c = capture();
  const code = await main(['build', root, '--json', '--force'], { ...c.io, pipeline: fakePipeline(calls) });
  assert.equal(code, EXIT.OK);
  const j = JSON.parse(c.buf.out);
  assert.deepEqual(Object.keys(j), ['ok', 'command', 'indexPath', 'graphPath', 'reportPath', 'nodes', 'edges', 'communities', 'parsed', 'cached', 'ms', 'gitignore']);
  assert.equal(calls[0].opts.force, true);
  assert.equal(calls[0].opts.outDir, path.join(root, '.reposynapse'));
  assert.equal(fs.existsSync(path.join(root, '.reposynapse', '.build.lock')), false, 'lock liberado');
});

test('build --check: 0 si el índice coincide, 1 si no existe o difiere', async () => {
  const root = tmp();
  let c = capture();
  assert.equal(await main(['build', root, '--check', '--json'], { ...c.io, pipeline: fakePipeline() }), EXIT.NOT_FOUND);
  assert.equal(JSON.parse(c.buf.out).upToDate, false);
  await main(['build', root], { ...capture().io, pipeline: fakePipeline() });
  c = capture();
  assert.equal(await main(['build', root, '--check', '--json'], { ...c.io, pipeline: fakePipeline() }), EXIT.OK);
  assert.equal(JSON.parse(c.buf.out).upToDate, true);
  const G = buildGraph([{ file: 'a.js', nodes: [node('a', 'a.js')], edges: [] }], []);
  writeIndex(G, new Map(), new Map(), path.join(root, '.reposynapse', 'index.db'), { filesSig: 'fx' });
  c = capture();
  assert.equal(await main(['build', root, '--check'], { ...c.io, pipeline: fakePipeline() }), EXIT.NOT_FOUND);
});

test('build rechazado por guarda de reducción -> 5', async () => {
  const c = capture();
  const code = await main(['build', tmp()], { ...c.io, pipeline: { build: async () => ({ written: false, reason: 'shrink' }) } });
  assert.equal(code, EXIT.REFUSED);
});

test('lockfile: segundo build concurrente -> 3; lock huérfano se recupera', async () => {
  const root = tmp();
  const release = acquireLock(path.join(root, '.reposynapse'));
  assert.ok(release);
  const c = capture();
  assert.equal(await main(['build', root, '--json'], { ...c.io, pipeline: fakePipeline() }), EXIT.LOCKED);
  assert.equal(JSON.parse(c.buf.out).error.code, EXIT.LOCKED);
  release();
  fs.writeFileSync(path.join(root, '.reposynapse', '.build.lock'), '99999999');
  const r2 = acquireLock(path.join(root, '.reposynapse'));
  assert.ok(r2, 'pid muerto: se recupera');
  r2();
});

test('query/path/explain/report sobre un index.db generado', async () => {
  const root = tmp();
  await main(['build', root], { ...capture().io, pipeline: fakePipeline() });
  const out = path.join(root, '.reposynapse');
  for (const [args, key] of [[['query', 'bee'], 'start'], [['path', 'a.js', 'bee'], 'path'], [['explain', 'bee'], 'node'], [['report'], 'report']]) {
    const c = capture();
    const code = await main([...args, '--out', out, '--json'], c.io);
    assert.equal(code, EXIT.OK, args.join(' '));
    const j = JSON.parse(c.buf.out);
    assert.equal(j.ok, true);
    assert.ok(key in j);
  }
  const c = capture();
  assert.equal(await main(['query', 'inexistentexyz', '--out', out], c.io), EXIT.NOT_FOUND);
  assert.match(c.buf.out, /No matching nodes found/);
});

test('sin preparar: search crea el índice y symbol ve lo agregado sin build', async () => {
  const root = fs.realpathSync(tmp());
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  fs.writeFileSync(path.join(root, 'cart.js'), 'export function addToCart(item) {\n  return [item];\n}\n');
  let c = capture();
  assert.equal(await main(['search', 'add cart'], { ...c.io, cwd: root }), EXIT.OK);
  assert.match(c.buf.err, /índice creado/);
  assert.match(c.buf.out, /addToCart/);
  assert.ok(fs.existsSync(path.join(root, '.reposynapse', 'index.db')));
  fs.writeFileSync(path.join(root, 'total.js'), 'export function cartTotal(items) {\n  return items.length;\n}\n');
  c = capture();
  assert.equal(await main(['symbol', 'cartTotal'], { ...c.io, cwd: root }), EXIT.OK);
  assert.match(c.buf.err, /índice actualizado/);
  c = capture();
  await main(['stats'], { ...c.io, cwd: root });
  assert.match(c.buf.out, /llamadas: search 1 · symbol 1 · outline 0/);
});

test('index.db ausente -> 4', async () => {
  const c = capture();
  assert.equal(await main(['query', 'x', '--out', tmp()], c.io), EXIT.NO_GRAPH);
});

test('report --write escribe GRAPH_REPORT.md', async () => {
  const root = tmp();
  await main(['build', root], { ...capture().io, pipeline: fakePipeline() });
  const out = path.join(root, '.reposynapse');
  assert.equal(await main(['report', '--out', out, '--write'], capture().io), EXIT.OK);
  assert.ok(fs.readFileSync(path.join(out, 'GRAPH_REPORT.md'), 'utf8').startsWith('# Graph Report'));
});

test('build --max-files: código 7 con JSON estable y mensaje en stderr; valor inválido -> 2', async () => {
  const seen = [];
  const big = { async build(root, opts) { seen.push(opts.maxFiles); const e = new Error('proyecto grande: 12 archivos (> 5)'); e.exitCode = 7; e.files = 12; throw e; } };
  const root = tmp();
  let c = capture();
  assert.equal(await main(['build', root, '--max-files', '5', '--json'], { ...c.io, pipeline: big }), EXIT.TOO_BIG);
  assert.deepEqual(JSON.parse(c.buf.out), { ok: false, error: { code: 7, message: 'proyecto grande: 12 archivos (> 5)' }, files: 12 });
  assert.equal(seen[0], 5);
  assert.equal(fs.existsSync(path.join(root, '.reposynapse', '.build.lock')), false, 'lock liberado');
  c = capture();
  assert.equal(await main(['build', root, '--max-files=5'], { ...c.io, pipeline: big }), 7);
  assert.match(c.buf.err, /proyecto grande: 12 archivos/);
  assert.equal(c.buf.out, '');
  c = capture();
  assert.equal(await main(['build', root, '--max-files', '0'], { ...c.io, pipeline: big }), EXIT.USAGE);
  const calls = [];
  await main(['build', root, '--json'], { ...capture().io, pipeline: fakePipeline(calls) });
  assert.equal(calls[0].opts.maxFiles, undefined);
});
