import test from 'node:test';
import assert from 'node:assert/strict';
import { extractManifest, isPackageManifestPath } from '../src/manifest.js';

const run = (rel, src) => extractManifest({ rel, src: Buffer.from(src) });
const deps = (r) => r.edges.map((e) => e.target);

test('isPackageManifestPath: solo los 4 formatos de Graphify, sin distinguir mayusculas', () => {
  for (const n of ['pyproject.toml', 'a/go.mod', 'x/POM.xml', 'apm.yml', 'apm.yaml', 'PyProject.TOML']) assert.ok(isPackageManifestPath(n), n);
  for (const n of ['requirements.txt', 'package.json', 'composer.json', 'Cargo.toml', 'other.xml']) assert.ok(!isPackageManifestPath(n), n);
});

test('pyproject PEP 621: nombre PEP 508, duplicados y autorreferencia fuera', () => {
  const r = run('pyproject.toml', '[project]\nname = "a"\nversion = "1"\ndependencies = [\n "requests>=2", # c\n "pkg[x]==1; python_version<\'3.9\'",\n "requests<3", "a",\n]\n');
  assert.deepEqual(r.nodes, [{ id: 'pkg_a', label: 'a', file_type: 'code', type: 'package', ecosystem: 'python', source_file: 'pyproject.toml', source_location: 'L1', version: '1' }]);
  assert.deepEqual(deps(r), ['pkg_requests', 'pkg_pkg']);
  assert.deepEqual(r.edges[0], { source: 'pkg_a', target: 'pkg_requests', relation: 'depends_on', context: 'dependency', confidence: 'EXTRACTED', confidence_score: 1.0, source_file: 'pyproject.toml', source_location: 'L1', weight: 1.0 });
});

test('pyproject poetry: tablas inline, claves punteadas y sin python', () => {
  const r = run('p/pyproject.toml', '[tool.poetry]\nname="b"\n[tool.poetry.dependencies]\npython="^3.9"\nreq = { version = "^2", extras = ["s"] }\n"q-d" = "*"\npandas.version = "1"\n');
  assert.deepEqual(deps(r), ['pkg_req', 'pkg_q_d', 'pkg_pandas']);
  assert.equal(r.nodes[0].version, undefined);
});

test('pyproject malformado o sin nombre: extraccion vacia', () => {
  assert.equal(run('pyproject.toml', '[project\nname = "x"').nodes.length, 0);
  assert.equal(run('pyproject.toml', '[tool.black]\nx = 1').nodes.length, 0);
  assert.equal(run('pyproject.toml', '[a]\nx = 1\n[a]\ny = 2').nodes.length, 0);
});

test('go.mod: require simple, bloque, indirect y comentario con v', () => {
  const r = run('go.mod', 'module ex.com/app\n\nrequire a.com/x v1.0.0\nrequire (\n\tb.com/y v1 // indirect\n\t// vendor aparte\n)\n');
  assert.equal(r.nodes[0].id, 'pkg_ex_com_app');
  assert.equal(r.nodes[0].ecosystem, 'go');
  assert.deepEqual(deps(r), ['pkg_a_com_x', 'pkg_b_com_y', 'pkg']);
});

test('pom.xml: namespace, dependencyManagement incluido, sin groupId', () => {
  const r = run('pom.xml', '<project xmlns="http://maven.apache.org/POM/4.0.0"><groupId>g</groupId><artifactId>a</artifactId><version>2</version>' +
    '<dependencyManagement><dependencies><dependency><groupId>o</groupId><artifactId>bom</artifactId></dependency></dependencies></dependencyManagement>' +
    '<dependencies><dependency><artifactId>solo</artifactId></dependency></dependencies></project>');
  assert.equal(r.nodes[0].label, 'g:a');
  assert.equal(r.nodes[0].version, '2');
  assert.deepEqual(deps(r), ['pkg_o_bom', 'pkg_solo']);
  assert.equal(run('pom.xml', '<project><artifactId>x</project>').nodes.length, 0);
});

test('apm.yml: lista y mapa de dependencias, termina en la siguiente clave', () => {
  const r = run('apm.yml', 'name: "ag"\ndependencies:\n  - one\n  - "two"\n  three: 1\nscripts:\n  - nope\n');
  assert.equal(r.nodes[0].ecosystem, 'apm');
  assert.deepEqual(deps(r), ['pkg_one', 'pkg_two', 'pkg_three']);
});
