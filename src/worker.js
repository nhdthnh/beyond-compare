// All file reading and comparing happens here so the window never freezes.
import { parentPort } from 'node:worker_threads';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { decode, isBinary, saveText } from './core/textio.js';
import { extractText, extOf, DOCS, officeToPdf } from './core/extract.js';
import { readTable, diffTables } from './core/table.js';
import * as folder from './core/folder.js';
import { readRange, hexDiff } from './core/hex.js';

let tempRoot;
const tempDir = async () => {
  tempRoot ||= await fs.mkdtemp(path.join(os.tmpdir(), 'soidiff-'));
  return fs.mkdtemp(path.join(tempRoot, 'x'));
};

const api = {
  async stat(p) {
    const st = await fs.stat(p).catch(() => null);
    return st && { dir: st.isDirectory(), size: st.size, mtime: st.mtimeMs, ext: extOf(p) };
  },
  async readText(p, enc) {
    const st = await fs.stat(p);
    const meta = { path: p, ext: extOf(p), size: st.size, mtime: st.mtimeMs };
    if (DOCS.has(meta.ext)) return { ...meta, text: (await extractText(p)).replace(/\r\n?/g, '\n'), readonly: true, converted: true };
    if (st.size > 200e6) throw new Error('File lớn hơn 200 MB. Hãy dùng chế độ so nhị phân (Hex).');
    const buf = await fs.readFile(p);
    return { ...meta, ...decode(buf, enc), binary: isBinary(buf) };
  },
  saveText,
  async writeFile(p, text) { await fs.writeFile(p, text); },
  async readBytes(p) { return new Uint8Array(await fs.readFile(p)); },
  readRange, readTable, diffTables,
  hexDiff: (a, b, ctx) => hexDiff(a, b, ctx.sig, ctx.progress),
  compareFolders: (a, b, o, ctx) => folder.compareFolders(a, b, o, ctx.sig, ctx.progress),
  syncPlan: folder.syncPlan,
  copyFiles: (items, ctx) => folder.copyFiles(items, ctx.sig, ctx.progress),
  removeEmptyDirs: folder.removeEmptyDirs,
  async rename(from, to) {
    const same = from.toLowerCase() === to.toLowerCase();
    if (!same && await fs.stat(to).catch(() => null)) throw new Error('Đã có mục trùng tên.');
    await fs.rename(from, to);
  },
  async touch(p, mtime) { const d = new Date(mtime); await fs.utimes(p, d, d); },
  planFolderMerge: (b, l, r, o, ctx) => folder.planFolderMerge(b, l, r, o, ctx.sig, ctx.progress),
  runFolderMerge: (b, l, r, out, plan, ctx) => folder.runFolderMerge(b, l, r, out, plan, ctx.sig, ctx.progress),
  async toPdf(p) {
    if (extOf(p) === 'pdf') return p;
    return officeToPdf(p, path.join(await tempDir(), 'doc.pdf'));
  },
  /** Unpacks a zip-like archive to a temp folder so it can be compared like a folder (read-only). */
  async openArchive(p) {
    if ((await fs.stat(p)).size > 1e9) throw new Error('File nén lớn hơn 1 GB.');
    const zip = await JSZip.loadAsync(await fs.readFile(p)), dir = await tempDir();
    for (const f of Object.values(zip.files)) {
      const to = path.resolve(dir, f.name);
      if (!to.startsWith(dir + path.sep)) continue;
      if (f.dir) { await fs.mkdir(to, { recursive: true }); continue; }
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.writeFile(to, await f.async('nodebuffer'));
      await fs.utimes(to, f.date, f.date).catch(() => {});
    }
    return dir;
  },
  async cleanup() { if (tempRoot) await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {}); tempRoot = null; },
};
// These take a trailing { sig, progress } context.
const WITH_CTX = new Set(['hexDiff', 'compareFolders', 'copyFiles', 'planFolderMerge', 'runFolderMerge']);

const running = new Map();
parentPort.on('message', async ({ id, method, args, token, cancel }) => {
  if (cancel) { const s = running.get(cancel); if (s) s.cancelled = true; return; }
  const sig = { cancelled: false };
  if (token) running.set(token, sig);
  let last = 0;
  const progress = p => {
    const now = Date.now();
    if (token && now - last > 80) { last = now; parentPort.postMessage({ progress: { token, ...p } }); }
  };
  try {
    if (!Object.hasOwn(api, method)) throw new Error('Unknown method ' + method);
    const result = await api[method](...args, ...(WITH_CTX.has(method) ? [{ sig, progress }] : []));
    parentPort.postMessage({ id, ok: true, result });
  } catch (e) {
    const why = { ENOENT: 'Không tìm thấy file', EACCES: 'Không có quyền truy cập', EPERM: 'Không có quyền truy cập', EBUSY: 'File đang được chương trình khác dùng' }[e.code];
    parentPort.postMessage({ id, ok: false, error: why ? `${why}: ${e.path || ''}` : e.message, cancelled: !!e.cancelled });
  } finally { if (token) running.delete(token); }
});
