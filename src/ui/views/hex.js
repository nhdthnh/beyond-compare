import { h, fill, btn, sep, select, pathBox, core, coreBusy, fail, toast, prompt, base, num, size, VList, Overview } from '../lib.js';

const PAGE = 1 << 16, hex2 = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0').toUpperCase());

export function hexView(p, ctx) {
  const path = { l: p.left || '', r: p.right || '' };
  let d = { sizes: [0, 0], ranges: [], bytes: 0 }, pages = new Map(), rowsShown = null, show = 'all', cur = -1, alive = true, gen = 0;
  const at = (k, off) => pages.get(k + Math.floor(off / PAGE))?.[off % PAGE];
  const need = (k, off) => {
    const i = Math.floor(off / PAGE), key = k + i, g = gen;
    if (pages.has(key)) return;
    pages.set(key, null);
    if (pages.size > 400) for (const x of [...pages.keys()].slice(0, 200)) pages.delete(x);
    core('readRange', path[k], i * PAGE, PAGE).then(b => { if (alive && g === gen) { pages.set(key, b); list.draw(); } }).catch(fail);
  };
  /** Index of the first range ending after off. */
  const rangeAt = off => { let a = 0, b = d.ranges.length; while (a < b) { const m = (a + b) >> 1; if (d.ranges[m][1] <= off) a = m + 1; else b = m; } return a; };

  const half = (k, off) => {
    const n = d.sizes[k === 'l' ? 0 : 1], bytes = [], chars = [];
    if (off < n) need(k, off);
    let ri = rangeAt(off);
    for (let i = 0; i < 16; i++) {
      const o = off + i;
      while (ri < d.ranges.length && d.ranges[ri][1] <= o) ri++;
      const on = ri < d.ranges.length && d.ranges[ri][0] <= o, v = o < n ? at(k, o) : undefined, c = on ? (ri === cur ? 'x.c' : 'x') : 'y';
      bytes.push(h('i.' + c, v === undefined ? '  ' : hex2[v]));
      chars.push(h('i.' + c, v === undefined ? ' ' : v >= 32 && v < 127 ? String.fromCharCode(v) : '·'));
    }
    return h('div.hhalf', h('span.off', off.toString(16).padStart(8, '0').toUpperCase()), h('span.by', bytes), h('span.ch', chars));
  };
  const list = new VList({ rowH: 20, label: 'Dữ liệu hex', render: i => { const off = (rowsShown ? rowsShown[i] : i) * 16; return h('div.hrow', half('l', off), half('r', off)); } });
  const ov = new Overview(f => list.center(f * list.count)), status = h('div.status'), holder = h('div.listhost', list.el);
  list.ondraw = () => ov.view(list.top / (list.count || 1), Math.min(1, (list.top + list.page) / (list.count || 1)));
  const box = k => pathBox(k === 'l' ? 'File bên trái' : 'File bên phải', path[k], 'file', v => { path[k] = v; load(); }), boxes = { l: box('l'), r: box('r') };
  const el = h('div.view', h('div.toolbar', btn('prev', '', () => go(-1), { tip: 'Khác biệt trước (Shift+F8)' }), btn('next', 'Khác biệt kế', () => go(1), { title: 'F8' }), btn('', 'Tới địa chỉ…', jump, { title: 'Ctrl+G' }), sep(),
    select([['all', 'Hiện tất cả'], ['diff', 'Chỉ dòng khác']], show, v => { show = v; apply(); }, 'Lọc'), btn('swap', '', () => { [path.l, path.r] = [path.r, path.l]; boxes.l.set(path.l); boxes.r.set(path.r); load(); }, { tip: 'Đổi hai bên' }), btn('reload', '', load, { tip: 'Nạp lại (F5)' })),
    h('div.pathrow', boxes.l, boxes.r), h('div.tbody', holder, ov.el), status);

  async function load() {
    ctx.setTitle('Hex: ' + (base(path.l) || 'nhị phân'));
    if (!path.l || !path.r) return fill(status, h('span', 'Chọn hai file bất kỳ.'));
    try {
      const r = await coreBusy(holder, 'hexDiff', path.l, path.r);
      if (!alive) return;
      gen++; pages = new Map(); d = r; cur = -1;
      ctx.remember({ type: 'hex', left: path.l, right: path.r });
      apply();
      fill(status, h('b', d.bytes ? `${num(d.bytes)} byte khác, ${num(d.ranges.length)}${d.truncated ? '+' : ''} vùng` : 'Hai file giống nhau từng byte'), h('span', `Trái ${size(d.sizes[0])}`), h('span', `Phải ${size(d.sizes[1])}`), d.truncated && h('span.tag', 'Chỉ đánh dấu 50.000 vùng đầu'));
      if (d.ranges.length) go(1);
    } catch (e) { fail(e); }
  }
  const total = () => Math.ceil(Math.max(...d.sizes) / 16);
  function apply() {
    rowsShown = null;
    if (show === 'diff') {
      rowsShown = [];
      for (const [a, b] of d.ranges) for (let r = Math.floor(a / 16); r <= Math.floor((b - 1) / 16) && rowsShown.length < 2e6; r++) if (rowsShown[rowsShown.length - 1] !== r) rowsShown.push(r);
    }
    list.setCount(rowsShown ? rowsShown.length : total());
    const N = Math.max(1, ...d.sizes);
    ov.set(show === 'all' ? d.ranges.slice(0, 20000).map(([a, b]) => [a / N, b / N, '--chg-s']) : []);
  }
  const reveal = off => { const r = Math.floor(off / 16); list.center(rowsShown ? Math.max(0, rowsShown.findIndex(x => x >= r)) : r); list.draw(); };
  function go(s) {
    const n = cur + s;
    if (n < 0 || n >= d.ranges.length) return toast(d.ranges.length ? 'Không còn khác biệt theo hướng này.' : 'Không có khác biệt.');
    cur = n; reveal(d.ranges[n][0]);
  }
  async function jump() {
    const v = await prompt('Tới địa chỉ (hex)', '0', 'Đi');
    if (v === null) return;
    const n = parseInt(v, 16);
    if (Number.isNaN(n)) return toast('Địa chỉ không hợp lệ.', true);
    reveal(Math.min(n, Math.max(...d.sizes)));
  }
  load();
  return { el, dirty: () => false, key(e) { if (e.key === 'F8') { go(e.shiftKey ? -1 : 1); return true; } if (e.key === 'F5') { load(); return true; } if (e.ctrlKey && e.key === 'g') { jump(); return true; } }, shown() { list.setCount(list.count); ov.paint(); }, destroy() { alive = false; list.destroy(); ov.destroy(); } };
}
