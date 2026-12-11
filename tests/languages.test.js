import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initParser } from '../src/parser.js';
import { extractFile } from '../src/extract.js';
import { langForFile } from '../src/detect.js';
import { build } from '../src/pipeline.js';
import { openIndex } from '../src/index-db.js';
import { locate } from '../src/context.js';

const CASES = {
  go: ['main.go', 'package main\n\ntype Cart struct {\n\titems []int\n}\n\nfunc (c *Cart) Total() int {\n\treturn 0\n}\n\nfunc NewCart() *Cart {\n\treturn &Cart{}\n}\n', ['Cart', 'Total()', 'NewCart()']],
  rust: ['lib.rs', 'pub struct Cart {\n    items: Vec<u32>,\n}\n\nimpl Cart {\n    pub fn total(&self) -> u32 {\n        0\n    }\n}\n\npub fn new_cart() -> Cart {\n    Cart { items: vec![] }\n}\n', ['Cart', '.total()', 'new_cart()']],
  swift: ['Cart.swift', 'class Cart {\n    func total() -> Int {\n        return 0\n    }\n}\n\nfunc makeCart() -> Cart {\n    return Cart()\n}\n', ['Cart', '.total()', 'makeCart()']],
  java: ['Cart.java', 'public class Cart {\n    public int total() {\n        return 0;\n    }\n}\n', ['Cart', '.total()']],
  c_sharp: ['Cart.cs', 'public class Cart\n{\n    public int Total()\n    {\n        return 0;\n    }\n}\n', ['Cart', '.Total()']],
  markdown: ['GUIDE.md', '# Guide\n\nIntro.\n\n## Install the thing\n\nRun it.\n\n```sh\n# not a heading\n```\n\n## Usage\n\nUse it.\n', ['Guide', 'Install the thing', 'Usage']],
};

before(() => initParser(Object.keys(CASES)));

for (const [lang, [file, src, expected]] of Object.entries(CASES)) {
  test(`${lang}: definitions become symbols with line ranges`, () => {
    assert.equal(langForFile(file), lang);
    const ex = extractFile({ rel: file, src, lang, resolveImport: () => ({ targetRel: null, external: true }) });
    const symbols = ex.nodes.slice(1);
    for (const label of expected) assert.ok(symbols.some((n) => n.label === label), `${label} in ${symbols.map((n) => n.label)}`);
    assert.ok(symbols.every((n) => n.end_line >= Number(n.source_location.slice(1))));
    assert.ok(!symbols.some((n) => n.label === 'not a heading'));
  });
}

test('markdown sections end where the next one of the same level starts', () => {
  const [file, src] = CASES.markdown;
  const ex = extractFile({ rel: file, src, lang: 'markdown' });
  const install = ex.nodes.find((n) => n.label === 'Install the thing');
  assert.deepEqual([install.source_location, install.end_line], ['L5', 12]);
});

test('build indexes the new languages', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-lang-')));
  try {
    for (const [file, src] of Object.values(CASES)) fs.writeFileSync(path.join(root, file), src);
    await build(root);
    const db = openIndex(path.join(root, '.reposynapse'));
    const files = new Set(db.db.prepare('SELECT DISTINCT file FROM nodes').all().map((r) => r.file));
    for (const [file] of Object.values(CASES)) assert.ok(files.has(file), file);
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('docs never displace code unless the question asks for them', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rsg-docs-')));
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{}');
    fs.writeFileSync(path.join(root, 'retry.js'), 'export function retryDelay(n) {\n  return n * 100;\n}\n');
    fs.writeFileSync(path.join(root, 'README.md'), '# Retry delay\n\nThe retry delay grows with each retry. Retry delay, retry delay.\n');
    await build(root);
    const db = openIndex(path.join(root, '.reposynapse'));
    assert.equal((await locate(db, root, 'how long is the retry delay?'))[0].file, 'retry.js');
    assert.equal((await locate(db, root, 'what does the readme say about retry delay?'))[0].file, 'README.md');
    db.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
