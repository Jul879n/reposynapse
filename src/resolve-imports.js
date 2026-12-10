// Portado de Graphify 0.9.29 (Apache-2.0): graphify/extractors/resolution.py:25-553
// (resolución JS/TS: relativos, extensiones, index, tsconfig/jsconfig, workspaces),
// extract.py:313-380 (_import_python) + :186-260 (_repoint_python_package_imports)
// y extract.py:664 (_import_php). Ver NOTICE.
import fs from 'node:fs';
import path from 'node:path';
import { fileNodeId, makeId } from './ids.js';

const JS_RESOLVE_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.svelte', '.js', '.jsx', '.mjs', '.cjs'];
const JS_INDEX_FILES = ['index.ts', 'index.tsx', 'index.svelte', 'index.js', 'index.jsx', 'index.mjs'];
const EXPORT_CONDITION_PRIORITY = ['source', 'import', 'module', 'svelte', 'types', 'require', 'default'];
// pathlib `**` recorrería dependencias instaladas; se omiten (desviación consciente).
const GLOB_SKIP_DIRS = new Set(['node_modules', '.git']);

/** pathlib.PurePath.suffix */
function suffixOf(p) {
  const name = path.basename(p);
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot) : '';
}
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** resolution.py:_strip_jsonc — quita comentarios // y /* *\/ (fuera de strings) y comas finales. */
export function stripJsonc(text) {
  const stripped = text.replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (t) => (t.startsWith('"') ? t : ''));
  return stripped.replace(/,(\s*[}\]])/g, '$1');
}

function parseJsonOrJsonc(raw) {
  for (const candidate of [raw, stripJsonc(raw)]) {
    try { return JSON.parse(candidate); } catch { /* siguiente */ }
  }
  return undefined;
}

/** fnmatch de un segmento de glob → RegExp (case-sensitive, como pathlib en posix). */
function segmentRegex(seg) {
  let re = '';
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i];
    if (c === '*') re += '.*';
    else if (c === '?') re += '.';
    else if (c === '[') {
      const j = seg.indexOf(']', i + 2);
      if (j < 0) re += '\\[';
      else {
        let body = seg.slice(i + 1, j).replace(/\\/g, '\\\\');
        if (body.startsWith('!')) body = '^' + body.slice(1);
        re += `[${body}]`;
        i = j;
      }
    } else re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 's');
}

export function createImportResolver(root, files = []) {
  root = fs.realpathSync(path.resolve(root));
  const statCache = new Map();
  const stat = (p) => {
    if (!statCache.has(p)) {
      let s = null;
      try { s = fs.statSync(p); } catch { /* no existe */ }
      statCache.set(p, s);
    }
    return statCache.get(p);
  };
  const isFile = (p) => stat(p)?.isFile() ?? false;
  const isDir = (p) => stat(p)?.isDirectory() ?? false;
  const readJson = (p) => {
    try { return parseJsonOrJsonc(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch { return undefined; }
  };
  const realDirCache = new Map();
  const realDir = (p) => {
    let v = realDirCache.get(p);
    if (v === undefined) {
      try { v = fs.realpathSync(p); } catch { v = path.resolve(p); }
      realDirCache.set(p, v);
    }
    return v;
  };
  const ancestors = (dir) => {
    const out = [];
    for (let cur = dir; ; cur = path.dirname(cur)) { out.push(cur); if (path.dirname(cur) === cur) break; }
    return out;
  };
  const toRel = (abs) => {
    const rel = path.relative(root, abs);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return rel.split(path.sep).join('/');
  };

  // ── JS/TS ──────────────────────────────────────────────────────────────────
  /** resolution.py:_resolve_js_import_path */
  function resolveJsImportPath(candidate) {
    candidate = path.normalize(candidate);
    if (isFile(candidate)) return candidate;
    const suffix = suffixOf(candidate);
    if (suffix === '.js') {
      const ts = candidate.slice(0, -3) + '.ts';
      if (isFile(ts)) return ts;
    } else if (suffix === '.jsx') {
      const tsx = candidate.slice(0, -4) + '.tsx';
      if (isFile(tsx)) return tsx;
    }
    for (const ext of JS_RESOLVE_EXTS) if (isFile(candidate + ext)) return candidate + ext;
    if (isDir(candidate)) {
      for (const idx of JS_INDEX_FILES) {
        const c = path.join(candidate, idx);
        if (isFile(c)) return c;
      }
    }
    return candidate;
  }

  /** resolution.py:_find_js_config — tsconfig.json gana a jsconfig.json en el mismo dir. */
  function findJsConfig(startDir) {
    for (const dir of ancestors(startDir)) {
      for (const name of ['tsconfig.json', 'jsconfig.json']) {
        const config = path.join(dir, name);
        if (stat(config)) return { config, dir };
      }
    }
    return null;
  }

  /** resolution.py:_read_tsconfig_aliases (sigue `extends` string o array; el hijo sobrescribe). */
  function readTsconfigAliases(tsconfig, baseDir, seen) {
    const aliases = new Map();
    if (seen.has(tsconfig)) return aliases;
    seen.add(tsconfig);
    const data = readJson(tsconfig);
    if (!isObj(data)) return aliases;
    const ext = data.extends;
    const extendsList = typeof ext === 'string' ? [ext] : Array.isArray(ext) ? ext.filter((e) => typeof e === 'string') : [];
    for (const e of extendsList) {
      if (!e || e.startsWith('@')) continue; // configs de paquetes npm: no están en disco
      let extended = realDir(path.resolve(baseDir, e));
      if (!suffixOf(extended)) extended += '.json';
      if (stat(extended)) {
        for (const [k, v] of readTsconfigAliases(extended, path.dirname(extended), seen)) aliases.set(k, v);
      }
    }
    const co = isObj(data.compilerOptions) ? data.compilerOptions : {};
    const pathsBase = path.resolve(baseDir, co.baseUrl || '.');
    const paths = isObj(co.paths) ? co.paths : {};
    for (const [alias, targets] of Object.entries(paths)) {
      if (!Array.isArray(targets) || !targets.length) continue;
      const patterns = targets.filter((t) => typeof t === 'string' && t).map((t) => path.resolve(pathsBase, t));
      if (patterns.length) aliases.set(alias, patterns);
    }
    return aliases;
  }

  const aliasCache = new Map();
  const baseUrlCache = new Map();
  function loadTsconfigAliases(startDir) {
    const found = findJsConfig(startDir);
    if (!found) return new Map();
    if (!aliasCache.has(found.config)) aliasCache.set(found.config, readTsconfigAliases(found.config, found.dir, new Set()));
    return aliasCache.get(found.config);
  }
  /** resolution.py:_load_tsconfig_base_url — solo el config más cercano (sin extends). */
  function loadTsconfigBaseUrl(startDir) {
    const found = findJsConfig(startDir);
    if (!found) return null;
    if (!baseUrlCache.has(found.config)) {
      const data = readJson(found.config);
      const raw = isObj(data) && isObj(data.compilerOptions) ? data.compilerOptions.baseUrl : undefined;
      baseUrlCache.set(found.config, typeof raw === 'string' && raw ? path.normalize(path.join(found.dir, raw)) : null);
    }
    return baseUrlCache.get(found.config);
  }

  /** resolution.py:_resolve_tsconfig_alias */
  function resolveTsconfigAlias(raw, aliases, baseUrl) {
    let best = null;
    for (const [pattern, targets] of aliases) {
      const m = matchTsconfigAlias(raw, pattern);
      if (!m) continue;
      if (!best || cmpSpec(m.spec, best.spec) < 0) best = { ...m, targets };
    }
    if (!best) {
      if (baseUrl) {
        const resolved = resolveJsImportPath(path.join(baseUrl, raw));
        if (isFile(resolved)) return resolved;
      }
      return null;
    }
    let first = null;
    for (const target of best.targets) {
      let cand;
      if (best.wildcard) cand = path.normalize(best.captured ? target.replace('*', () => best.captured) : target);
      else cand = best.captured ? path.normalize(path.join(target, best.captured)) : target;
      const resolved = resolveJsImportPath(cand);
      if (isFile(resolved)) return resolved;
      if (first === null) first = cand;
    }
    return first;
  }

  /** resolution.py:_find_workspace_root */
  const wsRootCache = new Map();
  function findWorkspaceRoot(startDir) {
    if (!wsRootCache.has(startDir)) wsRootCache.set(startDir, findWorkspaceRootUncached(startDir));
    return wsRootCache.get(startDir);
  }
  function findWorkspaceRootUncached(startDir) {
    for (const dir of ancestors(startDir)) {
      if (stat(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
      const pj = path.join(dir, 'package.json');
      if (isFile(pj)) {
        let data;
        try { data = JSON.parse(fs.readFileSync(pj, 'utf8')); } catch { continue; }
        if (isObj(data) && 'workspaces' in data) return dir;
      }
    }
    return null;
  }

  function pnpmWorkspaceGlobs(file) {
    const globs = [];
    let inPackages = false;
    for (const rawLine of fs.readFileSync(file, 'utf8').split(/\r\n|\r|\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      if (line.startsWith('packages:')) { inPackages = true; continue; }
      if (inPackages && line.startsWith('-')) {
        const value = line.slice(1).trim().replace(/^['"]+|['"]+$/g, '');
        if (value && !value.startsWith('!')) globs.push(value);
        continue;
      }
      if (inPackages && !rawLine.startsWith(' ') && !rawLine.startsWith('\t')) break;
    }
    return globs;
  }

  function workspaceGlobs(wsRoot) {
    const pnpm = path.join(wsRoot, 'pnpm-workspace.yaml');
    if (stat(pnpm)) { try { return pnpmWorkspaceGlobs(pnpm); } catch { return []; } }
    let data;
    try { data = JSON.parse(fs.readFileSync(path.join(wsRoot, 'package.json'), 'utf8')); } catch { return []; }
    const ok = (l) => l.filter((i) => typeof i === 'string' && !i.startsWith('!'));
    const ws = data?.workspaces;
    if (Array.isArray(ws)) return ok(ws);
    if (isObj(ws) && Array.isArray(ws.packages)) return ok(ws.packages);
    return [];
  }

  /** pathlib.Path.glob (orden alfabético para ser determinista). */
  function glob(base, pattern) {
    const segs = pattern.split('/').filter((s) => s && s !== '.');
    let current = [base];
    for (const seg of segs) {
      const next = [];
      for (const dir of current) {
        if (seg === '**') {
          const stack = [dir];
          while (stack.length) {
            const d = stack.shift();
            next.push(d);
            for (const e of listDir(d)) if (e.isDirectory() && !GLOB_SKIP_DIRS.has(e.name)) stack.push(path.join(d, e.name));
          }
        } else if (seg === '..') next.push(path.dirname(dir));
        else if (!/[*?[]/.test(seg)) { if (stat(path.join(dir, seg))) next.push(path.join(dir, seg)); }
        else {
          const re = segmentRegex(seg);
          for (const e of listDir(dir)) if (re.test(e.name)) next.push(path.join(dir, e.name));
        }
      }
      current = [...new Set(next)];
    }
    return current.sort();
  }
  const listDir = (d) => {
    try { return fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)); } catch { return []; }
  };

  const workspaceCache = new Map();
  /** resolution.py:_load_workspace_packages → Map(nombre → dir) */
  function loadWorkspacePackages(startDir) {
    const wsRoot = findWorkspaceRoot(startDir);
    if (!wsRoot) return new Map();
    if (workspaceCache.has(wsRoot)) return workspaceCache.get(wsRoot);
    const packages = new Map();
    for (const pattern of workspaceGlobs(wsRoot)) {
      const dirs = pattern === '.' || pattern === './' ? [wsRoot] : glob(wsRoot, pattern);
      for (const dir of dirs) {
        const manifest = path.join(dir, 'package.json');
        if (!isFile(manifest)) continue;
        let data;
        try { data = JSON.parse(fs.readFileSync(manifest, 'utf8')); } catch { continue; }
        if (typeof data?.name === 'string' && data.name) packages.set(data.name, dir);
      }
    }
    workspaceCache.set(wsRoot, packages);
    return packages;
  }

  function containedInPackage(candidate, pkgDir) {
    const rel = path.relative(realDir(pkgDir), path.resolve(candidate));
    return !rel.startsWith('..') && !path.isAbsolute(rel);
  }

  /** resolution.py:_package_entry_candidates */
  function packageEntryCandidates(pkgDir, subpath) {
    let manifest = {};
    try { manifest = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')); } catch { /* vacío */ }
    if (!isObj(manifest)) manifest = {};
    const exportsField = manifest.exports;
    if (subpath) {
      if (isObj(exportsField)) {
        const key = './' + subpath;
        const target = resolveExportTarget(exportsField[key]);
        if (target) {
          const candidate = path.join(pkgDir, target);
          if (containedInPackage(candidate, pkgDir)) return [candidate];
        } else {
          for (const [pattern, value] of Object.entries(exportsField)) {
            if (!pattern.includes('*') || pattern.split('*').length !== 2) continue;
            const [prefix, suffix] = pattern.split('*');
            if (key.startsWith(prefix) && (!suffix || key.endsWith(suffix))) {
              const matched = key.slice(prefix.length, suffix ? key.length - suffix.length : undefined);
              const resolved = resolveExportTarget(value);
              if (resolved && resolved.includes('*')) {
                const candidate = path.join(pkgDir, resolved.split('*').join(matched));
                if (containedInPackage(candidate, pkgDir)) return [candidate];
              }
            }
          }
        }
      }
      return [path.join(pkgDir, subpath)];
    }
    if (typeof exportsField === 'string') return [path.join(pkgDir, exportsField)];
    if (isObj(exportsField)) {
      const dot = resolveExportTarget(exportsField['.']);
      if (dot) return [path.join(pkgDir, dot)];
    }
    const candidates = [];
    for (const key of ['svelte', 'module', 'main', 'types']) {
      if (typeof manifest[key] === 'string') candidates.push(path.join(pkgDir, manifest[key]));
    }
    candidates.push(path.join(pkgDir, 'src/index'), path.join(pkgDir, 'index'));
    return candidates;
  }

  function resolveWorkspaceImport(raw, startDir) {
    for (const [name, dir] of loadWorkspacePackages(startDir)) {
      let subpath;
      if (raw === name) subpath = '';
      else if (raw.startsWith(name + '/')) subpath = raw.slice(name.length + 1);
      else continue;
      for (const candidate of packageEntryCandidates(dir, subpath)) {
        const resolved = resolveJsImportPath(candidate);
        if (isFile(resolved)) return resolved;
      }
    }
    return null;
  }

  /** resolution.py:_resolve_js_module_path */
  function resolveJsModulePath(raw, startDir) {
    if (raw.startsWith('.')) return resolveJsImportPath(path.join(startDir, raw));
    const hit = resolveTsconfigAlias(raw, loadTsconfigAliases(startDir), loadTsconfigBaseUrl(startDir));
    if (hit !== null) return resolveJsImportPath(hit);
    return resolveWorkspaceImport(raw, startDir);
  }

  const jsMemo = new Map();
  function resolveJs(fromRel, raw) {
    const key = `${fromRel}\0${raw}`;
    let v = jsMemo.get(key);
    if (v === undefined) { v = resolveJsUncached(fromRel, raw); jsMemo.set(key, v); }
    return { ...v };
  }
  function resolveJsUncached(fromRel, raw) {
    if (!raw) return { targetRel: null, external: false, targetId: null };
    const startDir = realDir(path.dirname(path.join(root, fromRel)));
    const resolved = resolveJsModulePath(raw, startDir);
    if (resolved === null) {
      // resolution.py:_resolve_js_import_target — externo: id con prefijo `ref`.
      const moduleName = raw.split('/').pop();
      return { targetRel: null, external: true, targetId: moduleName ? makeId('ref', raw) : null };
    }
    const rel = isFile(resolved) ? toRel(resolved) : null;
    return { targetRel: rel, external: false, targetId: rel ? fileNodeId(rel) : null };
  }

  // ── Python ─────────────────────────────────────────────────────────────────
  const fileIds = new Map(); // fileNodeId → rel (primero en orden)
  for (const f of [...files].sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))) {
    const id = fileNodeId(f.rel);
    if (!fileIds.has(id)) fileIds.set(id, f.rel);
  }
  let pyAliases = null;
  /** extract.py:_repoint_python_package_imports — alias módulo-con-puntos → archivo bajo raíz de paquete anidada. */
  function pythonAliasMap() {
    if (pyAliases) return pyAliases;
    const aliasToFiles = new Map();
    const add = (alias, rel) => {
      if (!aliasToFiles.has(alias)) aliasToFiles.set(alias, new Set());
      aliasToFiles.get(alias).add(rel);
    };
    for (const f of files) {
      if (!/\.pyi?$/i.test(f.rel)) continue;
      const parts = f.rel.split('/');
      if (parts.length < 2) continue;
      let levels = 0;
      let d = path.dirname(path.join(root, f.rel));
      while (levels < parts.length - 1 && isFile(path.join(d, '__init__.py'))) { levels++; d = path.dirname(d); }
      if (levels === 0) continue;
      const modParts = parts.slice(-(levels + 1));
      if (modParts.length === parts.length) continue;
      const modPath = modParts.join('/');
      add(makeId(modPath.slice(0, modPath.length - suffixOf(modPath).length)), f.rel);
      const name = parts[parts.length - 1];
      if ((name === '__init__.py' || name === '__init__.pyi') && modParts.length > 1) add(makeId(modParts.slice(0, -1).join('/')), f.rel);
    }
    pyAliases = new Map();
    for (const [alias, rels] of aliasToFiles) {
      // Graphify exige además que el alias no sea id de ningún nodo; aquí solo se
      // conocen los ids de archivo.
      if (rels.size === 1 && !fileIds.has(alias)) pyAliases.set(alias, [...rels][0]);
    }
    return pyAliases;
  }

  /** resolution.py:_probe_python_module_candidate (dir+__init__, exacto, `.with_suffix('.py')`). */
  function probePythonCandidate(cand) {
    const init = path.join(cand, '__init__.py');
    if (isDir(cand) && isFile(init)) return init;
    if (isFile(cand)) return cand;
    const base = path.basename(cand);
    const sfx = suffixOf(base);
    if (!base) return null;
    const py = path.join(path.dirname(cand), (sfx ? base.slice(0, -sfx.length) : base) + '.py');
    return isFile(py) ? py : null;
  }

  /** resolution.py:_resolve_python_module_path (hechos de símbolos Python). */
  function resolvePythonModule(fromRel, moduleName, level) {
    const current = path.join(root, fromRel);
    let hit = null;
    if (level > 0) {
      let base = path.dirname(current);
      for (let i = 0; i < level - 1; i++) base = path.dirname(base);
      hit = probePythonCandidate(moduleName ? path.join(base, ...moduleName.split('.')) : base);
    } else {
      const rel = moduleName.split('.');
      hit = probePythonCandidate(path.join(root, ...rel));
      if (hit === null) {
        for (const anc of ancestors(path.dirname(current))) {
          if (anc !== root && !anc.startsWith(root + path.sep)) break;
          if (anc === root) continue;
          if (isFile(path.join(anc, '__init__.py'))) continue;
          hit = probePythonCandidate(path.join(anc, ...rel));
          if (hit !== null) break;
        }
      }
    }
    const targetRel = hit === null ? null : toRel(hit);
    return { targetRel, external: false, targetId: targetRel ? fileNodeId(targetRel) : null };
  }

  function resolvePython(fromRel, raw, kind, level) {
    if (kind === 'module') return resolvePythonModule(fromRel, String(raw ?? ''), level ?? 0);
    if (kind === 'exists') {
      const ok = !String(raw).startsWith('..') && isFile(path.join(root, String(raw)));
      return { targetRel: ok ? String(raw) : null, external: false, targetId: null };
    }
    raw = String(raw ?? '').trim();
    if (!raw) return { targetRel: null, external: false, targetId: null };
    if (raw.startsWith('.')) {
      // `from ..pkg.mod import x` → <dir>/../pkg/mod.py ; `from . import x` → <dir>/__init__.py
      const dots = raw.length - raw.replace(/^\.+/, '').length;
      const moduleName = raw.slice(dots);
      let base = path.posix.dirname(fromRel);
      for (let i = 0; i < dots - 1; i++) base = path.posix.dirname(base);
      const rel = path.posix.normalize(path.posix.join(base, moduleName ? moduleName.replaceAll('.', '/') + '.py' : '__init__.py'));
      const ok = !rel.startsWith('..') && isFile(path.join(root, rel));
      return { targetRel: ok ? rel : null, external: false, targetId: ok ? fileNodeId(rel) : null };
    }
    const moduleName = raw.split(' as ')[0].trim().replace(/^\.+/, '');
    const id = makeId(moduleName);
    const rel = fileIds.get(id) ?? pythonAliasMap().get(id) ?? null;
    if (rel) return { targetRel: rel, external: false, targetId: fileNodeId(rel) };
    return { targetRel: null, external: true, targetId: id || null };
  }

  // ── PHP ────────────────────────────────────────────────────────────────────
  // extract.py:_import_php solo procesa `namespace_use_clause`: destino =
  // make_id(último segmento tras `\`). Graphify no emite aristas para
  // require/include (no hay handler), así que no se resuelven.
  function resolvePhp(raw, kind) {
    if (kind && kind !== 'use') return { targetRel: null, external: false, targetId: null };
    const moduleName = String(raw ?? '').split('\\').pop().trim();
    if (!moduleName) return { targetRel: null, external: false, targetId: null };
    const id = makeId(moduleName);
    const rel = fileIds.get(id) ?? null;
    return { targetRel: rel, external: !rel, targetId: id };
  }

  /**
   * @param {{fromRel: string, raw: string, lang: string, kind?: 'use'|'require'|'include'}} q
   * @returns {{targetRel: string|null, external: boolean, targetId: string|null}}
   *   `targetId`: id destino que emitiría Graphify (archivo, `ref_*` externo, módulo Python/PHP).
   */
  return function resolveImport({ fromRel, raw, lang, kind, level }) {
    if (lang === 'javascript' || lang === 'typescript' || lang === 'tsx') return resolveJs(fromRel, raw);
    if (lang === 'python') return resolvePython(fromRel, raw, kind, level);
    if (lang === 'php') return resolvePhp(raw, kind);
    return { targetRel: null, external: false, targetId: null };
  };
}

/** resolution.py:_match_tsconfig_alias → {spec:[tier, -len], captured, wildcard} | null */
function matchTsconfigAlias(raw, pattern) {
  if (pattern.includes('*')) {
    if (pattern.split('*').length !== 2) return null;
    const [prefix, suffix] = pattern.split('*');
    if (!raw.startsWith(prefix) || !raw.endsWith(suffix)) return null;
    const end = suffix ? raw.length - suffix.length : raw.length;
    if (end < prefix.length) return null;
    return { spec: [1, -prefix.length], captured: raw.slice(prefix.length, end), wildcard: true };
  }
  if (raw === pattern) return { spec: [0, -pattern.length], captured: '', wildcard: false };
  const prefix = pattern.replace(/\/+$/, '');
  if (prefix && raw.startsWith(prefix + '/')) {
    return { spec: [2, -prefix.length], captured: raw.slice(prefix.length).replace(/^\/+/, ''), wildcard: false };
  }
  return null;
}
const cmpSpec = (a, b) => a[0] - b[0] || a[1] - b[1];

/** resolution.py:_resolve_export_target */
function resolveExportTarget(value) {
  if (typeof value === 'string') return value;
  if (isObj(value)) {
    for (const cond of EXPORT_CONDITION_PRIORITY) {
      const v = value[cond];
      if (typeof v === 'string') return v;
      if (isObj(v)) {
        const nested = resolveExportTarget(v);
        if (nested) return nested;
      }
    }
  }
  return null;
}
