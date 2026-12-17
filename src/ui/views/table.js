import { h, fill, btn, sep, check, select, pathBox, core, fail, toast, pop, base, num, esc, saveReport, reportPage, VList, Overview, TYPE_VAR } from '../lib.js';

const colName = c => { let s = ''; for (c++; c; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + (c - 1) % 26) + s; return s; };

export function tableView(p, ctx) {
  const path = { l: p.left || '', r: p.right || '' }, data = { l: null, r: null }, sheet = { l: 0, r: 0 };
  const o = { keys: [], header: false, trim: true, case: false, tolerance: '', formulas: false };
  let res = { cols: [], rows: [], counts: {} }, rows = [], show = 'all', cur = -1, widths = [], alive = true, seq = 0;
  const T = k => data[k]?.sheets[sheet[k]]?.rows || [];

  const half = (r, k) => {
    const ix = k === 'l' ? 1 : 2, n = r[ix];
    return h('div.thalf', h('div.tin', h('span.tn', n < 0 ? '' : n + 1), res.cols.map((c, i) => {
      const col = c[ix - 1], v = n < 0 || col < 0 ? '' : T(k)[n][col] || '';
      return h('span.tc' + (r[3].includes(i) ? '.ch' : '') + (col < 0 ? '.no' : ''), { style: { width: widths[i] + 'px' }, title: v }, v);
    })));
  };
  const list = new VList({ rowH: 24, label: 'Bảng dữ liệu', render: i => h(`div.trow.t${rows[i][0]}${i === cur ? '.sel' : ''}`, { onmousedown: () => pick(i) }, half(rows[i], 'l'), half(rows[i], 'r')) });
  const head = h('div.trow.thead'), hbar = h('div.hbar', { onscroll: () => grid.style.setProperty('--sx', -hbar.scrollLeft + 'px') }, h('div')), detail = h('div.tdetail'), status = h('div.status');
  const grid = h('div.tgrid', head, h('div.listhost', list.el), hbar);
  list.el.addEventListener('wheel', e => { if (e.deltaX || e.shiftKey) hbar.scrollLeft += e.deltaX || e.deltaY; });
  const ov = new Overview(f => list.center(f * rows.length));
  list.ondraw = () => ov.view(list.top / (rows.length || 1), Math.min(1, (list.top + list.page) / (rows.length || 1)));
  const box = k => pathBox(k === 'l' ? 'Excel / CSV bên trái' : 'Excel / CSV bên phải', path[k], 'file', v => { path[k] = v; load(); });
  const boxes = { l: box('l'), r: box('r') }, sheets = h('span.group');
  const el = h('div.view', h('div.toolbar', btn('prev', '', () => go(-1), { tip: 'Dòng khác trước (Shift+F8)' }), btn('next', 'Dòng khác kế', () => go(1), { title: 'F8' }), sep(),
    select([['all', 'Hiện tất cả'], ['diff', 'Chỉ khác biệt'], ['same', 'Chỉ giống nhau']], show, v => { show = v; filter(); }, 'Lọc dòng'), sheets,
    btn('rules', 'Cột khoá và quy tắc', e => pop(e.currentTarget, form())), btn('swap', '', () => { [path.l, path.r] = [path.r, path.l]; [sheet.l, sheet.r] = [sheet.r, sheet.l]; o.keys = []; boxes.l.set(path.l); boxes.r.set(path.r); load(true); }, { tip: 'Đổi hai bên' }), btn('reload', '', () => load(true), { tip: 'Nạp lại (F5)' }),
    btn('report', 'Báo cáo', report), btn('', 'So dạng văn bản', () => ctx.open('text', { left: path.l, right: path.r }))),
    h('div.pathrow', boxes.l, boxes.r), h('div.tbody', grid, ov.el), detail, status);

  function form() {
    const A = T('l'), w = A.reduce((m, r) => Math.max(m, r.length), 0), up = (k, v) => { o[k] = v; compute(); };
    return h('div.form', h('b', 'Cột khoá để ghép dòng'), h('div.keys', Array.from({ length: Math.min(w, 60) }, (_, c) => check(`${colName(c)}${A[0]?.[c] ? ': ' + A[0][c].slice(0, 24) : ''}`, o.keys.includes(c), v => up('keys', v ? [...o.keys, c] : o.keys.filter(x => x !== c))))),
      h('small', 'Không chọn cột nào: ghép theo thứ tự dòng.'), check('Dòng đầu là tiêu đề, ghép cột theo tên', o.header, v => up('header', v)), check('Bỏ khoảng trắng thừa', o.trim, v => up('trim', v)), check('Không phân biệt hoa thường', o.case, v => up('case', v)),
      check('So công thức thay vì kết quả', o.formulas, v => { o.formulas = v; load(true); }), h('label.field', 'Sai số cho phép với số', h('input', { type: 'number', min: 0, step: 'any', value: o.tolerance, placeholder: '0', onchange: e => up('tolerance', e.target.value) })));
  }
  async function load(keep) {
    ctx.setTitle(base(path.l) === base(path.r) ? base(path.l) || 'Bảng' : `${base(path.l)} ↔ ${base(path.r)}`);
    if (!path.l || !path.r) return fill(status, h('span', 'Chọn hai file bảng tính.'));
    const my = ++seq;
    try {
      const [a, b] = await Promise.all([core('readTable', path.l, { formulas: o.formulas }), core('readTable', path.r, { formulas: o.formulas })]);
      if (!alive || my !== seq) return;
      data.l = a; data.r = b;
      if (!keep) { o.keys = []; sheet.l = 0; sheet.r = Math.max(0, b.sheets.findIndex(s => s.name === a.sheets[0].name)); }
      for (const k of ['l', 'r']) if (!data[k].sheets[sheet[k]]) sheet[k] = 0;
      drawSheets();
      ctx.remember({ type: 'table', left: path.l, right: path.r });
      await compute();
    } catch (e) { fail(e); }
  }
  function drawSheets() {
    sheets.replaceChildren(...(data.l.sheets.length + data.r.sheets.length > 2 ? ['l', 'r'].map(k => select(data[k].sheets.map((s, i) => [String(i), s.name]), String(sheet[k]), v => {
      sheet[k] = +v; o.keys = [];
      if (k === 'l') { const j = data.r.sheets.findIndex(s => s.name === data.l.sheets[sheet.l].name); if (j >= 0) sheet.r = j; drawSheets(); }
      compute();
    }, k === 'l' ? 'Sheet bên trái' : 'Sheet bên phải')) : []));
  }
  async function compute() {
    try {
      res = await core('diffTables', T('l'), T('r'), { ...o });
      if (!alive) return;
      widths = res.cols.map(([l, r]) => { let m = 4; for (const [k, c] of [['l', l], ['r', r]]) if (c >= 0) for (const row of T(k).slice(0, 300)) m = Math.max(m, (row[c] || '').length); return Math.min(320, m * 8 + 24); });
      const hh = ix => h('div.thalf', h('div.tin', h('span.tn'), res.cols.map((c, i) => h('span.tc' + (ix === 0 && o.keys.includes(c[0]) ? '.keycol' : ''), { style: { width: widths[i] + 'px' } }, c[ix] < 0 ? '' : colName(c[ix])))));
      head.replaceChildren(hh(0), hh(1));
      filter();
      // A half is as wide as the grid's half; the bar scrolls the overflow.
      const full = widths.reduce((a, b) => a + b, 60), hw = head.firstChild.clientWidth;
      hbar.firstChild.style.width = hbar.clientWidth + Math.max(0, full - hw) + 'px'; hbar.hidden = full <= hw;
    } catch (e) { fail(e); }
  }
  function filter() {
    rows = res.rows.filter(r => show === 'all' || (show === 'same') === (r[0] === 0)); cur = -1; detail.replaceChildren();
    list.setCount(rows.length);
    const N = rows.length || 1, segs = [];
    for (let i = 0; i < rows.length;) { const t = rows[i][0]; let j = i; while (j < N && rows[j][0] === t) j++; if (t) segs.push([i / N, j / N, TYPE_VAR[t]]); i = j; }
    ov.set(segs);
    const c = res.counts, d = (c.changed || 0) + (c.left || 0) + (c.right || 0);
    fill(status, h('b', d ? `${num(d)} dòng khác biệt` : 'Hai bảng giống nhau'), h('span.key.k2', `${num(c.changed || 0)} dòng sửa`), h('span.key.k3', `${num(c.left || 0)} chỉ bên trái`), h('span.key.k4', `${num(c.right || 0)} chỉ bên phải`), h('span', `${num(c.same || 0)} giống`));
  }
  function pick(i) {
    cur = i; list.draw();
    const r = rows[i], v = (k, n, c) => n < 0 || c < 0 ? '(không có)' : T(k)[n][c] || '(trống)';
    detail.replaceChildren(...r[3].slice(0, 40).map(c => { const [a, b] = res.cols[c]; return h('div', h('b', a >= 0 ? colName(a) : colName(b)), h('span.dl', v('l', r[1], a)), '→', h('span.dr', v('r', r[2], b))); }));
  }
  function go(d) {
    for (let i = cur + d; i >= 0 && i < rows.length; i += d) if (rows[i][0]) { pick(i); list.center(i); return; }
    toast('Không còn dòng khác theo hướng này.');
  }
  async function report() {
    const side = (r, k, ix) => res.cols.map((c, i) => `<td>${r[3].includes(i) ? '<b>' : ''}${esc(r[ix] < 0 || c[ix - 1] < 0 ? '' : T(k)[r[ix]][c[ix - 1]] || '')}${r[3].includes(i) ? '</b>' : ''}</td>`).join('');
    await saveReport('so-sanh-bang.html', reportPage('So sánh bảng', `<p>${esc(path.l)} ↔ ${esc(path.r)}</p><table>${rows.map(r => `<tr class="t${r[0]}"><td class="n">${r[1] < 0 ? '' : r[1] + 1}</td>${side(r, 'l', 1)}<td class="n">${r[2] < 0 ? '' : r[2] + 1}</td>${side(r, 'r', 2)}</tr>`).join('\n')}</table>`)).catch(fail);
  }
  load();
  return { el, dirty: () => false, key(e) { if (e.key === 'F8') { go(e.shiftKey ? -1 : 1); return true; } if (e.key === 'F5') { load(true); return true; } }, shown() { list.setCount(list.count); ov.paint(); }, destroy() { alive = false; list.destroy(); ov.destroy(); } };
}
