// Raíz del proyecto desde un directorio. Nunca devuelve $HOME ni /: indexarlos fue el problema del MCP anterior.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_OUT_DIR } from './out-dir.js';

const MARKERS = ['.git', 'package.json', 'composer.json', 'pyproject.toml', 'Cargo.toml', 'go.mod'];

/** findProjectRoot(start): el ancestro con índice y, si no hay, el primero con un marcador. REPOSYNAPSE_ROOT lo fija. */
export function findProjectRoot(start) {
  const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  const home = real(os.homedir());
  const allowed = (d) => d !== home && path.dirname(d) !== d;
  const fixed = process.env.REPOSYNAPSE_ROOT;
  if (fixed && allowed(real(fixed))) return real(fixed);
  const chain = [];
  if (!fixed) for (let cur = real(start); allowed(cur); cur = path.dirname(cur)) chain.push(cur);
  const root = chain.find((d) => fs.existsSync(path.join(d, DEFAULT_OUT_DIR, 'index.db')))
    ?? chain.find((d) => MARKERS.some((m) => fs.existsSync(path.join(d, m))));
  if (!root) throw Object.assign(new Error(`sin raíz de proyecto desde ${fixed ?? start}; indica la carpeta: reposynapse build <ruta>`), { exitCode: 2 });
  return root;
}
