// Turns office documents, PDFs and other binaries into comparable text.
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import path from 'node:path';
import JSZip from 'jszip';
import { SaxesParser } from 'saxes';
const require = createRequire(import.meta.url);

export const extOf = p => path.extname(p).slice(1).toLowerCase();
export const SHEETS = new Set(['xlsx', 'xlsm', 'xlsb', 'xls', 'ods', 'xltx']);
export const DOCS = new Set(['docx', 'docm', 'dotx', 'doc', 'rtf', 'odt', 'odp', 'pptx', 'pptm', 'ppsx', 'ppt', 'pdf', 'mp3', 'exe', 'dll', 'msi', 'ocx', 'sys', ...SHEETS]);
const OOXML = new Set(['docx', 'docm', 'dotx', 'pptx', 'pptm', 'ppsx', 'xlsx', 'xlsm', 'xlsb', 'xltx']);

export function assertNotEncrypted(buf, ext) {
  // Password-protected OOXML is wrapped in an OLE container.
  if (OOXML.has(ext) && buf.length > 4 && buf.readUInt32BE(0) === 0xd0cf11e0) {
    throw new Error('File Office này được bảo vệ bằng mật khẩu nên không đọc được nội dung.');
  }
}

export async function extractText(file) {
  const ext = extOf(file);
  if (['exe', 'dll', 'msi', 'ocx', 'sys'].includes(ext)) return versionText(file);
  const buf = await fs.readFile(file);
  assertNotEncrypted(buf, ext);
  if (buf.subarray(0, 5).toString('latin1') === '{\\rtf') return rtfText(buf);
  switch (ext) {
    case 'docx': case 'docm': case 'dotx': return docxText(buf);
    case 'pptx': case 'pptm': case 'ppsx': return pptxText(buf);
    case 'odt': case 'odp': return odfText(buf);
    case 'doc': return docText(buf);
    case 'ppt': throw new Error('Chưa đọc được chữ trong .ppt đời cũ. Hãy dùng "So bố cục trang" (cần PowerPoint) hoặc lưu lại thành .pptx.');
    case 'pdf': return pdfText(buf);
    case 'mp3': return mp3Text(buf);
  }
  if (SHEETS.has(ext)) return sheetText(buf);
  throw new Error(`Không hỗ trợ trích văn bản từ .${ext}`);
}

function parseXml(xml, on) {
  const p = new SaxesParser();
  p.on('error', e => { throw new Error('XML trong tài liệu bị lỗi: ' + e.message); });
  if (on.open) p.on('opentag', t => on.open(t.name, t.attributes));
  if (on.close) p.on('closetag', t => on.close(t.name));
  if (on.text) p.on('text', on.text);
  p.write(xml).close();
}
const entry = async (zip, name) => { const f = zip.file(name); return f ? f.async('string') : null; };
const numbered = (zip, re) => Object.keys(zip.files).map(n => [n, re.exec(n)]).filter(x => x[1]).sort((a, b) => a[1][1] - b[1][1]).map(x => x[0]);

// ---- Word -------------------------------------------------------------------------------------

function wordXml(xml) {
  const out = [];
  const tables = []; // innermost last: { rows: finished rows, row: finished cells, cell: lines of the open cell }
  const paras = []; // text boxes nest paragraphs inside paragraphs
  let para = '', take = false;
  const top = () => tables[tables.length - 1];
  const line = s => { const t = top(); if (t) t.cell.push(s); else out.push(s); };
  parseXml(xml, {
    open(n, a) {
      if (n === 'w:t') take = true;
      else if (n === 'w:p') { paras.push(para); para = ''; }
      else if (n === 'w:tab' && !('w:val' in a)) para += '\t'; // with w:val it is a tab-stop definition
      else if (n === 'w:br' || n === 'w:cr') { line(para); para = ''; }
      else if (n === 'w:noBreakHyphen') para += '-';
      else if (n === 'pic:pic') para += '[hình]';
      else if (n === 'w:footnoteReference') para += `[^${a['w:id']}]`;
      else if (n === 'mc:Fallback') para += '\0'; // duplicate of mc:Choice, dropped on close
      else if (n === 'w:tbl') tables.push({ rows: [], row: [], cell: [] });
      else if (n === 'w:tr') top().row = [];
      else if (n === 'w:tc') top().cell = [];
    },
    close(n) {
      if (n === 'w:t') take = false;
      else if (n === 'w:p') { line(para.trimEnd()); para = paras.pop(); }
      else if (n === 'w:tc') top().row.push(top().cell.filter(Boolean).join(' / '));
      else if (n === 'w:tr') top().rows.push('| ' + top().row.join(' | ') + ' |');
      else if (n === 'w:tbl') { const { rows } = tables.pop(); rows.forEach(line); }
    },
    text(s) { if (take) para += s; },
  });
  return out.map(s => s.replace(/\0/g, ''));
}

async function docxText(buf) {
  const zip = await JSZip.loadAsync(buf);
  const doc = await entry(zip, 'word/document.xml');
  if (doc == null) throw new Error('Không phải file Word hợp lệ (thiếu word/document.xml).');
  // mc:Fallback repeats the content of mc:Choice for old readers.
  const read = xml => wordXml(xml.replace(/<mc:Fallback>[^]*?<\/mc:Fallback>/g, ''));
  const out = read(doc);
  const extra = [[/^word\/header(\d+)\.xml$/, 'Đầu trang'], [/^word\/footer(\d+)\.xml$/, 'Chân trang'], [/^word\/footnotes()\.xml$/, 'Chú thích cuối trang'], [/^word\/endnotes()\.xml$/, 'Chú thích cuối bài'], [/^word\/comments()\.xml$/, 'Nhận xét']];
  for (const [re, title] of extra) {
    const seen = new Set();
    for (const n of numbered(zip, re)) {
      const lines = read(await entry(zip, n)).filter(s => s.trim());
      const key = lines.join('\n');
      if (key && !seen.has(key)) { seen.add(key); out.push('', `── ${title} ──`, ...lines); }
    }
  }
  return out.join('\n') + '\n';
}

// ---- PowerPoint -------------------------------------------------------------------------------

function drawingText(xml) {
  const out = [];
  let para = '', take = false, row = null, cell = null;
  if (!xml) return out;
  parseXml(xml, {
    open(n) {
      if (n === 'a:t') take = true;
      else if (n === 'a:br') para += ' ';
      else if (n === 'a:tr') row = [];
      else if (n === 'a:tc') cell = [];
    },
    close(n) {
      if (n === 'a:t') take = false;
      else if (n === 'a:p') { if (para.trim()) (cell || out).push(para.trimEnd()); para = ''; }
      else if (n === 'a:tc') { row.push(cell.join(' / ')); cell = null; }
      else if (n === 'a:tr') { out.push('| ' + row.join(' | ') + ' |'); row = null; }
    },
    text(s) { if (take) para += s; },
  });
  return out;
}

async function rels(zip, name) {
  const xml = await entry(zip, name), map = {};
  if (xml) parseXml(xml, { open(n, a) { if (n === 'Relationship') map[a.Id] = { target: a.Target, type: a.Type }; } });
  return map;
}

async function pptxText(buf) {
  const zip = await JSZip.loadAsync(buf);
  const pres = await entry(zip, 'ppt/presentation.xml');
  if (pres == null) throw new Error('Không phải file PowerPoint hợp lệ.');
  const posix = path.posix;
  const resolve = (dir, t) => t.startsWith('/') ? t.slice(1) : posix.join(dir, t);
  const r = await rels(zip, 'ppt/_rels/presentation.xml.rels');
  const ids = [];
  parseXml(pres, { open(n, a) { if (n === 'p:sldId') ids.push(a['r:id']); } });
  const out = [];
  for (let i = 0; i < ids.length; i++) {
    const t = r[ids[i]]?.target;
    if (!t) continue;
    const name = resolve('ppt', t), dir = posix.dirname(name);
    out.push(`── Slide ${i + 1} ──`, ...drawingText(await entry(zip, name)));
    const sr = await rels(zip, posix.join(dir, '_rels', posix.basename(name) + '.rels'));
    const note = Object.values(sr).find(x => x.type.endsWith('/notesSlide'));
    const lines = note ? drawingText(await entry(zip, resolve(dir, note.target))) : [];
    if (lines.length) out.push('Ghi chú:', ...lines);
    out.push('');
  }
  return out.join('\n');
}

// ---- OpenDocument, legacy .doc, RTF -----------------------------------------------------------

async function odfText(buf) {
  const xml = await entry(await JSZip.loadAsync(buf), 'content.xml');
  if (xml == null) throw new Error('Không phải file OpenDocument hợp lệ.');
  const out = [];
  let para = '', depth = 0, slide = 0, row = null;
  parseXml(xml, {
    open(n, a) {
      if (n === 'text:p' || n === 'text:h') depth++;
      else if (n === 'text:tab') para += '\t';
      else if (n === 'text:s') para += ' '.repeat(+a['text:c'] || 1);
      else if (n === 'text:line-break') para += ' ';
      else if (n === 'draw:page') out.push(`── Slide ${++slide} ──`);
      else if (n === 'table:table-row') row = [];
    },
    close(n) {
      if (n === 'text:p' || n === 'text:h') { if (!--depth) { (row || out).push(para); para = ''; } }
      else if (n === 'table:table-row') { out.push('| ' + (row || []).join(' | ') + ' |'); row = null; }
    },
    text(s) { if (depth) para += s; },
  });
  return out.join('\n') + '\n';
}

async function docText(buf) {
  const WordExtractor = require('word-extractor');
  const d = await new WordExtractor().extract(buf);
  const parts = [d.getBody()];
  for (const [t, s] of [['Đầu trang', d.getHeaders({ includeFooters: false })], ['Chân trang', d.getFooters()], ['Chú thích', d.getFootnotes()], ['Nhận xét', d.getAnnotations()]]) {
    if (s && s.trim()) parts.push(`\n── ${t} ──\n${s}`);
  }
  return parts.join('\n').replace(/\r\n?/g, '\n');
}

const RTF_SKIP = /^(fonttbl|colortbl|stylesheet|info|pict|object|themedata|colorschememapping|latentstyles|datastore|generator|listtable|listoverridetable|rsidtbl|xmlnstbl|fldinst|header[lrf]?|footer[lrf]?)$/;
const RTF_CHARS = { emdash: '—', endash: '–', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•', par: '\n', line: '\n', row: '\n', tab: '\t', cell: ' | ' };

export function rtfText(buf) {
  const iconv = require('iconv-lite');
  const s = buf.toString('latin1');
  const cp = 'windows-' + (/\\ansicpg(\d+)/.exec(s)?.[1] || '1252');
  const enc = iconv.encodingExists(cp) ? cp : 'windows-1252';
  let out = '', bytes = [], uc = 1, drop = 0, skip = false;
  const stack = [];
  const flush = () => { if (bytes.length) { out += iconv.decode(Buffer.from(bytes), enc); bytes = []; } };
  const put = t => { if (!skip) { flush(); out += t; } };
  const byte = b => { if (drop) drop--; else if (!skip) bytes.push(b); };
  const re = /\\([a-z]+)(-?\d+)? ?|\\'([0-9a-fA-F]{2})|\\([^a-z])|([{}])|[\r\n]+|([^\\{}\r\n])/g;
  for (let m; (m = re.exec(s));) {
    if (m[5] === '{') stack.push([uc, skip]);
    else if (m[5] === '}') { if (stack.length) [uc, skip] = stack.pop(); }
    else if (m[1]) {
      const w = m[1], n = m[2] === undefined ? null : +m[2];
      if (RTF_SKIP.test(w)) skip = true;
      else if (w in RTF_CHARS) put(RTF_CHARS[w]);
      else if (w === 'uc') uc = n ?? 1;
      else if (w === 'u') { put(String.fromCharCode(n < 0 ? n + 65536 : n)); drop = uc; }
      else if (w === 'bin' && n > 0) re.lastIndex += n;
    } else if (m[3]) byte(parseInt(m[3], 16));
    else if (m[4]) { if (m[4] === '*') skip = true; else if (m[4] === '~') put(' '); else if ('\\{}'.includes(m[4])) put(m[4]); }
    else if (m[6]) byte(m[6].charCodeAt(0));
  }
  flush();
  return out;
}

// ---- PDF --------------------------------------------------------------------------------------

async function pdfText(buf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const dir = path.dirname(require.resolve('pdfjs-dist/package.json')).replace(/\\/g, '/');
  const task = pdfjs.getDocument({
    data: new Uint8Array(buf), verbosity: 0, isEvalSupported: false, useSystemFonts: true,
    cMapUrl: dir + '/cmaps/', cMapPacked: true, standardFontDataUrl: dir + '/standard_fonts/',
  });
  let doc;
  try { doc = await task.promise; } catch (e) {
    throw new Error(e.name === 'PasswordException' ? 'PDF này được bảo vệ bằng mật khẩu.' : 'Không đọc được PDF: ' + e.message);
  }
  const out = [];
  let any = false;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const { items } = await page.getTextContent();
    out.push(`── Trang ${p} ──`);
    let line = '', y = null, endX = 0;
    const end = () => { out.push(line.trimEnd()); line = ''; y = null; };
    for (const it of items) {
      if (it.str === undefined) continue;
      const x = it.transform[4], ty = it.transform[5], h = it.height || 10;
      if (y !== null && it.str && Math.abs(ty - y) > h * 0.5) end();
      if (it.str) {
        if (line && x - endX > h * 0.2 && !line.endsWith(' ') && !it.str.startsWith(' ')) line += ' ';
        line += it.str; y = ty; endX = x + it.width;
        if (it.str.trim()) any = true;
      }
      if (it.hasEOL) end();
    }
    if (line) end();
    out.push('');
    page.cleanup();
  }
  await task.destroy();
  if (!any) out.unshift('[PDF này không có lớp chữ, có thể là bản scan. Hãy dùng "So bố cục trang".]', '');
  return out.join('\n');
}

// ---- Spreadsheets -----------------------------------------------------------------------------

export function readWorkbook(buf) {
  const XLSX = require('xlsx');
  return { XLSX, wb: XLSX.read(buf, { type: 'buffer' }) };
}
/** Sheet -> rows of display strings. With formulas=true a formula cell shows "=...". */
export function sheetRows(XLSX, ws, formulas) {
  if (!ws || !ws['!ref']) return [];
  const rg = XLSX.utils.decode_range(ws['!ref']), rows = [];
  for (let r = 0; r <= rg.e.r; r++) {
    const row = [];
    for (let c = 0; c <= rg.e.c; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      row.push(!cell ? '' : formulas && cell.f ? '=' + cell.f : cell.w !== undefined ? cell.w : cell.v === undefined ? '' : String(cell.v));
    }
    while (row.length && row[row.length - 1] === '') row.pop();
    rows.push(row);
  }
  while (rows.length && !rows[rows.length - 1].length) rows.pop();
  return rows;
}
function sheetText(buf) {
  const { XLSX, wb } = readWorkbook(buf), out = [];
  for (const n of wb.SheetNames) {
    out.push(`── Sheet: ${n} ──`);
    for (const r of sheetRows(XLSX, wb.Sheets[n])) out.push(r.join('\t'));
    out.push('');
  }
  return out.join('\n');
}

// ---- MP3 tags, executable versions ------------------------------------------------------------

const ID3 = { TIT2: 'Tên bài', TPE1: 'Nghệ sĩ', TPE2: 'Nghệ sĩ album', TALB: 'Album', TRCK: 'Track', TPOS: 'Đĩa', TYER: 'Năm', TDRC: 'Năm', TCON: 'Thể loại', TCOM: 'Nhạc sĩ', TPUB: 'Nhà phát hành', TENC: 'Mã hoá bởi', TLEN: 'Độ dài (ms)', TBPM: 'BPM' };

export function mp3Text(b) {
  const iconv = require('iconv-lite'), out = [];
  let audio = 0;
  const syncsafe = o => (b[o] & 127) << 21 | (b[o + 1] & 127) << 14 | (b[o + 2] & 127) << 7 | b[o + 3] & 127;
  if (b.length > 10 && b.subarray(0, 3).toString('latin1') === 'ID3') {
    const ver = b[3], end = Math.min(b.length, 10 + syncsafe(6));
    audio = end;
    out.push(`Thẻ: ID3v2.${ver}`);
    for (let p = 10; ver >= 3 && p + 10 < end;) {
      const id = b.subarray(p, p + 4).toString('latin1');
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      const size = ver === 4 ? syncsafe(p + 4) : b.readUInt32BE(p + 4);
      const d = b.subarray(p + 10, Math.min(end, p + 10 + size));
      if (id[0] === 'T' && d.length) {
        const enc = ['latin1', 'utf16', 'utf-16be', 'utf8'][d[0]] || 'latin1';
        out.push(`${ID3[id] || id}: ${iconv.decode(d.subarray(1), enc).replace(/\0+$/, '').replace(/\0/g, ' / ')}`);
      } else if (id === 'APIC') out.push(`Ảnh bìa: ${d.length} byte`);
      p += 10 + size;
    }
  } else if (b.length > 128 && b.subarray(-128, -125).toString('latin1') === 'TAG') {
    const t = b.subarray(-128), f = (s, e) => t.subarray(s, e).toString('latin1').replace(/\0.*$/s, '').trim();
    out.push('Thẻ: ID3v1', `Tên bài: ${f(3, 33)}`, `Nghệ sĩ: ${f(33, 63)}`, `Album: ${f(63, 93)}`, `Năm: ${f(93, 97)}`);
  } else out.push('Không có thẻ ID3');
  const i = b.indexOf(0xff, audio);
  if (i >= 0 && i + 2 < b.length && (b[i + 1] & 0xfe) === 0xfa) {
    const kbps = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320][b[i + 2] >> 4], hz = [44100, 48000, 32000][(b[i + 2] >> 2) & 3];
    if (kbps && hz) out.push(`Bitrate khung đầu: ${kbps} kbps`, `Tần số: ${hz} Hz`);
  }
  out.push(`Dữ liệu âm thanh: ${b.length - audio} byte`);
  return out.join('\n') + '\n';
}

function runPowerShell(script, env, timeout = 30000) {
  const full = "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.Encoding]::UTF8;try{" + script + '}catch{[Console]::Error.Write($_.Exception.Message);exit 1}';
  return new Promise((res, rej) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(full, 'utf16le').toString('base64')],
    { env: { ...process.env, ...env }, timeout, windowsHide: true, maxBuffer: 1e7 },
    (e, out, err) => e ? rej(new Error(e.killed ? 'quá thời gian chờ' : err.trim() || e.message)) : res(out)));
}

async function versionText(file) {
  const out = await runPowerShell(`$i=Get-Item -LiteralPath $env:SD_FILE; $v=$i.VersionInfo
    foreach($k in 'FileVersion','ProductVersion','ProductName','CompanyName','FileDescription','InternalName','OriginalFilename','LegalCopyright','Language'){ $k + ': ' + $v.$k }
    'Length: ' + $i.Length; $s=Get-AuthenticodeSignature -LiteralPath $env:SD_FILE
    'Signature: ' + $s.Status; 'Signer: ' + $s.SignerCertificate.Subject`, { SD_FILE: file });
  return out.replace(/\r/g, '');
}

const WORD = ['docx', 'docm', 'dotx', 'doc', 'rtf', 'odt'], SLIDES = ['pptx', 'pptm', 'ppsx', 'ppt', 'odp'];

/** Uses installed Microsoft Office to render a document as PDF, for page-layout comparison. Macros stay disabled. */
export async function officeToPdf(src, dest) {
  const ext = extOf(src);
  let ps;
  if (WORD.includes(ext)) {
    ps = "$a=New-Object -ComObject Word.Application; try { $a.Visible=$false; $a.DisplayAlerts=0; $a.AutomationSecurity=3; $d=$a.Documents.Open($env:SD_SRC,$false,$true,$false,'?'); $d.ExportAsFixedFormat($env:SD_OUT,17); $d.Close([ref]0) } finally { $a.Quit([ref]0) }";
  } else if (SLIDES.includes(ext)) {
    // PowerPoint is single-instance: never quit it while the user has something open.
    ps = '$a=New-Object -ComObject PowerPoint.Application; try { $a.AutomationSecurity=3; $d=$a.Presentations.Open($env:SD_SRC,-1,0,0); $d.SaveAs($env:SD_OUT,32); $d.Close() } finally { if ($a.Presentations.Count -eq 0) { $a.Quit() } }';
  } else if (SHEETS.has(ext)) {
    ps = "$a=New-Object -ComObject Excel.Application; try { $a.Visible=$false; $a.DisplayAlerts=$false; $a.AutomationSecurity=3; $d=$a.Workbooks.Open($env:SD_SRC,0,$true,[Type]::Missing,'?'); $d.ExportAsFixedFormat(0,$env:SD_OUT); $d.Close($false) } finally { $a.Quit() }";
  } else throw new Error(`Không chuyển được .${ext} sang PDF.`);
  try { await runPowerShell(ps, { SD_SRC: src, SD_OUT: dest }, 120000); } catch (e) {
    if (/printer/i.test(e.message)) throw new Error('Excel cần ít nhất một máy in trong Windows để dàn trang. Hãy bật "Microsoft Print to PDF", hoặc dùng chế độ so bảng.');
    if (/80040154|REGDB_E_CLASSNOTREG/i.test(e.message)) throw new Error('Cần cài Microsoft Office trên máy này để so bố cục trang của file .' + ext + '.');
    throw new Error('Không chuyển được sang PDF bằng Microsoft Office: ' + e.message);
  }
  return dest;
}
