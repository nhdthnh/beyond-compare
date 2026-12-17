// Small DOM helpers shared by every view.
const native = window.native;

/** h('div.row.on', { onclick, title }, ...children) */
export function h(sel, props, ...kids) {
  const [tag, ...cls] = sel.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (props instanceof Node || typeof props !== 'object' || Array.isArray(props)) { kids.unshift(props); props = null; }
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && !['list', 'role'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return el;
}

/** replaceChildren that skips null / false, so callers can write `cond && node`. */
export const fill = (el, ...kids) => el.replaceChildren(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));

const ICONS = {
  open: 'M3 6h6l2 2h10v11H3z', folder: 'M3 6h6l2 2h10v11H3z', file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  next: 'M12 5v13M6 12l6 6 6-6', prev: 'M12 19V6M6 12l6-6 6 6', right: 'M4 12h15M13 6l6 6-6 6', left: 'M20 12H5M11 6l-6 6 6 6',
  swap: 'M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4', reload: 'M20 12a8 8 0 1 1-2.5-5.8M20 3v5h-5', save: 'M4 4h13l3 3v13H4zM8 4v5h7V4M8 20v-6h8v6',
  filter: 'M3 5h18l-7 8v6l-4-2v-4z', rules: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4', report: 'M6 3h9l4 4v14H6zM9 12h7M9 16h7', sync: 'M4 9h13l-3-4M20 15H7l3 4',
  trash: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13', plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6L6 18', chev: 'M9 6l6 6-6 6', down: 'M6 9l6 6 6-6',
  pages: 'M4 4h7v16H4zM13 4h7v16h-7z', expand: 'M4 8l8 5 8-5M4 14l8 5 8-5', home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', zoomin: 'M12 6v12M6 12h12', zoomout: 'M6 12h12', theme: 'M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z', search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L21 21',
};
export function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', ICONS[name]);
  s.append(p);
  return s;
}
export const btn = (ic, label, onclick, o = {}) => h('button.btn' + (o.cls ? '.' + o.cls : ''), { type: 'button', onclick, title: o.title || (label ? '' : o.tip) || label, 'aria-label': label || o.tip }, ic && icon(ic), label && h('span', label));
export const sep = () => h('span.sep');
export const check = (label, checked, onchange) => h('label.check', h('input', { type: 'checkbox', checked, onchange: e => onchange(e.target.checked) }), label);
export const select = (options, value, onchange, title) => h('select', { title, 'aria-label': title, onchange: e => onchange(e.target.value) },
  options.map(([v, t]) => h('option', { value: v, selected: v === value }, t)));

// ---- settings, formatting, paths ------------------------------------------------------------------

export const store = {
  get(k, d) { try { const v = localStorage.getItem('sd.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { localStorage.setItem('sd.' + k, JSON.stringify(v)); },
};
export const base = p => (p || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop();
export const ext = p => { const b = base(p), i = b.lastIndexOf('.'); return i > 0 ? b.slice(i + 1).toLowerCase() : ''; };
export const pjoin = (root, rel) => rel ? root.replace(/[\\/]+$/, '') + '\\' + rel.replace(/\//g, '\\') : root;
export const num = n => n.toLocaleString('vi-VN');
export function size(n) {
  if (n < 1024) return n + ' B';
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < 3);
  return n.toFixed(n < 10 ? 1 : 0).replace('.', ',') + ' ' + u[i];
}
const two = n => String(n).padStart(2, '0');
export const when = ms => { if (!ms) return ''; const d = new Date(ms); return `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`; };
export const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---- calls to the worker ----------------------------------------------------------------------------

export class Cancelled extends Error {}
const progressFns = new Map();
native.onProgress(p => progressFns.get(p.token)?.(p));
let tokens = 0;

export async function core(method, ...args) {
  const r = await native.core(method, args);
  if (!r.ok) throw new Error(r.error);
  return r.result;
}
/** Like core(), with a cancellable progress strip inside `host`. */
export async function coreBusy(host, method, ...args) {
  const token = 't' + ++tokens, text = h('span', 'Đang xử lý…'), bar = h('i');
  const strip = h('div.busy', h('div.busybar', bar), text, h('button.btn', { type: 'button', onclick: () => native.cancel(token) }, 'Huỷ'));
  progressFns.set(token, p => {
    text.textContent = `${p.phase}: ${num(p.done)}${p.total ? ' / ' + num(p.total) : ''}`;
    bar.style.width = p.total ? 100 * p.done / p.total + '%' : '30%';
  });
  const timer = setTimeout(() => host.append(strip), 250);
  try {
    const r = await native.core(method, args, token);
    if (r.cancelled) throw new Cancelled('Đã huỷ');
    if (!r.ok) throw new Error(r.error);
    return r.result;
  } finally { clearTimeout(timer); strip.remove(); progressFns.delete(token); }
}

// ---- overlays ---------------------------------------------------------------------------------------

export function toast(msg, bad) {
  const t = h('div.toast' + (bad ? '.bad' : ''), { role: 'status' }, msg);
  document.querySelector('#toasts').append(t);
  setTimeout(() => t.remove(), bad ? 9000 : 3500);
}
export const fail = e => { if (!(e instanceof Cancelled)) { console.error(e); toast(e.message, true); } };

/** buttons: [[value, label, kind]]. Resolves with the value, or null when dismissed. */
export function modal(title, body, buttons, wide) {
  return new Promise(res => {
    const d = h('dialog' + (wide ? '.wide' : ''), h('form', { method: 'dialog' }, h('h2', title), h('div.mbody', body),
      h('div.mbtns', buttons.map(([v, l, k]) => h('button.btn' + (k ? '.' + k : ''), { value: v, formNoValidate: true, autofocus: k === 'primary' }, l)))));
    d.addEventListener('close', () => { d.remove(); res(d.returnValue || null); });
    document.body.append(d);
    d.showModal();
  });
}
export const confirm = async (title, text, yes = 'Tiếp tục', danger) => await modal(title, h('p', text), [['', 'Huỷ'], ['yes', yes, danger ? 'danger' : 'primary']]) === 'yes';
export async function prompt(title, value, yes = 'OK') {
  const i = h('input.wideinput', { value, autofocus: true });
  setTimeout(() => i.select());
  return await modal(title, i, [['', 'Huỷ'], ['yes', yes, 'primary']]) === 'yes' ? i.value : null;
}

let openPop;
export function closePop() { openPop?.remove(); openPop = null; }
/** Popover anchored to an element or to { x, y }. */
export function pop(anchor, content, cls = '') {
  closePop();
  const p = openPop = h('div.pop' + (cls ? '.' + cls : ''), content);
  document.body.append(p);
  const r = anchor instanceof Element ? anchor.getBoundingClientRect() : { left: anchor.x, bottom: anchor.y };
  p.style.left = Math.max(6, Math.min(r.left, innerWidth - p.offsetWidth - 6)) + 'px';
  p.style.top = Math.max(6, Math.min(r.bottom + 4, innerHeight - p.offsetHeight - 6)) + 'px';
  return p;
}
/** items: [label, fn, hint] | null for a divider; falsy fn = disabled */
export function menu(anchor, items) {
  const p = pop(anchor, items.map(it => it ? h('button.mi', { type: 'button', disabled: !it[1], onclick: () => { closePop(); it[1](); } }, h('span', it[0]), it[2] && h('kbd', it[2])) : h('hr')), 'menu');
  p.querySelector('button:not(:disabled)')?.focus();
  p.addEventListener('keydown', e => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    const b = [...p.querySelectorAll('button:not(:disabled)')], i = b.indexOf(document.activeElement);
    b[(i + (e.key === 'ArrowDown' ? 1 : b.length - 1)) % b.length].focus();
  });
}
addEventListener('mousedown', e => { if (openPop && !openPop.contains(e.target)) closePop(); }, true);
addEventListener('keydown', e => { if (e.key === 'Escape' && openPop) { closePop(); e.stopPropagation(); } }, true);

// ---- path inputs ------------------------------------------------------------------------------------

/** Text box + browse button that also accepts dropped files. kind: 'file' | 'folder' | 'any' */
export function pathBox(label, value, kind, onpick) {
  const input = h('input.path', { value: value || '', placeholder: label, 'aria-label': label, spellcheck: false, onchange: () => set(input.value) });
  const set = v => { v = v.trim().replace(/^"(.*)"$/, '$1').replace(/\//g, '\\'); input.value = v; onpick(v); };
  const pick = async k => { const p = await native.pick(k, input.value); if (p) set(p); };
  const el = h('div.pathbox', input,
    kind !== 'folder' && h('button.btn', { type: 'button', title: 'Chọn file', 'aria-label': 'Chọn file: ' + label, onclick: () => pick('file') }, icon('file')),
    kind !== 'file' && h('button.btn', { type: 'button', title: 'Chọn thư mục', 'aria-label': 'Chọn thư mục: ' + label, onclick: () => pick('folder') }, icon('folder')));
  dropTarget(el, set);
  el.set = v => { input.value = v || ''; };
  el.focusInput = () => input.focus();
  return el;
}
export function dropTarget(el, fn) {
  el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('drop'); });
  el.addEventListener('dragleave', () => el.classList.remove('drop'));
  el.addEventListener('drop', e => {
    e.preventDefault(); e.stopPropagation(); el.classList.remove('drop');
    const f = e.dataTransfer.files[0];
    if (f) fn(native.pathOf(f));
  });
}

export async function saveReport(name, content, kind = 'html') {
  const p = await native.saveAs(name, [{ name: kind.toUpperCase(), extensions: [kind] }]);
  if (!p) return;
  await core('writeFile', p, content);
  toast('Đã lưu ' + p);
}
export const reportPage = (title, body) => `<!DOCTYPE html><html lang="vi"><meta charset="utf-8"><title>${esc(title)}</title><style>
body{font:13px/1.5 "Segoe UI",sans-serif;margin:24px;color:#1d2420}table{border-collapse:collapse;width:100%}td,th{border:1px solid #d5d9d0;padding:2px 8px;text-align:left;vertical-align:top}
.code td{font-family:Consolas,monospace;white-space:pre-wrap;word-break:break-all;border-width:0 1px}.n{color:#7b857d;width:1%;text-align:right}
.t1{background:#e3e9f0}.t2{background:#fbeccb}.t3{background:#e9e0f7}.t4{background:#d3efe8}b{background:#f2c462;font-weight:inherit}</style><h1>${esc(title)}</h1>${body}</html>`;

// ---- virtual list -----------------------------------------------------------------------------------

/** Fixed-height virtual rows. Works for tens of millions of rows by scaling the scrollbar. */
export class VList {
  constructor({ rowH, render, label }) {
    this.rowH = rowH; this.render = render; this.count = 0; this.top = 0;
    this.sizer = h('div.vsizer'); this.win = h('div.vwin');
    this.el = h('div.vlist', { tabIndex: 0, 'aria-label': label, onscroll: () => this.onscroll() }, this.sizer, this.win);
    this.el.addEventListener('wheel', e => { if (this.scaled && e.deltaY && !e.ctrlKey) { e.preventDefault(); this.scrollTo(this.top + e.deltaY / this.rowH); } }, { passive: false });
    this.ro = new ResizeObserver(() => this.setCount(this.count));
    this.ro.observe(this.el);
  }
  get page() { return this.el.clientHeight / this.rowH; }
  setCount(n) {
    this.count = n;
    const full = n * this.rowH;
    this.h = Math.min(full, 8e6); this.scaled = full > 8e6;
    this.sizer.style.height = this.h + 'px';
    this.onscroll();
  }
  onscroll() {
    const vh = this.el.clientHeight, st = this.el.scrollTop;
    if (!this.scaled) this.top = st / this.rowH;
    else if (st !== this.expect) this.top = st / Math.max(1, this.h - vh) * (this.count - this.page);
    this.draw();
  }
  scrollTo(row) {
    row = Math.max(0, Math.min(row, this.count - this.page));
    if (!this.scaled) { this.el.scrollTop = row * this.rowH; return; }
    this.top = row;
    this.el.scrollTop = row / (this.count - this.page) * (this.h - this.el.clientHeight);
    this.expect = this.el.scrollTop;
    this.draw();
  }
  reveal(i) { if (i < this.top) this.scrollTo(i); else if (i + 1 > this.top + this.page) this.scrollTo(i + 1 - this.page); }
  center(i) { this.scrollTo(i - this.page / 2 + 0.5); }
  draw() {
    const a = Math.max(0, Math.floor(this.top) - 4), b = Math.min(this.count, Math.ceil(this.top + this.page) + 4), rows = [];
    for (let i = a; i < b; i++) rows.push(this.render(i));
    this.win.replaceChildren(...rows);
    this.win.style.transform = `translateY(${this.el.scrollTop - (this.top - a) * this.rowH}px)`;
    this.ondraw?.();
  }
  destroy() { this.ro.disconnect(); }
}

/** Vertical strip showing where differences are. segments: [from, to, cssVar][] in 0..1 */
export class Overview {
  constructor(onjump) {
    this.cv = h('canvas'); this.vp = h('div.ovp');
    this.el = h('div.overview', { title: 'Toàn cảnh khác biệt, bấm để nhảy tới' }, this.cv, this.vp);
    const jump = e => { const r = this.el.getBoundingClientRect(); onjump(Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))); };
    this.el.addEventListener('pointerdown', e => { this.el.setPointerCapture(e.pointerId); jump(e); this.drag = true; });
    this.el.addEventListener('pointermove', e => this.drag && jump(e));
    this.el.addEventListener('pointerup', () => { this.drag = false; });
    this.segs = [];
    this.ro = new ResizeObserver(() => this.paint());
    this.ro.observe(this.el);
  }
  set(segs) { this.segs = segs; this.paint(); }
  view(a, b) { this.vp.style.top = a * 100 + '%'; this.vp.style.height = Math.max(0.5, (b - a) * 100) + '%'; }
  paint() {
    const w = this.cv.width = this.el.clientWidth, H = this.cv.height = this.el.clientHeight, c = this.cv.getContext('2d'), css = getComputedStyle(document.documentElement);
    const col = {};
    for (const [a, b, v] of this.segs) { c.fillStyle = col[v] ||= css.getPropertyValue(v); c.fillRect(2, Math.floor(a * H), w - 4, Math.max(2, (b - a) * H)); }
  }
  destroy() { this.ro.disconnect(); }
}
export const TYPE_VAR = ['', '--minor-s', '--chg-s', '--lonly-s', '--ronly-s'];
