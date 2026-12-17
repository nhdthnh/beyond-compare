import { build } from 'esbuild';
import fs from 'node:fs/promises';
import zlib from 'node:zlib';

await fs.rm('dist', { recursive: true, force: true });
await build({ entryPoints: ['src/ui/app.js'], outdir: 'dist', bundle: true, format: 'esm', splitting: true, chunkNames: 'chunks/[hash]', target: 'chrome140', minify: true, logLevel: 'warning' });
for (const f of ['index.html', 'styles.css']) await fs.copyFile('src/ui/' + f, 'dist/' + f);
const pdf = 'node_modules/pdfjs-dist/';
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) await fs.cp(pdf + d, 'dist/pdfjs/' + d, { recursive: true });
for (const f of await fs.readdir(pdf + 'build')) if (f.endsWith('.min.mjs') && !f.includes('sandbox')) await fs.copyFile(pdf + 'build/' + f, 'dist/pdfjs/' + f);
await fs.writeFile('dist/icon.png', iconPng(256));

/** App icon: two overlapping lenses, violet and teal, with the shared part in amber. */
function iconPng(n) {
  const px = Buffer.alloc((n * 4 + 1) * n), S = 4;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let s = 0; s < S * S; s++) {
      const u = (x + (s % S + .5) / S) / n, v = (y + (Math.floor(s / S) + .5) / S) / n;
      const L = Math.hypot(u - .36, v - .5) < .33, R = Math.hypot(u - .64, v - .5) < .33;
      const c = L && R ? [242, 184, 60] : L ? [122, 84, 190] : R ? [30, 140, 116] : null;
      if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
    }
    const o = y * (n * 4 + 1) + 1 + x * 4;
    if (a) { px[o] = r / a; px[o + 1] = g / a; px[o + 2] = b / a; px[o + 3] = 255 * a / (S * S); }
  }
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(8 + b.length); o.writeUInt32BE(d.length); b.copy(o, 4); o.writeUInt32BE(zlib.crc32(b), 4 + b.length); return o; };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(n, 0); head.writeUInt32BE(n, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(px)), chunk('IEND', Buffer.alloc(0))]);
}
