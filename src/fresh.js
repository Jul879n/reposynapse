// Is the index of a project behind its files? Shared by the MCP server and the CLI.
import { filesSig } from './index-db.js';
import { collectFiles } from './detect.js';
import { MANIFEST_EXTRA_LANG } from './manifest.js';

/** isStale(root, db) -> true when there is no index or any indexed file was added, removed or changed. */
export function isStale(root, db) {
  if (!db) return true;
  const vendor = db.meta.vendor !== '0';
  return db.meta.files_sig !== filesSig(collectFiles(root, { extraLang: { '.json': 'json', ...MANIFEST_EXTRA_LANG }, vendor, maxBytes: 1_000_000 }));
}
