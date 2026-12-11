// User settings, in ~/.reposynapse/config.json.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const configFile = (env = process.env) => path.join(env.REPOSYNAPSE_HOME ?? path.join(os.homedir(), '.reposynapse'), 'config.json');

export function readConfig(env = process.env) {
  try { return JSON.parse(fs.readFileSync(configFile(env), 'utf8')); } catch { return {}; }
}
