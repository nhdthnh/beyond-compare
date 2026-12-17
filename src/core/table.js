import fs from 'node:fs/promises';
import { readWorkbook, sheetRows, extOf, SHEETS, assertNotEncrypted } from './extract.js';
import { decode } from './textio.js';
import { diffLines } from './diff.js';

export function parseDelimited(text, delim) {
  if (!delim) {
    const head = text.slice(0, 5000).split('\n').slice(0, 5).join('\n');
    delim = [',', ';', '\t', '|'].map(d => [head.split(d).length, d]).sort((a, b) => b[0] - a[0])[0][1];
  }
  const rows = [];
  let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"' && f === '') q = true;
    else if (c === delim) { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}

/** -> { sheets: [{ name, rows }] } */
export async function readTable(file, { formulas } = {}) {
  const buf = await fs.readFile(file), ext = extOf(file);
  if (SHEETS.has(ext)) {
    assertNotEncrypted(buf, ext);
    const { XLSX, wb } = readWorkbook(buf);
    return { sheets: wb.SheetNames.map(name => ({ name, rows: sheetRows(XLSX, wb.Sheets[name], formulas) })) };
  }
  return { sheets: [{ name: 'Dữ liệu', rows: parseDelimited(decode(buf).text, ext === 'tsv' ? '\t' : '') }] };
}

const num = s => { const t = s.trim().replace(/(?<=\d),(?=\d{3}(\D|$))/g, ''); return t !== '' && isFinite(t) ? +t : NaN; };

export function cellEqual(a = '', b = '', o = {}) {
  if (o.trim) { a = a.trim(); b = b.trim(); }
  if (o.case) { a = a.toLowerCase(); b = b.toLowerCase(); }
  if (a === b) return true;
  if (o.tolerance === undefined || o.tolerance === null || o.tolerance === '') return false;
  const x = num(a), y = num(b);
  // allow for binary rounding at the edge of the tolerance
  return Math.abs(x - y) <= +o.tolerance + 1e-12 * Math.max(1, Math.abs(x), Math.abs(y));
}

/**
 * opts: { keys: [leftColIndex], header: bool (match columns by header name), trim, case, tolerance }
 * -> { cols: [l, r][], rows: [type, l, r, changedColIndexes][], counts }
 */
export function diffTables(A, B, opts = {}) {
  const width = T => T.reduce((m, r) => Math.max(m, r.length), 0), wa = width(A), wb = width(B);
  const cols = [];
  if (opts.header && A[0] && B[0]) {
    const used = new Set();
    for (let c = 0; c < wa; c++) {
      const h = (A[0][c] || '').trim();
      const j = h ? B[0].findIndex((x, i) => !used.has(i) && x.trim() === h) : -1;
      if (j >= 0) used.add(j);
      cols.push([c, j]);
    }
    for (let j = 0; j < wb; j++) if (!used.has(j)) cols.push([-1, j]);
  } else for (let c = 0; c < Math.max(wa, wb); c++) cols.push([c < wa ? c : -1, c < wb ? c : -1]);

  const norm = s => { s = s || ''; if (opts.trim) s = s.trim(); return opts.case ? s.toLowerCase() : s; };
  const shared = cols.filter(([l, r]) => l >= 0 && r >= 0);
  const pairs = [];
  const keys = (opts.keys || []).map(k => shared.find(c => c[0] === k)).filter(Boolean);
  if (keys.length) {
    const start = opts.header && A.length && B.length ? 1 : 0, byKey = new Map(), used = new Set();
    const keyOf = (row, side) => JSON.stringify(keys.map(c => norm(row[c[side]])));
    for (let j = start; j < B.length; j++) { const k = keyOf(B[j], 1); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(j); }
    if (start) pairs.push([0, 0]);
    for (let i = start; i < A.length; i++) {
      const j = byKey.get(keyOf(A[i], 0))?.shift() ?? -1;
      pairs.push([i, j]);
      used.add(j);
    }
    for (let j = start; j < B.length; j++) if (!used.has(j)) pairs.push([-1, j]);
  } else {
    const line = side => r => shared.map(c => norm(r[c[side]])).join('\t');
    for (const [, l, r] of diffLines(A.map(line(0)), B.map(line(1))).rows) pairs.push([l, r]);
  }
  const counts = { same: 0, changed: 0, left: 0, right: 0 };
  const rows = pairs.map(([l, r]) => {
    if (r < 0) { counts.left++; return [3, l, -1, []]; }
    if (l < 0) { counts.right++; return [4, -1, r, []]; }
    const ch = [];
    cols.forEach(([x, y], c) => { if (!cellEqual(x < 0 ? '' : A[l][x], y < 0 ? '' : B[r][y], opts)) ch.push(c); });
    counts[ch.length ? 'changed' : 'same']++;
    return [ch.length ? 2 : 0, l, r, ch];
  });
  return { cols, rows, counts };
}
