import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initParser, getParser, parse, LANGS } from '../src/parser.js';

test('initParser carga las 5 gramáticas y es idempotente', async () => {
  await initParser();
  await initParser();
  assert.deepEqual([...LANGS].sort(), ['javascript', 'php', 'python', 'tsx', 'typescript']);
  for (const lang of LANGS) assert.ok(getParser(lang));
  assert.equal(getParser('python'), getParser('python'));
});

test('parse devuelve árboles con los tipos de nodo esperados', async () => {
  await initParser();
  const cases = [
    ['javascript', 'class A { m() {} }', 'class_declaration'],
    ['typescript', 'interface I { x: number }', 'interface_declaration'],
    ['tsx', 'const v = <div>{f(x)}</div>;', 'lexical_declaration'],
    ['python', 'def f():\n    pass\n', 'function_definition'],
    ['php', '<?php class A {}', 'class_declaration'],
  ];
  for (const [lang, src, type] of cases) {
    const tree = parse(src, lang);
    try {
      assert.ok(tree.rootNode.descendantsOfType(type).length > 0, `${lang}: ${type}`);
      assert.equal(tree.rootNode.hasError, false, `${lang} sin errores`);
    } finally {
      tree.delete();
    }
  }
});

test('lenguaje no soportado lanza error', async () => {
  await initParser();
  assert.throws(() => getParser('cobol'), /no soportado/);
});
