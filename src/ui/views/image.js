import { h, fill, btn, sep, select, pathBox, core, fail, toast, base, ext, num } from '../lib.js';

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', ico: 'image/x-icon', svg: 'image/svg+xml', avif: 'image/avif' };
export const IMAGES = Object.keys(MIME);

/** Compares two canvases. Used for pictures and for rendered document pages. */
function comparer() {
  let img = { l: null, r: null }, mode = 'side', zoom = 1, tol = 16, mix = 0.5, info = null;
  const stage = h('div.stage'), note = h('span');
  const slider = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: mix, 'aria-label': 'Tỉ lệ trộn', oninput: e => { mix = +e.target.value; draw(); } });
  const tolIn = h('input', { type: 'range', min: 0, max: 128, value: tol, title: 'Dung sai màu', 'aria-label': 'Dung sai màu', oninput: e => { tol = +e.target.value; analyse(); draw(); } });
  const tolLab = h('label.inl', 'Dung sai', tolIn), mixLab = h('label.inl', 'Trái', slider, 'Phải'), zl = h('span.zoom');
  const tools = h('span.group', select([['side', 'Cạnh nhau'], ['diff', 'Điểm khác biệt'], ['blend', 'Chồng mờ'], ['wipe', 'Kéo rèm']], mode, v => { mode = v; draw(); }, 'Kiểu xem'),
    btn('zoomout', '', () => setZoom(zoom / 1.25), { tip: 'Thu nhỏ' }), zl, btn('zoomin', '', () => setZoom(zoom * 1.25), { tip: 'Phóng to' }), btn('', 'Vừa khung', fit), tolLab, mixLab);
  const setZoom = z => { zoom = Math.max(0.05, Math.min(16, z)); draw(); };
  stage.addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); } }, { passive: false });
  stage.addEventListener('scroll', e => { const all = [...stage.querySelectorAll('.ipane')]; for (const o of all) if (o !== e.target && all.includes(e.target)) { o.scrollTop = e.target.scrollTop; o.scrollLeft = e.target.scrollLeft; } }, true);

  function analyse() {
    info = null;
    if (!img.l || !img.r) return;
    const w = Math.max(img.l.width, img.r.width), H = Math.max(img.l.height, img.r.height);
    const px = c => c.getContext('2d').getImageData(0, 0, c.width, c.height).data, a = px(img.l), b = px(img.r), cv = h('canvas', { width: w, height: H }), c = cv.getContext('2d'), out = c.createImageData(w, H), o = out.data;
    let diff = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) {
      const inA = x < img.l.width && y < img.l.height, inB = x < img.r.width && y < img.r.height, i = (y * img.l.width + x) * 4, j = (y * img.r.width + x) * 4, k = (y * w + x) * 4;
      let d = 255;
      if (inA && inB) d = a[i + 3] === 0 && b[j + 3] === 0 ? 0 : Math.max(Math.abs(a[i] - b[j]), Math.abs(a[i + 1] - b[j + 1]), Math.abs(a[i + 2] - b[j + 2]), Math.abs(a[i + 3] - b[j + 3]));
      if (d > tol || (!inA !== !inB)) { diff++; o[k] = 214; o[k + 1] = 84; o[k + 2] = 20; o[k + 3] = 255; }
      else { const g = inA ? 235 - (255 - (a[i] + a[i + 1] + a[i + 2]) / 3) * 0.25 * a[i + 3] / 255 : 235; o[k] = o[k + 1] = o[k + 2] = g; o[k + 3] = 255; }
    }
    c.putImageData(out, 0, 0);
    info = { cv, diff, total: w * H };
  }
  const sized = (c, extra = {}) => { c.style.width = c.width * zoom + 'px'; c.style.height = c.height * zoom + 'px'; Object.assign(c.style, { opacity: '', clipPath: '', ...extra }); c.classList.toggle('crisp', zoom > 2); return c; };
  function draw() {
    zl.textContent = Math.round(zoom * 100) + '%';
    mixLab.hidden = mode !== 'blend' && mode !== 'wipe'; tolLab.hidden = !img.l || !img.r;
    const old = stage.querySelector('.ipane'), pos = old ? [old.scrollTop, old.scrollLeft] : [0, 0], pane = (...k) => h('div.ipane', h('div.ibox', k));
    if (mode === 'side' || !img.l || !img.r) stage.replaceChildren(...['l', 'r'].map(k => pane(img[k] ? sized(img[k]) : h('p', 'Không có ảnh'))));
    else if (mode === 'diff') stage.replaceChildren(pane(sized(info.cv)));
    else {
      const over = mode === 'blend' ? { opacity: mix } : { clipPath: `inset(0 0 0 ${mix * 100}%)` };
      stage.replaceChildren(pane(h('div.overlay', sized(img.l), sized(img.r, over))));
    }
    for (const x of stage.querySelectorAll('.ipane')) { x.scrollTop = pos[0]; x.scrollLeft = pos[1]; }
    const dim = c => c ? `${c.width}×${c.height}` : 'không có';
    note.textContent = !info ? '' : `${info.diff ? `${num(info.diff)} điểm ảnh khác (${(100 * info.diff / info.total).toFixed(2).replace('.', ',')}%)` : 'Không có điểm ảnh nào khác trong mức dung sai'}. Trái ${dim(img.l)}, phải ${dim(img.r)}.`;
  }
  function fit() {
    const w = Math.max(img.l?.width || 1, img.r?.width || 1), H = Math.max(img.l?.height || 1, img.r?.height || 1), sw = stage.clientWidth / (mode === 'side' ? 2 : 1) - 34;
    setZoom(Math.min(sw / w, (stage.clientHeight - 34) / H, 4));
  }
  return { stage, tools, note, set(l, r, refit = true) { img = { l, r }; analyse(); if (refit) fit(); else draw(); }, get diff() { return info?.diff; } };
}

const pair = (p, title, reload, kinds) => {
  const path = { l: p.left || '', r: p.right || '' };
  const mk = k => pathBox(`${title} bên ${k === 'l' ? 'trái' : 'phải'}`, path[k], kinds || 'file', v => { path[k] = v; reload(); });
  const boxes = { l: mk('l'), r: mk('r') };
  return { path, row: h('div.pathrow', boxes.l, boxes.r), swap() { [path.l, path.r] = [path.r, path.l]; boxes.l.set(path.l); boxes.r.set(path.r); reload(); } };
};

export function imageView(p, ctx) {
  let alive = true, seq = 0;
  const c = comparer(), P = pair(p, 'Ảnh', load), status = h('div.status', c.note);
  const el = h('div.view', h('div.toolbar', c.tools, sep(), btn('swap', '', P.swap, { tip: 'Đổi hai bên' }), btn('reload', '', load, { tip: 'Nạp lại (F5)' }), btn('', 'Hex', () => ctx.open('hex', { left: P.path.l, right: P.path.r }))), P.row, c.stage, status);
  async function read(path) {
    if (!path) return null;
    const url = URL.createObjectURL(new Blob([await core('readBytes', path)], { type: MIME[ext(path)] || 'image/png' }));
    try {
      const im = new Image(); im.src = url;
      await im.decode().catch(() => { throw new Error('Không đọc được ảnh: ' + base(path)); });
      const w = im.naturalWidth || 512, H = im.naturalHeight || 512;
      if (w * H > 12e7) throw new Error('Ảnh quá lớn để so từng điểm.');
      const cv = h('canvas', { width: w, height: H });
      cv.getContext('2d', { willReadFrequently: true }).drawImage(im, 0, 0, w, H);
      return cv;
    } finally { URL.revokeObjectURL(url); }
  }
  async function load() {
    const my = ++seq;
    ctx.setTitle(base(P.path.l) === base(P.path.r) ? base(P.path.l) || 'Ảnh' : `${base(P.path.l)} ↔ ${base(P.path.r)}`);
    try { const [a, b] = await Promise.all([read(P.path.l), read(P.path.r)]); if (!alive || my !== seq) return; c.set(a, b); ctx.remember({ type: 'image', left: P.path.l, right: P.path.r }); } catch (e) { fail(e); }
  }
  load();
  return { el, dirty: () => false, key(e) { if (e.key === 'F5') { load(); return true; } }, destroy() { alive = false; } };
}

let pdfjs;
async function lib() {
  if (!pdfjs) { pdfjs = await import(new URL('pdfjs/pdf.min.mjs', location.href).href); pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs/pdf.worker.min.mjs', location.href).href; }
  return pdfjs;
}

/** Page-by-page visual comparison of PDFs, and of Office files rendered through Microsoft Office. */
export function pagesView(p, ctx) {
  let alive = true, seq = 0, doc = { l: null, r: null }, n = 1;
  const c = comparer(), P = pair(p, 'PDF / Word / PowerPoint', load), status = h('div.status');
  const pageIn = h('input.pageno', { type: 'number', min: 1, value: 1, 'aria-label': 'Số trang', onchange: e => show(+e.target.value) }), of = h('span');
  const count = () => Math.max(doc.l?.numPages || 0, doc.r?.numPages || 0);
  const el = h('div.view', h('div.toolbar', btn('left', '', () => show(n - 1), { tip: 'Trang trước (PageUp)' }), pageIn, of, btn('right', '', () => show(n + 1), { tip: 'Trang sau (PageDown)' }), btn('search', 'Trang khác kế tiếp', nextDiff, { title: 'F8' }), sep(), c.tools, sep(), btn('swap', '', P.swap, { tip: 'Đổi hai bên' }), btn('', 'So chữ', () => ctx.open('text', { left: P.path.l, right: P.path.r }))), P.row, c.stage, status);

  async function open(path) {
    const L = await lib(), file = await core('toPdf', path), at = s => new URL('pdfjs/' + s + '/', location.href).href;
    return L.getDocument({ data: await core('readBytes', file), isEvalSupported: false, cMapUrl: at('cmaps'), cMapPacked: true, standardFontDataUrl: at('standard_fonts'), wasmUrl: at('wasm'), iccUrl: at('iccs') }).promise
      .catch(e => { throw new Error(e.name === 'PasswordException' ? 'PDF này được bảo vệ bằng mật khẩu.' : 'Không đọc được PDF: ' + e.message); });
  }
  async function render(d, i) {
    if (!d || i > d.numPages) return null;
    const page = await d.getPage(i), vp = page.getViewport({ scale: 1.6 }), cv = h('canvas', { width: Math.ceil(vp.width), height: Math.ceil(vp.height) });
    await page.render({ canvas: cv, canvasContext: cv.getContext('2d', { willReadFrequently: true }), viewport: vp }).promise;
    return cv;
  }
  async function load() {
    const my = ++seq;
    ctx.setTitle('Trang: ' + (base(P.path.l) || 'tài liệu'));
    if (!P.path.l || !P.path.r) return fill(status, h('span', 'Chọn hai tài liệu. File Office cần Microsoft Office trên máy này.'));
    fill(status, h('span', 'Đang mở tài liệu…'));
    try {
      const l = await open(P.path.l), r = await open(P.path.r);
      if (!alive || my !== seq) return;
      doc = { l, r }; ctx.remember({ type: 'pages', left: P.path.l, right: P.path.r });
      await show(1, true);
    } catch (e) { fill(status, h('span.tag.bad', e.message)); fail(e); }
  }
  let turn = 0;
  async function show(i, refit) {
    if (!count()) return;
    n = Math.max(1, Math.min(count(), i || 1));
    pageIn.value = n; pageIn.max = count(); of.textContent = '/ ' + count();
    const t = ++turn;
    try {
      const [a, b] = [await render(doc.l, n), await render(doc.r, n)];
      if (!alive || t !== turn) return;
      c.set(a, b, refit);
      fill(status, h('b', `Trang ${n}`), c.note, doc.l.numPages !== doc.r.numPages && h('span.tag', `Số trang khác nhau: ${doc.l.numPages} và ${doc.r.numPages}`));
    } catch (e) { fail(e); }
  }
  async function nextDiff() {
    for (let i = n + 1; i <= count(); i++) { await show(i); if (!alive) return; if (c.diff !== 0) return; }
    toast('Không còn trang khác nhau phía sau.');
  }
  load();
  return { el, dirty: () => false, key(e) { if (e.key === 'F8') { nextDiff(); return true; } if (e.key === 'F5') { load(); return true; } if (e.key === 'PageDown' || e.key === 'PageUp') { show(n + (e.key === 'PageDown' ? 1 : -1)); return true; } }, destroy() { alive = false; doc.l?.loadingTask.destroy(); doc.r?.loadingTask.destroy(); } };
}
