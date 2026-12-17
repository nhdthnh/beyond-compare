import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import JSZip from 'jszip';
import { diffLines, inlineDiff, merge3, chunkLines, unifiedPatch, matchSeq, SAME, MINOR, CHANGED, LEFT, RIGHT } from '../src/core/diff.js';
import { decode, encode, detectEncoding } from '../src/core/textio.js';
import { diffTables, parseDelimited, readTable } from '../src/core/table.js';
import { extractText, rtfText } from '../src/core/extract.js';
import { compareFolders, syncPlan, maskFn, planFolderMerge, runFolderMerge, copyFiles } from '../src/core/folder.js';
import { hexDiff } from '../src/core/hex.js';
const XLSX = createRequire(import.meta.url)('xlsx');

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'sdtest-'));
test.after(() => fs.rm(tmp, { recursive: true, force: true }));
const write = async (rel, data, mtime) => {
  const p = path.join(tmp, rel);
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, data);
  if (mtime) await fs.utimes(p, mtime, mtime);
  return p;
};
let seed = 7;
const rnd = n => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
const randLines = (n, k) => Array.from({ length: n }, () => 'w' + rnd(k));
const mutate = (a, k) => a.flatMap(s => { const x = rnd(10); return x === 0 ? [] : x === 1 ? [s, 'n' + rnd(k)] : x === 2 ? ['c' + rnd(k)] : [s]; });

test('diff rows cover both inputs in order and SAME rows are equal', () => {
  for (let t = 0; t < 400; t++) {
    const a = randLines(rnd(60), 1 + rnd(30)), b = t % 2 ? mutate(a, 9) : randLines(rnd(60), 1 + rnd(30));
    const { rows, hunks } = diffLines(a, b);
    assert.deepEqual(rows.filter(r => r[1] >= 0).map(r => r[1]), a.map((_, i) => i));
    assert.deepEqual(rows.filter(r => r[2] >= 0).map(r => r[2]), b.map((_, i) => i));
    for (const [ty, l, r] of rows) if (ty === SAME) assert.equal(a[l], b[r]);
    // applying every hunk turns a into b
    let out = [], p = 0;
    for (const h of hunks) { out.push(...a.slice(p, h.l0), ...b.slice(h.r0, h.r1)); p = h.l1; }
    assert.deepEqual([...out, ...a.slice(p)], b);
  }
});

test('matchSeq survives the edit-distance cap', () => {
  const a = Array.from({ length: 6000 }, () => rnd(5)), b = Array.from({ length: 6000 }, () => rnd(5));
  let last = -1, n = 0;
  matchSeq(a, b).forEach((j, i) => { if (j < 0) return; assert.ok(j > last); assert.equal(a[i], b[j]); last = j; n++; });
  assert.ok(n > 2500, 'matched ' + n);
});

test('large files diff quickly', () => {
  const a = Array.from({ length: 200000 }, (_, i) => 'line ' + i % 70000), b = a.slice();
  for (let i = 0; i < 2000; i++) b[rnd(b.length)] = 'edit ' + i;
  const t = performance.now();
  diffLines(a, b);
  assert.ok(performance.now() - t < 5000);
});

test('similar lines pair up inside a changed block', () => {
  const { rows } = diffLines(['const total = price * qty;'], ['// new', 'const total = price * quantity;']);
  assert.deepEqual(rows, [[RIGHT, -1, 0], [CHANGED, 0, 1]]);
});

test('unimportant rules', () => {
  const types = (a, b, o) => diffLines(a, b, o).rows.map(r => r[0]);
  assert.deepEqual(types(['a  b'], ['ab'], { ws: 'all' }), [MINOR]);
  assert.deepEqual(types(['Ab'], ['aB'], { case: true }), [MINOR]);
  assert.deepEqual(types(['a', ''], ['a'], { blank: true }), [SAME, MINOR]);
  assert.deepEqual(types(['a', ''], ['a'], {}), [SAME, LEFT]);
  assert.deepEqual(types(['x = "//a" // one'], ['x = "//a" // two'], { comments: true, ext: 'js', ws: 'edges' }), [MINOR]);
  assert.deepEqual(types(['x = "//a"'], ['x = "//b"'], { comments: true, ext: 'js' }), [CHANGED]);
  assert.deepEqual(types(['t=12:00 ok'], ['t=13:37 ok'], { regex: '\\d+:\\d+' }), [MINOR]);
});

test('inline diff marks only changed characters', () => {
  const cut = (s, rs) => rs.map(([f, t]) => s.slice(f, t));
  const a = 'let giá = 100;', b = 'let giá = 250;', d = inlineDiff(a, b);
  assert.deepEqual([cut(a, d.l), cut(b, d.r)], [['10'], ['25']]);
  const e = inlineDiff('x 😀 y', 'x 😁 y');
  assert.deepEqual([cut('x 😀 y', e.l), cut('x 😁 y', e.r)], [['😀'], ['😁']]);
});

test('merge3: one-sided edits merge, overlaps conflict', async () => {
  const run = (b, l, r) => merge3(b, l, r).flatMap(c => chunkLines(c, null, b, l, r));
  assert.deepEqual(run(['a', 'b', 'c', 'd'], ['A', 'b', 'c', 'd'], ['a', 'b', 'c', 'D']), ['A', 'b', 'c', 'D']);
  assert.ok(merge3(['a'], ['x'], ['y']).some(c => c.kind === 'conflict'));
  for (let t = 0; t < 200; t++) {
    const b = randLines(30, 20), l = mutate(b, 9), r = mutate(b, 9), ch = merge3(b, l, r);
    for (const k of ['b', 'l', 'r']) {
      let p = 0;
      for (const c of ch) { assert.equal(c[k][0], p); p = c[k][1]; }
      assert.equal(p, { b, l, r }[k].length);
    }
    assert.deepEqual(run(b, b, r), r);
    assert.deepEqual(run(b, l, b), l);
  }
});

test('unified patch applies with git', async () => {
  const dir = path.join(tmp, 'patch');
  await fs.mkdir(dir);
  for (let t = 0; t < 12; t++) {
    const a = randLines(40, 25), b = mutate(a, 9), x = a.join('\n') + (t % 2 ? '\n' : ''), y = b.join('\n') + (t % 3 ? '\n' : '');
    await fs.writeFile(path.join(dir, 'f.txt'), x);
    await fs.writeFile(path.join(dir, 'p.diff'), unifiedPatch(x, y, 'a/f.txt', 'b/f.txt'));
    execFileSync('git', ['-c', 'core.autocrlf=false', 'apply', '--whitespace=nowarn', 'p.diff'], { cwd: dir, env: { ...process.env, GIT_CEILING_DIRECTORIES: tmp } });
    assert.equal(await fs.readFile(path.join(dir, 'f.txt'), 'utf8'), y);
  }
  assert.equal(unifiedPatch('a\n', 'a\n', 'a', 'b'), '');
});

test('encodings round-trip and lossy saves are refused', () => {
  for (const enc of ['utf8', 'utf8bom', 'utf16le', 'utf16be']) {
    const buf = encode('Tiếng Việt\nhai', enc, '\r\n');
    assert.equal(detectEncoding(buf), enc);
    const d = decode(buf);
    assert.deepEqual([d.text, d.eol], ['Tiếng Việt\nhai', '\r\n']);
    assert.deepEqual(encode(d.text, d.encoding, d.eol), buf);
  }
  assert.throws(() => encode('Tiếng Việt', 'windows-1252', '\n'), /UTF-8/);
});

test('tables: keys, header names, tolerance', () => {
  const A = parseDelimited('id,ten,gia\n1,"A, b",10\n2,B,20\n3,C,30\n'), B = parseDelimited('id,gia,ten\n3,30.004,C\n1,10,"A, b"\n4,40,D\n');
  const d = diffTables(A, B, { keys: [0], header: true, tolerance: 0.01 });
  assert.deepEqual(d.cols, [[0, 0], [1, 2], [2, 1]]);
  assert.deepEqual(d.counts, { same: 3, changed: 0, left: 1, right: 1 });
  assert.equal(diffTables(A, B, { keys: [0], header: true }).counts.changed, 1);
  assert.deepEqual(diffTables([['a', '1']], [['a', '2']]).rows[0], [2, 0, 0, [1]]);
});

test('xlsx reading', async () => {
  const wb = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet([['Mã', 'SL'], ['x', 5]]);
  ws.C2 = { t: 'n', v: 10, f: 'B2*2' }; ws['!ref'] = 'A1:C2';
  XLSX.utils.book_append_sheet(wb, ws, 'Kho');
  const p = await write('t.xlsx', XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  assert.deepEqual((await readTable(p)).sheets, [{ name: 'Kho', rows: [['Mã', 'SL'], ['x', '5', '10']] }]);
  assert.equal((await readTable(p, { formulas: true })).sheets[0].rows[1][2], '=B2*2');
  assert.match(await extractText(p), /Sheet: Kho[^]*x\t5\t10/);
});

test('docx, rtf and pdf text', async () => {
  const z = new JSZip(), t = s => `<w:p><w:pPr><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr><w:r><w:t>${s}</w:t></w:r></w:p>`;
  z.file('word/document.xml', `<w:document xmlns:w="w"><w:body>${t('Điều 1 &amp; 2')}<w:tbl><w:tr><w:tc>${t('a')}${t('b')}</w:tc><w:tc><w:tbl><w:tr><w:tc>${t('trong')}</w:tc></w:tr></w:tbl>${t('c')}</w:tc></w:tr></w:tbl><w:p><w:del><w:r><w:delText>xoá</w:delText></w:r></w:del><w:r><w:t>hết</w:t></w:r></w:p></w:body></w:document>`);
  z.file('word/header1.xml', `<w:hdr xmlns:w="w">${t('Công ty')}</w:hdr>`);
  const p = await write('a.docx', await z.generateAsync({ type: 'nodebuffer' }));
  assert.equal(await extractText(p), 'Điều 1 & 2\n| a / b | | trong | / c |\nhết\n\n── Đầu trang ──\nCông ty\n');

  assert.equal(rtfText(Buffer.from("{\\rtf1\\ansi\\ansicpg1252{\\fonttbl{\\f0 Arial;}}{\\*\\x bo}Ti\\u7871?ng caf\\'e9\\par hai}", 'latin1')), 'Tiếng café\nhai');

  const body = 'BT /F1 12 Tf 50 100 Td (Hello PDF) Tj 0 -20 Td (Line two) Tj ET';
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${body.length}>>stream\n${body}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  const pdf = await write('a.pdf', '%PDF-1.4\n' + objs.map((o, i) => `${i + 1} 0 obj${o}endobj\n`).join('') + 'trailer<</Root 1 0 R/Size 6>>');
  assert.equal(await extractText(pdf), '── Trang 1 ──\nHello PDF\nLine two\n');
});

test('folder compare, filters and sync plans', async () => {
  const old = new Date(2020, 1, 1), now = new Date(2024, 1, 1);
  await write('L/same.txt', 'x', old); await write('R/same.txt', 'x', old);
  await write('L/ws.js', 'a b', old); await write('R/ws.js', 'a  b', now);
  await write('L/diff.js', 'new', now); await write('R/diff.js', 'old', old);
  await write('L/sub/only.txt', '1', old); await write('R/gone/extra.txt', '2', old);
  await write('L/node_modules/z.js', '1'); await fs.mkdir(path.join(tmp, 'L/empty'));
  const L = path.join(tmp, 'L'), R = path.join(tmp, 'R');
  const { tree } = await compareFolders(L, R, { mode: 'rules', exclude: 'node_modules', rules: { ws: 'all' } });
  const st = Object.fromEntries(tree.map(n => [n.name, n.st]));
  assert.deepEqual(st, { empty: 'left', gone: 'right', sub: 'left', 'diff.js': 'diff', 'same.txt': 'same', 'ws.js': 'minor' });
  assert.equal(tree.find(n => n.name === 'diff.js').newer, 'l');

  const ops = m => syncPlan(tree, m).map(o => [o.op, o.from || o.side || '', o.rel].join(' ')).sort();
  assert.deepEqual(ops('updateRight'), ['copy l diff.js', 'copy l sub/only.txt', 'mkdir r empty', 'skip  ws.js']);
  assert.deepEqual(ops('mirrorRight'), ['copy l diff.js', 'copy l sub/only.txt', 'copy l ws.js', 'delete r gone', 'delete r gone/extra.txt', 'mkdir r empty']);
  assert.deepEqual(ops('updateBoth'), ['copy l diff.js', 'copy l sub/only.txt', 'copy r gone/extra.txt', 'copy r ws.js', 'mkdir r empty']);
  assert.deepEqual(ops('updateLeft'), ['copy r gone/extra.txt', 'copy r ws.js', 'skip  diff.js']);

  const blocked = structuredClone(tree);
  blocked.find(n => n.name === 'gone').error = 'EPERM';
  assert.ok(!syncPlan(blocked, 'mirrorRight').some(o => o.op === 'delete'));

  await copyFiles([{ from: path.join(L, 'diff.js'), to: path.join(R, 'diff.js') }]);
  assert.equal((await fs.stat(path.join(R, 'diff.js'))).mtimeMs, now.getTime());
});

test('masks', () => {
  const m = maskFn('*.js; build/; docs/**/*.md');
  assert.ok(m('a.js', 'x/a.js') && m('build', 'build') && m('a.md', 'docs/x/a.md'));
  assert.ok(!m('a.jsx', 'a.jsx') && !m('a.md', 'a.md'));
  assert.equal(maskFn(''), null);
});

test('folder merge', async () => {
  const f = { 'one.txt': ['a\nb\nc\nd', 'A\nb\nc\nd', 'a\nb\nc\nD'], 'conf.txt': ['a', 'x', 'y'], 'left.txt': ['a', 'b', 'a'], 'del.txt': ['a', null, 'a'], 'add.txt': [null, null, 'n'] };
  for (const [n, v] of Object.entries(f)) for (let i = 0; i < 3; i++) if (v[i] !== null) await write(`m${i}/${n}`, v[i]);
  const d = [0, 1, 2].map(i => path.join(tmp, 'm' + i)), plan = await planFolderMerge(...d);
  assert.deepEqual(Object.fromEntries(plan.map(p => [p.rel, p.action])), { 'one.txt': 'merge', 'conf.txt': 'conflict', 'left.txt': 'left', 'del.txt': 'delete', 'add.txt': 'right' });
  const out = path.join(tmp, 'mout'), r = await runFolderMerge(...d, out, plan);
  assert.deepEqual([r.written, r.errors], [3, []]);
  assert.equal(await fs.readFile(path.join(out, 'one.txt'), 'utf8'), 'A\nb\nc\nD');
  await assert.rejects(runFolderMerge(...d, path.join(d[1], 'sub'), plan), /tách biệt/);
});

test('hex diff', async () => {
  const a = await write('a.bin', Buffer.from([1, 2, 3, 4, 5])), b = await write('b.bin', Buffer.from([1, 9, 9, 4, 5, 6, 7]));
  const d = await hexDiff(a, b);
  assert.deepEqual([d.ranges, d.bytes], [[[1, 3], [5, 7]], 4]);
});
