// Oculta lo que parece una credencial escrita en el código antes de entregarlo a un modelo.
const HIDDEN = '«oculto»';
// Formatos de token conocidos y llaves privadas, estén donde estén.
const KNOWN = /\b(?:sk-[\w-]{20,}|[sr]k_(?:live|test)_\w{10,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|npm_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|xox[abprs]-[\w-]{10,}|AIza[\w-]{30,}|eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,})|-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
// Un valor con letras y números, sin espacios, asignado a algo que se llama como una clave. Los textos de interfaz
// ('password' => 'Contraseña del usuario') tienen espacios y no se tocan.
const NAMED = /((?:passw(?:or)?d|passwd|pwd|secret|token|api_?key|private_?key|access_?key|auth_?key|salt)\w*['"]?\s*(?:=>|[:=,])\s*)(['"])(?=[^'"\s]*\d)(?=[^'"\s]*[A-Za-z])[^'"\s]{8,}\2/gi;

export const redact = (text) => text.replace(KNOWN, HIDDEN).replace(NAMED, `$1$2${HIDDEN}$2`);
