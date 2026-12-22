import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { build } from '../src/pipeline.js';
import { openIndex } from '../src/index-db.js';
import { context, searchReport } from '../src/context.js';

const bin = fileURLToPath(new URL('../bin/reposynapse.js', import.meta.url));

test('context adjunta símbolos nombrados, archivos y resultados por concepto', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-context-')));
  try {
    fs.cpSync(fileURLToPath(new URL('./fixtures/ts-members', import.meta.url)), root, { recursive: true });
    fs.writeFileSync(path.join(root, 'src/carrito.js'), '// Agrega un producto al carrito.\nexport function agregarAlCarrito(producto) {\n  return fetch("/cart/add", { body: producto });\n}\n');
    await build(root);
    const db = openIndex(path.join(root, '.reposynapse'));
    assert.match(await context(db, root, '¿qué hace agregarAlCarrito?'), /src\/carrito\.js:L2-4\nexport function agregarAlCarrito/);
    assert.match(await context(db, root, 'qué exporta src/service.ts'), /L5-17 Service \(export\)/);
    assert.match(await context(db, root, '¿cómo se agrega un producto al carrito?'), /fetch\("\/cart\/add"/);
    assert.equal(await context(db, root, 'hola'), '');
    fs.writeFileSync(path.join(root, 'src/cart.js'), 'export function addToCart(item) {\n  return [item];\n}\n');
    await build(root);
    const fresh = openIndex(path.join(root, '.reposynapse'));
    assert.equal((await searchReport(fresh, root, 'add cart')).matches[0].label, 'addToCart()');
    assert.match((await searchReport(fresh, root, 'zzqx wwvk')).text, /sin coincidencias/);
    assert.equal(await context(fresh, root, '¿cómo se agrega un producto al carrito?', { namedOnly: true }), '');
    assert.match(await context(fresh, root, '¿qué hace agregarAlCarrito?', { namedOnly: true }), /export function agregarAlCarrito/);
    assert.match(await context(fresh, root, 'revisa service.ts', { namedOnly: true }), /L5-17 Service \(export\)/);
    fresh.close();
    db.close();
    const hook = (input) => execFileSync('node', [bin, 'context', '--hook'], { input: JSON.stringify(input), encoding: 'utf8' });
    assert.match(hook({ prompt: '¿qué hace agregarAlCarrito?', cwd: root }), /reposynapse[\s\S]*agregarAlCarrito/);
    assert.equal(hook({ prompt: '/clear', cwd: root }), '');
    for (const aviso of ['<task-notification>', '[SYSTEM NOTIFICATION - NOT USER INPUT]', '<system-reminder>']) {
      assert.equal(hook({ prompt: `${aviso}\nterminó agregarAlCarrito`, cwd: root }), '', aviso);
    }
    assert.equal(hook({ prompt: 'qué hace agregarAlCarrito', cwd: os.homedir() }), '');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('context cabe en la salida de un hook aunque la función sea enorme, sin perder claves', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-context-')));
  try {
    const rows = Array.from({ length: 220 }, (_, i) => `    clave_${i}: 'Un texto de interfaz bastante largo para el elemento número ${i} del tema',`);
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    fs.writeFileSync(path.join(root, 'opciones.js'), `// Valores por defecto de las opciones.\nexport function opcionesPorDefecto() {\n  aplicar('opciones_por_defecto_del_modulo_filtrables');\n  return {\n${rows.join('\n')}\n  };\n}\n`);
    await build(root);
    const db = openIndex(path.join(root, '.reposynapse'));
    const text = await context(db, root, '¿dónde están los valores por defecto de las opciones?');
    db.close();
    assert.ok(text.length <= 9500, `largo ${text.length}`);
    assert.match(text, /clave_0\b/);
    assert.match(text, /clave_219\b/);
    assert.match(text, /'opciones_por_defecto_del_modulo_filtrables'/); // los identificadores no se abrevian
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('pregunta en español encuentra código con nombres en inglés y prefiere el código a los tests', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-context-')));
  try {
    fs.mkdirSync(path.join(root, 'tests'));
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    fs.writeFileSync(path.join(root, 'tests/umbral.js'), 'export function umbralNodoDePrueba(nodo) {\n  return nodo.umbral;\n}\n');
    fs.writeFileSync(path.join(root, 'graph.js'), 'export function hubThreshold(nodes) {\n  return Math.max(50, nodes.length);\n}\n');
    await build(root);
    const db = openIndex(path.join(root, '.reposynapse'));
    const text = await context(db, root, '¿cómo se calcula el umbral de un nodo hub?');
    db.close();
    assert.match(text, /^graph\.js:L1-3/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('un mensaje que solo comparte alguna palabra con el código no adjunta nada', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-context-')));
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    fs.writeFileSync(path.join(root, 'search.js'), 'export function liveSearchRango(nombre, texto) {\n  const coincidencia = nombre === texto ? 0 : 1; // solo cuando sea clara\n  return coincidencia;\n}\n\nexport function avisoRegistro() {\n  return "El registro es obligatorio para usar el sitio";\n}\n');
    await build(root);
    const db = openIndex(path.join(root, '.reposynapse'));
    assert.equal(await context(db, root, 'sí, corrígelo para que solo adjunte cuando sea clara la coincidencia'), '');
    assert.equal(await context(db, root, 'el uso es obligatorio o claude escoge cuando usar?'), '');
    assert.match(await context(db, root, '¿cómo calcula el rango la búsqueda en vivo (live search)?'), /liveSearchRango/);
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('palabras como constructor o toString no rompen la búsqueda', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-context-')));
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    fs.writeFileSync(path.join(root, 'a.js'), '// Builds it in the constructor.\nexport function makeThing() {\n  return 1;\n}\n');
    await build(root);
    const db = openIndex(path.join(root, '.reposynapse'));
    assert.equal((await searchReport(db, root, 'constructor toString make')).found, true);
    await context(db, root, 'how does the constructor valueOf work?');
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('several queries separated by | are answered together', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-context-')));
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    fs.writeFileSync(path.join(root, 'shop.js'), 'export function addToCart(item) {\n  return item;\n}\n\nexport function printInvoice(order) {\n  return order;\n}\n');
    await build(root);
    const db = openIndex(path.join(root, '.reposynapse'));
    const labels = (await searchReport(db, root, 'add cart | print invoice')).matches.map((m) => m.label);
    assert.deepEqual(labels.sort(), ['addToCart()', 'printInvoice()']);
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('search can bring the code of the best hits, within a cap', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-context-')));
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    const long = Array.from({ length: 200 }, (_, i) => `  const step${i} = ${i};`).join('\n');
    fs.writeFileSync(path.join(root, 'shop.js'), `export function addToCart(item) {\n  return item;\n}\n\nexport function printInvoice(order) {\n${long}\n  return order;\n}\n`);
    await build(root);
    const db = openIndex(path.join(root, '.reposynapse'));
    const { text } = await searchReport(db, root, 'add cart | print invoice', { code: true });
    assert.match(text, /== shop\.js:L1-3\nexport function addToCart/);
    assert.match(text, /líneas más/);
    assert.ok(text.length < 5000);
    assert.doesNotMatch((await searchReport(db, root, 'add cart')).text, /==/);
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('strict search, used by the hook, stays silent on messages that only share a word or two', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-context-')));
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    fs.writeFileSync(path.join(root, 'shop.js'), 'export function addToCart(item, quantity, price) {\n  return { item, quantity, price };\n}\n');
    await build(root);
    const db = openIndex(path.join(root, '.reposynapse'));
    assert.equal((await searchReport(db, root, 'thanks, add that to the commit', { strict: true })).found, false);
    assert.equal((await searchReport(db, root, 'where is the item quantity and price added to the cart', { strict: true })).found, true);
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
