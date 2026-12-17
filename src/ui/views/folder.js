import { h, fill, btn, sep, select, icon, pathBox, core, coreBusy, fail, toast, modal, confirm, prompt, menu, pop, store, base, ext, pjoin, num, size, when, esc, saveReport, reportPage, VList, Cancelled } from '../lib.js';
import { rulesForm, defaultRules } from './text.js';

export const ARCHIVES = ['zip', 'jar', 'war', 'nupkg', 'apk'];
const SIGN = { same: '=', minor: '≈', diff: '≠', left: '←', right: '→', error: '!' };
const TXT = { same: 'Giống nhau', minor: 'Chỉ khác phần không quan trọng', diff: 'Khác nhau', left: 'Chỉ có bên trái', right: 'Chỉ có bên phải', error: 'Lỗi' };
const SYNC = [['updateRight', 'Cập nhật phải: chép file mới hoặc chỉ có ở trái'], ['updateLeft', 'Cập nhật trái: chép file mới hoặc chỉ có ở phải'], ['updateBoth', 'Cập nhật hai chiều: bản mới hơn thắng'], ['mirrorRight', 'Nhân bản sang phải: phải giống hệt trái, xoá file thừa'], ['mirrorLeft', 'Nhân bản sang trái: trái giống hệt phải, xoá file thừa']];

export function folderView(p, ctx) {
  const root = { l: p.left || '', r: p.right || '' }, real = { l: '', r: '' }, ro = { l: false, r: false };
  const o = { mode: 'content', include: '', exclude: '', tolerance: 2, show: 'all', ...store.get('folder', {}), ...(p.opts || {}) }, rules = defaultRules();
  let tree = [], rows = [], open = new Set(), sel = new Set(), anchor = 0, cursor = 0, skipped = 0, busy = false, alive = true, find = '';

  const cell = (n, k) => n[k] ? [h('span.nm', { title: n[k].name }, n[k].name), h('span.sz', size(n[k].size)), h('span.dt' + (n.newer === k ? '.newer' : ''), n.dir ? '' : when(n[k].mtime))] : [];
  const list = new VList({ rowH: 24, label: 'Cây thư mục', render: i => {
    const { n, d } = rows[i], pad = { paddingLeft: 8 + d * 16 + 'px' };
    const tw = () => n.dir ? h('button.tw' + (open.has(n) ? '.on' : ''), { type: 'button', tabIndex: -1, title: 'Mở / đóng', onclick: e => { e.stopPropagation(); toggle(n); } }, icon('chev')) : h('span.tw');
    const half = k => h('div.half', { style: pad }, n[k] && tw(), n[k] && icon(n.dir ? 'folder' : 'file'), ...cell(n, k));
    return h(`div.frow.s-${n.st}${sel.has(n) ? '.sel' : ''}${i === cursor ? '.cursor' : ''}`, { onmousedown: e => click(e, i), ondblclick: () => activate(n), oncontextmenu: e => { e.preventDefault(); if (!sel.has(n)) { sel = new Set([n]); cursor = i; list.draw(); } ctxMenu(e); } },
      half('l'), h('div.sign', { title: n.error || TXT[n.st] }, SIGN[n.st]), half('r'));
  } });
  list.el.classList.add('folderlist');

  const boxes = {};
  for (const k of ['l', 'r']) boxes[k] = pathBox(k === 'l' ? 'Thư mục hoặc file zip bên trái' : 'Thư mục hoặc file zip bên phải', root[k], 'any', v => { root[k] = v; scan(); });
  const save = () => store.set('folder', { mode: o.mode, include: o.include, exclude: o.exclude, tolerance: o.tolerance });
  const showSel = select([['all', 'Hiện tất cả'], ['diffs', 'Chỉ khác biệt'], ['same', 'Chỉ giống nhau'], ['left', 'Chỉ có bên trái'], ['right', 'Chỉ có bên phải'], ['lnew', 'Trái mới hơn'], ['rnew', 'Phải mới hơn']], o.show, v => { o.show = v; flatten(); }, 'Lọc theo kết quả');
  const modeSel = select([['quick', 'So kích thước + ngày'], ['content', 'So từng byte'], ['rules', 'So theo nội dung văn bản']], o.mode, v => { o.mode = v; save(); scan(); }, 'Cách so');
  const status = h('div.status'), holder = h('div.listhost', list.el);
  const el = h('div.view', h('div.toolbar',
    btn('right', 'Chép sang phải', () => copy('l')), btn('left', 'Chép sang trái', () => copy('r')), btn('trash', 'Xoá…', () => del()), sep(),
    btn('sync', 'Đồng bộ…', sync), sep(), showSel, modeSel,
    btn('filter', 'Bộ lọc', e => pop(e.currentTarget, filterForm())), btn('rules', 'Quy tắc', e => pop(e.currentTarget, rulesForm(rules, () => { store.set('rules', rules); if (o.mode === 'rules') scan(); }))),
    btn('expand', '', () => { const all = dirs(tree); open = open.size >= all.length ? new Set() : new Set(all); flatten(); }, { tip: 'Mở / đóng tất cả thư mục' }),
    btn('swap', '', () => { [root.l, root.r] = [root.r, root.l]; boxes.l.set(root.l); boxes.r.set(root.r); scan(); }, { tip: 'Đổi hai bên' }), btn('reload', '', () => scan(), { tip: 'Quét lại (F5)' }), btn('report', 'Báo cáo', report)),
    h('div.pathrow', boxes.l, boxes.r), h('div.fhead', h('div.half', h('span.nm', 'Tên'), h('span.sz', 'Kích thước'), h('span.dt', 'Sửa lúc')), h('div.sign'), h('div.half', h('span.nm', 'Tên'), h('span.sz', 'Kích thước'), h('span.dt', 'Sửa lúc'))), holder, status);

  function filterForm() {
    const f = (k, label, ph) => h('label.field', label, h('input', { value: o[k], placeholder: ph, onchange: e => { o[k] = e.target.value; save(); scan(); } }));
    return h('div.form', f('include', 'Chỉ lấy file', '*.js;*.docx (để trống = tất cả)'), f('exclude', 'Bỏ qua file / thư mục', 'node_modules;.git;*.log'),
      h('label.field', 'Sai số thời gian (giây)', h('input', { type: 'number', min: 0, value: o.tolerance, onchange: e => { o.tolerance = Math.max(0, +e.target.value || 0); save(); scan(); } })),
      h('label.field', 'Lọc theo tên đang hiện', h('input', { value: find, placeholder: 'một phần tên', oninput: e => { find = e.target.value.toLowerCase(); flatten(); } })));
  }
  const dirs = ns => ns.flatMap(n => n.dir ? [n, ...dirs(n.children)] : []);
  const leaves = ns => ns.flatMap(n => n.dir ? leaves(n.children) : [n]);

  async function scan() {
    if (busy || !root.l || !root.r) { summary(); return; }
    busy = true;
    const was = new Set([...open].map(n => n.rel)), top = list.top;
    try {
      for (const k of ['l', 'r']) {
        ro[k] = ARCHIVES.includes(ext(root[k])) && !(await core('stat', root[k]))?.dir;
        real[k] = ro[k] ? await core('openArchive', root[k]) : root[k];
      }
      const r = await coreBusy(holder, 'compareFolders', real.l, real.r, { mode: o.mode, include: o.include, exclude: o.exclude, tolerance: o.tolerance, rules });
      if (!alive) return;
      tree = r.tree; skipped = r.skipped;
      open = new Set(dirs(tree).filter(n => was.has(n.rel))); sel.clear(); cursor = 0;
      flatten(); list.scrollTo(top);
      const [a, b] = [base(root.l), base(root.r)];
      ctx.setTitle(a === b ? a : `${a} ↔ ${b}`);
      ctx.remember({ type: 'folder', left: root.l, right: root.r, opts: { mode: o.mode, include: o.include, exclude: o.exclude } });
    } catch (e) { tree = []; flatten(); fail(e); if (e instanceof Cancelled) toast('Đã huỷ quét.'); } finally { busy = false; }
  }
  const match = n => {
    if (n.dir) return n.children.some(match) || (!n.children.length && o.show === 'all' && !find) || (o.show !== 'same' && !find && !n.children.length && (o.show === 'diffs' ? n.st !== 'same' : o.show === n.st));
    if (find && !n.name.toLowerCase().includes(find)) return false;
    switch (o.show) {
      case 'diffs': return n.st !== 'same' && n.st !== 'minor';
      case 'same': return n.st === 'same' || n.st === 'minor';
      case 'left': case 'right': return n.st === o.show;
      case 'lnew': return n.newer === 'l'; case 'rnew': return n.newer === 'r';
    }
    return true;
  };
  function flatten() {
    rows = [];
    const walk = (ns, d) => { for (const n of ns) if (match(n)) { rows.push({ n, d }); if (n.dir && open.has(n)) walk(n.children, d + 1); } };
    walk(tree, 0);
    const vis = new Set(rows.map(r => r.n));
    sel = new Set([...sel].filter(n => vis.has(n)));
    cursor = Math.min(cursor, Math.max(0, rows.length - 1));
    list.setCount(rows.length); summary();
  }
  function summary() {
    if (!root.l || !root.r) return fill(status, h('span', 'Chọn hai thư mục để bắt đầu.'));
    const c = { same: 0, minor: 0, diff: 0, left: 0, right: 0, error: 0 };
    for (const n of leaves(tree)) c[n.st]++;
    fill(status, h('b', `${num(leaves(tree).length)} file`), h('span.key.k2', `${num(c.diff)} khác`), h('span.key.k3', `${num(c.left)} chỉ bên trái`), h('span.key.k4', `${num(c.right)} chỉ bên phải`), h('span.key.k1', `${num(c.minor)} khác nhỏ`), h('span', `${num(c.same)} giống`),
      c.error > 0 && h('span.tag.bad', `${num(c.error)} lỗi`), skipped > 0 && h('span', `Bỏ qua ${num(skipped)} liên kết`), (ro.l || ro.r) && h('span.tag', 'File nén: chỉ đọc'), sel.size > 0 && h('span', `Đang chọn ${num(sel.size)}`));
  }

  // ---- selection and opening
  function click(e, i) {
    if (e.button !== 0) return;
    const n = rows[i].n;
    if (e.shiftKey) sel = new Set(rows.slice(Math.min(anchor, i), Math.max(anchor, i) + 1).map(r => r.n));
    else if (e.ctrlKey) { if (!sel.delete(n)) sel.add(n); anchor = i; } else { sel = new Set([n]); anchor = i; }
    cursor = i;
    // Redrawing between the two clicks of a double click would replace the row, so only toggle classes.
    [...list.win.children].forEach((r, k) => { const at = Math.max(0, Math.floor(list.top) - 4) + k; r.classList.toggle('sel', sel.has(rows[at].n)); r.classList.toggle('cursor', at === cursor); });
    summary();
  }
  function toggle(n) { if (!open.delete(n)) open.add(n); flatten(); }
  const full = (n, k) => n[k] ? pjoin(real[k], n[k].rel) : '';
  const activate = n => n.dir ? toggle(n) : ctx.openPair(full(n, 'l'), full(n, 'r'));

  function ctxMenu(e) {
    const s = [...sel], one = s.length === 1 ? s[0] : null, f = one && !one.dir, w = t => f && one.l && one.r ? () => ctx.open(t, { left: full(one, 'l'), right: full(one, 'r') }) : null;
    menu({ x: e.clientX, y: e.clientY }, [
      ['Mở so sánh', one && (() => activate(one)), 'Enter'], ['Mở dạng văn bản', f && (() => ctx.open('text', { left: full(one, 'l'), right: full(one, 'r') }))], ['Mở dạng Hex', w('hex')], null,
      ['Chép sang phải', !ro.r && s.some(n => n.l) && (() => copy('l'))], ['Chép sang trái', !ro.l && s.some(n => n.r) && (() => copy('r'))], null,
      ['Đổi tên…', one && !(one.l && ro.l) && !(one.r && ro.r) && (() => rename(one))], ['Lấy ngày giờ của bên trái', f && one.l && one.r && !ro.r && (() => touch(one, 'l'))], ['Lấy ngày giờ của bên phải', f && one.l && one.r && !ro.l && (() => touch(one, 'r'))], ['Xoá…', () => del(), 'Del'], null,
      ['Bỏ qua tên này', one && (() => { o.exclude = [o.exclude, one.name].filter(Boolean).join(';'); save(); scan(); })], ['Hiện bên trái trong Explorer', one?.l && (() => window.native.reveal(full(one, 'l')))], ['Hiện bên phải trong Explorer', one?.r && (() => window.native.reveal(full(one, 'r')))]]);
  }

  // ---- file operations. They act on what the list shows, so hidden or filtered files are never touched.
  function picked(k) {
    const files = new Set(), ds = new Set();
    const add = n => { if (!n.dir) { if (n[k]) files.add(n); } else { if (n[k]) ds.add(n); n.children.filter(match).forEach(add); } };
    sel.forEach(add);
    return { files: [...files], dirs: [...ds] };
  }
  const destOf = (n, to) => {
    // Reuse the existing folder names on the other side, whose case may differ.
    const walk = (ns, pre) => { for (const x of ns) { const rel = x[to] ? x[to].rel : pre ? pre + '/' + x.name : x.name; if (x === n) return rel; if (x.dir) { const r = walk(x.children, rel); if (r) return r; } } return null; };
    return walk(tree, '');
  };
  async function finish(r, verb) {
    if (r.errors?.length) await modal(`${r.errors.length} mục bị lỗi`, h('pre.errs', r.errors.slice(0, 200).join('\n')), [['ok', 'Đóng', 'primary']], true);
    else toast(verb);
    await scan();
  }
  async function copy(from) {
    const to = from === 'l' ? 'r' : 'l', name = to === 'r' ? 'phải' : 'trái';
    if (ro[to]) return toast('Bên đích là file nén, chỉ đọc.', true);
    const { files, dirs: ds } = picked(from), todo = files.filter(n => n.st !== 'same'), mk = ds.filter(n => !n[to] && !n.children.length);
    if (!todo.length && !mk.length) return toast(sel.size ? 'Không có gì khác để chép.' : 'Chọn file hoặc thư mục trước.');
    const over = todo.filter(n => n[to]), newer = over.filter(n => n.newer === to).length;
    if (!await confirm(`Chép ${num(todo.length + mk.length)} mục sang ${name}?`, over.length ? `${num(over.length)} file bên ${name} sẽ bị ghi đè${newer ? `, trong đó ${num(newer)} file đang mới hơn` : ''}.` : 'Không ghi đè file nào.', 'Chép', over.length > 0)) return;
    try { await finish(await coreBusy(holder, 'copyFiles', [...todo.map(n => ({ from: full(n, from), to: pjoin(real[to], destOf(n, to)) })), ...mk.map(n => ({ mkdir: true, to: pjoin(real[to], destOf(n, to)) }))]), 'Đã chép xong.'); } catch (e) { fail(e); scan(); }
  }
  async function trash(files, ds) {
    const r = await window.native.trash(files);
    const { kept } = ds.length ? await core('removeEmptyDirs', ds) : { kept: [] };
    return { errors: [...r.errors, ...kept.map(d => `${d}: còn file bên trong nên giữ lại`)] };
  }
  async function del() {
    if (!sel.size) return toast('Chọn file hoặc thư mục trước.');
    const a = { l: picked('l'), r: picked('r') }, cnt = k => ro[k] ? 0 : a[k].files.length + a[k].dirs.length, b = [['', 'Huỷ']];
    if (cnt('l')) b.push(['l', `Xoá bên trái (${cnt('l')})`, 'danger']);
    if (cnt('r')) b.push(['r', `Xoá bên phải (${cnt('r')})`, 'danger']);
    if (cnt('l') && cnt('r')) b.push(['lr', 'Xoá cả hai', 'danger']);
    const v = await modal('Xoá mục đã chọn?', h('p', 'File được đưa vào Thùng rác. File đang bị ẩn bởi bộ lọc sẽ được giữ lại.'), b);
    if (!v) return;
    try { await finish(await trash([...v].flatMap(k => a[k].files.map(n => full(n, k))), [...v].flatMap(k => a[k].dirs.map(n => full(n, k)))), 'Đã đưa vào Thùng rác.'); } catch (e) { fail(e); }
  }
  async function rename(n) {
    const v = await prompt('Đổi tên', n.name, 'Đổi tên');
    if (!v || v === n.name) return;
    if (/[\\/:*?"<>|]/.test(v)) return toast('Tên chứa ký tự không hợp lệ.', true);
    try { for (const k of ['l', 'r']) if (n[k]) await core('rename', full(n, k), full(n, k).replace(/[^\\]+$/, () => v)); } catch (e) { fail(e); }
    scan();
  }
  async function touch(n, from) { try { await core('touch', full(n, from === 'l' ? 'r' : 'l'), n[from].mtime); } catch (e) { fail(e); } scan(); }

  async function sync() {
    if (!tree.length) return toast('Chưa có gì để đồng bộ.');
    if (o.show !== 'all' || find) toast('Đồng bộ áp dụng cho mọi file đã quét, kể cả file đang ẩn khỏi danh sách.');
    let mode = 'updateRight', plan = [];
    const box = h('div.synclist'), head = h('p');
    const calc = async () => {
      plan = await core('syncPlan', tree, mode);
      const c = k => plan.filter(x => x.op === k).length, over = plan.filter(x => x.over).length;
      head.textContent = `Chép ${num(c('copy'))} (ghi đè ${num(over)}), tạo ${num(c('mkdir'))} thư mục, xoá ${num(c('delete'))}, bỏ qua ${num(c('skip'))}. Bỏ tick để loại từng mục.`;
      box.replaceChildren(...plan.slice(0, 2000).map(x => {
        const txt = { copy: (x.from === 'l' ? '→ ' : '← ') + (x.over ? 'ghi đè ' : 'chép '), mkdir: 'tạo thư mục ', delete: `xoá bên ${x.side === 'l' ? 'trái' : 'phải'} `, skip: 'bỏ qua ' }[x.op];
        return h('label.check.op-' + x.op, h('input', { type: 'checkbox', checked: x.op !== 'skip', disabled: x.op === 'skip', onchange: e => { x.off = !e.target.checked; } }), h('span', txt, h('b', x.destRel || x.rel), x.why && ` (${x.why})`));
      }), plan.length > 2000 ? h('p', `… và ${num(plan.length - 2000)} mục nữa cũng sẽ được thực hiện`) : '');
    };
    await calc();
    const ok = await modal('Đồng bộ thư mục', h('div', select(SYNC, mode, v => { mode = v; calc().catch(fail); }, 'Kiểu đồng bộ'), head, box), [['', 'Huỷ'], ['yes', 'Đồng bộ', 'primary']], true);
    if (!ok) return;
    const acts = plan.filter(x => !x.off && x.op !== 'skip'), other = { l: 'r', r: 'l' };
    if (acts.some(x => ro[x.op === 'copy' ? other[x.from] : x.side])) return toast('Bên đích là file nén, chỉ đọc.', true);
    const dels = acts.filter(x => x.op === 'delete');
    if (dels.length && !await confirm(`Xoá ${num(dels.filter(x => !x.dir).length)} file khi đồng bộ?`, 'Các file này được đưa vào Thùng rác.', 'Xoá và đồng bộ', true)) return;
    try {
      const r = await coreBusy(holder, 'copyFiles', acts.filter(x => x.op !== 'delete').map(x => x.op === 'mkdir' ? { mkdir: true, to: pjoin(real[x.side], x.rel) } : { from: pjoin(real[x.from], x.rel), to: pjoin(real[other[x.from]], x.destRel) }));
      const t = dels.length ? await trash(dels.filter(x => !x.dir).map(x => pjoin(real[x.side], x.rel)), dels.filter(x => x.dir).map(x => pjoin(real[x.side], x.rel))) : { errors: [] };
      await finish({ errors: [...r.errors, ...t.errors] }, 'Đồng bộ xong.');
    } catch (e) { fail(e); scan(); }
  }
  async function report() {
    const out = [], T = { diff: 't2', left: 't3', right: 't4', minor: 't1' };
    const walk = (ns, d) => { for (const n of ns) if (match(n)) { const c = k => n[k] ? `<td style="padding-left:${8 + d * 16}px">${esc(n[k].name)}${n.dir ? '/' : ''}</td><td>${size(n[k].size)}</td><td>${n.dir ? '' : when(n[k].mtime)}</td>` : '<td></td><td></td><td></td>'; out.push(`<tr class="${T[n.st] || ''}">${c('l')}<td>${esc(TXT[n.st])}</td>${c('r')}</tr>`); if (n.dir) walk(n.children, d + 1); } };
    walk(tree, 0);
    await saveReport('so-sanh-thu-muc.html', reportPage('So sánh thư mục', `<table><tr><th colspan="3">${esc(root.l)}</th><th></th><th colspan="3">${esc(root.r)}</th></tr>${out.join('\n')}</table>`)).catch(fail);
  }
  list.el.addEventListener('keydown', e => {
    const n = rows[cursor]?.n, mv = { ArrowDown: 1, ArrowUp: -1, PageDown: Math.floor(list.page), PageUp: -Math.floor(list.page), Home: -1e9, End: 1e9 }[e.key];
    if (mv !== undefined) { cursor = Math.max(0, Math.min(rows.length - 1, cursor + mv)); if (!rows.length) return; if (e.shiftKey) sel = new Set(rows.slice(Math.min(anchor, cursor), Math.max(anchor, cursor) + 1).map(r => r.n)); else { sel = new Set([rows[cursor].n]); anchor = cursor; } list.reveal(cursor); list.draw(); summary(); }
    else if (e.key === 'Enter' && n) activate(n);
    else if (e.key === 'ArrowRight' && n?.dir && !open.has(n)) toggle(n);
    else if (e.key === 'ArrowLeft' && n?.dir && open.has(n)) toggle(n);
    else if (e.key === 'Delete') del();
    else if (e.ctrlKey && e.key === 'a') { sel = new Set(rows.map(r => r.n)); list.draw(); summary(); }
    else return;
    e.preventDefault();
  });
  summary(); scan();
  return { el, dirty: () => false, key(e) { if (e.key === 'F5') { scan(); return true; } }, shown() { list.setCount(list.count); }, destroy() { alive = false; list.destroy(); } };
}
