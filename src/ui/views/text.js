import { h, fill, btn, sep, check, select, icon, pathBox, core, fail, toast, modal, confirm, menu, pop, store, base, ext, num, esc, saveReport, reportPage, Overview, TYPE_VAR } from '../lib.js';
import { Editor, Decoration, Spacer, Fold, syncScroll } from '../editor.js';
import { diffLines, inlineDiff, unifiedPatch, SAME, MINOR, CHANGED } from '../../core/diff.js';

const ENC = [['utf8', 'UTF-8'], ['utf8bom', 'UTF-8 BOM'], ['utf16le', 'UTF-16 LE'], ['utf16be', 'UTF-16 BE'], ['windows-1252', 'Windows-1252 (Tây Âu)'], ['windows-1258', 'Windows-1258 (Việt)'], ['shift_jis', 'Shift JIS'], ['gb18030', 'GB18030'], ['big5', 'Big5'], ['euc-kr', 'EUC-KR'], ['windows-1251', 'Windows-1251']];
const EOL = [['\r\n', 'CRLF'], ['\n', 'LF'], ['\r', 'CR']];
const CLS = ['', 'ln-minor', 'ln-chg', 'ln-left', 'ln-right'];
export const defaultRules = () => ({ ws: 'none', case: false, blank: false, comments: false, regex: '', ...store.get('rules', {}) });

/** Form for the "what is unimportant" rules; shared with folder compare. */
export function rulesForm(rules, onchange) {
  const up = (k, v) => { rules[k] = v; onchange(); };
  const re = h('input', { value: rules.regex, placeholder: 'vd: \\d{2}:\\d{2}:\\d{2}', onchange: e => {
    try { new RegExp(e.target.value, 'gu'); e.target.setCustomValidity(''); up('regex', e.target.value); } catch { e.target.setCustomValidity('Regex không hợp lệ'); e.target.reportValidity(); }
  } });
  return h('div.form', h('b', 'Coi là không quan trọng'),
    h('label.field', 'Khoảng trắng', select([['none', 'Tính là khác'], ['trail', 'Bỏ qua ở cuối dòng'], ['edges', 'Bỏ qua ở đầu và cuối dòng'], ['all', 'Bỏ qua tất cả']], rules.ws, v => up('ws', v))),
    check('Chữ hoa / chữ thường', rules.case, v => up('case', v)), check('Dòng trống', rules.blank, v => up('blank', v)), check('Chú thích trong mã nguồn', rules.comments, v => up('comments', v)),
    h('label.field', 'Phần khớp regex', re));
}

export function textView(p, ctx) {
  const rules = defaultRules();
  const S = { l: side('l', p.left, p.leftText), r: side('r', p.right, p.rightText) };
  let model = { rows: [], hunks: [], counts: {} }, info = { l: [], r: [] }, hunkAt = { l: new Map(), r: new Map() }, filter = 'all', expanded = new Set(), cur = -1, timer, alive = true;
  const other = k => k === 'l' ? 'r' : 'l';

  function side(key, path, text) { return { key, path: path || '', encoding: 'utf8', eol: '\r\n', given: text, saved: null }; }

  // ---- layout
  const status = h('div.status'), panes = h('div.panes');
  const ov = new Overview(f => {
    const s = S.l.ed.view.scrollDOM;
    S.l.ed.view.scrollDOM.scrollTop = f * s.scrollHeight - s.clientHeight / 2;
  });
  for (const k of ['l', 'r']) {
    const s = S[k];
    s.box = pathBox(k === 'l' ? 'File bên trái' : 'File bên phải', s.path, 'file', v => guard(k, () => { s.path = v; s.given = undefined; return load(k); }));
    s.foot = h('div.foot');
    s.host = h('div.edhost');
    s.saveBtn = btn('save', '', () => save(k), { tip: 'Lưu bên này (Ctrl+S)' });
    s.pane = h('div.pane', h('div.panehead', s.box, s.saveBtn), s.host, s.foot);
    s.ed = new Editor({
      parent: s.host, readonly: true, label: k === 'l' ? 'Nội dung bên trái' : 'Nội dung bên phải',
      onchange: () => { if (s.loading) return; updateFoot(k); clearTimeout(timer); timer = setTimeout(recompute, 150); },
      onscroll: () => { sync(s.ed); viewport(); },
      marks: (i, text) => inline(k, i, text),
      buttons: i => {
        const n = hunkAt[k].get(i);
        return n === undefined || S[other(k)].readonly ? null : { key: 'h' + n, make: () => arrow(k, n) };
      },
      keys: [
        { key: 'Mod-s', run: () => { save(k); return true; } },
        { key: 'Alt-ArrowRight', run: () => { copyCurrent('l'); return true; } },
        { key: 'Alt-ArrowLeft', run: () => { copyCurrent('r'); return true; } },
      ],
    });
  }
  const sync = syncScroll(() => [S.l.ed, S.r.ed]);
  panes.append(S.l.pane, ov.el, S.r.pane);

  const filterSel = select([['all', 'Hiện tất cả'], ['context', 'Khác biệt + ngữ cảnh'], ['diff', 'Chỉ khác biệt']], filter, v => { filter = v; expanded.clear(); decorate(); }, 'Lọc dòng');
  const docBtns = h('span.group');
  const bar = h('div.toolbar',
    btn('prev', '', () => go(-1), { tip: 'Khác biệt trước (Shift+F8)' }), btn('next', 'Khác biệt kế', () => go(1), { title: 'F8' }), sep(),
    btn('right', 'Chép sang phải', () => copyCurrent('l'), { title: 'Alt+→' }), btn('left', 'Chép sang trái', () => copyCurrent('r'), { title: 'Alt+←' }), sep(),
    filterSel,
    btn('rules', 'Quy tắc', e => pop(e.currentTarget, rulesForm(rules, () => { store.set('rules', rules); recompute(); }))),
    btn('swap', '', swap, { tip: 'Đổi hai bên' }), btn('reload', '', () => reload(), { tip: 'Nạp lại từ đĩa (F5)' }),
    btn('report', 'Xuất', e => menu(e.currentTarget, [['Báo cáo HTML…', report], ['Bản vá (unified patch)…', patch], ['Chép bản vá vào clipboard', copyPatch]])),
    docBtns);
  const el = h('div.view', bar, panes, status);

  // ---- loading and saving
  async function load(k, enc) {
    const s = S[k];
    let d;
    if (s.given !== undefined) d = { text: s.given.replace(/\r\n?/g, '\n'), encoding: 'utf8', eol: '\r\n' };
    else if (!s.path) d = { text: '', encoding: 'utf8', eol: '\r\n' };
    else {
      try { d = await core('readText', s.path, enc); } catch (e) { fail(e); d = { text: '', encoding: 'utf8', eol: '\r\n', readonly: true, failed: e.message }; }
    }
    if (!alive) return;
    Object.assign(s, { encoding: d.encoding || 'utf8', eol: d.eol || '\r\n', mtime: d.mtime, readonly: !!d.readonly, converted: d.converted, mixedEol: d.mixedEol, binary: d.binary, failed: d.failed });
    s.box.set(s.path);
    s.loading = true;
    const ready = s.ed.load(d.text, s.converted ? '' : base(s.path), s.readonly);
    s.loading = false;
    s.saved = s.ed.view.state.doc; s.savedEnc = s.encoding; s.savedEol = s.eol;
    ready.catch(() => {});
    cur = -1; expanded.clear();
    title(); recompute();
  }
  const dirty = k => { const s = S[k]; return !!s.saved && !s.readonly && (!s.ed.view.state.doc.eq(s.saved) || s.encoding !== s.savedEnc || s.eol !== s.savedEol); };
  async function guard(k, fn) {
    if (dirty(k) && !await confirm('Bỏ thay đổi chưa lưu?', `Bên ${k === 'l' ? 'trái' : 'phải'} có chỉnh sửa chưa lưu.`, 'Bỏ thay đổi', true)) { S[k].box.set(S[k].path); return; }
    await fn();
  }
  async function reload() { for (const k of ['l', 'r']) if (S[k].path) await guard(k, () => load(k)); }

  async function save(k, force) {
    const s = S[k];
    if (s.readonly) return toast('Bên này chỉ đọc' + (s.converted ? ' vì là chữ trích từ tài liệu.' : '.'), true);
    try {
      let path = s.path;
      if (!path) { path = await window.native.saveAs('khong-ten.txt'); if (!path) return; force = true; }
      if (s.mixedEol && !await confirm('Thống nhất ký tự xuống dòng?', `${base(path)} đang trộn nhiều kiểu xuống dòng. Khi lưu, tất cả sẽ thành ${EOL.find(e => e[0] === s.eol)[1]}.`, 'Lưu')) return;
      const doc = s.ed.view.state.doc, { encoding, eol } = s;
      const r = await core('saveText', { path, text: doc.toString(), encoding, eol, mtime: s.mtime, force });
      if (r.changedOnDisk) {
        if (await confirm('File đã bị chương trình khác sửa', `${base(path)} trên đĩa mới hơn bản đang mở. Ghi đè sẽ làm mất thay đổi đó.`, 'Ghi đè', true)) return save(k, true);
        return;
      }
      Object.assign(s, { path, given: undefined, mtime: r.mtime, saved: doc, savedEnc: encoding, savedEol: eol, mixedEol: false });
      s.box.set(path); title(); updateFoot(k);
      toast('Đã lưu ' + base(path));
    } catch (e) { fail(e); }
  }
  async function swap() {
    if ((dirty('l') || dirty('r')) && !await confirm('Bỏ thay đổi chưa lưu?', 'Đổi bên sẽ nạp lại cả hai file.', 'Bỏ thay đổi', true)) return;
    for (const f of ['path', 'given']) [S.l[f], S.r[f]] = [S.r[f], S.l[f]];
    await Promise.all([load('l'), load('r')]);
  }

  // ---- diff and decorations
  const opts = () => ({ ...rules, ext: ext(S.l.path) || ext(S.r.path) });
  let inlineCache = new Map();
  function recompute() {
    if (!alive || !S.l.saved || !S.r.saved) return;
    clearTimeout(timer);
    model = diffLines(S.l.ed.lines, S.r.ed.lines, opts());
    inlineCache = new Map();
    info = { l: [], r: [] };
    model.rows.forEach(([t, l, r], n) => { if (l >= 0) info.l[l] = [t, r, n]; if (r >= 0) info.r[r] = [t, l, n]; });
    hunkAt = { l: new Map(), r: new Map() };
    model.hunks.forEach((x, n) => { if (x.l0 < x.l1) hunkAt.l.set(x.l0, n); if (x.r0 < x.r1) hunkAt.r.set(x.r0, n); });
    if (cur >= model.hunks.length) cur = model.hunks.length - 1;
    decorate();
    updateFoot('l'); updateFoot('r');
  }
  function inline(k, i, text) {
    const x = info[k][i];
    if (!x || x[1] < 0 || (x[0] !== CHANGED && x[0] !== MINOR)) return null;
    const od = S[other(k)].ed?.view.state.doc;
    if (!od || x[1] >= od.lines) return null;
    const ot = od.line(x[1] + 1).text, [a, b] = k === 'l' ? [text, ot] : [ot, text], key = a + '\0' + b;
    let d = inlineCache.get(key);
    if (!d) inlineCache.set(key, d = inlineDiff(a, b, x[0] === MINOR ? {} : opts()));
    return d[k].map(([f, t]) => [f, t, x[0] === MINOR ? 'in-minor' : 'in-chg']);
  }
  function arrow(k, n) {
    const b = h('button.arrow', { type: 'button', title: k === 'l' ? 'Chép đoạn này sang phải' : 'Chép đoạn này sang trái', tabIndex: -1, onmousedown: e => { e.preventDefault(); e.stopPropagation(); copyRows(k, model.hunks[n].start, model.hunks[n].end); } }, icon(k === 'l' ? 'right' : 'left'));
    return b;
  }

  /** Runs of identical rows to hide: [startRow, endRow) */
  function folds() {
    if (filter === 'all') return [];
    const pad = filter === 'context' ? 3 : 0, out = [], { rows, hunks } = model;
    let p = 0;
    for (const x of [...hunks, { start: rows.length, end: rows.length }]) {
      const a = p ? p + pad : 0, b = x.start === rows.length ? x.start : x.start - pad;
      if (b - a > 1 && !expanded.has(a)) out.push([a, b]);
      p = x.end;
    }
    return out;
  }
  function decorate() {
    const fs = folds();
    for (const k of ['l', 'r']) {
      const doc = S[k].ed.view.state.doc, ix = k === 'l' ? 1 : 2, out = [];
      const folded = new Uint8Array(model.rows.length);
      for (const [a, b] of fs) {
        folded.fill(1, a, b);
        out.push(Decoration.replace({ block: true, widget: new Fold(b - a, () => { expanded.add(a); decorate(); }) }).range(doc.line(model.rows[a][ix] + 1).from, doc.line(model.rows[b - 1][ix] + 1).to));
      }
      const curH = model.hunks[cur];
      let gap = 0, gapHunk = -1, hn = 0;
      const flush = line => {
        if (!gap) return;
        const n = gapHunk, hk = model.hunks[n], none = k === 'l' ? hk.l0 === hk.l1 : hk.r0 === hk.r1;
        const make = none && !S[other(k)].readonly ? () => arrow(k, n) : null;
        const w = new Spacer(gap, make ? 'h' + n : '', make);
        out.push(line < doc.lines ? Decoration.widget({ widget: w, block: true, side: -1 }).range(doc.line(line + 1).from) : Decoration.widget({ widget: w, block: true, side: 1 }).range(doc.length));
        gap = 0;
      };
      model.rows.forEach((r, n) => {
        while (hn < model.hunks.length && model.hunks[hn].end <= n) hn++;
        if (r[ix] < 0) { gap++; gapHunk = hn; return; }
        flush(r[ix]);
        if (r[0] === SAME || folded[n]) return;
        const c = CLS[r[0]] + (curH && n >= curH.start && n < curH.end ? ' ln-cur' : '');
        out.push(Decoration.line({ class: c }).range(doc.line(r[ix] + 1).from));
      });
      flush(doc.lines);
      S[k].ed.decorate(out);
    }
    const N = model.rows.length || 1;
    const segs = [];
    for (let i = 0; i < model.rows.length;) { const t = model.rows[i][0]; let j = i; while (j < N && model.rows[j][0] === t) j++; if (t) segs.push([i / N, j / N, TYPE_VAR[t]]); i = j; }
    ov.set(filter === 'all' ? segs : []);
    viewport(); summary();
  }
  function viewport() { const s = S.l.ed.view.scrollDOM, H = s.scrollHeight || 1; ov.view(s.scrollTop / H, (s.scrollTop + s.clientHeight) / H); }

  // ---- actions
  function go(d) {
    if (!model.hunks.length) return toast('Không có khác biệt.');
    const n = cur + d;
    if (n < 0 || n >= model.hunks.length) { toast(d > 0 ? 'Đã tới khác biệt cuối cùng.' : 'Đang ở khác biệt đầu tiên.'); if (cur >= 0) return; }
    cur = Math.max(0, Math.min(n, model.hunks.length - 1));
    const x = model.hunks[cur];
    decorate();
    const k = x.l0 < x.l1 ? 'l' : 'r';
    S[k].ed.showLine(k === 'l' ? x.l0 : x.r0);
  }
  /** Copies the selected lines if there is a selection on that side, otherwise the current difference. */
  function copyCurrent(from) {
    const st = S[from].ed.view.state, sel = st.selection.main;
    if (!sel.empty) {
      const a = info[from][st.doc.lineAt(sel.from).number - 1][2], end = st.doc.lineAt(sel.to);
      const last = sel.to === end.from ? end.number - 2 : end.number - 1; // selection ending at column 0 excludes that line
      return copyRows(from, a, info[from][last][2] + 1);
    }
    let x = model.hunks[cur];
    if (!x) { const f = S.l.ed.view.hasFocus ? 'l' : 'r', s = S[f].ed.view.state, n = info[f][s.doc.lineAt(s.selection.main.head).number - 1]?.[2]; x = model.hunks.find(q => n >= q.start && n < q.end); }
    if (!x) return toast('Chọn một khác biệt trước (F8).');
    copyRows(from, x.start, x.end);
  }
  function copyRows(from, a, b) {
    const to = other(from), si = from === 'l' ? 1 : 2, di = 3 - si;
    if (S[to].readonly) return toast('Bên đích chỉ đọc.', true);
    recomputeIfPending();
    const rows = model.rows.slice(a, b), src = S[from].ed.lines;
    const lines = rows.filter(r => r[si] >= 0).map(r => src[r[si]]), dst = rows.filter(r => r[di] >= 0).map(r => r[di]);
    let at = S[to].ed.view.state.doc.lines;
    if (dst.length) at = dst[0]; else for (let n = b; n < model.rows.length; n++) if (model.rows[n][di] >= 0) { at = model.rows[n][di]; break; }
    cur = -1;
    S[to].ed.replaceLines(at, dst.length ? dst[dst.length - 1] + 1 : at, lines);
    const keep = model.hunks.findIndex(x => x.start >= a);
    recompute();
    if (model.hunks.length) { cur = Math.min(Math.max(0, keep), model.hunks.length - 1); decorate(); }
  }
  function recomputeIfPending() { if (S.l.ed.view.state.doc.lines !== info.l.length || S.r.ed.view.state.doc.lines !== info.r.length) recompute(); }

  // ---- footer, title, reports
  function updateFoot(k) {
    const s = S[k];
    s.saveBtn.classList.toggle('hot', dirty(k)); s.saveBtn.disabled = s.readonly;
    ctx.dirtyChanged();
    if (s.converted) return fill(s.foot, h('span.tag', 'Chữ trích từ .' + ext(s.path) + ', chỉ đọc'), h('span', num(s.ed.view.state.doc.lines) + ' dòng'));
    if (s.failed) return fill(s.foot, h('span.tag.bad', s.failed));
    const enc = s.encoding.replace('-nobom', ''), list = ENC.some(e => e[0] === enc) ? ENC : [[enc, enc], ...ENC];
    fill(s.foot, 
      h('button.link', { type: 'button', title: 'Đọc lại hoặc lưu bằng bảng mã khác', onclick: e => menu(e.currentTarget, [...list.map(([v, t]) => ['Đọc lại bằng ' + t, s.path && !s.given ? () => guard(k, () => load(k, v)) : null]), null, ...list.slice(0, 4).map(([v, t]) => ['Lưu bằng ' + t, () => { s.encoding = v; updateFoot(k); }])]) }, list.find(e => e[0] === enc)[1]),
      select(EOL, s.eol, v => { s.eol = v; updateFoot(k); }, 'Ký tự xuống dòng'),
      s.mixedEol && h('span.tag', 'Trộn kiểu xuống dòng'), s.binary && h('span.tag', 'Có byte nhị phân'),
      h('span', num(s.ed.view.state.doc.lines) + ' dòng'), dirty(k) && h('span.tag.hot', 'Chưa lưu'));
  }
  function summary() {
    const c = model.counts, n = model.hunks.filter(x => !x.minor).length, m = model.hunks.length - n;
    fill(status, 
      h('b', n ? `${num(n)} đoạn khác biệt` : m ? 'Chỉ khác ở phần không quan trọng' : 'Hai bên giống nhau'),
      h('span.key.k2', `${num(c.changed || 0)} dòng sửa`), h('span.key.k3', `${num(c.left || 0)} chỉ bên trái`), h('span.key.k4', `${num(c.right || 0)} chỉ bên phải`), h('span.key.k1', `${num(c.minor || 0)} không quan trọng`),
      cur >= 0 && h('span', `Đang ở ${cur + 1}/${model.hunks.length}`));
  }
  function title() {
    const a = base(S.l.path) || (S.l.given !== undefined ? 'Clipboard' : 'Trái'), b = base(S.r.path) || (S.r.given !== undefined ? 'Clipboard' : 'Phải');
    ctx.setTitle(a === b ? a : `${a} ↔ ${b}`);
    ctx.remember({ type: 'text', left: S.l.path, right: S.r.path });
    const e = [ext(S.l.path), ext(S.r.path)], both = S.l.path && S.r.path, has = (...x) => both && e.every(y => x.includes(y)), to = t => () => ctx.open(t, { left: S.l.path, right: S.r.path });
    docBtns.replaceChildren(...[
      has('pdf', 'docx', 'doc', 'docm', 'rtf', 'odt', 'pptx', 'ppt', 'pptm', 'odp', 'xlsx', 'xls', 'xlsm') && btn('pages', 'So bố cục trang', to('pages')),
      has('xlsx', 'xls', 'xlsm', 'xlsb', 'ods', 'csv', 'tsv') && btn('', 'So dạng bảng', to('table')),
      both && btn('', 'Hex', to('hex'), { title: 'So từng byte' })].filter(Boolean));
  }
  const names = () => [S.l.path || 'trai.txt', S.r.path || 'phai.txt'];
  async function report() {
    const A = S.l.ed.lines, B = S.r.ed.lines, hl = (s, rs) => { let o = '', p = 0; for (const [f, t] of rs) { o += esc(s.slice(p, f)) + '<b>' + esc(s.slice(f, t)) + '</b>'; p = t; } return o + esc(s.slice(p)); };
    const hide = new Set(folds().flatMap(([a, b]) => Array.from({ length: b - a }, (_, i) => a + i)));
    const rows = model.rows.map(([t, l, r], n) => {
      if (hide.has(n)) return hide.has(n - 1) ? '' : '<tr><td colspan="4" class="n">⋯</td></tr>';
      const d = t === CHANGED ? inlineDiff(A[l], B[r], opts()) : { l: [], r: [] };
      return `<tr class="t${t}"><td class="n">${l < 0 ? '' : l + 1}</td><td>${l < 0 ? '' : hl(A[l], d.l)}</td><td class="n">${r < 0 ? '' : r + 1}</td><td>${r < 0 ? '' : hl(B[r], d.r)}</td></tr>`;
    });
    const [a, b] = names();
    await saveReport('so-sanh.html', reportPage('So sánh văn bản', `<table class="code"><tr><th colspan="2">${esc(a)}</th><th colspan="2">${esc(b)}</th></tr>${rows.join('\n')}</table>`)).catch(fail);
  }
  const patchText = () => unifiedPatch(S.l.ed.text, S.r.ed.text, 'a/' + base(names()[0]), 'b/' + base(names()[1]));
  const patch = () => { const t = patchText(); return t ? saveReport('thay-doi.patch', t, 'patch').catch(fail) : toast('Hai bên giống nhau.'); };
  const copyPatch = async () => { await window.native.clipboard(patchText()); toast('Đã chép bản vá.'); };

  Promise.all([load('l'), load('r')]).then(() => { if (alive && model.hunks.length) go(1); });
  return {
    el, dirty: () => dirty('l') || dirty('r'),
    key(e) {
      if (e.key === 'F8') { go(e.shiftKey ? -1 : 1); return true; }
      if (e.key === 'F5') { reload(); return true; }
      if (e.ctrlKey && e.key === 's') { save(dirty('l') && !dirty('r') ? 'l' : 'r'); return true; }
    },
    async saveAll() { for (const k of ['l', 'r']) if (dirty(k)) await save(k); return !dirty('l') && !dirty('r'); },
    shown() { S.l.ed.view.requestMeasure(); S.r.ed.view.requestMeasure(); ov.paint(); },
    destroy() { alive = false; clearTimeout(timer); S.l.ed.destroy(); S.r.ed.destroy(); ov.destroy(); },
  };
}
