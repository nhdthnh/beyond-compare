import fs from 'node:fs/promises';
import iconv from 'iconv-lite';

export const ENCODINGS = ['utf8', 'utf8bom', 'utf16le', 'utf16be', 'windows-1252', 'windows-1258', 'shift_jis', 'gb18030', 'big5', 'euc-kr', 'windows-1251'];

export function detectEncoding(buf) {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return 'utf8bom';
  if (buf[0] === 0xff && buf[1] === 0xfe) return 'utf16le';
  if (buf[0] === 0xfe && buf[1] === 0xff) return 'utf16be';
  const n = Math.min(buf.length, 4096) & ~1;
  if (n >= 4) {
    let even = 0, odd = 0;
    for (let i = 0; i < n; i += 2) { if (!buf[i]) even++; if (!buf[i + 1]) odd++; }
    if (odd > n / 2 * 0.6 && even < n / 2 * 0.05) return 'utf16le-nobom';
    if (even > n / 2 * 0.6 && odd < n / 2 * 0.05) return 'utf16be-nobom';
  }
  try { new TextDecoder('utf-8', { fatal: true }).decode(buf); return 'utf8'; } catch { return 'windows-1252'; }
}

export function isBinary(buf) {
  if (detectEncoding(buf.subarray(0, 4096)).startsWith('utf16')) return false;
  return buf.subarray(0, 16384).includes(0);
}

const codec = enc => enc.replace('-nobom', '').replace('utf8bom', 'utf8').replace('utf16be', 'utf-16be');

export function decode(buf, enc) {
  enc = enc || detectEncoding(buf);
  let text = iconv.decode(buf, codec(enc), { stripBOM: true });
  const crlf = (text.match(/\r\n/g) || []).length;
  const cr = (text.match(/\r(?!\n)/g) || []).length;
  const lf = (text.match(/\n/g) || []).length - crlf;
  const eol = crlf >= lf && crlf >= cr && crlf ? '\r\n' : cr > lf ? '\r' : '\n';
  const mixed = [crlf, lf, cr].filter(Boolean).length > 1;
  text = text.replace(/\r\n?/g, '\n');
  return { text, encoding: enc, eol, mixedEol: mixed };
}

export function encode(text, enc, eol) {
  const out = eol === '\n' ? text : text.replace(/\n/g, eol);
  const addBOM = enc === 'utf8bom' || enc === 'utf16le' || enc === 'utf16be';
  const buf = iconv.encode(out, codec(enc), { addBOM });
  if (iconv.decode(buf, codec(enc), { stripBOM: true }) !== out) {
    throw new Error(`Bảng mã ${enc} không biểu diễn được một số ký tự trong văn bản. Hãy chọn UTF-8 rồi lưu lại.`);
  }
  return buf;
}

export async function saveText({ path, text, encoding = 'utf8', eol = '\n', mtime, force }) {
  const buf = encode(text, encoding, eol);
  if (!force && mtime) {
    const st = await fs.stat(path).catch(() => null);
    if (st && Math.abs(st.mtimeMs - mtime) > 1) return { changedOnDisk: true };
  }
  await fs.writeFile(path, buf);
  const st = await fs.stat(path);
  return { mtime: st.mtimeMs, size: st.size };
}
