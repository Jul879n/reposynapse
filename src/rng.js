// MT19937 compatible bit a bit con random.Random de CPython 3.11 (semilla entera).
// Solo lo necesario para reproducir networkx: random(), getrandbits(k<=32 y mayor), randbelow, shuffle.

const N = 624;
const M = 397;

export class PyRandom {
  constructor(seed = 0) {
    this.mt = new Uint32Array(N);
    this.idx = N + 1;
    this.seed(seed);
  }

  _initGenrand(s) {
    const mt = this.mt;
    mt[0] = s >>> 0;
    for (let i = 1; i < N; i++) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
      mt[i] = (Math.imul(1812433253, prev) + i) >>> 0;
    }
    this.idx = N;
  }

  _initByArray(key) {
    const mt = this.mt;
    this._initGenrand(19650218);
    let i = 1;
    let j = 0;
    for (let k = Math.max(N, key.length); k > 0; k--) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
      mt[i] = ((mt[i] ^ Math.imul(prev, 1664525)) + key[j] + j) >>> 0;
      i++;
      j++;
      if (i >= N) {
        mt[0] = mt[N - 1];
        i = 1;
      }
      if (j >= key.length) j = 0;
    }
    for (let k = N - 1; k > 0; k--) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
      mt[i] = ((mt[i] ^ Math.imul(prev, 1566083941)) - i) >>> 0;
      i++;
      if (i >= N) {
        mt[0] = mt[N - 1];
        i = 1;
      }
    }
    mt[0] = 0x80000000;
    this.idx = N;
  }

  /** random.seed(int): clave = |seed| en palabras de 32 bits (little endian); 0 -> [0]. */
  seed(seed) {
    let a = BigInt(seed);
    if (a < 0n) a = -a;
    const key = [];
    do {
      key.push(Number(a & 0xffffffffn));
      a >>= 32n;
    } while (a > 0n);
    this._initByArray(key);
  }

  _genrandUint32() {
    const mt = this.mt;
    if (this.idx >= N) {
      let kk = 0;
      let y;
      for (; kk < N - M; kk++) {
        y = (mt[kk] & 0x80000000) | (mt[kk + 1] & 0x7fffffff);
        mt[kk] = mt[kk + M] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      for (; kk < N - 1; kk++) {
        y = (mt[kk] & 0x80000000) | (mt[kk + 1] & 0x7fffffff);
        mt[kk] = mt[kk + (M - N)] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      y = (mt[N - 1] & 0x80000000) | (mt[0] & 0x7fffffff);
      mt[N - 1] = mt[M - 1] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      this.idx = 0;
    }
    let y = mt[this.idx++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }

  /** random.random(): 53 bits, (a*67108864+b)/9007199254740992. */
  random() {
    const a = this._genrandUint32() >>> 5;
    const b = this._genrandUint32() >>> 6;
    return (a * 67108864 + b) / 9007199254740992;
  }

  /** random.getrandbits(k) para k >= 1; devuelve Number si k <= 53, BigInt en otro caso. */
  getrandbits(k) {
    if (k <= 32) return this._genrandUint32() >>> (32 - k);
    let r = 0n;
    let shift = 0n;
    for (let rem = k; rem > 0; rem -= 32, shift += 32n) {
      let w = this._genrandUint32();
      if (rem < 32) w >>>= 32 - rem;
      r |= BigInt(w) << shift;
    }
    return k <= 53 ? Number(r) : r;
  }

  /** Random._randbelow_with_getrandbits (n entero >= 1, n < 2**32). */
  randbelow(n) {
    const k = 32 - Math.clz32(n);
    let r = this.getrandbits(k);
    while (r >= n) r = this.getrandbits(k);
    return r;
  }

  /** Random.shuffle de CPython 3.11 (in situ). */
  shuffle(x) {
    for (let i = x.length - 1; i >= 1; i--) {
      const j = this.randbelow(i + 1);
      const t = x[i];
      x[i] = x[j];
      x[j] = t;
    }
    return x;
  }
}

// ---------------------------------------------------------------------------------------------
// Orden de iteración de `set` de CPython 3.11 (strings y enteros no negativos pequeños).
// networkx deja el orden de un set observable en un único punto (vista de subgrafo, nodos de
// una comunidad); aquí se reproduce hash (siphash13 salteado), tabla, sondeo, resize y vacíos
// para que el resultado sea idéntico al de Python con un PYTHONHASHSEED dado.
// ---------------------------------------------------------------------------------------------
const M64 = 0xffffffffffffffffn;
const rotl = (x, b) => ((x << BigInt(b)) | (x >> BigInt(64 - b))) & M64;

let K0 = 0n;
let K1 = 0n;
const hashCache = new Map();

/** Fija PYTHONHASHSEED (0 = sin salteo: clave cero; N>0 = lcg_urandom de CPython). */
export function setPyHashSeed(seed = 0) {
  hashCache.clear();
  if (seed === 0) {
    K0 = 0n;
    K1 = 0n;
    return;
  }
  let x = seed >>> 0;
  const buf = [];
  for (let i = 0; i < 16; i++) {
    x = (Math.imul(x, 214013) + 2531011) >>> 0;
    buf.push((x >>> 16) & 0xff);
  }
  const le = (o) => buf.slice(o, o + 8).reduceRight((a, b) => (a << 8n) | BigInt(b), 0n);
  K0 = le(0);
  K1 = le(8);
}

function siphash13(bytes) {
  let v0 = K0 ^ 0x736f6d6570736575n;
  let v1 = K1 ^ 0x646f72616e646f6dn;
  let v2 = K0 ^ 0x6c7967656e657261n;
  let v3 = K1 ^ 0x7465646279746573n;
  const round = () => {
    v0 = (v0 + v1) & M64; v2 = (v2 + v3) & M64;
    v1 = rotl(v1, 13); v3 = rotl(v3, 16);
    v1 ^= v0; v3 ^= v2;
    v0 = rotl(v0, 32);
    v2 = (v2 + v1) & M64; v0 = (v0 + v3) & M64;
    v1 = rotl(v1, 17); v3 = rotl(v3, 21);
    v1 ^= v2; v3 ^= v0;
    v2 = rotl(v2, 32);
  };
  const len = bytes.length;
  let b = BigInt(len) << 56n;
  const end = len - (len % 8);
  for (let i = 0; i < end; i += 8) {
    let m = 0n;
    for (let j = 7; j >= 0; j--) m = (m << 8n) | BigInt(bytes[i + j]);
    v3 ^= m; round(); v0 ^= m;
  }
  for (let j = len - 1; j >= end; j--) b |= BigInt(bytes[j]) << BigInt(8 * (j - end));
  v3 ^= b; round(); v0 ^= b;
  v2 ^= 0xffn;
  round(); round(); round();
  return (v0 ^ v1 ^ v2 ^ v3) & M64;
}

/** hash() de Python (sin signo, 64 bits) para str o entero >= 0. */
function pyHash(key) {
  if (typeof key === 'number') return BigInt(key);
  let h = hashCache.get(key);
  if (h !== undefined) return h;
  if (key.length === 0) h = 0n;
  else {
    const cps = Array.from(key, (c) => c.codePointAt(0));
    const max = Math.max(...cps);
    const width = max < 0x100 ? 1 : max < 0x10000 ? 2 : 4;
    const bytes = [];
    for (const c of cps) for (let k = 0; k < width; k++) bytes.push((c >>> (8 * k)) & 0xff);
    h = siphash13(bytes);
    if (h === M64) h = M64 - 1n; // hash -1 se reserva como -2
  }
  hashCache.set(key, h);
  return h;
}

const DUMMY = Symbol('dummy');
const MINSIZE = 8;
const LINEAR_PROBES = 9;

/** Subconjunto de `set` de CPython 3.11 con el mismo orden de tabla. */
export class PySet {
  constructor(iterable) {
    this.mask = MINSIZE - 1;
    this.table = new Array(MINSIZE).fill(null); // null | {key, h, lo}
    this.fill = 0;
    this.used = 0;
    if (iterable) this.updateIter(iterable);
  }

  get size() {
    return this.used;
  }

  static _insertClean(table, mask, ent) {
    let i = ent.lo & mask;
    let perturb = ent.h;
    for (;;) {
      if (table[i] === null) return void (table[i] = ent);
      if (i + LINEAR_PROBES <= mask) {
        for (let j = 1; j <= LINEAR_PROBES; j++) if (table[i + j] === null) return void (table[i + j] = ent);
      }
      perturb >>= 5n;
      i = Number((BigInt(i) * 5n + 1n + perturb) & BigInt(mask));
    }
  }

  _resize(minused) {
    let newsize = MINSIZE;
    while (newsize <= minused) newsize *= 2;
    const old = this.table;
    if (newsize === MINSIZE && old.length === MINSIZE && this.fill === this.used) return; // sin vacíos: no-op
    const table = new Array(newsize).fill(null);
    for (const e of old) if (e !== null && e.key !== DUMMY) PySet._insertClean(table, newsize - 1, e);
    this.table = table;
    this.mask = newsize - 1;
    this.fill = this.used;
  }

  _addEntry(ent) {
    const { mask, table } = this;
    let i = ent.lo & mask;
    let perturb = ent.h;
    let free = -1;
    for (;;) {
      const probes = i + LINEAR_PROBES <= mask ? LINEAR_PROBES : 0;
      for (let j = 0; j <= probes; j++) {
        const e = table[i + j];
        if (e === null) {
          if (free >= 0) {
            this.used++;
            table[free] = ent;
            return;
          }
          this.fill++;
          this.used++;
          table[i + j] = ent;
          if (this.fill * 5 < mask * 3) return;
          this._resize(this.used > 50000 ? this.used * 2 : this.used * 4);
          return;
        }
        if (e.key === DUMMY) {
          free = i + j; // 3.11: gana el último vacío visto
        } else if (e.key === ent.key) return;
      }
      perturb >>= 5n;
      i = Number((BigInt(i) * 5n + 1n + perturb) & BigInt(mask));
    }
  }

  static _ent(key) {
    const h = pyHash(key);
    return { key, h, lo: Number(h & 0xffffffffn) };
  }

  add(key) {
    this._addEntry(PySet._ent(key));
  }

  _find(ent) {
    const { mask, table } = this;
    let i = ent.lo & mask;
    let perturb = ent.h;
    for (;;) {
      const probes = i + LINEAR_PROBES <= mask ? LINEAR_PROBES : 0;
      for (let j = 0; j <= probes; j++) {
        const e = table[i + j];
        if (e === null) return -1;
        if (e.key === ent.key) return i + j;
      }
      perturb >>= 5n;
      i = Number((BigInt(i) * 5n + 1n + perturb) & BigInt(mask));
    }
  }

  has(key) {
    return this._find(PySet._ent(key)) >= 0;
  }

  delete(key) {
    const idx = this._find(PySet._ent(key));
    if (idx < 0) return;
    this.table[idx] = { key: DUMMY, h: -1n, lo: -1 };
    this.used--;
  }

  *[Symbol.iterator]() {
    for (const e of this.table) if (e !== null && e.key !== DUMMY) yield e.key;
  }

  /** set.update(otro_set) (set_merge). */
  update(other) {
    if (other === this || other.used === 0) return;
    if ((this.fill + other.used) * 5 >= this.mask * 3) this._resize((this.used + other.used) * 2);
    if (this.fill === 0 && this.mask === other.mask && other.fill === other.used) {
      for (let i = 0; i <= other.mask; i++) if (other.table[i] !== null) this.table[i] = other.table[i];
      this.fill = other.fill;
      this.used = other.used;
      return;
    }
    if (this.fill === 0) {
      this.fill = other.used;
      this.used = other.used;
      for (const e of other.table) if (e !== null && e.key !== DUMMY) PySet._insertClean(this.table, this.mask, e);
      return;
    }
    for (const e of other.table) if (e !== null && e.key !== DUMMY) this._addEntry(e);
  }

  /** set(iterable_no_set) / update con iterable genérico. */
  updateIter(it) {
    if (it instanceof PySet) return this.update(it);
    for (const k of it) this.add(k);
  }

  differenceUpdate(other) {
    if (other === this) {
      this.table = new Array(MINSIZE).fill(null);
      this.mask = MINSIZE - 1;
      this.fill = 0;
      this.used = 0;
      return;
    }
    for (const k of other) this.delete(k);
    // Si más de 1/4 son vacíos, se reconstruye (set_difference_update_internal).
    if (this.fill - this.used > Math.floor(this.mask / 4)) this._resize(this.used > 50000 ? this.used * 2 : this.used * 4);
  }

  copy() {
    const s = new PySet();
    s.update(this);
    return s;
  }
}
