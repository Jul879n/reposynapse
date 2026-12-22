// BM25 over whole words (camelCase split), complementing the substring ranking in context.js.
const K1 = 1.2;
const B = 0.75;
const WEIGHTS = { label: 6, base: 2, doc: 2, body: 1 };
const LOW_PATHS = /(^|\/)(tests?|__tests__|spec|fixtures|examples?|bench|docs)\//;

const stem = (w) => {
  if (w.length <= 4) return w.replace(/s$/, '');
  const cut = w.replace(/(ing|ed|es|s|e)$/, '');
  return cut === w ? w.replace(/s$/, '') : cut;
};

export function tokens(text) {
  const words = String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase().match(/[a-z][a-z0-9]+/g) ?? [];
  return words.filter((w) => w.length > 2).map(stem);
}

/** bm25Rank(docs, words) -> the docs ({label, file, rawDoc, lines, line, end_line}) with a positive score, best first. */
export function bm25Rank(docs, words) {
  const query = [...new Set(words.flatMap(tokens))];
  if (!query.length || !docs.length) return [];
  const wanted = new Set(query);
  const aboutTests = words.some((w) => /test|prueba/i.test(w));
  const df = new Map();
  const stats = docs.map((d) => {
    const fields = {
      label: d.label,
      base: d.file.slice(d.file.lastIndexOf('/') + 1).replace(/\.\w+$/, ''),
      doc: d.rawDoc,
      body: d.lines.slice(d.line - 1, d.end_line).join('\n'),
    };
    const tf = new Map();
    let length = 0;
    for (const [field, text] of Object.entries(fields)) {
      for (const t of tokens(text)) {
        length += WEIGHTS[field];
        if (wanted.has(t)) tf.set(t, (tf.get(t) ?? 0) + WEIGHTS[field]);
      }
    }
    for (const t of tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    return { d, tf, length };
  });
  const average = stats.reduce((n, s) => n + s.length, 0) / stats.length || 1;
  const idf = new Map(query.map((t) => [t, Math.log(1 + (docs.length - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5))]));
  return stats
    .map(({ d, tf, length }) => {
      let score = 0;
      for (const [t, f] of tf) score += (idf.get(t) * f * (K1 + 1)) / (f + K1 * (1 - B + (B * length) / average));
      return { d, score: !aboutTests && LOW_PATHS.test(d.file) ? score / 3 : score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((s) => s.d);
}
