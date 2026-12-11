// Error grouping: pulls error blocks out of a log or stack traces, normalizes them and groups them by cause
// (type + normalized message + top project frames). Near-duplicate causes are merged by embeddings when a tde
// client exists, by word Jaccard otherwise. Texts sent to the server go through redact() inside embedTexts.
import path from 'node:path';
import { openIndex } from './index-db.js';
import { embedTexts } from './semantic.js';
import { cosine, jaccard, wordSet } from './similarity.js';

const MAX_BLOCKS = 5000;
const MAX_MERGE_GROUPS = 500; // pairwise merge is quadratic
const EMBED_THRESHOLD = 0.92;
const WORD_THRESHOLD = 0.8;
const TOP_FRAMES = 2;

const TIMESTAMP = /\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?|\b\d{2}:\d{2}:\d{2}(?:[.,]\d+)?\b/g;
const QUOTED = /'[^'\n]*'|"[^"\n]*"|`[^`\n]*`/g;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const HEX = /\b0x[0-9a-f]+\b|\b(?=[0-9a-f]*\d)[0-9a-f]{8,}\b/gi;
const ABS_PATH = /(?<![\w.])(?:[A-Za-z]:\\|\/)[\w.\-/\\@+~]+(?::\d+)*/g;

/** Strips what varies between occurrences of the same error. */
export function normalizeMessage(text) {
  return String(text)
    .replace(TIMESTAMP, ' ')
    .replace(QUOTED, '<str>')
    .replace(UUID, '<id>')
    .replace(HEX, '<id>')
    .replace(ABS_PATH, '<path>')
    .replace(/\d+(?:\.\d+)*/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim();
}

const TYPE = /(?<![\w$.])((?:[\w$]+\.)*(?:[A-Z][\w$]*)?(?:Error|Exception)):(?:\s+(.*)|\s*)$/;
const PHP = /\b(?:PHP\s+)?(Fatal error|Parse error):\s+(.*)$/;
const TRACEBACK = /Traceback \(most recent call last\)/;
const CONTINUATION = /^\s*(?:\[[^\]]*\]\s*)?(?:PHP\s+)?(?:at\s|#\d+\s|Stack trace:|thrown in\s|\d+\.\s|\.\.\. \d+ more)/;
const PY_FRAME = /File "([^"]+)", line (\d+)/;
const PHP_FRAME = /((?:[A-Za-z]:\\|\/)[^\s():]+\.\w+)\((\d+)\)/;
const ANY_FRAME = /((?:[A-Za-z]:\\|\/|\.{1,2}\/)?[\w@.\-/\\]+\.\w{1,5}):(\d+)(?::\d+)?/;
const THIRD_PARTY = /node_modules|site-packages|dist-packages|\/vendor\/|^node:|(^|\/)internal\/|<frozen|\/usr\/(?:local\/)?lib|\.pyenv|\/rustc\//;

function framesOf(lines) {
  const frames = [];
  for (const line of lines) {
    const m = PY_FRAME.exec(line) ?? PHP_FRAME.exec(line) ?? ANY_FRAME.exec(line);
    if (m) frames.push({ file: m[1].replace(/^file:\/\//, '').replace(/\\/g, '/'), line: Number(m[2]) });
  }
  return frames;
}

/** extractErrors(text) -> [{type, message, header, line, frames}] (frames top-first, raw paths). */
export function extractErrors(text) {
  const lines = String(text).split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length && blocks.length < MAX_BLOCKS; i++) {
    const line = lines[i];
    if (TRACEBACK.test(line)) {
      let j = i + 1;
      while (j < lines.length && (/^\s/.test(lines[j]) || !lines[j].trim())) j++;
      const last = lines[j];
      const m = last && /^([\w.]+)(?::\s*(.*))?$/.exec(last.trim());
      if (m) {
        blocks.push({ type: m[1], message: m[2] ?? '', header: last.trim(), line: i + 1, frames: framesOf(lines.slice(i + 1, j)).reverse() });
        i = j;
      }
      continue;
    }
    if (CONTINUATION.test(line)) continue;
    let type;
    let message;
    const php = PHP.exec(line);
    if (php) {
      const uncaught = /^Uncaught\s+([\w\\]+):\s*(.*)$/.exec(php[2]);
      [type, message] = uncaught ? [uncaught[1], uncaught[2]] : [`PHP ${php[1]}`, php[2]];
    } else {
      const m = TYPE.exec(line);
      if (!m) continue;
      [type, message] = [m[1], m[2] ?? ''];
    }
    let end = i + 1;
    while (end < lines.length && CONTINUATION.test(lines[end])) end++;
    blocks.push({ type, message: message.trim(), header: line.trim(), line: i + 1, frames: framesOf(lines.slice(i, end)) });
    i = end - 1;
  }
  return blocks;
}

function projectFrames(frames, root, indexFiles) {
  const out = [];
  for (const f of frames) {
    if (THIRD_PARTY.test(f.file)) continue;
    const abs = path.isAbsolute(f.file) || /^[A-Za-z]:\//.test(f.file);
    let file = null;
    const rel = abs ? path.relative(root, f.file).split(path.sep).join('/') : f.file.replace(/^\.\//, '');
    if (abs && !rel.startsWith('..') && !path.isAbsolute(rel)) file = rel;
    else if (indexFiles) {
      if (indexFiles.has(rel)) file = rel;
      else {
        let best = '';
        for (const candidate of indexFiles) if (f.file.endsWith(`/${candidate}`) && candidate.length > best.length) best = candidate;
        file = best || null;
      }
    }
    if (file) out.push({ file, line: f.line });
    if (out.length === TOP_FRAMES) break;
  }
  return out;
}

function openIndexSafe(outDir) {
  try { return openIndex(outDir); } catch { return null; }
}

function symbolAt(db, file, line) {
  try {
    return db?.db.prepare('SELECT label FROM nodes WHERE file = ? AND line IS NOT NULL AND end_line IS NOT NULL AND line <= ? AND end_line >= ? AND label <> ? ORDER BY end_line - line LIMIT 1')
      .get(file, line, line, path.posix.basename(file))?.label;
  } catch {
    return undefined;
  }
}

const sample = (b) => `L${b.line}: ${b.header.slice(0, 200)}`;
const sameCause = (a, b) => !a.frames.length || !b.frames.length || a.frames[0].file === b.frames[0].file;

/** groupErrors({text, root, outDir, tde}) -> {method, total, groups: [{count, type, message, first, last, frame}]}. Never throws. */
export async function groupErrors({ text, root, outDir, tde }) {
  const db = openIndexSafe(outDir);
  try {
    const indexFiles = db ? new Set(db.db.prepare("SELECT DISTINCT file FROM nodes WHERE file <> ''").all().map((r) => r.file)) : null;
    const exact = new Map();
    const blocks = extractErrors(text);
    for (const b of blocks) {
      const message = normalizeMessage(b.message);
      const frames = projectFrames(b.frames, root, indexFiles);
      const key = `${b.type}|${message}|${frames.map((f) => `${f.file}:${f.line}`).join(',')}`;
      const g = exact.get(key) ?? { type: b.type, message, frames, count: 0, first: b, last: b };
      g.count++;
      g.last = b;
      exact.set(key, g);
    }
    let groups = [...exact.values()].sort((a, b) => b.count - a.count || a.first.line - b.first.line);

    const head = groups.slice(0, MAX_MERGE_GROUPS);
    const texts = head.map((g) => `${g.type}: ${g.message}`);
    const vectors = tde && head.length > 1 ? await embedTexts(tde, texts) : null;
    const sets = vectors ? null : texts.map(wordSet);
    const sim = (i, j) => (vectors ? cosine(vectors[i], vectors[j]) : jaccard(sets[i], sets[j]));
    const threshold = vectors ? EMBED_THRESHOLD : WORD_THRESHOLD;
    const clusters = [];
    head.forEach((g, i) => {
      const home = clusters.find((c) => sameCause(c.rep, g) && sim(c.index, i) >= threshold);
      if (!home) { clusters.push({ rep: g, index: i, count: g.count, first: g.first, last: g.last }); return; }
      home.count += g.count;
      if (g.first.line < home.first.line) home.first = g.first;
      if (g.last.line > home.last.line) home.last = g.last;
    });
    groups = [...clusters.map((c) => ({ ...c.rep, count: c.count, first: c.first, last: c.last })), ...groups.slice(MAX_MERGE_GROUPS)]
      .sort((a, b) => b.count - a.count || a.first.line - b.first.line);

    return {
      method: vectors ? 'embeddings' : 'words',
      total: blocks.length,
      groups: groups.map((g) => {
        const top = g.frames[0];
        const symbol = top ? symbolAt(db, top.file, top.line) : undefined;
        return {
          count: g.count, type: g.type, message: g.message, first: sample(g.first), last: sample(g.last),
          frame: top ? { file: top.file, line: top.line, ...(symbol ? { symbol } : {}) } : null,
        };
      }),
    };
  } catch {
    return { method: 'words', total: 0, groups: [] };
  } finally {
    db?.close();
  }
}

export const formatErrors = (r) => (r.groups.length
  ? [`${r.total} errores en ${r.groups.length} grupos (${r.method}):`, ...r.groups.flatMap((g) => [
    `${g.count}x ${g.type}: ${g.message}`,
    `  primero ${g.first}`,
    ...(g.count > 1 ? [`  último  ${g.last}`] : []),
    ...(g.frame ? [`  en ${g.frame.file}:${g.frame.line}${g.frame.symbol ? ` ${g.frame.symbol}` : ''}`] : []),
  ])].join('\n')
  : 'sin errores en la entrada');
