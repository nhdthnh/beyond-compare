import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { diffLines, merge3, chunkLines } from './diff.js';
import { decode, encode, isBinary } from './textio.js';
import { extractText, extOf, DOCS } from './extract.js';

const WIN = process.platform === 'win32';
const join = (p, n) => p ? p + '/' + n : n;

// ---- name filters: "*.js;*.ts" include, "node_modules;.git;*.log" exclude ----------------------

export function maskFn(mask) {
  const parts = (mask || '').split(/[;\n]/).map(s => s.trim().replace(/\\/g, '/').replace(/\/+$/, '')).filter(Boolean);
  const res = parts.map(p => ({
    path: p.includes('/'),
    re: new RegExp('^' + p.replace(/^\//, '').replace(/[.+^${}()|[\]]/g, '\\$&').replace(/\*\*/g, '\0').replace(/\*/g, '[^/]*').replace(/\0/g, '.*').replace(/\?/g, '[^/]') + '$', 'i'),
  }));
  return res.length ? (name, rel) => res.some(r => r.re.test(r.path ? rel : name)) : null;
}

const checkCancel = s => { if (s?.cancelled) throw Object.assign(new Error('Đã huỷ'), { cancelled: true }); };

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

async function listing(dir, rel, f, sig) {
  checkCancel(sig);
  const out = [];
  await pool(await fs.readdir(dir, { withFileTypes: true }), 16, async e => {
    const r = join(rel, e.name);
    if (e.isSymbolicLink()) { sig.skipped++; return; } // never follow links: they may loop or leave the tree
    const isDir = e.isDirectory();
    if (!isDir && !e.isFile()) return;
    if (f.exclude?.(e.name, r) || (!isDir && f.include && !f.include(e.name, r))) return;
    let st = { size: 0, mtimeMs: 0 }, err;
    try { st = await fs.stat(path.join(dir, e.name)); } catch (x) { err = x.code; }
    out.push({ name: e.name, dir: isDir, size: isDir ? 0 : st.size, mtime: st.mtimeMs, err });
  });
  return out;
}

export async function filesEqual(a, b) {
  const x = await fs.open(a);
  let y;
  try {
    y = await fs.open(b);
    const n = 1 << 18, p = Buffer.allocUnsafe(n), q = Buffer.allocUnsafe(n);
    const fill = async (h, buf) => { let t = 0; while (t < n) { const { bytesRead } = await h.read(buf, t, n - t); if (!bytesRead) break; t += bytesRead; } return t; };
    for (;;) {
      const [r, s] = await Promise.all([fill(x, p), fill(y, q)]);
      if (r !== s || !p.subarray(0, r).equals(q.subarray(0, s))) return false;
      if (r < n) return true;
    }
  } finally { await x.close(); await y?.close(); }
}

/** 'same' | 'minor' | 'diff' using text rules; documents count as minor when their text is identical. */
async function compareByRules(a, b, sizeA, sizeB, rules) {
  if (sizeA === sizeB && await filesEqual(a, b)) return 'same';
  if (Math.max(sizeA, sizeB) > 30e6) return 'diff';
  const ext = extOf(a);
  let ta, tb;
  // Tags and version info do not describe the whole file, so those formats stay byte-compared.
  if (['mp3', 'exe', 'dll', 'msi', 'ocx', 'sys'].includes(ext)) return 'diff';
  if (DOCS.has(ext)) {
    try { [ta, tb] = [await extractText(a), await extractText(b)]; } catch { return 'diff'; }
  } else {
    const [p, q] = await Promise.all([fs.readFile(a), fs.readFile(b)]);
    if (isBinary(p) || isBinary(q)) return 'diff';
    ta = decode(p).text; tb = decode(q).text;
  }
  const c = diffLines(ta.split('\n'), tb.split('\n'), { ...rules, ext }).counts;
  return c.changed + c.left + c.right ? 'diff' : 'minor';
}

/**
 * opts: { mode: 'quick'|'content'|'rules', include, exclude, tolerance (s), rules }
 * Node: { name, rel, dir, l, r, st, newer, children, error }; l / r: { name, rel, size, mtime } | null
 * st: same | minor | diff | left | right | error
 */
export async function compareFolders(left, right, opts = {}, sig = {}, progress = () => {}) {
  sig.skipped = 0;
  for (const d of [left, right]) if (!(await fs.stat(d).catch(() => null))?.isDirectory()) throw new Error(`Không tìm thấy thư mục: ${d}`);
  const f = { include: maskFn(opts.include), exclude: maskFn(opts.exclude) };
  const tol = (opts.tolerance ?? 2) * 1000, jobs = [];
  let seen = 0;
  const walk = async (rl, rr, hasL, hasR) => {
    let error = '';
    const get = async (root, rel, has) => {
      if (!has) return [];
      try { return await listing(path.join(root, rel), rel, f, sig); }
      catch (e) { if (e.cancelled) throw e; error = `Không đọc được thư mục (${e.code || e.message})`; return []; }
    };
    const [A, B] = await Promise.all([get(left, rl, hasL), get(right, rr, hasR)]);
    const map = new Map();
    for (const [list, side] of [[A, 'l'], [B, 'r']]) for (const e of list) {
      let k = (e.dir ? 'd:' : 'f:') + (WIN ? e.name.toLowerCase() : e.name);
      if (map.get(k)?.[side]) k += '\0' + e.name; // case-sensitive folder on Windows
      if (!map.has(k)) map.set(k, {});
      map.get(k)[side] = e;
    }
    const nodes = [];
    for (const { l, r } of map.values()) {
      const e = l || r;
      const side = (x, p) => x ? { name: x.name, rel: join(p, x.name), size: x.size, mtime: x.mtime } : null;
      const n = { name: e.name, rel: join(l ? rl : rr, e.name), dir: e.dir, l: side(l, rl), r: side(r, rr), st: 'same', newer: '', children: null, error: l?.err || r?.err || '' };
      if (n.error) n.st = 'error';
      nodes.push(n);
      if (++seen % 200 === 0) progress({ phase: 'Đang quét', done: seen });
    }
    nodes.sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    for (const n of nodes) {
      if (n.dir) {
        const c = await walk(n.l ? n.l.rel : '', n.r ? n.r.rel : '', !!n.l, !!n.r);
        n.children = c.nodes; n.error = n.error || c.error;
      } else if (n.st !== 'error') {
        if (!n.l || !n.r) { n.st = n.l ? 'left' : 'right'; continue; }
        const dt = n.l.mtime - n.r.mtime;
        if (Math.abs(dt) > tol) n.newer = dt > 0 ? 'l' : 'r';
        if (opts.mode === 'content' || opts.mode === 'rules') jobs.push(n);
        else n.st = n.l.size === n.r.size && !n.newer ? 'same' : 'diff';
      }
    }
    return { nodes, error };
  };
  const root = await walk('', '', true, true);
  if (root.error) throw new Error(root.error);
  let done = 0;
  await pool(jobs, 6, async n => {
    checkCancel(sig);
    const a = path.join(left, n.l.rel), b = path.join(right, n.r.rel);
    try {
      if (opts.mode === 'rules') n.st = await compareByRules(a, b, n.l.size, n.r.size, opts.rules || {});
      else n.st = n.l.size === n.r.size && await filesEqual(a, b) ? 'same' : 'diff';
    } catch (e) { n.st = 'error'; n.error = e.code || e.message; }
    if (++done % 20 === 0 || done === jobs.length) progress({ phase: 'Đang so nội dung', done, total: jobs.length });
  });
  const sum = n => {
    if (!n.dir) return n.st;
    const kids = n.children.map(sum);
    for (const s of ['l', 'r']) if (n[s]) n[s].size = n.children.reduce((t, c) => t + (c[s]?.size || 0), 0);
    n.st = n.error || kids.includes('error') ? 'error' : !n.r ? 'left' : !n.l ? 'right'
      : kids.some(k => k !== 'same' && k !== 'minor') ? 'diff' : kids.includes('minor') ? 'minor' : 'same';
    return n.st;
  };
  root.nodes.forEach(sum);
  return { tree: root.nodes, skipped: sig.skipped };
}

/**
 * mode: updateRight | updateLeft | updateBoth | mirrorRight | mirrorLeft
 * -> { op: 'copy', from, rel, destRel, size, over } | { op: 'mkdir', side, rel } | { op: 'delete', side, rel, dir } | { op: 'skip', rel, why }
 * Unreadable folders are skipped: one must never look empty, or a mirror would delete the other side.
 */
export function syncPlan(tree, mode) {
  const out = [], mirror = mode.startsWith('mirror'), both = mode === 'updateBoth';
  const to = mode.endsWith('Right') ? 'r' : 'l', from = to === 'r' ? 'l' : 'r';
  const other = s => s === 'l' ? 'r' : 'l';
  const walk = (nodes, destL, destR) => {
    for (const n of nodes) {
      const rel = { l: n.l ? n.l.rel : join(destL, n.name), r: n.r ? n.r.rel : join(destR, n.name) };
      const only = !n.r ? 'l' : !n.l ? 'r' : '';
      if (n.dir) {
        if (n.error) { out.push({ op: 'skip', rel: n.rel, why: n.error }); continue; }
        if (only && !both && only === to && !mirror) continue;
        const before = out.length;
        walk(n.children, rel.l, rel.r);
        if (only && mirror && only === to) {
          if (!out.slice(before).some(a => a.op === 'skip')) out.push({ op: 'delete', side: to, rel: rel[to], dir: true });
        } else if (only && !n.children.length) out.push({ op: 'mkdir', side: other(only), rel: rel[other(only)] });
        continue;
      }
      const copy = s => out.push({ op: 'copy', from: s, rel: rel[s], destRel: rel[other(s)], size: n[s].size, over: !only });
      const skip = why => out.push({ op: 'skip', rel: n.rel, why });
      if (n.st === 'error') skip(n.error);
      else if (only) {
        if (both || only === from) copy(only);
        else if (mirror) out.push({ op: 'delete', side: only, rel: rel[only] });
      } else if (n.st !== 'same') {
        if (both ? n.newer : mirror || n.newer === from) copy(both ? n.newer : from);
        else skip(n.newer ? 'Bên đích mới hơn' : 'Nội dung khác nhưng cùng thời gian sửa');
      }
    }
  };
  walk(tree, '', '');
  return out;
}

/** items: { from, to } or { to, mkdir: true } */
export async function copyFiles(items, sig = {}, progress = () => {}) {
  const errors = [];
  let done = 0;
  for (const { from, to, mkdir } of items) {
    checkCancel(sig);
    try {
      if (mkdir) await fs.mkdir(to, { recursive: true });
      else {
        await fs.mkdir(path.dirname(to), { recursive: true });
        await fs.copyFile(from, to);
        const st = await fs.stat(from);
        await fs.utimes(to, st.atime, st.mtime).catch(() => {});
      }
    } catch (e) { errors.push(`${to}: ${e.code || e.message}`); }
    if (++done % 10 === 0 || done === items.length) progress({ phase: 'Đang chép', done, total: items.length });
  }
  return { done: done - errors.length, errors };
}

/** Removes directories only if they are really empty, deepest first. */
export async function removeEmptyDirs(dirs) {
  const kept = [];
  for (const d of [...dirs].sort((a, b) => b.length - a.length)) await fs.rmdir(d).catch(() => kept.push(d));
  return { kept };
}

// ---- three-way folder merge ---------------------------------------------------------------------

const sha = p => new Promise((res, rej) => {
  const h = createHash('sha1');
  createReadStream(p).on('data', d => h.update(d)).on('error', rej).on('end', () => res(h.digest('hex')));
});

async function flat(root, f, sig) {
  const out = new Map();
  const walk = async rel => {
    for (const e of await listing(path.join(root, rel), rel, f, sig)) {
      const r = join(rel, e.name);
      if (e.dir) await walk(r); else out.set(WIN ? r.toLowerCase() : r, r);
    }
  };
  await walk('');
  return out;
}

/** -> [{ rel, b, l, r, action, why }], action: same | left | right | merge | delete | conflict */
export async function planFolderMerge(base, left, right, opts = {}, sig = {}, progress = () => {}) {
  sig.skipped = 0;
  const f = { include: maskFn(opts.include), exclude: maskFn(opts.exclude) };
  const [B, L, R] = await Promise.all([base, left, right].map(d => flat(d, f, sig)));
  const keys = [...new Set([...B.keys(), ...L.keys(), ...R.keys()])];
  const out = [];
  await pool(keys, 6, async k => {
    checkCancel(sig);
    const b = B.get(k) || null, l = L.get(k) || null, r = R.get(k) || null;
    const [hb, hl, hr] = await Promise.all([[base, b], [left, l], [right, r]].map(([d, x]) => x ? sha(path.join(d, x)) : null));
    const oneSided = (side, h) => h === null ? ['delete', `Bên ${side} đã xoá`] : [side === 'trái' ? 'left' : 'right', b ? `Chỉ bên ${side} sửa` : `Bên ${side} thêm mới`];
    let action, why = '';
    if (hl === hr) [action, why] = hl === null ? ['delete', 'Cả hai bên đã xoá'] : ['same', ''];
    else if (hb === hl) [action, why] = oneSided('phải', hr);
    else if (hb === hr) [action, why] = oneSided('trái', hl);
    else if (hl === null || hr === null) [action, why] = ['conflict', 'Một bên xoá, một bên sửa'];
    else if (!b) [action, why] = ['conflict', 'Hai bên cùng thêm, nội dung khác nhau'];
    else if (await mergeFiles(path.join(base, b), path.join(left, l), path.join(right, r))) [action, why] = ['merge', 'Hai bên sửa chỗ khác nhau, gộp tự động được'];
    else [action, why] = ['conflict', 'Hai bên sửa cùng một chỗ, hoặc không phải văn bản'];
    out.push({ rel: l || r || b, b, l, r, action, why });
    if (out.length % 20 === 0) progress({ phase: 'Đang phân tích', done: out.length, total: keys.length });
  });
  return out.sort((x, y) => x.rel.localeCompare(y.rel));
}

/** Merged bytes, or null when there is a conflict or a file is not text. */
export async function mergeFiles(b, l, r) {
  const bufs = await Promise.all([b, l, r].map(p => fs.readFile(p)));
  if (bufs.some(isBinary)) return null;
  const d = bufs.map(x => decode(x)), [lb, ll, lr] = d.map(x => x.text.split('\n'));
  const chunks = merge3(lb, ll, lr);
  if (chunks.some(c => c.kind === 'conflict')) return null;
  return encode(chunks.flatMap(c => chunkLines(c, null, lb, ll, lr)).join('\n'), d[1].encoding, d[1].eol);
}

export async function runFolderMerge(base, left, right, output, plan, sig = {}, progress = () => {}) {
  const norm = p => path.resolve(p).toLowerCase();
  const inside = (a, b) => norm(a) === norm(b) || norm(a).startsWith(norm(b) + path.sep);
  if ([base, left, right].some(d => inside(output, d) || inside(d, output))) throw new Error('Thư mục kết quả phải tách biệt với ba thư mục nguồn.');
  const errors = [];
  let done = 0, written = 0;
  for (const p of plan) {
    checkCancel(sig);
    const to = path.join(output, p.rel);
    try {
      const src = p.action === 'right' ? p.r && path.join(right, p.r) : ['left', 'same'].includes(p.action) ? p.l && path.join(left, p.l) : null;
      if (src) { await fs.mkdir(path.dirname(to), { recursive: true }); await fs.copyFile(src, to); written++; }
      else if (p.action === 'merge') {
        const buf = await mergeFiles(path.join(base, p.b), path.join(left, p.l), path.join(right, p.r));
        if (!buf) throw new Error('File đã đổi, cần gộp tay');
        await fs.mkdir(path.dirname(to), { recursive: true });
        await fs.writeFile(to, buf);
        written++;
      }
    } catch (e) { errors.push(`${p.rel}: ${e.message}`); }
    if (++done % 10 === 0) progress({ phase: 'Đang ghi', done, total: plan.length });
  }
  return { written, errors };
}
