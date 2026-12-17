// Pure diff engine. Runs in both the UI and the worker, so no Node or DOM APIs here.
export const SAME = 0, MINOR = 1, CHANGED = 2, LEFT = 3, RIGHT = 4;

const MAX_D = 1000;

/** Longest-common-subsequence style match of two int arrays. Returns map a[i] -> index in b, or -1. */
export function matchSeq(a, b) {
  const map = new Int32Array(a.length).fill(-1);
  // Items that never occur on the other side can't match; dropping them makes big inputs cheap.
  const inA = new Set(a), inB = new Set(b);
  const ia = [], ib = [];
  for (let i = 0; i < a.length; i++) if (inB.has(a[i])) ia.push(i);
  for (let j = 0; j < b.length; j++) if (inA.has(b[j])) ib.push(j);
  const fa = ia.map(i => a[i]), fb = ib.map(j => b[j]);
  const stack = [[0, fa.length, 0, fb.length]];
  const put = (i, j) => { map[ia[i]] = ib[j]; };
  while (stack.length) {
    let [a0, a1, b0, b1] = stack.pop();
    while (a0 < a1 && b0 < b1 && fa[a0] === fb[b0]) put(a0++, b0++);
    while (a0 < a1 && b0 < b1 && fa[a1 - 1] === fb[b1 - 1]) put(--a1, --b1);
    if (a0 === a1 || b0 === b1) continue;
    const anchors = uniqueAnchors(fa, a0, a1, fb, b0, b1);
    if (anchors.length) {
      let pa = a0, pb = b0;
      for (const [x, y] of anchors) {
        put(x, y);
        stack.push([pa, x, pb, y]);
        pa = x + 1; pb = y + 1;
      }
      stack.push([pa, a1, pb, b1]);
    } else {
      const rest = myers(fa, a0, a1, fb, b0, b1, put);
      if (rest) stack.push(rest);
    }
  }
  return map;
}

function uniqueAnchors(a, a0, a1, b, b0, b1) {
  const seen = new Map();
  for (let i = a0; i < a1; i++) {
    const e = seen.get(a[i]);
    if (e) e.na++; else seen.set(a[i], { na: 1, nb: 0, i, j: -1 });
  }
  for (let j = b0; j < b1; j++) {
    const e = seen.get(b[j]);
    if (e) { e.nb++; e.j = j; }
  }
  const pairs = [];
  for (const e of seen.values()) if (e.na === 1 && e.nb === 1) pairs.push([e.i, e.j]);
  // pairs are ordered by i (Map insertion order); find the longest increasing run of j
  const tails = [], prev = new Int32Array(pairs.length).fill(-1);
  for (let p = 0; p < pairs.length; p++) {
    let lo = 0, hi = tails.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (pairs[tails[m]][1] < pairs[p][1]) lo = m + 1; else hi = m;
    }
    if (lo) prev[p] = tails[lo - 1];
    tails[lo] = p;
  }
  const out = [];
  for (let p = tails.length ? tails[tails.length - 1] : -1; p >= 0; p = prev[p]) out.push(pairs[p]);
  return out.reverse();
}

/** Myers O(ND). Gives up at MAX_D, keeps the furthest path and returns the remaining range. */
function myers(a, a0, a1, b, b0, b1, put) {
  const n = a1 - a0, m = b1 - b0, max = Math.min(n + m, MAX_D);
  const off = max + 1, v = new Int32Array(2 * max + 3), trace = [];
  let endX = -1, endK = 0, endD = 0;
  outer: for (let d = 0; d <= max; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && x >= 0 && y >= 0 && a[a0 + x] === b[b0 + y]) { x++; y++; }
      v[off + k] = x;
      if (x >= n && y >= m) { endX = x; endK = k; endD = d; break outer; }
    }
  }
  let rest = null;
  if (endX < 0) {
    let best = -1;
    for (let k = -max; k <= max; k += 2) {
      const x = v[off + k], y = x - k;
      if (x <= n && y <= m && y >= 0 && x + y > best) { best = x + y; endX = x; endK = k; }
    }
    endD = max;
    rest = [a0 + endX, a1, b0 + endX - endK, b1];
  }
  let x = endX, y = endX - endK;
  for (let d = endD; d > 0; d--) {
    const tv = trace[d], o = d + 1, k = x - y;
    const down = k === -d || (k !== d && tv[o + k - 1] < tv[o + k + 1]);
    const pk = down ? k + 1 : k - 1, px = tv[o + pk], py = px - pk;
    const sx = down ? px : px + 1;
    while (x > sx) { x--; y--; put(a0 + x, b0 + y); }
    x = px; y = py;
  }
  while (x > 0 && y > 0) { x--; y--; put(a0 + x, b0 + y); }
  return rest;
}

function interner() {
  const ids = new Map();
  return s => { let i = ids.get(s); if (i === undefined) ids.set(s, i = ids.size); return i; };
}

// ---- line normalisation (what counts as "unimportant") ------------------------------------

const C_LIKE = { line: ['//'], block: ['/*', '*/'] };
const COMMENT_STYLES = {
  js: C_LIKE, mjs: C_LIKE, cjs: C_LIKE, ts: C_LIKE, tsx: C_LIKE, jsx: C_LIKE, c: C_LIKE, h: C_LIKE, cpp: C_LIKE, hpp: C_LIKE,
  cs: C_LIKE, java: C_LIKE, kt: C_LIKE, go: C_LIKE, rs: C_LIKE, swift: C_LIKE, dart: C_LIKE, scala: C_LIKE, scss: C_LIKE, less: C_LIKE,
  php: { line: ['//', '#'], block: ['/*', '*/'] }, css: { line: [], block: ['/*', '*/'] },
  py: { line: ['#'] }, rb: { line: ['#'] }, sh: { line: ['#'] }, yml: { line: ['#'] }, yaml: { line: ['#'] }, toml: { line: ['#'] }, ps1: { line: ['#'], block: ['<#', '#>'] },
  sql: { line: ['--'], block: ['/*', '*/'] }, lua: { line: ['--'] }, ini: { line: [';', '#'] }, reg: { line: [';'] },
  html: { line: [], block: ['<!--', '-->'] }, xml: { line: [], block: ['<!--', '-->'] }, vue: { line: [], block: ['<!--', '-->'] }, svg: { line: [], block: ['<!--', '-->'] },
};

export function stripComments(lines, ext) {
  const st = COMMENT_STYLES[ext];
  if (!st) return lines;
  let inBlock = false;
  return lines.map(line => {
    let out = '', quote = '', i = 0;
    while (i < line.length) {
      if (inBlock) {
        const e = line.indexOf(st.block[1], i);
        if (e < 0) return out;
        inBlock = false; i = e + st.block[1].length; continue;
      }
      const c = line[i];
      if (quote) {
        out += c;
        if (c === '\\' && i + 1 < line.length) out += line[++i];
        else if (c === quote) quote = '';
        i++; continue;
      }
      if (st.block && line.startsWith(st.block[0], i)) { inBlock = true; i += st.block[0].length; continue; }
      if (st.line.some(t => line.startsWith(t, i))) return out;
      if (c === '"' || c === "'" || c === '`') quote = c;
      out += c; i++;
    }
    return out;
  });
}

/**
 * opts: { ws: 'none'|'trail'|'edges'|'all', case, blank, comments, ext, regex }
 * regex: text matching it is ignored in every line.
 */
export function normalizeLines(lines, opts = {}) {
  let out = opts.comments ? stripComments(lines, opts.ext) : lines;
  let re = null;
  if (opts.regex) re = new RegExp(opts.regex, 'gu');
  const ws = opts.ws || 'none';
  if (!re && ws === 'none' && !opts.case) return out;
  return out.map(s => {
    if (re) s = s.replace(re, '');
    if (ws === 'trail') s = s.trimEnd();
    else if (ws === 'edges') s = s.trim();
    else if (ws === 'all') s = s.replace(/\s+/g, '');
    return opts.case ? s.toLowerCase() : s;
  });
}

// ---- line diff ------------------------------------------------------------------------------

/** Returns { rows: [type, l, r][], hunks, counts }. l / r are 0-based line numbers or -1. */
export function diffLines(a, b, opts = {}) {
  const na = normalizeLines(a, opts), nb = normalizeLines(b, opts);
  const id = interner();
  const map = matchSeq(na.map(id), nb.map(id));
  const rows = [];
  const blankOk = (norm, raw) => norm.trim() === '' && (opts.blank || (opts.comments && raw.trim() !== ''));
  const orphan = (t, i) => {
    const [n, r] = t === LEFT ? [na[i], a[i]] : [nb[i], b[i]];
    rows.push([blankOk(n, r) ? MINOR : t, t === LEFT ? i : -1, t === RIGHT ? i : -1]);
  };
  let i = 0, j = 0;
  const gap = (i1, j1) => {
    for (const [l, r] of alignGap(na, i, i1, nb, j, j1)) {
      if (r < 0) orphan(LEFT, l); else if (l < 0) orphan(RIGHT, r);
      else rows.push([CHANGED, l, r]);
    }
  };
  for (let k = 0; k < a.length; k++) {
    if (map[k] < 0) continue;
    gap(k, map[k]);
    rows.push([a[k] === b[map[k]] ? SAME : MINOR, k, map[k]]);
    i = k + 1; j = map[k] + 1;
  }
  gap(a.length, b.length);
  return { rows, hunks: hunksOf(rows), counts: countRows(rows) };
}

export function countRows(rows) {
  const c = [0, 0, 0, 0, 0];
  for (const r of rows) c[r[0]]++;
  return { same: c[0], minor: c[1], changed: c[2], left: c[3], right: c[4] };
}

function hunksOf(rows) {
  const out = [];
  let l = 0, r = 0, h = null;
  rows.forEach(([t, li, ri], n) => {
    if (t === SAME) { if (h) { h.end = n; h.l1 = l; h.r1 = r; out.push(h); h = null; } }
    else {
      if (!h) h = { start: n, end: n, l0: l, l1: l, r0: r, r1: r, minor: true };
      if (t !== MINOR) h.minor = false;
    }
    if (li >= 0) l = li + 1;
    if (ri >= 0) r = ri + 1;
  });
  if (h) { h.end = rows.length; h.l1 = l; h.r1 = r; out.push(h); }
  return out;
}

function bigrams(s) {
  s = s.trim();
  const m = new Map();
  for (let i = 0; i < s.length - 1; i++) { const g = s.substr(i, 2); m.set(g, (m.get(g) || 0) + 1); }
  return { m, n: Math.max(0, s.length - 1), s };
}
function similarity(x, y) {
  if (!x.s || !y.s) return 0;
  if (x.s === y.s) return 1;
  if (!x.n || !y.n) return 0;
  let hit = 0;
  const [p, q] = x.m.size < y.m.size ? [x.m, y.m] : [y.m, x.m];
  for (const [g, c] of p) { const d = q.get(g); if (d) hit += Math.min(c, d); }
  return 2 * hit / (x.n + y.n);
}

/** Pair up similar lines inside a changed block, keeping order. */
function alignGap(a, a0, a1, b, b0, b1) {
  const n = a1 - a0, m = b1 - b0, out = [];
  if (!n || !m) {
    for (let i = a0; i < a1; i++) out.push([i, -1]);
    for (let j = b0; j < b1; j++) out.push([-1, j]);
    return out;
  }
  if (n * m > 10000) {
    for (let k = 0; k < Math.max(n, m); k++) out.push([k < n ? a0 + k : -1, k < m ? b0 + k : -1]);
    return out;
  }
  const ga = [], gb = [];
  for (let i = a0; i < a1; i++) ga.push(bigrams(a[i].slice(0, 400)));
  for (let j = b0; j < b1; j++) gb.push(bigrams(b[j].slice(0, 400)));
  const w = m + 1, s = new Float32Array((n + 1) * w), sim = new Float32Array(n * m);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    const v = similarity(ga[i], gb[j]);
    sim[i * m + j] = v;
    const pair = v >= 0.4 ? v + s[(i + 1) * w + j + 1] : 0;
    s[i * w + j] = Math.max(pair, s[(i + 1) * w + j], s[i * w + j + 1]);
  }
  let i = 0, j = 0;
  while (i < n && j < m) {
    const v = sim[i * m + j], cur = s[i * w + j];
    if (v >= 0.4 && Math.abs(cur - (v + s[(i + 1) * w + j + 1])) < 1e-4) out.push([a0 + i++, b0 + j++]);
    else if (Math.abs(cur - s[(i + 1) * w + j]) < 1e-6) out.push([a0 + i++, -1]);
    else out.push([-1, b0 + j++]);
  }
  while (i < n) out.push([a0 + i++, -1]);
  while (j < m) out.push([-1, b0 + j++]);
  return out;
}

// ---- inline diff ----------------------------------------------------------------------------

const TOKEN = /[\p{L}\p{M}\p{N}_]+|\s+|[^]/gu;

/** Returns { l: [from,to][], r: [from,to][] } of differing character ranges. */
export function inlineDiff(a, b, opts = {}) {
  if (a === b) return { l: [], r: [] };
  if (a.length > 4000 || b.length > 4000) {
    const [p, s] = trimCommon(a, b);
    return { l: p < a.length - s ? [[p, a.length - s]] : [], r: p < b.length - s ? [[p, b.length - s]] : [] };
  }
  const ta = a.match(TOKEN) || [], tb = b.match(TOKEN) || [];
  const id = interner();
  const norm = t => {
    if (opts.ws === 'all' && !t.trim()) return ' ';
    return opts.case ? t.toLowerCase() : t;
  };
  const map = matchSeq(ta.map(t => id(norm(t))), tb.map(t => id(norm(t))));
  const l = [], r = [];
  let i = 0, j = 0, pa = 0, pb = 0;
  const flush = (i1, j1) => {
    const sa = ta.slice(i, i1).join(''), sb = tb.slice(j, j1).join('');
    if (sa || sb) {
      const skip = opts.ws === 'all' && !sa.trim() && !sb.trim();
      const [p, s] = i1 - i === 1 && j1 - j === 1 ? trimCommon(sa, sb) : [0, 0];
      if (!skip) {
        if (sa.length > p + s) l.push([pa + p, pa + sa.length - s]);
        if (sb.length > p + s) r.push([pb + p, pb + sb.length - s]);
      }
    }
    pa += sa.length; pb += sb.length; i = i1; j = j1;
  };
  for (let k = 0; k < ta.length; k++) {
    if (map[k] < 0) continue;
    flush(k, map[k]);
    pa += ta[k].length; pb += tb[map[k]].length; i++; j++;
  }
  flush(ta.length, tb.length);
  return { l, r };
}

function trimCommon(a, b) {
  const min = Math.min(a.length, b.length);
  let p = 0, s = 0;
  while (p < min && a[p] === b[p]) p++;
  while (s < min - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const high = c => c >= 0xd800 && c < 0xdc00, low = c => c >= 0xdc00 && c < 0xe000;
  if (p && high(a.charCodeAt(p - 1))) p--;
  if (s && low(a.charCodeAt(a.length - s))) s--;
  return [p, s];
}

// ---- three-way merge ------------------------------------------------------------------------

/** Returns chunks { kind: 'same'|'left'|'right'|'both'|'conflict', b:[s,e], l:[s,e], r:[s,e] }. */
export function merge3(base, left, right) {
  const id = interner();
  const B = base.map(id), L = left.map(id), R = right.map(id);
  const ml = matchSeq(B, L), mr = matchSeq(B, R);
  const chunks = [];
  let i = 0, l = 0, r = 0;
  const eq = (x, x0, x1, y, y0, y1) => {
    if (x1 - x0 !== y1 - y0) return false;
    for (let k = 0; k < x1 - x0; k++) if (x[x0 + k] !== y[y0 + k]) return false;
    return true;
  };
  const unstable = (i1, l1, r1) => {
    if (i === i1 && l === l1 && r === r1) return;
    const lSame = eq(B, i, i1, L, l, l1), rSame = eq(B, i, i1, R, r, r1);
    const kind = lSame ? 'right' : rSame ? 'left' : eq(L, l, l1, R, r, r1) ? 'both' : 'conflict';
    chunks.push({ kind, b: [i, i1], l: [l, l1], r: [r, r1] });
    i = i1; l = l1; r = r1;
  };
  while (i < B.length) {
    let k = i;
    while (k < B.length && (ml[k] < 0 || mr[k] < 0)) k++;
    if (k === B.length) break;
    unstable(k, ml[k], mr[k]);
    let e = k;
    while (e < B.length && ml[e] === l + (e - k) && mr[e] === r + (e - k)) e++;
    const n = e - k;
    chunks.push({ kind: 'same', b: [k, e], l: [l, l + n], r: [r, r + n] });
    i = e; l += n; r += n;
  }
  unstable(B.length, L.length, R.length);
  return chunks;
}

/** Text for one merge chunk given a choice: 'left' | 'right' | 'base' | 'lr' | 'rl' | null (auto). */
export function chunkLines(c, choice, base, left, right, names = ['left', 'base', 'right']) {
  const L = () => left.slice(...c.l), R = () => right.slice(...c.r), B = () => base.slice(...c.b);
  switch (choice) {
    case 'left': return L();
    case 'right': return R();
    case 'base': return B();
    case 'lr': return [...L(), ...R()];
    case 'rl': return [...R(), ...L()];
  }
  if (c.kind === 'same') return B();
  if (c.kind === 'left' || c.kind === 'both') return L();
  if (c.kind === 'right') return R();
  return [`<<<<<<< ${names[0]}`, ...L(), `||||||| ${names[1]}`, ...B(), '=======', ...R(), `>>>>>>> ${names[2]}`];
}

// ---- unified patch --------------------------------------------------------------------------

export function unifiedPatch(textA, textB, nameA, nameB, ctx = 3) {
  const split = t => {
    if (t === '') return { lines: [], eof: true };
    const lines = t.split('\n');
    const eof = lines[lines.length - 1] === '';
    if (eof) lines.pop();
    return { lines, eof };
  };
  const A = split(textA), B = split(textB);
  const id = interner();
  // A last line without a newline differs from the same line with one.
  const key = X => X.lines.map((s, i) => id(i === X.lines.length - 1 && !X.eof ? s + '\n!' : s));
  const map = matchSeq(key(A), key(B));
  const ops = [];
  let j = 0;
  for (let i = 0; i < A.lines.length; i++) {
    if (map[i] < 0) { ops.push(['-', i, j]); continue; }
    while (j < map[i]) ops.push(['+', i, j++]);
    ops.push([' ', i, j++]);
  }
  while (j < B.lines.length) ops.push(['+', A.lines.length, j++]);
  let out = '';
  for (let n = 0; n < ops.length;) {
    if (ops[n][0] === ' ') { n++; continue; }
    const start = Math.max(0, n - ctx);
    let last = n, k = n;
    for (; k < ops.length && k - last <= ctx * 2; k++) if (ops[k][0] !== ' ') last = k;
    const end = Math.min(ops.length, last + ctx + 1), part = ops.slice(start, end);
    const ca = part.filter(o => o[0] !== '+').length, cb = part.filter(o => o[0] !== '-').length;
    out += `@@ -${part[0][1] + (ca ? 1 : 0)},${ca} +${part[0][2] + (cb ? 1 : 0)},${cb} @@\n`;
    // git/patch expect deletions before insertions within a run
    for (let p = 0; p < part.length;) {
      if (part[p][0] === ' ') { out += emit(part[p++]); continue; }
      let q = p;
      while (q < part.length && part[q][0] !== ' ') q++;
      const run = part.slice(p, q);
      for (const o of run) if (o[0] === '-') out += emit(o);
      for (const o of run) if (o[0] === '+') out += emit(o);
      p = q;
    }
    n = end;
  }
  function emit([op, i, j]) {
    const X = op === '+' ? B : A, idx = op === '+' ? j : i;
    const noeol = idx === X.lines.length - 1 && !X.eof;
    return op + X.lines[idx] + '\n' + (noeol ? '\\ No newline at end of file\n' : '');
  }
  return out && `--- ${nameA}\n+++ ${nameB}\n${out}`;
}
