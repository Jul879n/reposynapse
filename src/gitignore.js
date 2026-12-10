// ensureIgnored(root, outDir): agrega el directorio de salida al .gitignore del proyecto (solo agrega, nunca edita ni borra líneas).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

function insideGitRepo(dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return true;
    if (path.dirname(d) === d) return false;
  }
}

/** true/false si git lo sabe (solo lectura); null si git no está disponible o falla. */
function gitIgnores(root, rel) {
  const r = spawnSync('git', ['check-ignore', '-q', rel], { cwd: root, stdio: 'ignore' });
  if (r.error) return null;
  return r.status === 0 ? true : r.status === 1 ? false : null;
}

function lineIgnores(text, rel) {
  const accepted = new Set([rel, `${rel}/`, `/${rel}`, `/${rel}/`]);
  return text.split(/\r?\n/).some((l) => accepted.has(l.trim()));
}

/** -> 'added' | 'already' | 'no-repo' | 'skipped' */
export function ensureIgnored(root, outDir) {
  const r = real(root);
  const rel = path.relative(r, real(outDir)).split(path.sep).join('/');
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return 'skipped';
  if (!insideGitRepo(r)) return 'no-repo';
  const file = path.join(r, '.gitignore');
  let buf = Buffer.alloc(0);
  try { buf = fs.readFileSync(file); } catch { /* se creará */ }
  const ignored = gitIgnores(r, rel) ?? lineIgnores(buf.toString('utf8'), rel);
  if (ignored) return 'already';
  const text = buf.toString('utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const prefix = text !== '' && !text.endsWith('\n') ? eol : '';
  fs.appendFileSync(file, `${prefix}${rel}/${eol}`);
  return 'added';
}
