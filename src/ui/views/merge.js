import { h, fill, btn, sep, pathBox, core, fail, toast, confirm, base } from '../lib.js';
import { Editor, Decoration, Spacer, StateField, StateEffect, EditorView, syncScroll } from '../editor.js';
import { merge3, chunkLines } from '../../core/diff.js';

const setRanges = StateEffect.define();
// Offsets where each chunk starts in the output, plus the end. Edits at a boundary belong to the chunk before it.
const rangeField = StateField.define({
  create: () => [0],
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setRanges)) return e.value;
    return tr.docChanged ? v.map((p, i) => i ? tr.changes.mapPos(p, 1) : 0) : v;
  },
});
const KIND = { left: 'ln-left', right: 'ln-right', both: 'ln-minor', conflict: 'ln-conf' };
const joinNL = lines => lines.map(l => l + '\n').join('');

export function mergeView(p, ctx) {
  const P = { l: { path: p.left || '', name: 'Trái (của tôi)' }, b: { path: p.base || '', name: 'Gốc (bản chung)' }, r: { path: p.right || '', name: 'Phải (của họ)' } };
  let out = p.output || '', chunks = [], choice = [], cur = -1, meta = { encoding: 'utf8', eol: '\r\n' }, alive = true, changed = false, quiet = false, seq = 0;

  const top = h('div.panes.three'), status = h('div.status'), outHost = h('div.edhost');
  for (const k of ['l', 'b', 'r']) {
    const s = P[k];
    s.box = pathBox(s.name, s.path, 'file', async v => { if (!await okToDiscard()) return s.box.set(s.path); s.path = v; load(); });
    s.host = h('div.edhost');
    s.ed = new Editor({
      parent: s.host, readonly: true, label: s.name, onscroll: () => sync(s.ed),
      extensions: EditorView.domEventHandlers({ mousedown: (e, v) => { const pos = v.posAtCoords({ x: e.clientX, y: e.clientY }); if (pos !== null) { const ln = v.state.doc.lineAt(pos).number - 1, i = chunks.findIndex(c => c.kind !== 'same' && ln >= c[k][0] && ln < c[k][1]); if (i >= 0) select(i, false); } } }),
    });
    top.append(h('div.pane', h('div.panehead', s.box), s.host));
  }
  const sync = syncScroll(() => [P.l.ed, P.b.ed, P.r.ed]);
  const ed = new Editor({ parent: outHost, readonly: false, label: 'Kết quả gộp', extensions: rangeField, keys: [{ key: 'Mod-s', run: () => { save(); return true; } }], onchange: () => { if (!quiet) { changed = true; paintOut(); ctx.dirtyChanged(); } } });
  const outBox = pathBox('File kết quả', out, 'file', v => { out = v; });
  const take = (ic, label, c) => btn(ic, label, () => choose(c));
  const el = h('div.view',
    h('div.toolbar', btn('prev', '', () => next(-1), { tip: 'Xung đột trước (Shift+F8)' }), btn('next', 'Xung đột kế', () => next(1), { title: 'F8' }), sep(),
      take('', 'Lấy trái', 'left'), take('', 'Lấy gốc', 'base'), take('', 'Lấy phải', 'right'), take('', 'Trái rồi phải', 'lr'), take('', 'Phải rồi trái', 'rl'), sep(),
      btn('reload', '', async () => { if (await okToDiscard()) load(); }, { tip: 'Gộp lại từ đầu (F5)' })),
    h('div.mergesplit', top, h('div.pane.outpane', h('div.panehead', h('b', 'Kết quả'), outBox, btn('save', 'Lưu', () => save(), { cls: 'primary', title: 'Ctrl+S' })), outHost)), status);

  const okToDiscard = async () => !changed || confirm('Bỏ kết quả gộp chưa lưu?', 'Các lựa chọn và chỉnh sửa ở khung Kết quả sẽ mất.', 'Bỏ thay đổi', true);

  async function load() {
    const my = ++seq;
    ctx.setTitle('Gộp: ' + (base(out) || base(P.l.path) || 'văn bản'));
    if (!P.l.path || !P.b.path || !P.r.path) { fill(status, h('span', 'Chọn đủ ba file: trái, gốc, phải.')); return; }
    try {
      const d = await Promise.all(['l', 'b', 'r'].map(k => core('readText', P[k].path)));
      if (!alive || my !== seq) return;
      ['l', 'b', 'r'].forEach((k, i) => { P[k].lines = d[i].text.split('\n'); P[k].ed.load(d[i].text, d[i].converted ? '' : base(P[k].path), true).catch(() => {}); });
      const conv = d.some(x => x.converted);
      meta = conv ? { encoding: 'utf8', eol: '\r\n' } : { encoding: d[0].encoding, eol: d[0].eol };
      if (conv) toast('Đây là tài liệu: kết quả gộp là văn bản thuần, hãy lưu thành .txt.');
      P.conv = conv;
      chunks = merge3(P.b.lines, P.l.lines, P.r.lines); choice = chunks.map(() => null); cur = -1;
      const parts = chunks.map(c => joinNL(linesOf(c, null))), at = [0];
      for (const x of parts) at.push(at[at.length - 1] + x.length);
      quiet = true;
      await ed.load(parts.join(''), conv ? '' : base(P.l.path), false);
      ed.view.dispatch({ effects: setRanges.of(at) });
      quiet = false; changed = false;
      paint(); ctx.dirtyChanged();
      ctx.remember({ type: 'merge', left: P.l.path, base: P.b.path, right: P.r.path, output: out });
      next(1);
    } catch (e) { quiet = false; fail(e); }
  }
  const linesOf = (c, ch) => chunkLines(c, ch, P.b.lines, P.l.lines, P.r.lines, ['trái', 'gốc', 'phải']);

  function paint() {
    for (const k of ['l', 'b', 'r']) {
      const doc = P[k].ed.view.state.doc, deco = [];
      chunks.forEach((c, i) => {
        const [a, b] = c[k], H = Math.max(c.l[1] - c.l[0], c.b[1] - c.b[0], c.r[1] - c.r[0]);
        if (c.kind !== 'same') for (let n = a; n < b; n++) deco.push(Decoration.line({ class: KIND[c.kind] + (i === cur ? ' ln-cur' : '') }).range(doc.line(n + 1).from));
        const gap = H - (b - a);
        if (gap) deco.push(b < doc.lines ? Decoration.widget({ widget: new Spacer(gap), block: true, side: -1 }).range(doc.line(b + 1).from) : Decoration.widget({ widget: new Spacer(gap), block: true, side: 1 }).range(doc.length));
      });
      P[k].ed.decorate(deco);
    }
    paintOut();
  }
  const open = i => { if (chunks[i].kind !== 'conflict') return false; const at = ed.view.state.field(rangeField); return /^<<<<<<< /m.test(ed.view.state.doc.sliceString(at[i], at[i + 1])); };
  function paintOut() {
    const at = ed.view.state.field(rangeField), doc = ed.view.state.doc, deco = [];
    let left = 0;
    chunks.forEach((c, i) => {
      if (c.kind === 'same') return;
      const un = open(i);
      if (un) left++;
      const cls = (un ? 'ln-conf' : { left: 'ln-left', right: 'ln-right', lr: 'ln-minor', rl: 'ln-minor', base: 'ln-minor' }[choice[i]] || (c.kind === 'conflict' ? 'ln-minor' : KIND[c.kind])) + (i === cur ? ' ln-cur' : '');
      for (let q = at[i]; q < at[i + 1];) { const l = doc.lineAt(q); if (l.from >= at[i]) deco.push(Decoration.line({ class: cls }).range(l.from)); q = l.to + 1; }
    });
    ed.decorate(deco);
    const total = chunks.filter(c => c.kind === 'conflict').length;
    fill(status, h('b', left ? `Còn ${left}/${total} xung đột` : total ? 'Đã xử lý hết xung đột' : 'Không có xung đột'),
      h('span.key.k3', `${chunks.filter(c => c.kind === 'left').length} đoạn lấy từ trái`), h('span.key.k4', `${chunks.filter(c => c.kind === 'right').length} đoạn lấy từ phải`), h('span.key.k5', `${total} xung đột`));
    return left;
  }
  function select(i, scroll = true) {
    cur = i; paint();
    const c = chunks[i], k = c.l[0] < c.l[1] ? 'l' : c.r[0] < c.r[1] ? 'r' : 'b';
    if (scroll) P[k].ed.showLine(c[k][0]);
    ed.showLine(ed.view.state.doc.lineAt(ed.view.state.field(rangeField)[i]).number - 1);
  }
  function next(d) {
    // Unresolved conflicts first; once they are done, step through every change.
    const left = chunks.some((_, i) => open(i)), ok = i => left ? open(i) : chunks[i].kind !== 'same';
    for (let i = cur < 0 && d < 0 ? chunks.length - 1 : cur + d; i >= 0 && i < chunks.length; i += d) if (ok(i)) return select(i);
    if (cur >= 0) toast('Không còn mục nào theo hướng này.');
  }
  function choose(c) {
    if (cur < 0) return toast('Chọn một đoạn trước (F8 hoặc bấm vào đoạn).');
    const at = ed.view.state.field(rangeField), text = joinNL(linesOf(chunks[cur], c)), d = text.length - (at[cur + 1] - at[cur]);
    choice[cur] = c;
    ed.view.dispatch({ changes: { from: at[cur], to: at[cur + 1], insert: text }, effects: setRanges.of(at.map((x, i) => i > cur ? x + d : x)) });
    paint();
  }
  async function save() {
    if (!chunks.length) return false;
    const left = paintOut();
    if (left && !await confirm('Vẫn còn xung đột', `Còn ${left} đoạn chưa xử lý. File lưu ra sẽ chứa dấu <<<<<<< và >>>>>>>.`, 'Vẫn lưu', true)) return false;
    try {
      let path = out;
      if (!path) path = await window.native.saveAs(P.conv ? 'ket-qua.txt' : base(P.l.path));
      if (!path) return false;
      if (P.conv && !/\.(txt|md)$/i.test(path)) { toast('Kết quả là văn bản thuần, không ghi đè lên tài liệu được. Hãy chọn tên .txt.', true); return false; }
      const exists = path !== p.output && out && await core('stat', path);
      if (exists && !await confirm('Ghi đè file kết quả?', path, 'Ghi đè', true)) return false;
      await core('saveText', { path, text: ed.text.replace(/\n$/, ''), ...meta, force: true });
      out = p.output = path; outBox.set(path); changed = false; ctx.dirtyChanged();
      toast('Đã lưu ' + path);
      return true;
    } catch (e) { fail(e); return false; }
  }
  load();
  return {
    el, dirty: () => changed, saveAll: save,
    key(e) {
      if (e.key === 'F8') { next(e.shiftKey ? -1 : 1); return true; }
      if (e.key === 'F5') { okToDiscard().then(ok => ok && load()); return true; }
      if (e.ctrlKey && e.key === 's') { save(); return true; }
    },
    shown() { for (const k of ['l', 'b', 'r']) P[k].ed.view.requestMeasure(); },
    destroy() { alive = false; for (const k of ['l', 'b', 'r']) P[k].ed.destroy(); ed.destroy(); },
  };
}
