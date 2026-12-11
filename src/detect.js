// Portado de Graphify 0.9.29 (Apache-2.0): graphify/detect.py:789-1036 y detect()
// (descubrimiento de archivos, _SKIP_DIRS/_SKIP_FILES, ignores, filtro sensible).
// Ver NOTICE. El matching de patrones usa el paquete `ignore` (gitignore real) en
// lugar del matcher fnmatch propio de Graphify.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ignore from '../vendor/ignore/index.cjs';

// detect.py:789 (+ `.reposynapse`, salida/caché propia de este paquete, y `.reposynapse-graph`, la de versiones anteriores).
const SKIP_DIRS = new Set([
  'venv', '.venv', 'node_modules', '__pycache__', '.git',
  'dist', 'build', 'target', 'out', 'site-packages', 'lib64',
  '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.nox', '.eggs', '*.egg-info',
  'graphify-out', 'coverage', 'lcov-report', 'visual-tests', 'visual-test',
  '__snapshots__', 'storybook-static', 'dist-protected',
  '.next', '.nuxt', '.turbo', '.angular', '.idea', '.cache', '.parcel-cache',
  '.svelte-kit', '.terraform', '.serverless', '.graphify', '.worktrees',
  '.reposynapse', '.reposynapse-graph',
]);

// Código de terceros: se excluye por defecto. Va antes de los ignores de la raíz, así una negación
// en ellos puede reactivarlo. Se usa `x/*/` y no `x/` porque un ancestro ignorado arrastra a sus hijos.
export const DEFAULT_VENDOR_IGNORE = ['vendor/*/', 'bower_components/', 'wp-admin/', 'wp-includes/', 'wp-content/plugins/*/', 'wp-content/themes/twenty*/', '*.min.js', '*.bundle.js', '*.min.mjs'];

// detect.py:811
const SKIP_FILES = new Set([
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'Cargo.lock', 'poetry.lock',
  'Gemfile.lock', 'composer.lock', 'go.sum', 'go.work.sum', '.graphifyinclude',
]);

const JS_SNAPSHOT_TEST_ROOTS = new Set(['__tests__', '__test__']);
const VCS_MARKERS = ['.git', '.hg', '.svn', '_darcs', '.fossil'];
// .gitignore primero, luego los propios (los posteriores ganan: last-match-wins).
const IGNORE_FILES = ['.gitignore', '.graphifyignore', '.reposynapseignore'];

// extract.py:_DISPATCH / extract_js (sufijo case-insensitive).
const LANG_BY_EXT = {
  '.js': 'javascript', '.jsx': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.ts': 'typescript', '.mts': 'typescript', '.cts': 'typescript',
  '.tsx': 'tsx', '.py': 'python', '.php': 'php',
  '.go': 'go', '.rs': 'rust', '.swift': 'swift', '.java': 'java', '.cs': 'c_sharp', '.md': 'markdown',
};

// detect.py:_CREDENTIAL_STORE_DIRS / _SENSITIVE_PATTERNS (las etapas que pueden
// afectar a código fuente; la etapa 1 ambigua y la 3 eximen al código fuente).
const CREDENTIAL_STORE_DIRS = new Set(['.ssh', '.gnupg', '.aws', '.gcloud']);
const SENSITIVE_PATTERNS = [
  /(^|[\\/])\.(env|envrc)(\.|$)/i,
  /\.(pem|key|p12|pfx|cert|crt|der|p8)$/i,
  /(^|[^A-Za-z0-9])(id_rsa|id_dsa|id_ecdsa|id_ed25519)(\.pub)?$/i,
  /^secring(\.(gpg|pgp))?$/i,
  /(\.netrc|\.pgpass|\.htpasswd|\.npmrc|\.pypirc|\.git-credentials|\.boto)$/i,
];
const ENV_TEMPLATE_SUFFIXES = ['.example', '.sample', '.template', '.dist'];

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const exists = (p) => { try { fs.statSync(p); return true; } catch { return false; } };
const readText = (p) => { try { return fs.readFileSync(p, 'utf8').replace(/^﻿/, ''); } catch { return null; } };
const sortedEntries = (d) => {
  try {
    return fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  } catch { return []; }
};

export function langForFile(name) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.blade.php')) return null; // va al extractor blade
  return LANG_BY_EXT[path.extname(lower)] ?? null;
}

function hasVenvMarkers(d) {
  if (isFile(path.join(d, 'pyvenv.cfg'))) return true;
  if (isFile(path.join(d, 'bin', 'activate')) || isFile(path.join(d, 'Scripts', 'activate'))) return true;
  if (sortedEntries(path.join(d, 'lib')).some((e) => e.name.startsWith('python'))) return true;
  return isDir(path.join(d, 'conda-meta'));
}

// detect.py:_is_noise_dir
function isNoiseDir(part, parent) {
  if (SKIP_DIRS.has(part)) return true;
  if (part === 'env' || part === '.env' || part.endsWith('_env')) return hasVenvMarkers(path.join(parent, part));
  if (part === 'snapshots') {
    if (JS_SNAPSHOT_TEST_ROOTS.has(path.basename(parent))) return true;
    return sortedEntries(path.join(parent, part)).some((e) => e.name.endsWith('.snap'));
  }
  if (part.endsWith('_venv') || part.endsWith('.egg-info')) return true;
  return part === 'worktrees' && path.basename(parent).startsWith('.');
}

// detect.py:_parse_gitignore_line
export function parseIgnoreLine(raw) {
  let line = raw.replace(/[\n\r]+$/, '').replace(/^\s+/, '');
  if (!line || line.startsWith('#')) return '';
  line = line.replace(/\s+#+[^\\].*$/, '');
  line = line.replaceAll('\\#', '#');
  return line.replace(/(?<!\\) +$/, '');
}

function readIgnoreLines(file) {
  const text = readText(file);
  if (text == null) return [];
  return text.split(/\r\n|\r|\n/).map(parseIgnoreLine).filter(Boolean);
}

// detect.py:_find_vcs_root (se detiene en $HOME)
function findVcsRoot(start) {
  const home = os.homedir();
  let cur = start;
  for (;;) {
    if (VCS_MARKERS.some((m) => exists(path.join(cur, m)))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur || cur === home) return null;
    cur = parent;
  }
}

// detect.py:_git_info_exclude
function gitInfoExclude(vcsRoot) {
  const dotGit = path.join(vcsRoot, '.git');
  let gitDir = null;
  if (isDir(dotGit)) gitDir = dotGit;
  else if (isFile(dotGit)) {
    const content = (readText(dotGit) ?? '').trim();
    if (content.startsWith('gitdir:')) {
      let gd = content.slice('gitdir:'.length).trim();
      if (!path.isAbsolute(gd)) gd = path.resolve(vcsRoot, gd);
      gitDir = gd;
      const cd = (readText(path.join(gd, 'commondir')) ?? '').trim();
      if (cd) gitDir = path.isAbsolute(cd) ? cd : path.resolve(gd, cd);
    }
  }
  if (!gitDir) return null;
  const exclude = path.join(gitDir, 'info', 'exclude');
  return isFile(exclude) ? exclude : null;
}

/**
 * Reglas como grupos `{anchor, ig}` en orden de prioridad creciente. Se evalúan
 * todos y el último que se pronuncia (ignora o des-ignora) gana, igual que el
 * last-match-wins de detect.py:_is_ignored. Un patrón solo aplica bajo su anchor.
 */
class IgnoreRules {
  constructor(tail = null) { this.groups = []; this.tail = tail; this.cache = new Map(); }

  add(anchor, lines) {
    if (!lines.length) return;
    const last = this.groups[this.groups.length - 1];
    if (last && last.anchor === anchor) last.ig.add(lines);
    else this.groups.push({ anchor, ig: ignore({ ignorecase: false }).add(lines) });
    this.cache.clear();
  }

  addDirFiles(dir) {
    for (const f of IGNORE_FILES) this.add(dir, readIgnoreLines(path.join(dir, f)));
  }

  evalOne(abs, dir) {
    const key = abs + (dir ? '/' : '');
    if (this.cache.has(key)) return this.cache.get(key);
    let result = false;
    for (const { anchor, ig } of this.tail ? [...this.groups, this.tail] : this.groups) {
      const rel = path.relative(anchor, abs);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue; // el anchor mismo está exento
      const r = ig.test(rel.split(path.sep).join('/') + (dir ? '/' : ''));
      if (r.ignored) result = true;
      else if (r.unignored) result = false;
    }
    this.cache.set(key, result);
    return result;
  }

  /** Regla de exclusión del padre: si un ancestro está ignorado, el hijo también. */
  isIgnored(abs, root, dir) {
    const parts = path.relative(root, abs).split(path.sep);
    let cur = root;
    for (const part of parts.slice(0, -1)) {
      cur = path.join(cur, part);
      if (this.evalOne(cur, true)) return true;
    }
    return this.evalOne(abs, dir);
  }
}

function isEnvTemplate(name) {
  const lower = name.toLowerCase();
  return ENV_TEMPLATE_SUFFIXES.some((s) => lower.endsWith(s)) && /^\.(env|envrc)\./.test(lower);
}

// detect.py:_is_sensitive, restringido a archivos de código fuente.
function isSensitive(abs) {
  const parents = abs.split(path.sep).slice(0, -1);
  if (parents.some((p) => CREDENTIAL_STORE_DIRS.has(p.toLowerCase()))) return true;
  const name = path.basename(abs);
  return SENSITIVE_PATTERNS.some((re) => re.test(name)) && !isEnvTemplate(name);
}

function resolvesUnderRoot(abs, root) {
  try {
    const rel = path.relative(root, fs.realpathSync(abs));
    return !rel.startsWith('..') && !path.isAbsolute(rel);
  } catch { return false; }
}

/**
 * Archivos de código soportados bajo `root`, en orden determinista (por `rel`).
 * @param {string} root
 * @param {{extraIgnore?: string[], vendor?: boolean, maxBytes?: number}} [opts] extraIgnore: patrones anclados en root,
 *   de máxima prioridad; vendor: excluir código de terceros (true); maxBytes: omitir archivos más grandes.
 * @returns {{rel: string, abs: string, lang: string}[]}
 */
export function collectFiles(root, opts = {}) {
  root = fs.realpathSync(path.resolve(root));
  // Los --exclude (extraIgnore) van al final de todo: ganan siempre (#947).
  const extra = (opts.extraIgnore ?? []).map(parseIgnoreLine).filter(Boolean);
  const rules = new IgnoreRules(extra.length ? { anchor: root, ig: ignore({ ignorecase: false }).add(extra) } : null);
  // detect.py:_load_graphifyignore — info/exclude (prioridad mínima) y luego los
  // ignores de cada directorio desde la raíz VCS (techo) hasta root.
  const ceiling = findVcsRoot(root) ?? root;
  const exclude = gitInfoExclude(ceiling);
  if (exclude) rules.add(ceiling, readIgnoreLines(exclude));
  const chain = [];
  for (let cur = root; ; cur = path.dirname(cur)) {
    chain.unshift(cur);
    if (cur === ceiling || path.dirname(cur) === cur) break;
  }
  for (const d of chain) {
    // En el mismo grupo que los ignores de root: `ignore` evalúa los ancestros dentro de cada grupo,
    // así que una negación en un grupo aparte no alcanzaría a los hijos.
    if (d === root && (opts.vendor ?? true)) rules.add(root, DEFAULT_VENDOR_IGNORE);
    rules.addDirFiles(d);
  }

  const extraLang = opts.extraLang ?? {}; // ext -> lang adicionales (p. ej. {'.json': 'json'}), opt-in
  const out = [];
  const walk = (dir) => {
    if (dir !== root) rules.addDirFiles(dir);
    const subdirs = [];
    for (const e of sortedEntries(dir)) {
      const abs = path.join(dir, e.name);
      let isDirectory = e.isDirectory();
      let isRegular = e.isFile();
      if (e.isSymbolicLink()) {
        // os.walk(followlinks=False): un symlink a dir no se recorre.
        if (isDir(abs)) continue;
        isRegular = isFile(abs);
        isDirectory = false;
      }
      if (isDirectory) {
        if (isNoiseDir(e.name, dir) || rules.isIgnored(abs, root, true)) continue;
        subdirs.push(abs);
      } else if (isRegular) {
        if (SKIP_FILES.has(e.name)) continue;
        const lang = langForFile(e.name) ?? extraLang[path.extname(e.name.toLowerCase())];
        if (!lang) continue;
        if (rules.isIgnored(abs, root, false)) continue;
        if (!resolvesUnderRoot(abs, root) || isSensitive(abs)) continue;
        if (opts.maxBytes && fs.statSync(abs).size > opts.maxBytes) continue;
        out.push({ rel: path.relative(root, abs).split(path.sep).join('/'), abs, lang });
      }
    }
    for (const d of subdirs) walk(d);
  };
  walk(root);
  return out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}
