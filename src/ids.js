// Portado de Graphify 0.9.29 (Apache-2.0): graphify/ids.py y
// graphify/extractors/base.py (_file_stem) / extract.py:177-184 (_file_node_id).
// Ver NOTICE.

// Python `str.casefold()` difiere de `toLowerCase()` por carácter (ß→ss, ς→σ,
// Cherokee→mayúsculas, iota subscrita griega, …). Tabla mínima: solo los puntos de
// código estables bajo NFKC donde `casefold()` de Python 3.11 (Unicode 14, el
// runtime de graphifyy) difiere de `String.prototype.toLowerCase()` aplicado
// carácter a carácter en Node 22 (ICU 77 / Unicode 16). Generada comparando los
// 1.1M puntos de código. Formato: `cp:destino` (hex, `.` separa varios puntos) o
// `ini-fin>delta` (rango con desplazamiento constante; delta 0 = sin cambio).
const FOLD_TABLE = 'df:73.73,1f0:6a.30c,345:3b9,390:3b9.308.301,3b0:3c5.308.301,3c2:3c3,13a0-13f5>0,13f8-13fd>-8,1c80:432,1c81:434,1c82:43e,1c83-1c84>-6210,1c85:442,1c86:44a,1c87:463,1c88:a64b,1c89:1c89,1e96:68.331,1e97:74.308,1e98:77.30a,1e99:79.30a,1e9e:73.73,1f50:3c5.313,1f52:3c5.313.300,1f54:3c5.313.301,1f56:3c5.313.342,1f80:1f00.3b9,1f81:1f01.3b9,1f82:1f02.3b9,1f83:1f03.3b9,1f84:1f04.3b9,1f85:1f05.3b9,1f86:1f06.3b9,1f87:1f07.3b9,1f88:1f00.3b9,1f89:1f01.3b9,1f8a:1f02.3b9,1f8b:1f03.3b9,1f8c:1f04.3b9,1f8d:1f05.3b9,1f8e:1f06.3b9,1f8f:1f07.3b9,1f90:1f20.3b9,1f91:1f21.3b9,1f92:1f22.3b9,1f93:1f23.3b9,1f94:1f24.3b9,1f95:1f25.3b9,1f96:1f26.3b9,1f97:1f27.3b9,1f98:1f20.3b9,1f99:1f21.3b9,1f9a:1f22.3b9,1f9b:1f23.3b9,1f9c:1f24.3b9,1f9d:1f25.3b9,1f9e:1f26.3b9,1f9f:1f27.3b9,1fa0:1f60.3b9,1fa1:1f61.3b9,1fa2:1f62.3b9,1fa3:1f63.3b9,1fa4:1f64.3b9,1fa5:1f65.3b9,1fa6:1f66.3b9,1fa7:1f67.3b9,1fa8:1f60.3b9,1fa9:1f61.3b9,1faa:1f62.3b9,1fab:1f63.3b9,1fac:1f64.3b9,1fad:1f65.3b9,1fae:1f66.3b9,1faf:1f67.3b9,1fb2:1f70.3b9,1fb3:3b1.3b9,1fb4:3ac.3b9,1fb6:3b1.342,1fb7:3b1.342.3b9,1fbc:3b1.3b9,1fc2:1f74.3b9,1fc3:3b7.3b9,1fc4:3ae.3b9,1fc6:3b7.342,1fc7:3b7.342.3b9,1fcc:3b7.3b9,1fd2:3b9.308.300,1fd6:3b9.342,1fd7:3b9.308.342,1fe2:3c5.308.300,1fe4:3c1.313,1fe6:3c5.342,1fe7:3c5.308.342,1ff2:1f7c.3b9,1ff3:3c9.3b9,1ff4:3ce.3b9,1ff6:3c9.342,1ff7:3c9.342.3b9,1ffc:3c9.3b9,a7cb-a7cc>0,a7da:a7da,a7dc:a7dc,ab70-abbf>-38864,10d50-10d65>0';

const FOLD = new Map();
for (const entry of FOLD_TABLE.split(',')) {
  const range = entry.match(/^([0-9a-f]+)-([0-9a-f]+)>(-?\d+)$/);
  if (range) {
    const [lo, hi, delta] = [parseInt(range[1], 16), parseInt(range[2], 16), Number(range[3])];
    for (let cp = lo; cp <= hi; cp++) FOLD.set(cp, String.fromCodePoint(cp + delta));
  } else {
    const [cp, to] = entry.split(':');
    FOLD.set(parseInt(cp, 16), String.fromCodePoint(...to.split('.').map((h) => parseInt(h, 16))));
  }
}

/** Equivalente de `str.casefold()` de Python (por carácter: sin sigma final contextual). */
export function casefold(s) {
  let out = '';
  for (const ch of s) out += FOLD.get(ch.codePointAt(0)) ?? ch.toLowerCase();
  return out;
}

// `[^\w]+` con re.UNICODE: en Python `\w` = isalnum() o `_`, equivalente a
// [\p{L}\p{N}_] (verificado punto a punto para Unicode 14).
const NON_WORD = /[^\p{L}\p{N}_]+/gu;

/** ids.py:normalize_id — NFKC, no-palabra→`_`, colapsar `_`, strip `_`, casefold. */
export function normalizeId(s) {
  let r = String(s).normalize('NFKC');
  r = r.replace(NON_WORD, '_').replace(/_+/g, '_');
  r = r.replace(/^_+|_+$/g, '');
  return casefold(r);
}

const stripUnderscoreDot = (p) => p.replace(/^[_.]+|[_.]+$/g, '');

/** ids.py:make_id — une partes no vacías con `_` (tras strip de `_`/`.`) y normaliza. */
export function makeId(...parts) {
  return normalizeId(parts.filter((p) => p).map(stripUnderscoreDot).join('_'));
}

/** base.py:_file_stem — ruta posix sin la última extensión (`Path.with_suffix("")`). */
export function fileStem(rel) {
  const posix = String(rel).replace(/\\/g, '/').replace(/\/+$/, '');
  const slash = posix.lastIndexOf('/');
  const name = posix.slice(slash + 1);
  if (!name || name === '.' || name === '..') return '';
  // pathlib: el sufijo es desde el último `.` salvo que el nombre empiece con él
  // y no tenga otro, o termine en `.`.
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return posix;
  return posix.slice(0, slash + 1) + name.slice(0, dot);
}

/** extract.py:_file_node_id — `make_id(_file_stem(rel))`. */
export function fileNodeId(rel) {
  return makeId(fileStem(rel));
}
