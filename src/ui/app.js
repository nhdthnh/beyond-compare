import { h, btn, icon, pathBox, core, fail, modal, store, base, ext, when, toast, closePop } from './lib.js';
import { setupUpdates } from './update.js';
import { textView } from './views/text.js';
import { mergeView } from './views/merge.js';
import { folderView, ARCHIVES } from './views/folder.js';
import { folderMergeView } from './views/foldermerge.js';
import { tableView } from './views/table.js';
import { hexView } from './views/hex.js';
import { imageView, pagesView, IMAGES } from './views/image.js';

const VIEWS = { text: textView, merge: mergeView, folder: folderView, foldermerge: folderMergeView, table: tableView, hex: hexView, image: imageView, pages: pagesView };
const NAMES = { text: 'Văn bản', merge: 'Gộp 3 bản', folder: 'Thư mục', foldermerge: 'Gộp thư mục', table: 'Bảng', hex: 'Hex', image: 'Ảnh', pages: 'Trang tài liệu' };
const KINDS = [
  ['folder', 'So và đồng bộ thư mục', 'Cả file zip, jar'], ['text', 'Văn bản và mã nguồn', 'Word, PDF, PowerPoint so theo chữ'], ['table', 'Excel và CSV', 'Ghép dòng theo cột khoá'], ['pages', 'Bố cục trang', 'PDF, Word, PowerPoint như khi in'],
  ['image', 'Ảnh', 'Tìm từng điểm ảnh khác'], ['hex', 'Nhị phân', 'So từng byte, file lớn'], ['merge', 'Gộp ba bản văn bản', 'Trái, phải và bản gốc'], ['foldermerge', 'Gộp ba thư mục', 'Gộp hai nhánh sửa'],
];
const TABLES = ['xlsx', 'xls', 'xlsm', 'xlsb', 'ods', 'csv', 'tsv'];
const DOCS = ['docx', 'docm', 'dotx', 'doc', 'rtf', 'odt', 'odp', 'pptx', 'pptm', 'ppsx', 'pdf', 'mp3', 'exe', 'dll', 'msi', 'ocx', 'sys'];

const tabs = [], bar = h('div.tabs', { role: 'tablist' }), main = h('main');
let active = null;
const versionLine = setupUpdates(() => tabs.some(t => t.view.dirty()));

function addTab(type, params) {
  const t = { type, title: NAMES[type] || 'Bắt đầu' };
  const ctx = {
    open: addTab, openPair, setTitle: s => { t.title = s; drawTabs(); }, dirtyChanged: () => queueMicrotask(drawTabs),
    remember: s => { const k = JSON.stringify([s.type, s.left, s.right, s.base]); store.set('recent', [{ ...s, at: Date.now() }, ...store.get('recent', []).filter(x => JSON.stringify([x.type, x.left, x.right, x.base]) !== k)].slice(0, 30)); },
  };
  tabs.push(t);
  t.view = type === 'home' ? homeView(ctx) : VIEWS[type](params || {}, ctx);
  t.view.el.hidden = true;
  main.append(t.view.el);
  activate(t);
  return t;
}
function activate(t) {
  closePop();
  if (active) active.view.el.hidden = true;
  active = t; t.view.el.hidden = false;
  drawTabs(); t.view.shown?.();
}
async function closeTab(t) {
  if (t.view.dirty()) {
    activate(t);
    const r = await modal('Lưu thay đổi?', h('p', `"${t.title}" có thay đổi chưa lưu.`), [['', 'Huỷ'], ['no', 'Không lưu', 'danger'], ['yes', 'Lưu', 'primary']]);
    if (!r || (r === 'yes' && !await t.view.saveAll())) return;
  }
  const i = tabs.indexOf(t);
  if (i < 0) return;
  tabs.splice(i, 1); t.view.destroy(); t.view.el.remove();
  if (active === t) { active = null; if (tabs.length) activate(tabs[Math.min(i, tabs.length - 1)]); else addTab('home'); } else drawTabs();
}
function drawTabs() {
  bar.replaceChildren(...tabs.filter(t => t.view).map(t => h('div.tab' + (t === active ? '.on' : ''), { onauxclick: e => e.button === 1 && closeTab(t) },
    h('button.tabname', { type: 'button', role: 'tab', 'aria-selected': String(t === active), title: t.title, onclick: () => activate(t) }, t.view.dirty() && h('span.dot', { title: 'Chưa lưu' }), t.title),
    h('button.tabx', { type: 'button', title: 'Đóng (Ctrl+W)', 'aria-label': 'Đóng ' + t.title, onclick: () => closeTab(t) }, icon('close')))),
    h('button.btn', { type: 'button', title: 'Phiên mới (Ctrl+T)', 'aria-label': 'Phiên mới', onclick: () => addTab('home') }, icon('plus')));
  document.title = active ? `${active.title} - SoiDiff` : 'SoiDiff';
}

/** Picks the best view for two paths. */
async function detect(l, r) {
  let [a, b] = await Promise.all([l, r].map(p => p ? core('stat', p) : null));
  if (l && !a) throw new Error('Không tìm thấy: ' + l);
  if (r && !b) throw new Error('Không tìm thấy: ' + r);
  const folderish = (s, p) => s?.dir || ARCHIVES.includes(ext(p));
  if (a && b && folderish(a, l) && folderish(b, r)) return ['folder', l, r];
  // A folder against a file means the file of the same name inside that folder.
  if (a?.dir && b) l = l.replace(/[\\/]+$/, '') + '\\' + base(r); else if (b?.dir && a) r = r.replace(/[\\/]+$/, '') + '\\' + base(l);
  else if (a?.dir || b?.dir) throw new Error('Cần chọn thư mục cho cả hai bên.');
  const ex = [l, r].filter(Boolean).map(ext), all = list => ex.every(x => list.includes(x));
  if (!l || !r) return [all(IMAGES) ? 'image' : 'text', l, r];
  if (all(IMAGES)) return ['image', l, r];
  if (all(TABLES)) return ['table', l, r];
  if (all(['ppt'])) return ['pages', l, r];
  if (ex.some(x => DOCS.includes(x) || TABLES.includes(x))) return ['text', l, r];
  for (const p of [l, r]) {
    const x = await core('readRange', p, 0, 8192), utf16 = (x[0] === 0xff && x[1] === 0xfe) || (x[0] === 0xfe && x[1] === 0xff);
    if (!utf16 && x.includes(0) && (await core('readText', p)).binary) return ['hex', l, r];
  }
  return ['text', l, r];
}
async function openPair(l, r) { try { const [t, left, right] = await detect(l, r); addTab(t, { left, right }); return true; } catch (e) { fail(e); return false; } }

// ---- start page -------------------------------------------------------------------------------------

function homeView() {
  const P = { l: '', r: '' }, boxes = {}, self = () => tabs.find(t => t.view?.el === el);
  const go = async () => { if (!P.l || !P.r) return toast('Chọn đủ hai bên trước.'); const t = self(); if (await openPair(P.l, P.r) && t) closeTab(t); };
  const replace = (type, params) => { const t = self(); addTab(type, params); closeTab(t); };
  for (const k of ['l', 'r']) boxes[k] = pathBox(k === 'l' ? 'Bên trái: dán đường dẫn hoặc kéo thả vào đây' : 'Bên phải: dán đường dẫn hoặc kéo thả vào đây', '', 'any', v => { P[k] = v; });
  const recent = h('div.recent');
  const drawRecent = () => {
    const list = store.get('recent', []);
    recent.replaceChildren(...(list.length ? list.slice(0, 12).map(s => h('button.rec', { type: 'button', title: [s.left, s.base, s.right].filter(Boolean).join('\n'), onclick: () => replace(s.type, s) }, h('span.kind', NAMES[s.type]), h('span.rn', [s.left, s.right].map(x => base(x) || '(trống)').join(' ↔ ')), h('time', when(s.at)), h('span.rp', s.left || s.right))) : [h('p', 'Các phiên so sánh sẽ hiện ở đây để mở lại.')]));
    clear.hidden = !list.length;
  };
  const clear = h('button.link', { type: 'button', onclick: () => { store.set('recent', []); drawRecent(); } }, 'Xoá danh sách');
  const clip = async () => { const text = await window.native.clipboard(); replace('text', { leftText: text, rightText: '' }); };
  const el = h('div.view.home', h('div.homein', h('h1', 'So hai thứ bất kỳ'),
    h('section.starter', h('div.slots', h('div.slot.sl', boxes.l), h('div.slot.sr', boxes.r)), h('div.startrow', btn('', 'So sánh', go, { cls: 'primary' }), h('span', 'Tự nhận ra thư mục, mã nguồn, Word, Excel, PowerPoint, PDF, ảnh và file nhị phân.'), btn('', 'So văn bản từ clipboard', clip))),
    h('div.homecols', h('section', h('h2', 'Hoặc chọn kiểu so'), h('div.kinds', KINDS.map(([k, a, b]) => h('button.kindbtn', { type: 'button', onclick: () => replace(k, { left: P.l, right: P.r }) }, h('b', a), h('span', b))))),
      h('section', h('div.rechead', h('h2', 'Gần đây'), clear), recent)), versionLine()));
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input')) { e.target.blur(); go(); } });
  drawRecent();
  return { el, dirty: () => false, shown: drawRecent, destroy() {} };
}

// ---- shell ------------------------------------------------------------------------------------------

const setTheme = t => { document.documentElement.dataset.theme = t; store.set('theme', t); active?.view.shown?.(); };
setTheme(store.get('theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
document.body.append(h('header', h('span.brand', 'SoiDiff'), bar, btn('theme', '', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'), { tip: 'Sáng / tối' })), main, h('div', { id: 'toasts' }));

addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase();
  if (e.ctrlKey && k === 't') addTab('home');
  else if (e.ctrlKey && k === 'w') closeTab(active);
  else if (e.ctrlKey && k === 'tab') activate(tabs[(tabs.indexOf(active) + (e.shiftKey ? tabs.length - 1 : 1)) % tabs.length]);
  else if (e.defaultPrevented || !active.view.key?.(e)) return;
  e.preventDefault();
});
addEventListener('beforeunload', e => { if (tabs.some(t => t.view.dirty())) e.preventDefault(); });
for (const n of ['dragover', 'drop']) addEventListener(n, e => e.preventDefault());

/** Command line: two paths compare, three merge (left base right), four add the output file. */
window.native.onOpen(async paths => {
  if (paths.length >= 3) {
    const s = await core('stat', paths[0]).catch(() => null), [left, b, right, output] = paths;
    addTab(s?.dir ? 'foldermerge' : 'merge', { left, base: b, right, output });
  } else if (paths.length === 2) await openPair(paths[0], paths[1]);
  else { const s = await core('stat', paths[0]).catch(() => null); addTab(s?.dir ? 'folder' : 'text', { left: paths[0] }); }
});
addTab('home');
