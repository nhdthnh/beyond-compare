import fs from 'node:fs/promises';

export async function readRange(file, offset, length) {
  const h = await fs.open(file);
  try {
    const b = Buffer.alloc(Math.min(length, 1 << 20));
    const { bytesRead } = await h.read(b, 0, b.length, offset);
    return new Uint8Array(b.subarray(0, bytesRead));
  } finally { await h.close(); }
}

/** Byte-position comparison. -> { sizes, ranges: [start, end][], bytes, truncated } */
export async function hexDiff(a, b, sig = {}, progress = () => {}) {
  const x = await fs.open(a);
  let y;
  try {
    y = await fs.open(b);
    const sizes = [(await x.stat()).size, (await y.stat()).size], common = Math.min(...sizes), max = Math.max(...sizes);
    const n = 1 << 20, p = Buffer.alloc(n), q = Buffer.alloc(n), ranges = [];
    let bytes = max - common, start = -1, truncated = false;
    const close = e => {
      if (start < 0) return;
      if (ranges.length < 50000) ranges.push([start, e]); else truncated = true;
      start = -1;
    };
    for (let o = 0; o < common;) {
      if (sig.cancelled) throw Object.assign(new Error('Đã huỷ'), { cancelled: true });
      const want = Math.min(n, common - o);
      const k = Math.min((await x.read(p, 0, want, o)).bytesRead, (await y.read(q, 0, want, o)).bytesRead);
      if (!k) break;
      if (p.subarray(0, k).equals(q.subarray(0, k))) close(o);
      else for (let i = 0; i < k; i++) {
        if (p[i] !== q[i]) { bytes++; if (start < 0) start = o + i; } else close(o + i);
      }
      o += k;
      progress({ phase: 'Đang so byte', done: o, total: common });
    }
    if (max > common && start < 0) start = common;
    close(max);
    return { sizes, ranges, bytes, truncated };
  } finally { await x.close(); await y?.close(); }
}
