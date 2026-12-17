import { h, fill, btn, sep, select, pathBox, core, coreBusy, fail, toast, modal, confirm, base, pjoin, num, VList } from '../lib.js';

const ACT = { same: 'Giữ nguyên', left: 'Lấy bên trái', right: 'Lấy bên phải', merge: 'Gộp tự động', delete: 'Bỏ (đã xoá)', conflict: 'Xung đột' };
const CLS = { same: 's-same', left: 's-left', right: 's-right', merge: 's-minor', delete: 's-same', conflict: 's-error' };

export function folderMergeView(p, ctx) {
  const P = { left: p.left || '', base: p.base || '', right: p.right || '', output: p.output || '' };
  let plan = [], rows = [], show = 'changes', cursor = 0, alive = true;
  const list = new VList({ rowH: 30, label: 'Kế hoạch gộp', render: i => {
    const x = rows[i], can = Object.keys(ACT).filter(a => a === x.action || a === x.auto || (a === 'left' && x.l) || (a === 'right' && x.r) || a === 'delete');
    return h(`div.mrow.${CLS[x.action]}${i === cursor ? '.sel' : ''}`, { onmousedown: () => { cursor = i; }, ondblclick: () => openRow(x) },
      h('span.nm', { title: x.rel }, x.rel), h('span.why', x.done ? 'Đã gộp tay' : x.why), select(can.map(a => [a, ACT[a]]), x.action, v => { x.action = v; draw(); }, 'Cách xử lý ' + x.rel),
      h('button.btn', { type: 'button', disabled: !(x.b && x.l && x.r), onclick: () => openRow(x) }, 'Gộp tay'));
  } });
  const box = (k, label) => pathBox(label, P[k], 'folder', v => { P[k] = v; if (k !== 'output') scan(); });
  const status = h('div.status'), holder = h('div.listhost', list.el);
  const el = h('div.view', h('div.toolbar', select([['changes', 'Chỉ mục có thay đổi'], ['conflict', 'Chỉ xung đột'], ['all', 'Tất cả']], show, v => { show = v; draw(); }, 'Lọc'), btn('reload', '', scan, { tip: 'Phân tích lại (F5)' }), sep(), btn('save', 'Ghi ra thư mục kết quả', run, { cls: 'primary' })),
    h('div.pathrow', box('left', 'Thư mục trái'), box('base', 'Thư mục gốc chung'), box('right', 'Thư mục phải')), h('div.pathrow', box('output', 'Thư mục kết quả (nên để trống)')), holder, status);

  function draw() {
    rows = plan.filter(x => show === 'all' || (show === 'conflict' ? x.action === 'conflict' : x.action !== 'same'));
    list.setCount(rows.length);
    const c = a => plan.filter(x => x.action === a).length;
    fill(status, h('b', plan.length ? `${num(c('conflict'))} xung đột` : 'Chọn ba thư mục để bắt đầu.'), ...(plan.length ? [h('span.key.k3', `${num(c('left'))} lấy trái`), h('span.key.k4', `${num(c('right'))} lấy phải`), h('span.key.k1', `${num(c('merge'))} gộp tự động`), h('span', `${num(c('same'))} giữ nguyên`), h('span', `${num(c('delete'))} bỏ`)] : []));
  }
  async function scan() {
    if (!P.left || !P.base || !P.right) return draw();
    try {
      plan = await coreBusy(holder, 'planFolderMerge', P.base, P.left, P.right, {});
      if (!alive) return;
      plan.forEach(x => { x.auto = x.action; });
      ctx.setTitle('Gộp: ' + base(P.left)); ctx.remember({ type: 'foldermerge', ...P });
      draw();
    } catch (e) { fail(e); }
  }
  function openRow(x) {
    if (!x.b || !x.l || !x.r) return toast('Cần đủ ba bản để gộp tay. Hãy chọn lấy trái hoặc phải.');
    if (!P.output) return toast('Chọn thư mục kết quả trước.', true);
    ctx.open('merge', { left: pjoin(P.left, x.l), base: pjoin(P.base, x.b), right: pjoin(P.right, x.r), output: pjoin(P.output, x.rel) });
  }
  async function run() {
    if (!plan.length) return;
    if (!P.output) return toast('Chọn thư mục kết quả trước.', true);
    try {
      // A conflict the user already merged by hand exists in the output folder; leave it alone.
      const conf = plan.filter(x => x.action === 'conflict');
      for (const x of conf) x.done = !!await core('stat', pjoin(P.output, x.rel));
      const open = conf.filter(x => !x.done).length;
      if (!await confirm('Ghi kết quả gộp?', `${num(plan.filter(x => !['conflict', 'delete'].includes(x.action)).length)} file sẽ được ghi vào ${P.output}, ghi đè nếu trùng tên.${open ? ` ${num(open)} xung đột chưa xử lý sẽ không được ghi.` : ''}`, 'Ghi')) return;
      const r = await coreBusy(holder, 'runFolderMerge', P.base, P.left, P.right, P.output, plan);
      if (r.errors.length) await modal(`${r.errors.length} mục bị lỗi`, h('pre.errs', r.errors.join('\n')), [['ok', 'Đóng', 'primary']], true);
      else toast(`Đã ghi ${num(r.written)} file.` + (open ? ` Còn ${num(open)} xung đột.` : ''));
      draw();
    } catch (e) { fail(e); }
  }
  ctx.setTitle('Gộp thư mục'); draw(); scan();
  return { el, dirty: () => false, key(e) { if (e.key === 'F5') { scan(); return true; } }, shown() { list.setCount(list.count); }, destroy() { alive = false; list.destroy(); } };
}
