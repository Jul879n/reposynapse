// `reposynapse html`: página única, autocontenida y offline (grafo embebido, canvas, sin librerías ni red).
// buildHtml(graphData, {maxNodes}) -> {html, partial, nodes, edges, communities, totalNodes, totalEdges}
import { buildPayload, safeJson, DEFAULT_MAX_NODES } from './html-data.js';

export const MAX_HTML_BYTES = 15 * 1024 * 1024;

const CSS = String.raw`
:root,:root[data-theme=light]{--bg:#fff;--fg:#1a1d21;--muted:#4a5260;--panel:#f3f5f8;--line:#5b6472;--accent:#0b57d0;--tint:#e3edfc;--warnbg:#fff3cd;--warnfg:#4a3200;--warnline:#8a5a00;color-scheme:light}
@media (prefers-color-scheme:dark){:root[data-theme=auto]{--bg:#12151a;--fg:#e8eaed;--muted:#aab2bf;--panel:#1b2027;--line:#8b95a5;--accent:#8ab4f8;--tint:#22344f;--warnbg:#3a2e0a;--warnfg:#ffe9a8;--warnline:#d9a441;color-scheme:dark}}
:root[data-theme=dark]{--bg:#12151a;--fg:#e8eaed;--muted:#aab2bf;--panel:#1b2027;--line:#8b95a5;--accent:#8ab4f8;--tint:#22344f;--warnbg:#3a2e0a;--warnfg:#ffe9a8;--warnline:#d9a441;color-scheme:dark}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;display:flex;flex-direction:column;background:var(--bg);color:var(--fg);font:15px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
button,input,summary,select{font:inherit;color:var(--fg)}
button,summary.btn,.chk{min-height:44px;min-width:44px;padding:0 12px;background:var(--panel);border:1px solid var(--line);border-radius:6px;cursor:pointer}
button:hover,summary.btn:hover{background:var(--tint)}
button[aria-pressed=true]{background:var(--tint);border-color:var(--accent);border-width:2px}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 12px;background:var(--panel);border:1px solid var(--line);border-width:0 0 1px}
.ttl{font-size:17px;margin:0 8px 0 0}
.search{position:relative;flex:1 1 240px;max-width:420px}
.search input{width:100%;min-height:44px;padding:0 12px;background:var(--bg);border:1px solid var(--line);border-radius:6px}
.results{position:absolute;z-index:20;left:0;right:0;top:100%;margin:2px 0 0;padding:4px;list-style:none;max-height:50vh;overflow:auto;background:var(--bg);border:1px solid var(--line);border-radius:6px}
.results button{display:block;width:100%;text-align:left;border-color:transparent;background:transparent}
.results button:hover,.results button:focus-visible{background:var(--tint);border-color:var(--accent)}
.res-sub{display:block;color:var(--muted);font-size:13px}
details.flt{position:relative}
details.flt summary{display:flex;align-items:center;list-style:none}
details.flt summary::-webkit-details-marker{display:none}
.pop{position:absolute;z-index:20;top:100%;left:0;margin-top:2px;padding:8px;min-width:260px;max-height:60vh;overflow:auto;background:var(--bg);border:1px solid var(--line);border-radius:6px}
.chk{display:inline-flex;align-items:center;gap:8px;padding:0 10px;border-color:transparent;background:transparent}
.chk input{width:20px;height:20px;margin:0}
fieldset.conf{display:flex;gap:4px;align-items:center;margin:0;padding:0 8px;border:1px solid var(--line);border-radius:6px}
fieldset.conf legend{padding:0 4px;color:var(--muted);font-size:13px}
.notice{padding:8px 12px;background:var(--warnbg);color:var(--warnfg);border:1px solid var(--warnline);margin:6px 12px 0;border-radius:6px}
.main{flex:1;min-height:0;display:grid;grid-template-columns:1fr 340px}
.stage{position:relative;min-width:0;min-height:260px;background:var(--bg);border:1px solid var(--line);margin:8px 0 8px 12px;border-radius:6px;overflow:hidden}
#cv{position:absolute;inset:0;width:100%;height:100%;touch-action:none;display:block;cursor:grab}
.ov{position:absolute;left:8px;top:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;max-width:calc(100% - 70px)}
.crumb{background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:4px 8px}
.zoom{position:absolute;right:8px;top:8px;display:flex;flex-direction:column;gap:6px}
.tip{position:absolute;z-index:10;pointer-events:none;max-width:320px;padding:6px 8px;background:var(--bg);color:var(--fg);border:1px solid var(--fg);border-radius:6px;font-size:13px}
.panel{overflow:auto;margin:8px 12px 8px 8px;padding:12px;background:var(--panel);border:1px solid var(--line);border-radius:6px}
.panel h2{font-size:17px;margin:0 0 8px;word-break:break-word}
.panel h3{font-size:14px;margin:12px 0 4px}
.panel dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:2px 10px}
.panel dt{color:var(--muted)}
.panel dd{margin:0;word-break:break-word}
.panel ul,.legend ul{list-style:none;margin:0;padding:0}
.panel li button{display:block;width:100%;text-align:left;margin:2px 0;padding:4px 8px;background:var(--bg)}
.panel li button,.results button{overflow-wrap:anywhere}
.nb-meta{display:block;color:var(--muted);font-size:13px}
.keys{margin:12px 0 0;color:var(--muted);font-size:13px}
kbd{padding:0 4px;border:1px solid var(--line);border-radius:4px;background:var(--bg);font:12px ui-monospace,monospace}
.legend{padding:6px 12px 10px}
.legend h2{font-size:14px;margin:0 0 4px}
.legend ul{display:flex;flex-wrap:wrap;gap:4px;max-height:132px;overflow:auto}
.legend button{display:inline-flex;align-items:center;gap:6px;padding:0 10px}
.sw{width:14px;height:14px;border-radius:3px;border:1px solid var(--fg);flex:none}
.note{margin:4px 0 0;color:var(--muted);font-size:13px}
@media (max-width:820px){.main{grid-template-columns:1fr;grid-template-rows:minmax(280px,1fr) auto}.stage{margin:8px 12px 0}.panel{margin:8px 12px;max-height:40vh}}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important;scroll-behavior:auto!important}}
`;

const BODY = String.raw`
<header class="bar">
<h1 class="ttl">Grafo de código</h1>
<div class="search" role="search">
<label for="q" class="sr">Buscar símbolo</label>
<input id="q" type="search" autocomplete="off" placeholder="Buscar símbolo ( / )" aria-label="Buscar símbolo" aria-describedby="status">
<ul id="results" class="results" aria-label="Resultados de búsqueda" hidden></ul>
</div>
<details class="flt" id="relbox"><summary class="btn" aria-label="Filtrar por tipo de relación">Relaciones</summary><div class="pop" id="relpop"></div></details>
<fieldset class="conf"><legend>Confianza</legend><span id="confs"></span></fieldset>
<button id="reset" type="button" aria-label="Reiniciar vista">Reiniciar vista</button>
<button id="fs" type="button" aria-pressed="false" aria-label="Pantalla completa">Pantalla completa</button>
<button id="theme" type="button" aria-label="Alternar tema claro u oscuro">Tema: automático</button>
</header>
<div id="notice" class="notice" role="note" hidden></div>
<main class="main">
<section class="stage" aria-label="Lienzo del grafo">
<canvas id="cv" tabindex="0" role="application" aria-label="Lienzo del grafo. Use la búsqueda, la leyenda o el panel lateral para recorrerlo con lector de pantalla; con el lienzo enfocado, [ y ] cambian de nodo." aria-describedby="keys"></canvas>
<div class="ov"><button id="back" type="button" hidden aria-label="Volver a la vista de comunidades">Volver a comunidades</button><span id="crumb" class="crumb" hidden></span></div>
<div class="zoom"><button id="zi" type="button" aria-label="Acercar">+</button><button id="zo" type="button" aria-label="Alejar">&minus;</button></div>
<div id="tip" class="tip" role="tooltip" hidden></div>
</section>
<aside id="panel" class="panel" aria-label="Detalle del nodo seleccionado"></aside>
</main>
<footer class="legend">
<h2 id="lt">Comunidades (color = comunidad, tamaño = grado; línea discontinua = relación INFERRED)</h2>
<ul id="legend" aria-labelledby="lt"></ul>
<p id="keys" class="note">Atajos: <kbd>/</kbd> buscar · <kbd>+</kbd> <kbd>-</kbd> zoom · <kbd>←</kbd><kbd>↑</kbd><kbd>→</kbd><kbd>↓</kbd> mover · <kbd>[</kbd> <kbd>]</kbd> nodo anterior o siguiente · <kbd>Enter</kbd> seleccionar · <kbd>R</kbd> reiniciar · <kbd>F</kbd> pantalla completa · <kbd>T</kbd> tema · <kbd>Esc</kbd> volver.</p>
</footer>
<div id="status" class="sr" role="status" aria-live="polite"></div>
`;

const JS = String.raw`
(function () {
'use strict';
var D = JSON.parse(document.getElementById('graph-data').textContent);
var root = document.documentElement;
function $(id) { return document.getElementById(id); }
function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function btn(text, fn, cls) { var b = el('button', cls || '', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
function say(t) { $('status').textContent = t; }

var NODES = D.n, N = NODES.length, C = D.c.length, REL = D.r, CONF = D.k, FILES = D.f;
var BIG = N > 1500;
var lab = new Array(N), fil = new Int32Array(N), lin = new Int32Array(N), cm = new Int32Array(N), dg = new Int32Array(N), cnt = new Int32Array(C);
var i, e;
for (i = 0; i < N; i++) { var a = NODES[i]; lab[i] = a[0]; fil[i] = a[1]; lin[i] = a[2]; cm[i] = a[3]; dg[i] = a[4]; cnt[a[3]]++; }
var E = D.e, M = E.length, es = new Int32Array(M), et = new Int32Array(M), er = new Int16Array(M), ec = new Int16Array(M), adj = [];
for (i = 0; i < N; i++) adj.push([]);
for (e = 0; e < M; e++) { es[e] = E[e][0]; et[e] = E[e][1]; er[e] = E[e][2]; ec[e] = E[e][3]; adj[es[e]].push(e); adj[et[e]].push(e); }
var relOn = new Uint8Array(REL.length).fill(1), confOn = new Uint8Array(CONF.length).fill(1);

var RMQ = window.matchMedia('(prefers-reduced-motion: reduce)');
var cv = $('cv'), ctx = cv.getContext('2d');
var W = 300, H = 300, DPR = 1, tx = 0, ty = 0, k = 1, moved = false;
var V = null, sel = -1, selC = -1, hlC = -1, hov = -1, kf = -1, hi = null, dirty = true, raf = 0, drag = null, bubbleCache = null;
var theme = 'auto', pal = {}, colors = [];
var slot = new Int32Array(N).fill(-1);

function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; var t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function cname(c) { return D.c[c][0]; }
function where(g) { return FILES[fil[g]] ? FILES[fil[g]] + (lin[g] ? ':' + lin[g] : '') : 'sin archivo'; }
function norm(s) { return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }

/* ---------- colores (contraste >= 3:1 contra el fondo, color + nombre en leyenda y panel) ---------- */
function hsl(h, s, l) { s /= 100; l /= 100; var q = s * Math.min(l, 1 - l); function f(n) { var kk = (n + h / 30) % 12; return l - q * Math.max(-1, Math.min(kk - 3, 9 - kk, 1)); } return [f(0), f(8), f(4)]; }
function lum(c) { function g(v) { return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); } return 0.2126 * g(c[0]) + 0.7152 * g(c[1]) + 0.0722 * g(c[2]); }
function parseHex(h) { var m = /^#(..)(..)(..)$/.exec(h.trim()); return m ? [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255] : [1, 1, 1]; }
function refreshTheme() {
  var cs = getComputedStyle(root);
  pal = { bg: cs.getPropertyValue('--bg').trim(), fg: cs.getPropertyValue('--fg').trim(), muted: cs.getPropertyValue('--muted').trim(), accent: cs.getPropertyValue('--accent').trim() };
  var bl = lum(parseHex(pal.bg)), dark = bl < 0.3;
  colors = [];
  for (var c = 0; c < C; c++) {
    var h = (c * 137.508) % 360, l = dark ? 60 : 38, rgb, tries = 0;
    do { rgb = hsl(h, 72, l); var L = lum(rgb), ratio = dark ? (L + 0.05) / (bl + 0.05) : (bl + 0.05) / (L + 0.05); if (ratio >= 3.2 || tries > 30) break; l += dark ? 2 : -2; tries++; } while (true);
    colors.push('rgb(' + Math.round(rgb[0] * 255) + ',' + Math.round(rgb[1] * 255) + ',' + Math.round(rgb[2] * 255) + ')');
  }
  var sw = document.querySelectorAll('#legend .sw'); for (var s = 0; s < sw.length; s++) sw[s].style.background = colors[+sw[s].getAttribute('data-c')];
  dirty = true;
}
var THEME_TXT = { auto: 'automático', light: 'claro', dark: 'oscuro' };
function setTheme(t) { theme = t; root.setAttribute('data-theme', t); $('theme').textContent = 'Tema: ' + THEME_TXT[t]; try { localStorage.setItem('rsg-theme', t); } catch (x) { /* sin almacenamiento */ } refreshTheme(); schedule(); }
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () { refreshTheme(); schedule(); });

/* ---------- empaquetado de círculos (anclas de comunidades y burbujas) ---------- */
function pack(rad, links, gap) {
  var n = rad.length, x = new Float64Array(n), y = new Float64Array(n), done = new Uint8Array(n), nb = [], j;
  for (i = 0; i < n; i++) nb.push([]);
  links.forEach(function (w, key) { var p = Math.floor(key / 4096), q = key % 4096; if (p < n && q < n) { nb[p].push([q, w]); nb[q].push([p, w]); } });
  var order = []; for (i = 0; i < n; i++) order.push(i);
  order.sort(function (p, q) { return rad[q] - rad[p] || p - q; });
  var CELL = 64, grid = new Map(), resume = new Map();
  function cells(px, py, r, fn) { var x0 = Math.floor((px - r) / CELL), x1 = Math.floor((px + r) / CELL), y0 = Math.floor((py - r) / CELL), y1 = Math.floor((py + r) / CELL); for (var cx = x0; cx <= x1; cx++) for (var cy = y0; cy <= y1; cy++) fn(cx * 100003 + cy); }
  function free(px, py, r) { var ok = true; cells(px, py, r + gap, function (key) { var l = grid.get(key); if (!ok || !l) return; for (var u = 0; u < l.length; u++) { var o = l[u], dx = px - x[o], dy = py - y[o], m = r + rad[o] + gap; if (dx * dx + dy * dy < m * m) { ok = false; return; } } }); return ok; }
  for (var oi = 0; oi < n; oi++) {
    i = order[oi];
    var best = -1, bw = 0;
    for (j = 0; j < nb[i].length; j++) { var o = nb[i][j]; if (done[o[0]] && o[1] > bw) { bw = o[1]; best = o[0]; } }
    var cx0 = best < 0 ? 0 : x[best], cy0 = best < 0 ? 0 : y[best], kk = resume.get(best) || 0, c = Math.max(3, rad[i] * 0.35);
    var px, py;
    for (;; kk++) { var ang = kk * 2.399963, rr = c * Math.sqrt(kk); px = cx0 + rr * Math.cos(ang); py = cy0 + rr * Math.sin(ang); if (free(px, py, rad[i])) break; }
    resume.set(best, Math.max(0, kk - 8));
    x[i] = px; y[i] = py; done[i] = 1;
    cells(px, py, rad[i], function (key) { var l = grid.get(key); if (!l) { l = []; grid.set(key, l); } l.push(i); });
  }
  return { x: x, y: y };
}

/* ---------- vistas ---------- */
function newView(mode, n) {
  return { mode: mode, comm: -1, n: n, ids: new Int32Array(n), X: new Float64Array(n), Y: new Float64Array(n), VX: new Float64Array(n), VY: new Float64Array(n), R: new Float64Array(n), AX: new Float64Array(n), AY: new Float64Array(n), AR: new Float64Array(n), col: new Int32Array(n), pin: new Uint8Array(n), ea: [], eb: [], er: [], ec: [], ew: [], evis: null, order: null, alpha: 1, ticks: 0, running: false, auto: true };
}
function nodeR(g) { return Math.min(20, 3 + 1.9 * Math.sqrt(dg[g])); }
function finishView(v) {
  v.evis = new Uint8Array(v.ea.length);
  v.order = new Int32Array(v.n); for (var q = 0; q < v.n; q++) v.order[q] = q;
  var key = v.mode === 'comms' ? function (q) { return D.c[v.ids[q]][1]; } : function (q) { return dg[v.ids[q]]; };
  v.order.sort(function (p, q) { return key(q) - key(p) || p - q; });
  V = v; kf = -1; hov = -1; applyFilters(); computeHi();
  if (v.mode === 'nodes' && (RMQ.matches || v.n > 4000)) { runSync(); }
  else if (v.mode === 'nodes') { v.running = true; v.alpha = 1; }
  fit(); schedule();
}
function buildNodeView(ids, commFocus) {
  var v = newView('nodes', ids.length), q, t;
  v.comm = commFocus;
  for (q = 0; q < v.n; q++) { v.ids[q] = ids[q]; slot[ids[q]] = q; v.col[q] = cm[ids[q]]; v.R[q] = nodeR(ids[q]); }
  var cc = new Map(), links = new Map();
  for (q = 0; q < v.n; q++) { var g = ids[q], c = cm[g]; cc.set(c, (cc.get(c) || 0) + 1); for (t = 0; t < adj[g].length; t++) { var ed = adj[g][t]; if (es[ed] !== g) continue; var o = et[ed]; if (slot[o] < 0) continue; v.ea.push(q); v.eb.push(slot[o]); v.er.push(er[ed]); v.ec.push(ec[ed]); } }
  var cl = [...cc.keys()].sort(function (p, q2) { return cc.get(q2) - cc.get(p) || p - q2; }), ci = new Map();
  cl.forEach(function (c, idx) { ci.set(c, idx); });
  for (q = 0; q < v.ea.length; q++) { var p1 = ci.get(v.col[v.ea[q]]), p2 = ci.get(v.col[v.eb[q]]); if (p1 !== p2) { var kk = p1 < p2 ? p1 * 4096 + p2 : p2 * 4096 + p1; links.set(kk, (links.get(kk) || 0) + 1); } }
  var rad = cl.map(function (c) { return 11 * Math.sqrt(cc.get(c)) + 16; });
  var pk = pack(rad, links, 16), rnd = rng(7);
  for (q = 0; q < v.n; q++) { var idx = ci.get(v.col[q]); v.AX[q] = pk.x[idx]; v.AY[q] = pk.y[idx]; v.AR[q] = rad[idx]; var ang = rnd() * 6.2832, rr = Math.sqrt(rnd()) * rad[idx] * 0.9; v.X[q] = v.AX[q] + rr * Math.cos(ang); v.Y[q] = v.AY[q] + rr * Math.sin(ang); }
  for (q = 0; q < v.n; q++) slot[ids[q]] = -1;
  // el mapa slot solo vale durante la construcción; las búsquedas posteriores usan v.at
  v.at = new Map(); for (q = 0; q < v.n; q++) v.at.set(ids[q], q);
  finishView(v);
}
function buildCommView() {
  var list = [], q; for (q = 0; q < C; q++) if (D.c[q][1] > 0) list.push(q);
  var v = newView('comms', list.length), pos = new Map();
  list.forEach(function (c, idx) { pos.set(c, idx); v.ids[idx] = c; v.col[idx] = c; v.R[idx] = Math.min(140, 5 + 3.2 * Math.sqrt(D.c[c][1])); });
  var links = new Map();
  D.ce.forEach(function (x) { var p = pos.get(x[0]), r = pos.get(x[1]); if (p === undefined || r === undefined) return; v.ea.push(p); v.eb.push(r); v.ew.push(x[2]); v.er.push(0); v.ec.push(0); links.set(Math.min(p, r) * 4096 + Math.max(p, r), x[2]); });
  if (bubbleCache && bubbleCache.n === v.n) { v.X.set(bubbleCache.x); v.Y.set(bubbleCache.y); }
  else { var pk = pack(Array.prototype.slice.call(v.R), links, 5); v.X.set(pk.x); v.Y.set(pk.y); bubbleCache = { n: v.n, x: v.X, y: v.Y }; }
  v.at = pos;
  finishView(v);
}
function openCommunity(c, forceNode) {
  var ids = [], q, t, inC = new Set();
  for (q = 0; q < N; q++) if (cm[q] === c) ids.push(q);
  if (!ids.length) { say('Esta comunidad no tiene nodos embebidos (vista parcial); se consulta con reposynapse query.'); return false; }
  ids.sort(function (p, r) { return dg[r] - dg[p] || p - r; });
  if (ids.length > 1500) { var keep = ids.slice(0, 1500); if (forceNode !== undefined && keep.indexOf(forceNode) < 0) keep[1499] = forceNode; ids = keep; }
  ids.forEach(function (g) { inC.add(g); });
  var score = new Map();
  ids.forEach(function (g) { adj[g].forEach(function (ed) { var o = es[ed] === g ? et[ed] : es[ed]; if (!inC.has(o)) score.set(o, (score.get(o) || 0) + 1); }); });
  var out = [...score.keys()].sort(function (p, r) { return score.get(r) - score.get(p) || dg[r] - dg[p] || p - r; }).slice(0, 300);
  buildNodeView(ids.concat(out), c);
  return true;
}
function showOverview() {
  sel = -1; selC = -1; hlC = -1;
  if (BIG) buildCommView(); else buildNodeView(allIds(), -1);
  updateOv(); renderPanel(); syncLegend();
}
function allIds() { var a2 = new Array(N); for (var q = 0; q < N; q++) a2[q] = q; return a2; }
function itemOf(g) { return V && V.mode === 'nodes' && V.at.has(g) ? V.at.get(g) : -1; }

/* ---------- layout de fuerzas con rejilla espacial ---------- */
function tick() {
  var v = V, n = v.n, X = v.X, Y = v.Y, VX = v.VX, VY = v.VY, al = v.alpha, cell = 34, q, minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
  for (q = 0; q < n; q++) { if (X[q] < minx) minx = X[q]; if (X[q] > maxx) maxx = X[q]; if (Y[q] < miny) miny = Y[q]; if (Y[q] > maxy) maxy = Y[q]; }
  var gw = Math.floor((maxx - minx) / cell) + 1, gh = Math.floor((maxy - miny) / cell) + 1;
  while (gw * gh > 3e6) { cell *= 1.5; gw = Math.floor((maxx - minx) / cell) + 1; gh = Math.floor((maxy - miny) / cell) + 1; }
  var head = new Int32Array(gw * gh).fill(-1), nxt = new Int32Array(n);
  for (q = 0; q < n; q++) { var kk = Math.floor((Y[q] - miny) / cell) * gw + Math.floor((X[q] - minx) / cell); nxt[q] = head[kk]; head[kk] = q; }
  var c2 = cell * cell;
  for (q = 0; q < n; q++) {
    var cx = Math.floor((X[q] - minx) / cell), cy = Math.floor((Y[q] - miny) / cell);
    for (var gy = Math.max(0, cy - 1); gy <= Math.min(gh - 1, cy + 1); gy++) for (var gx = Math.max(0, cx - 1); gx <= Math.min(gw - 1, cx + 1); gx++) {
      for (var o = head[gy * gw + gx]; o >= 0; o = nxt[o]) {
        if (o === q) continue;
        var dx = X[q] - X[o], dy = Y[q] - Y[o], d2 = dx * dx + dy * dy;
        if (d2 >= c2) continue;
        if (d2 < 0.01) { dx = (q % 2 ? 0.1 : -0.1); dy = 0.1; d2 = 0.02; }
        var d = Math.sqrt(d2), minD = v.R[q] + v.R[o] + 3, f = ((cell - d) / cell * 7 + (d < minD ? (minD - d) * 0.5 : 0)) * al / d;
        VX[q] += dx * f; VY[q] += dy * f;
      }
    }
  }
  for (q = 0; q < v.ea.length; q++) {
    var a1 = v.ea[q], b1 = v.eb[q], ex = X[b1] - X[a1], ey = Y[b1] - Y[a1], ed2 = Math.sqrt(ex * ex + ey * ey) || 0.01, same = v.col[a1] === v.col[b1];
    var fs = (ed2 - (same ? 24 : 80)) / ed2 * (same ? 0.09 : 0.012) * al;
    VX[a1] += ex * fs; VY[a1] += ey * fs; VX[b1] -= ex * fs; VY[b1] -= ey * fs;
  }
  for (q = 0; q < n; q++) {
    var ax = v.AX[q] - X[q], ay = v.AY[q] - Y[q], ad = Math.sqrt(ax * ax + ay * ay) || 0.01, pull = 0.012 + (ad > v.AR[q] ? 0.12 * (ad - v.AR[q]) / ad : 0);
    VX[q] += ax * pull * al; VY[q] += ay * pull * al;
    VX[q] *= 0.55; VY[q] *= 0.55;
    var sp = Math.sqrt(VX[q] * VX[q] + VY[q] * VY[q]); if (sp > 24) { VX[q] *= 24 / sp; VY[q] *= 24 / sp; }
    if (v.pin[q]) { VX[q] = 0; VY[q] = 0; } else { X[q] += VX[q]; Y[q] += VY[q]; }
  }
  v.alpha *= 0.982; v.ticks++;
  if (v.alpha < 0.02) v.running = false;
}
function runSync() { var t0 = performance.now(); V.alpha = 1; V.running = true; while (V.running && V.ticks < 300 && performance.now() - t0 < 1500) tick(); V.running = false; }
function reheat(a2) { if (RMQ.matches || !V || V.mode !== 'nodes') return; V.alpha = Math.max(V.alpha, a2); V.running = true; schedule(); }

/* ---------- vista, zoom y dibujo ---------- */
function resize() {
  var r = cv.getBoundingClientRect(); DPR = window.devicePixelRatio || 1; W = Math.max(50, r.width); H = Math.max(50, r.height);
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR); dirty = true; schedule();
}
function fit() {
  if (!V || !V.n) return;
  var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, q;
  for (q = 0; q < V.n; q++) { var r = V.R[q]; x0 = Math.min(x0, V.X[q] - r); x1 = Math.max(x1, V.X[q] + r); y0 = Math.min(y0, V.Y[q] - r); y1 = Math.max(y1, V.Y[q] + r); }
  var bw = Math.max(40, x1 - x0), bh = Math.max(40, y1 - y0);
  k = Math.max(0.01, Math.min(V.mode === 'nodes' ? 1.4 : 4, 0.92 * Math.min(W / bw, H / bh)));
  tx = W / 2 - k * (x0 + x1) / 2; ty = H / 2 - k * (y0 + y1) / 2; dirty = true;
}
function centerOn(q) { tx = W / 2 - k * V.X[q]; ty = H / 2 - k * V.Y[q]; V.auto = false; dirty = true; }
function zoomAt(f, px, py) { var nk = Math.max(0.01, Math.min(14, k * f)); f = nk / k; tx = px - (px - tx) * f; ty = py - (py - ty) * f; k = nk; V.auto = false; dirty = true; schedule(); }
function computeHi() {
  hi = null; if (!V) return;
  if (sel >= 0 && V.mode === 'nodes') { var q = itemOf(sel); if (q < 0) return; hi = new Uint8Array(V.n); hi[q] = 2; adj[sel].forEach(function (ed) { var o = itemOf(es[ed] === sel ? et[ed] : es[ed]); if (o >= 0 && !hi[o]) hi[o] = 1; }); }
}
function applyFilters() {
  if (!V) return;
  for (var q = 0; q < V.ea.length; q++) V.evis[q] = V.mode === 'comms' || (relOn[V.er[q]] && confOn[V.ec[q]]) ? 1 : 0;
  dirty = true;
}
function schedule() { if (!raf) raf = requestAnimationFrame(frame); }
function frame() {
  raf = 0;
  if (V && V.running) { tick(); if (V.running && V.n < 3000) tick(); if (V.auto && V.ticks < 90) fit(); if (!V.running && V.auto) fit(); dirty = true; }
  if (dirty) { dirty = false; draw(); }
  if (V && V.running) schedule();
}
function sx(x) { return x * k + tx; }
function sy(y) { return y * k + ty; }
function fitText(t, max) {
  if (ctx.measureText(t).width <= max) return t;
  var lo = 0, hi2 = t.length;
  while (lo < hi2) { var mid = (lo + hi2 + 1) >> 1; if (ctx.measureText(t.slice(0, mid) + '\u2026').width <= max) lo = mid; else hi2 = mid - 1; }
  return lo >= 3 ? t.slice(0, lo) + '\u2026' : '';
}
function draw() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, W, H);
  if (!V) return;
  var v = V, q, many = v.ea.length > 6000, dimOn = sel >= 0 || hlC >= 0;
  ctx.lineCap = 'round';
  function edges(inferred, hot) {
    ctx.beginPath(); var any = false;
    for (var z = 0; z < v.ea.length; z++) {
      if (!v.evis[z]) continue;
      var a1 = v.ea[z], b1 = v.eb[z], isHot = hi ? (hi[a1] === 2 || hi[b1] === 2) : false;
      if (isHot !== hot) continue;
      if (v.mode === 'nodes' && (CONF[v.ec[z]] === 'INFERRED') !== inferred) continue;
      var x1 = sx(v.X[a1]), y1 = sy(v.Y[a1]), x2 = sx(v.X[b1]), y2 = sy(v.Y[b1]);
      if ((x1 < 0 && x2 < 0) || (y1 < 0 && y2 < 0) || (x1 > W && x2 > W) || (y1 > H && y2 > H)) continue;
      if (v.mode === 'comms') { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); any = true; continue; }
      ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); any = true;
    }
    return any;
  }
  if (v.mode === 'comms') {
    ctx.strokeStyle = pal.muted; ctx.globalAlpha = 0.28;
    // grosor por cantidad de enlaces, agrupado en tramos
    var bands = [1, 3, 10, 40, 200, 1e9], lo = 0;
    for (var bd = 0; bd < bands.length; bd++) {
      ctx.beginPath();
      for (q = 0; q < v.ea.length; q++) { var cw = v.ew[q]; if (cw <= lo || cw > bands[bd]) continue; ctx.moveTo(sx(v.X[v.ea[q]]), sy(v.Y[v.ea[q]])); ctx.lineTo(sx(v.X[v.eb[q]]), sy(v.Y[v.eb[q]])); }
      ctx.lineWidth = 0.7 + bd * 1.3; ctx.stroke(); lo = bands[bd];
    }
    ctx.globalAlpha = 1;
  } else {
    ctx.strokeStyle = pal.muted; ctx.lineWidth = 1;
    ctx.globalAlpha = dimOn ? 0.1 : many ? 0.22 : 0.4;
    if (edges(false, false)) ctx.stroke();
    ctx.setLineDash([5, 4]); if (edges(true, false)) ctx.stroke(); ctx.setLineDash([]);
    if (hi) { ctx.globalAlpha = 1; ctx.strokeStyle = pal.accent; ctx.lineWidth = 2; if (edges(false, true)) ctx.stroke(); ctx.setLineDash([5, 4]); if (edges(true, true)) ctx.stroke(); ctx.setLineDash([]); }
    ctx.globalAlpha = 1;
  }
  var labelsAt = [];
  for (q = 0; q < v.n; q++) {
    var px = sx(v.X[q]), py = sy(v.Y[q]), r = Math.max(v.mode === 'comms' ? 3 : 2, v.R[q] * k);
    if (px < -r || py < -r || px > W + r || py > H + r) continue;
    var dim = (hi && !hi[q]) || (hlC >= 0 && v.col[q] !== hlC && v.mode === 'nodes') || (v.mode === 'comms' && selC >= 0 && v.ids[q] !== selC);
    ctx.globalAlpha = dim ? 0.2 : v.mode === 'comms' ? 0.88 : 1;
    ctx.fillStyle = colors[v.col[q]]; ctx.beginPath(); ctx.arc(px, py, r, 0, 6.2832); ctx.fill();
    if (r > 3) { ctx.lineWidth = 1; ctx.strokeStyle = pal.bg; ctx.stroke(); }
  }
  ctx.globalAlpha = 1;
  function ring(q2, w, dash) { var r2 = Math.max(4, v.R[q2] * k) + 3; ctx.setLineDash(dash || []); ctx.lineWidth = w + 2; ctx.strokeStyle = pal.bg; ctx.beginPath(); ctx.arc(sx(v.X[q2]), sy(v.Y[q2]), r2, 0, 6.2832); ctx.stroke(); ctx.lineWidth = w; ctx.strokeStyle = pal.fg; ctx.stroke(); ctx.setLineDash([]); }
  var si = v.mode === 'nodes' ? itemOf(sel) : -1;
  if (si >= 0) ring(si, 3);
  if (v.mode === 'comms' && selC >= 0 && v.at.has(selC)) ring(v.at.get(selC), 3);
  if (hov >= 0 && hov < v.n) ring(hov, 2);
  if (kf >= 0 && kf < v.n) ring(kf, 2, [5, 3]);
  // etiquetas sin solaparse
  ctx.font = '12px system-ui,sans-serif'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  var occ = new Set(), shown = 0, CELL = 22;
  function place(q2, text, force) {
    var px2 = sx(v.X[q2]), py2 = sy(v.Y[q2]), r2 = Math.max(2, v.R[q2] * k);
    if (px2 < 0 || py2 < 0 || px2 > W || py2 > H) return;
    var tw = Math.min(180, ctx.measureText(text).width), x0 = px2 + r2 + 3, y0 = py2 - 7, cells = [], ok = true;
    for (var cx = Math.floor(x0 / CELL); cx <= Math.floor((x0 + tw) / CELL); cx++) for (var cy = Math.floor((y0) / CELL); cy <= Math.floor((y0 + 14) / CELL); cy++) { var key = cx * 10007 + cy; if (occ.has(key)) ok = false; cells.push(key); }
    if (!ok && !force) return;
    cells.forEach(function (c2) { occ.add(c2); });
    ctx.lineWidth = 3; ctx.strokeStyle = pal.bg; ctx.fillStyle = pal.fg; ctx.textAlign = 'left';
    ctx.strokeText(text, x0, py2, 180); ctx.fillText(text, x0, py2, 180); shown++;
  }
  if (v.mode === 'comms') {
    ctx.textAlign = 'center';
    for (q = 0; q < v.n; q++) {
      var rr = v.R[q] * k; if (rr < 22) continue;
      var cx2 = sx(v.X[q]), cy2 = sy(v.Y[q]); if (cx2 < -rr || cy2 < -rr || cx2 > W + rr || cy2 > H + rr) continue;
      ctx.lineWidth = 3; ctx.strokeStyle = pal.bg; ctx.fillStyle = pal.fg;
      var nm = fitText(cname(v.ids[q]), rr * 1.7);
      if (nm) { ctx.strokeText(nm, cx2, cy2 - 7); ctx.fillText(nm, cx2, cy2 - 7); }
      var sub = fitText(D.c[v.ids[q]][1] + ' nodos', rr * 1.7); if (sub) { ctx.strokeText(sub, cx2, cy2 + 8); ctx.fillText(sub, cx2, cy2 + 8); }
    }
  } else {
    if (si >= 0) place(si, lab[v.ids[si]], true);
    if (hov >= 0 && hov !== si) place(hov, lab[v.ids[hov]], true);
    if (hi) for (q = 0; q < v.n && shown < 60; q++) if (hi[q] === 1) place(q, lab[v.ids[q]], false);
    var cap = 40 + Math.floor(k * 30);
    for (var oi = 0; oi < v.n && shown < cap; oi++) { q = v.order[oi]; if (hi && !hi[q]) continue; if (hlC >= 0 && v.col[q] !== hlC) continue; place(q, lab[v.ids[q]], false); }
  }
}

/* ---------- selección y panel ---------- */
function selectNode(g, center) {
  if (itemOf(g) < 0) { if (!openCommunity(cm[g], g) || itemOf(g) < 0) { sel = g; renderPanel(); return; } updateOv(); syncLegend(); }
  sel = g; selC = -1; hlC = -1; syncLegend(); computeHi(); renderPanel();
  if (center) { var q = itemOf(g); if (q >= 0) centerOn(q); }
  say('Seleccionado: ' + lab[g] + ', comunidad ' + cname(cm[g]) + ', ' + adj[g].length + ' relaciones.');
  dirty = true; schedule();
}
function selectComm(c) {
  selC = c; sel = -1;
  if (BIG) { if (openCommunity(c)) { updateOv(); } }
  else { hlC = hlC === c ? -1 : c; }
  computeHi(); renderPanel(); syncLegend(); dirty = true; schedule();
  say('Comunidad ' + cname(c) + ', ' + D.c[c][1] + ' nodos.');
}
function topOf(c, lim) { var l = []; for (var q = 0; q < N; q++) if (cm[q] === c) l.push(q); l.sort(function (p, r) { return dg[r] - dg[p] || p - r; }); return l.slice(0, lim); }
function nodeBtn(g, extra) {
  var li = el('li'), b = btn('', function () { selectNode(g, true); }); b.appendChild(document.createTextNode(lab[g]));
  var m = el('span', 'nb-meta', (extra ? extra + ' · ' : '') + where(g)); b.appendChild(m); li.appendChild(b); return li;
}
var showAll = false;
function renderPanel() {
  var p = $('panel'); clear(p);
  var h = el('h2'); p.appendChild(h);
  if (sel >= 0) {
    var g = sel; h.textContent = lab[g];
    var dl = el('dl');
    [['Archivo', where(g)], ['Comunidad', cname(cm[g])], ['Grado', String(dg[g]) + ' relaciones']].forEach(function (r) { dl.appendChild(el('dt', '', r[0])); dl.appendChild(el('dd', '', r[1])); });
    p.appendChild(dl);
    var cb = btn('Ver comunidad: ' + cname(cm[g]), function () { selectComm(cm[g]); }); cb.style.marginTop = '8px'; p.appendChild(cb);
    var rows = adj[g].map(function (ed) { var out = es[ed] === g, o = out ? et[ed] : es[ed]; return { o: o, out: out, rel: REL[er[ed]], conf: CONF[ec[ed]] }; });
    rows.sort(function (x, y) { return x.rel < y.rel ? -1 : x.rel > y.rel ? 1 : lab[x.o] < lab[y.o] ? -1 : lab[x.o] > lab[y.o] ? 1 : 0; });
    p.appendChild(el('h3', '', 'Vecinos (' + rows.length + ')'));
    var ul = el('ul'); rows.slice(0, showAll ? rows.length : 80).forEach(function (r) { ul.appendChild(nodeBtn(r.o, (r.out ? '→ ' : '← ') + r.rel + ' · ' + r.conf)); }); p.appendChild(ul);
    if (rows.length > 80 && !showAll) p.appendChild(btn('Mostrar los ' + rows.length + ' vecinos', function () { showAll = true; renderPanel(); }));
    if (D.partial) p.appendChild(el('p', 'note', 'Vista parcial: solo se listan las relaciones entre nodos embebidos.'));
  } else if (selC >= 0) {
    h.textContent = cname(selC);
    var dl2 = el('dl'); [['Nodos', D.c[selC][1] + (cnt[selC] < D.c[selC][1] ? ' (' + cnt[selC] + ' embebidos)' : '')]].forEach(function (r) { dl2.appendChild(el('dt', '', r[0])); dl2.appendChild(el('dd', '', r[1])); }); p.appendChild(dl2);
    p.appendChild(el('h3', '', 'Nodos de mayor grado'));
    var ul2 = el('ul'); topOf(selC, 40).forEach(function (g) { ul2.appendChild(nodeBtn(g, dg[g] + ' relaciones')); }); p.appendChild(ul2);
  } else {
    h.textContent = 'Resumen del grafo';
    var t = D.total, dl3 = el('dl');
    [['Nodos', t.nodes + (D.partial ? ' (' + N + ' embebidos)' : '')], ['Aristas', t.edges + (D.partial ? ' (' + M + ' embebidas)' : '')], ['Comunidades', String(t.communities)]].forEach(function (r) { dl3.appendChild(el('dt', '', r[0])); dl3.appendChild(el('dd', '', r[1])); });
    p.appendChild(dl3);
    p.appendChild(el('p', '', BIG ? 'Vista inicial por comunidades: haga clic en una burbuja (o elíjala en la leyenda) para desplegar sus nodos.' : 'Haga clic en un nodo (o búsquelo) para ver su archivo, comunidad y vecinos.'));
    if (BIG) { p.appendChild(el('h3', '', 'Comunidades mayores')); var ul3 = el('ul'); var ord = []; for (var c = 0; c < C; c++) ord.push(c); ord.slice(0, 15).forEach(function (c2) { var li = el('li'); li.appendChild(btn(cname(c2) + ' (' + D.c[c2][1] + ' nodos)', function () { selectComm(c2); })); ul3.appendChild(li); }); p.appendChild(ul3); }
  }
  p.scrollTop = 0; showAll = showAll && sel >= 0;
}
function updateOv() {
  var back = $('back'), cr = $('crumb');
  var expanded = V && V.mode === 'nodes' && V.comm >= 0;
  back.hidden = !expanded; cr.hidden = !expanded;
  if (expanded) cr.textContent = 'Comunidad: ' + cname(V.comm) + ' (' + V.n + ' nodos visibles)';
}
function syncLegend() {
  var bs = document.querySelectorAll('#legend button');
  for (var q = 0; q < bs.length; q++) { var c = +bs[q].getAttribute('data-c'); bs[q].setAttribute('aria-pressed', String(c === hlC || (BIG && V && V.mode === 'nodes' && V.comm === c))); }
}
function goBack() { if (V && V.mode === 'nodes' && V.comm >= 0) { showOverview(); say('Vista de comunidades.'); } }

/* ---------- barra: filtros, buscador, botones ---------- */
function buildFilters() {
  var rc = new Array(REL.length).fill(0); for (var q = 0; q < M; q++) rc[er[q]]++;
  var pop = $('relpop'), row = el('div'); row.appendChild(btn('Todas', function () { relOn.fill(1); syncChecks(); applyFilters(); schedule(); })); row.appendChild(btn('Ninguna', function () { relOn.fill(0); syncChecks(); applyFilters(); schedule(); })); pop.appendChild(row);
  REL.forEach(function (r, idx) { var l = el('label', 'chk'), i2 = document.createElement('input'); i2.type = 'checkbox'; i2.checked = true; i2.setAttribute('data-r', idx); i2.addEventListener('change', function () { relOn[idx] = i2.checked ? 1 : 0; applyFilters(); schedule(); }); l.appendChild(i2); l.appendChild(el('span', '', r + ' (' + rc[idx] + ')')); pop.appendChild(l); pop.appendChild(document.createElement('br')); });
  CONF.forEach(function (c, idx) { var l = el('label', 'chk'), i2 = document.createElement('input'); i2.type = 'checkbox'; i2.checked = true; i2.addEventListener('change', function () { confOn[idx] = i2.checked ? 1 : 0; applyFilters(); schedule(); }); l.appendChild(i2); l.appendChild(el('span', '', c)); $('confs').appendChild(l); });
}
function syncChecks() { var cs = document.querySelectorAll('#relpop input'); for (var q = 0; q < cs.length; q++) cs[q].checked = !!relOn[+cs[q].getAttribute('data-r')]; }
function buildLegend() {
  var ul = $('legend'); clear(ul);
  var ord = []; for (var c = 0; c < C; c++) ord.push(c);
  ord.slice(0, 600).forEach(function (c2) { var li = el('li'), b = btn('', function () { selectComm(c2); }); b.setAttribute('data-c', c2); b.setAttribute('aria-pressed', 'false'); var s = el('span', 'sw'); s.setAttribute('data-c', c2); b.appendChild(s); b.appendChild(document.createTextNode(cname(c2) + ' (' + D.c[c2][1] + ')')); li.appendChild(b); ul.appendChild(li); });
  if (C > 600) { var li2 = el('li'); li2.appendChild(el('span', 'note', '… y ' + (C - 600) + ' comunidades más (use el buscador).')); ul.appendChild(li2); }
}
var searchIdx = null, searchT = 0;
function runSearch() {
  var q = norm($('q').value.trim()), ul = $('results'); clear(ul);
  if (!q) { ul.hidden = true; say(''); return; }
  if (!searchIdx) { searchIdx = new Array(N); for (var z = 0; z < N; z++) searchIdx[z] = norm(lab[z]); }
  var res = [];
  for (var g = 0; g < N; g++) { var s = searchIdx[g], sc = s === q ? 3 : s.indexOf(q) === 0 ? 2 : s.indexOf(q) > 0 ? 1 : (norm(FILES[fil[g]] || '').indexOf(q) >= 0 ? 0.5 : 0); if (sc) res.push([sc, g]); }
  res.sort(function (x, y) { return y[0] - x[0] || dg[y[1]] - dg[x[1]] || x[1] - y[1]; });
  var cres = []; for (var c = 0; c < C && cres.length < 5; c++) if (norm(cname(c)).indexOf(q) >= 0) cres.push(c);
  cres.forEach(function (c2) { var li = el('li'), b = btn('', function () { closeResults(); selectComm(c2); }); b.appendChild(document.createTextNode('Comunidad: ' + cname(c2))); b.appendChild(el('span', 'res-sub', D.c[c2][1] + ' nodos')); li.appendChild(b); ul.appendChild(li); });
  res.slice(0, 30).forEach(function (r) { var g2 = r[1], li = el('li'), b = btn('', function () { closeResults(); selectNode(g2, true); }); b.appendChild(document.createTextNode(lab[g2])); b.appendChild(el('span', 'res-sub', where(g2) + ' · ' + cname(cm[g2]))); li.appendChild(b); ul.appendChild(li); });
  ul.hidden = !ul.children.length;
  say(res.length + cres.length === 0 ? 'Sin resultados.' : res.length + ' símbolos y ' + cres.length + ' comunidades encontrados' + (res.length > 30 ? '; se muestran 30.' : '.'));
}
function closeResults() { $('results').hidden = true; }
function resetView() {
  sel = -1; selC = -1; hlC = -1; kf = -1; showOverview(); say('Vista reiniciada.'); dirty = true; schedule();
}
function toggleFs() { if (document.fullscreenElement) document.exitFullscreen(); else if (root.requestFullscreen) root.requestFullscreen(); }

/* ---------- interacción ---------- */
function hit(px, py) {
  if (!V) return -1; var best = -1, bd = 1e9;
  for (var q = V.n - 1; q >= 0; q--) { var dx = sx(V.X[q]) - px, dy = sy(V.Y[q]) - py, r = Math.max(7, V.R[q] * k) + 2, d = dx * dx + dy * dy; if (d <= r * r && d < bd) { bd = d; best = q; } }
  return best;
}
function evPos(ev) { var r = cv.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; }
function activate(q) { if (V.mode === 'comms') selectComm(V.ids[q]); else selectNode(V.ids[q], false); }
function tip(q, px, py) {
  var t = $('tip'); if (q < 0) { t.hidden = true; return; }
  var g = V.ids[q]; t.textContent = V.mode === 'comms' ? cname(g) + ' · ' + D.c[g][1] + ' nodos' : lab[g] + ' · ' + where(g) + ' · ' + cname(cm[g]) + ' · grado ' + dg[g];
  t.hidden = false; t.style.left = Math.min(W - 200, px + 14) + 'px'; t.style.top = Math.min(H - 40, py + 14) + 'px';
}
cv.addEventListener('pointerdown', function (ev) {
  cv.setPointerCapture(ev.pointerId); var p = evPos(ev), q = hit(p[0], p[1]);
  drag = { q: q, sx: ev.clientX, sy: ev.clientY, ox: tx, oy: ty, moved: false }; cv.style.cursor = 'grabbing';
});
cv.addEventListener('pointermove', function (ev) {
  var p = evPos(ev);
  if (drag) {
    var dx = ev.clientX - drag.sx, dy = ev.clientY - drag.sy;
    if (!drag.moved && dx * dx + dy * dy > 16) drag.moved = true;
    if (drag.moved) {
      if (drag.q >= 0) { V.X[drag.q] = (p[0] - tx) / k; V.Y[drag.q] = (p[1] - ty) / k; V.pin[drag.q] = 1; reheat(0.25); }
      else { tx = drag.ox + dx; ty = drag.oy + dy; V.auto = false; }
      dirty = true; schedule();
    }
    return;
  }
  var q = hit(p[0], p[1]); if (q !== hov) { hov = q; dirty = true; schedule(); } tip(q, p[0], p[1]);
});
function endDrag(ev) {
  if (!drag) return; var d = drag; drag = null; cv.style.cursor = 'grab';
  if (!d.moved) { if (d.q >= 0) activate(d.q); else if (sel >= 0 || selC >= 0 || hlC >= 0) { sel = -1; selC = -1; hlC = -1; computeHi(); renderPanel(); syncLegend(); dirty = true; schedule(); } }
}
cv.addEventListener('pointerup', endDrag); cv.addEventListener('pointercancel', function () { drag = null; });
cv.addEventListener('pointerleave', function () { if (!drag && hov >= 0) { hov = -1; tip(-1); dirty = true; schedule(); } });
cv.addEventListener('wheel', function (ev) { ev.preventDefault(); var p = evPos(ev), dy = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY; zoomAt(Math.exp(-dy * 0.0015), p[0], p[1]); }, { passive: false });
function moveKf(dir) {
  if (!V || !V.n) return; var pos = kf < 0 ? (dir > 0 ? 0 : V.n - 1) : (V.order.indexOf(kf) + dir + V.n) % V.n; kf = V.order[pos]; centerOn(kf); schedule();
  var g = V.ids[kf]; say(V.mode === 'comms' ? cname(g) + ', ' + D.c[g][1] + ' nodos. Enter para desplegar.' : lab[g] + ', ' + where(g) + ', comunidad ' + cname(cm[g]) + ', grado ' + dg[g] + '. Enter para seleccionar.');
}
cv.addEventListener('keydown', function (ev) {
  var key = ev.key, used = true;
  if (key === '+' || key === '=') zoomAt(1.25, W / 2, H / 2); else if (key === '-' || key === '_') zoomAt(0.8, W / 2, H / 2);
  else if (key === 'ArrowLeft') { tx += 60; V.auto = false; } else if (key === 'ArrowRight') { tx -= 60; V.auto = false; }
  else if (key === 'ArrowUp') { ty += 60; V.auto = false; } else if (key === 'ArrowDown') { ty -= 60; V.auto = false; }
  else if (key === ']') moveKf(1); else if (key === '[') moveKf(-1);
  else if (key === 'Enter' && kf >= 0) activate(kf); else used = false;
  if (used) { ev.preventDefault(); dirty = true; schedule(); }
});
document.addEventListener('keydown', function (ev) {
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
  var t = ev.target, typing = t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
  if (ev.key === 'Escape') {
    if (!$('results').hidden) { closeResults(); $('q').focus(); return; }
    if (typing && t.id === 'q' && $('q').value) { $('q').value = ''; runSearch(); return; }
    if (sel >= 0 || selC >= 0 || hlC >= 0) { sel = -1; selC = -1; hlC = -1; computeHi(); renderPanel(); syncLegend(); dirty = true; schedule(); } else goBack();
    return;
  }
  if (typing) return;
  if (ev.key === '/') { ev.preventDefault(); $('q').focus(); }
  else if (ev.key === 'r' || ev.key === 'R') resetView(); else if (ev.key === 'f' || ev.key === 'F') toggleFs();
  else if (ev.key === 't' || ev.key === 'T') $('theme').click();
});
$('q').addEventListener('input', function () { clearTimeout(searchT); searchT = setTimeout(runSearch, 90); });
$('q').addEventListener('keydown', function (ev) {
  var first = $('results').querySelector('button');
  if (ev.key === 'ArrowDown' && first) { ev.preventDefault(); first.focus(); } else if (ev.key === 'Enter' && first) { ev.preventDefault(); first.click(); }
});
$('results').addEventListener('keydown', function (ev) {
  var bs = [].slice.call($('results').querySelectorAll('button')), at = bs.indexOf(document.activeElement);
  if (ev.key === 'ArrowDown' && at < bs.length - 1) { ev.preventDefault(); bs[at + 1].focus(); } else if (ev.key === 'ArrowUp') { ev.preventDefault(); (at > 0 ? bs[at - 1] : $('q')).focus(); }
});
document.addEventListener('click', function (ev) { if (!ev.target.closest('.search')) closeResults(); var rb = $('relbox'); if (rb.open && !ev.target.closest('#relbox')) rb.open = false; });
$('reset').addEventListener('click', resetView);
$('back').addEventListener('click', goBack);
$('fs').addEventListener('click', toggleFs);
$('zi').addEventListener('click', function () { zoomAt(1.4, W / 2, H / 2); });
$('zo').addEventListener('click', function () { zoomAt(1 / 1.4, W / 2, H / 2); });
$('theme').addEventListener('click', function () { setTheme(theme === 'auto' ? 'light' : theme === 'light' ? 'dark' : 'auto'); });
document.addEventListener('fullscreenchange', function () { var on = !!document.fullscreenElement; $('fs').setAttribute('aria-pressed', String(on)); $('fs').textContent = on ? 'Salir de pantalla completa' : 'Pantalla completa'; setTimeout(function () { resize(); if (V && V.auto) fit(); }, 60); });
if (!root.requestFullscreen) $('fs').hidden = true;
new ResizeObserver(function () { resize(); if (V && V.auto) fit(); }).observe($('cv').parentNode);

if (D.partial) { var nt = $('notice'); nt.hidden = false; nt.textContent = '⚠ Vista parcial: ' + D.partial.shown + ' de ' + D.partial.total + ' nodos (el resto se consulta con '; var cd = el('code', '', 'reposynapse query'); nt.appendChild(cd); nt.appendChild(document.createTextNode(').')); }
buildFilters(); buildLegend();
var saved = null; try { saved = localStorage.getItem('rsg-theme'); } catch (x) { saved = null; }
setTheme(saved === 'light' || saved === 'dark' ? saved : 'auto');
resize();
if (N === 0) { renderPanel(); say('El grafo está vacío.'); } else { showOverview(); }
window.__rsg = { state: function () { return { n: V ? V.n : 0, mode: V ? V.mode : '', sel: sel, running: V ? V.running : false, N: N, M: M, C: C }; }, select: function (g) { selectNode(g, true); }, search: function (t) { $('q').value = t; runSearch(); } };
})();
`;

/**
 * buildHtml(graphData, {maxNodes}) -> {html, partial, nodes, edges, communities, totalNodes, totalEdges, bytes}
 * Si el HTML supera MAX_HTML_BYTES se reduce el tope de nodos y se reintenta (queda parcial).
 */
export function buildHtml(graphData, { maxNodes = DEFAULT_MAX_NODES } = {}) {
  let limit = maxNodes;
  for (let attempt = 0; ; attempt++) {
    const r = buildPayload(graphData, { maxNodes: limit });
    const html = `<!doctype html>\n<html lang="es" data-theme="auto">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>Grafo de código</title>\n<style>${CSS}</style>\n</head>\n<body>${BODY}<script type="application/json" id="graph-data">${safeJson(r.payload)}</script>\n<script>${JS}</script>\n</body>\n</html>\n`;
    const bytes = Buffer.byteLength(html);
    if (bytes <= MAX_HTML_BYTES || attempt >= 8 || limit <= 50) {
      const { payload, ...rest } = r;
      return { html, bytes, ...rest };
    }
    limit = Math.max(50, Math.floor(limit * 0.6));
  }
}
