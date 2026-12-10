// LanguageConfig de TSX: mismos tipos que TypeScript con la gramática tsx.
// Portado de Graphify 0.9.29 (Apache-2.0), graphify/extract.py:_TSX_CONFIG. Ver NOTICE.
import ts from './typescript.js';

export default Object.freeze({ ...ts, lang: 'tsx' });
