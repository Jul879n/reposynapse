// Lo propio del hook de Claude Code: en qué carpetas actúa y qué ya adjuntó en cada conversación.
import fs from 'node:fs';
import path from 'node:path';

const MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

/** Con REPOSYNAPSE_HOOK_DIRS (rutas separadas como PATH) solo se adjunta código de proyectos dentro de ellas:
 *  un repo ajeno no debe meter texto en el contexto sin que alguien lo pida. Sin la variable, cualquiera. */
export function allowedRoot(root, dirs = process.env.REPOSYNAPSE_HOOK_DIRS) {
  if (!dirs) return true;
  const target = `${real(root)}${path.sep}`;
  return dirs.split(path.delimiter).filter(Boolean).some((d) => target.startsWith(`${real(d)}${path.sep}`));
}

export function sessionMemory(outDir, session) {
  const dir = path.join(outDir, 'sessions');
  const id = String(session ?? '').replace(/[^\w-]/g, '').slice(0, 80);
  const file = id ? path.join(dir, `${id}.json`) : null;
  let seen;
  try { seen = new Set(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { seen = new Set(); }
  return {
    seen: file ? seen : undefined,
    forget() {
      if (file) fs.rmSync(file, { force: true });
    },
    save() {
      if (!file || !seen.size) return;
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify([...seen]));
      for (const name of fs.readdirSync(dir)) {
        const old = path.join(dir, name);
        try { if (Date.now() - fs.statSync(old).mtimeMs > MAX_AGE_MS) fs.rmSync(old); } catch { /* otro proceso la borró */ }
      }
    },
  };
}
