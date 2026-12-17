// CodeMirror setup shared by the text compare and merge views.
import { EditorState, StateField, StateEffect, Compartment } from '@codemirror/state';
import { EditorView, Decoration, WidgetType, keymap, lineNumbers, drawSelection, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, gutter, GutterMarker, ViewPlugin } from '@codemirror/view';
import { history, historyKeymap, defaultKeymap, indentWithTab } from '@codemirror/commands';
import { search, searchKeymap, highlightSelectionMatches, gotoLine } from '@codemirror/search';
import { HighlightStyle, syntaxHighlighting, bracketMatching, indentOnInput, LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { tags as t } from '@lezer/highlight';

export { EditorView, Decoration, StateField, StateEffect, EditorState };
export const LINE_H = 20;

const syntax = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword], color: 'var(--syn-kw)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--syn-str)' },
  { tag: [t.comment, t.meta], color: 'var(--syn-com)', fontStyle: 'italic' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--syn-num)' },
  { tag: [t.typeName, t.className, t.tagName, t.namespace], color: 'var(--syn-type)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.attributeName, t.propertyName], color: 'var(--syn-fn)' },
  { tag: t.heading, fontWeight: 'bold' }, { tag: t.link, textDecoration: 'underline' },
]);

const phrases = EditorState.phrases.of({
  Find: 'Tìm', Replace: 'Thay bằng', next: 'tiếp', previous: 'trước', all: 'chọn hết', 'match case': 'phân biệt hoa thường', 'by word': 'nguyên từ', regexp: 'regex',
  replace: 'thay', 'replace all': 'thay hết', close: 'đóng', 'Go to line': 'Tới dòng', go: 'đi',
});

/** Invisible filler, so both sides stay aligned. Optionally carries a button. */
export class Spacer extends WidgetType {
  constructor(lines, key = '', make = null) { super(); this.lines = lines; this.key = key; this.make = make; }
  eq(o) { return o.lines === this.lines && o.key === this.key; }
  get estimatedHeight() { return this.lines * LINE_H; }
  toDOM() {
    const d = document.createElement('div');
    d.className = 'cm-spacer'; d.style.height = this.lines * LINE_H + 'px';
    if (this.make) d.append(this.make());
    return d;
  }
  ignoreEvent() { return true; }
}
export class Fold extends WidgetType {
  constructor(n, open) { super(); this.n = n; this.open = open; }
  eq(o) { return o.n === this.n; }
  get estimatedHeight() { return LINE_H; }
  toDOM() {
    const d = document.createElement('div');
    d.className = 'cm-fold'; d.textContent = `⋯ ${this.n} dòng giống nhau, bấm để mở`; d.style.height = LINE_H + 'px';
    d.onmousedown = e => { e.preventDefault(); this.open(); };
    return d;
  }
  ignoreEvent() { return true; }
}
class ElMarker extends GutterMarker {
  constructor(key, make) { super(); this.key = key; this.make = make; }
  eq(o) { return o.key === this.key; }
  toDOM() { return this.make(); }
}

const setDeco = StateEffect.define();
const decoField = StateField.define({
  create: () => Decoration.none,
  update(v, tr) {
    v = v.map(tr.changes);
    for (const e of tr.effects) if (e.is(setDeco)) v = e.value;
    return v;
  },
  provide: f => EditorView.decorations.from(f),
});

/**
 * opts: { parent, text, readonly, name, onchange, onscroll, keys, buttons(lineNo) -> {key, make}|null, marks(lineNo, text) -> [from,to,class][], extensions }
 */
export class Editor {
  constructor(o) {
    this.lang = new Compartment(); this.ro = new Compartment(); this.o = o;
    const inline = o.marks && ViewPlugin.define(view => ({
      deco: this.inlineMarks(view),
      update(u) { if (u.docChanged || u.viewportChanged || u.transactions.some(x => x.effects.some(e => e.is(setDeco)))) this.deco = this.build(u.view); },
      build: v => this.inlineMarks(v),
    }), { decorations: p => p.deco });
    this.extensions = [
      o.keys ? keymap.of(o.keys) : [],
      lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(), drawSelection(), indentOnInput(), bracketMatching(), highlightActiveLine(), highlightSelectionMatches(),
      syntaxHighlighting(syntax), search({ top: true }), phrases, decoField,
      keymap.of([{ key: 'Ctrl-g', run: gotoLine }, ...defaultKeymap.filter(k => !/^(Alt-Arrow|Mod-Alt)/.test(k.key || '')), ...searchKeymap.filter(k => k.key !== 'Mod-g' && k.key !== 'F3'), ...historyKeymap, indentWithTab]),
      o.buttons ? gutter({ class: 'cm-actions', lineMarker: (v, l) => { const b = o.buttons(v.state.doc.lineAt(l.from).number - 1); return b ? new ElMarker(b.key, b.make) : null; }, lineMarkerChange: u => u.transactions.some(x => x.effects.some(e => e.is(setDeco))), initialSpacer: () => new ElMarker('', () => document.createElement('span')) }) : [],
      inline || [], o.extensions || [],
      EditorView.updateListener.of(u => { if (u.docChanged) o.onchange?.(u); }),
      EditorView.contentAttributes.of({ 'aria-label': o.label || 'Văn bản', spellcheck: 'false' }),
      this.lang.of([]), this.ro.of(this.roExt(o.readonly)),
    ];
    this.view = new EditorView({ parent: o.parent, state: this.makeState(o.text || '') });
    this.view.scrollDOM.addEventListener('scroll', () => o.onscroll?.());
  }
  makeState(text) { return EditorState.create({ doc: text, extensions: this.extensions }); }
  roExt(r) { return r ? [EditorState.readOnly.of(true)] : []; }
  inlineMarks(view) {
    const out = [];
    for (const { from, to } of view.visibleRanges) {
      for (let p = from; p <= to;) {
        const l = view.state.doc.lineAt(p);
        for (const [a, b, c] of this.o.marks(l.number - 1, l.text) || []) if (a < b && b <= l.length) out.push(Decoration.mark({ class: c }).range(l.from + a, l.from + b));
        p = l.to + 1;
      }
    }
    return Decoration.set(out, true);
  }
  get text() { return this.view.state.doc.toString(); }
  get lines() { return this.text.split('\n'); }
  /** Replaces everything, including undo history. */
  async load(text, name, readonly) {
    this.view.setState(this.makeState(text));
    this.view.dispatch({ effects: this.ro.reconfigure(this.roExt(readonly)) });
    const d = name && text.length < 3e6 && LanguageDescription.matchFilename(languages, name);
    if (!d) return;
    const token = this.loading = {};
    const sup = await d.load();
    if (this.loading === token) this.view.dispatch({ effects: this.lang.reconfigure(sup) });
  }
  decorate(ranges) { this.view.dispatch({ effects: setDeco.of(Decoration.set(ranges, true)) }); }
  /** Replace whole lines [from, to) (0-based) with new ones. */
  replaceLines(from, to, lines) {
    const doc = this.view.state.doc, n = doc.lines;
    let a, b, insert = lines.join('\n');
    if (from < to) {
      a = doc.line(from + 1).from; b = doc.line(to).to;
      if (!lines.length) { if (to < n) b = doc.line(to + 1).from; else if (from > 0) a = doc.line(from).to; }
    } else {
      if (!lines.length) return;
      if (from < n) { a = b = doc.line(from + 1).from; insert += '\n'; } else { a = b = doc.length; insert = '\n' + insert; }
    }
    this.view.dispatch({ changes: { from: a, to: b, insert }, userEvent: 'input.copy' });
  }
  showLine(i) {
    const doc = this.view.state.doc, pos = doc.line(Math.max(1, Math.min(doc.lines, i + 1))).from;
    this.view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
  }
  destroy() { this.view.destroy(); }
}

/** Keeps several editors scrolled together. Call the returned function from each onscroll. */
export function syncScroll(get) {
  const expect = new Map();
  return src => {
    const s = src.view.scrollDOM, e = expect.get(src);
    expect.delete(src);
    if (e && Math.abs(e[0] - s.scrollTop) < 1 && Math.abs(e[1] - s.scrollLeft) < 1) return;
    for (const o of get()) {
      if (o === src) continue;
      const d = o.view.scrollDOM;
      if (Math.abs(d.scrollTop - s.scrollTop) < 1 && Math.abs(d.scrollLeft - s.scrollLeft) < 1) continue;
      d.scrollTop = s.scrollTop; d.scrollLeft = s.scrollLeft;
      expect.set(o, [d.scrollTop, d.scrollLeft]);
    }
  };
}
