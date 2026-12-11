// Decides whether a question can be answered from the index alone or needs an LLM / web / tools.
// Deterministic and cheap: it reuses the ranking `context` already does; usage stats are only reported.
import { openIndex } from './index-db.js';
import { context, locate } from './context.js';
import { semanticRank } from './semantic.js';
import { summary } from './usage.js';

const MARGIN_WINDOW = 10;

/** triage({root, outDir, question, tde}) -> {route: 'index'|'llm', reason, evidence}. Never throws. */
export async function triage({ root, outDir, question, tde }) {
  const evidence = { files: [], topSim: null, margin: null, attachments: 0, used: 0, useRatio: null };
  try {
    const s = summary(outDir);
    evidence.attachments = s.attachments;
    evidence.used = s.used;
    evidence.useRatio = s.attachments ? Math.round((s.used / s.attachments) * 100) / 100 : null;
  } catch { /* stats are only reported */ }
  const q = String(question ?? '').trim();
  if (!q) return { route: 'llm', reason: 'pregunta vacía', evidence };
  let db;
  try {
    db = openIndex(outDir);
  } catch {
    return { route: 'llm', reason: 'sin índice del proyecto', evidence };
  }
  try {
    const options = { tde, outDir };
    const text = await context(db, root, q, options);
    const found = await locate(db, root, q, options);
    evidence.files = [...new Set(found.map((d) => d.file))].slice(0, 3);
    const ranked = tde ? await semanticRank(outDir, tde, q, MARGIN_WINDOW) : [];
    if (ranked.length > 1) {
      evidence.topSim = Math.round(ranked[0].sim * 1000) / 1000;
      evidence.margin = Math.round((ranked[0].sim - ranked.at(-1).sim) * 1000) / 1000;
    }
    if (text) return { route: 'index', reason: 'el índice tiene una coincidencia clara (nombre o significado destacan)', evidence };
    return { route: 'llm', reason: found.length ? 'coincidencias débiles: ninguna destaca' : 'nada en el índice se parece a la pregunta', evidence };
  } catch {
    return { route: 'llm', reason: 'no se pudo consultar el índice', evidence };
  } finally {
    db.close();
  }
}

export function formatTriage(r) {
  const e = r.evidence;
  const lines = [`ruta: ${r.route}`, `motivo: ${r.reason}`];
  if (e.files.length) lines.push(`archivos: ${e.files.join(', ')}`);
  if (e.margin !== null) lines.push(`similitud: ${e.topSim} (margen ${e.margin})`);
  lines.push(`uso del contexto adjuntado: ${e.used}/${e.attachments}`);
  return lines.join('\n');
}
