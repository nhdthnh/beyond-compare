import { h, btn, check, store, toast, modal } from './lib.js';

const api = window.native.update;

/** Version line for the start page plus the prompts. anyDirty() tells whether a tab has unsaved edits. */
export function setupUpdates(anyDirty) {
  let version = '', state = { status: 'idle' }, manual = false;
  const lines = new Set();
  const draw = () => {
    for (const el of lines) if (!el.isConnected && el.wasShown) lines.delete(el);
    for (const el of lines) {
      const s = state, busy = s.status === 'checking' || s.status === 'downloading';
      const text = { checking: 'Đang kiểm tra…', latest: 'Bạn đang dùng bản mới nhất.', available: `Có bản ${s.version}.`, downloading: `Đang tải bản ${s.version}: ${s.percent}%`, ready: `Bản ${s.version} đã tải xong.`, error: manual ? s.error : '' }[s.status] || '';
      el.replaceChildren(h('span', `Phiên bản ${version}`), h('span', { role: 'status' }, text),
        s.status === 'available' ? btn('', s.portable ? 'Mở trang tải' : 'Tải bản mới', () => api.download(), { cls: 'primary' })
          : s.status === 'ready' ? btn('', 'Cài và mở lại', install, { cls: 'primary' })
            : h('button.link', { type: 'button', disabled: busy, onclick: () => { manual = true; api.check(); } }, 'Kiểm tra cập nhật'),
        check('Tự kiểm tra khi mở', store.get('autoUpdate', true), v => store.set('autoUpdate', v)));
      if (el.isConnected) el.wasShown = true;
    }
  };
  async function install() {
    if (anyDirty()) return toast('Hãy lưu hoặc đóng các tab có thay đổi chưa lưu rồi cài lại.', true);
    await api.install();
  }
  api.onState(async s => {
    const was = state.status;
    state = s; draw();
    if (s.status === was) return;
    if (s.status === 'available' && (manual || store.get('skipVersion') !== s.version)) {
      const r = await modal(`Có SoiDiff ${s.version}`, h('p', `Bạn đang dùng bản ${version}. ${s.portable ? 'Bản portable không tự thay thế được, hãy tải file mới từ GitHub.' : 'Bản mới được tải từ GitHub, bạn vẫn làm việc tiếp được trong lúc tải.'}`),
        [['skip', 'Bỏ qua bản này'], ['', 'Để sau'], ['yes', s.portable ? 'Mở trang tải' : 'Tải về', 'primary']]);
      if (r === 'skip') store.set('skipVersion', s.version);
      if (r === 'yes') api.download();
    }
    if (s.status === 'ready' && await modal(`SoiDiff ${s.version} đã sẵn sàng`, h('p', 'Cài ngay sẽ đóng và mở lại ứng dụng. Nếu để sau, bản mới được cài khi bạn thoát.'), [['', 'Để sau'], ['yes', 'Cài và mở lại', 'primary']]) === 'yes') install();
  });
  api.info().then(i => {
    version = i.version; state = i.state; draw();
    if (i.auto && store.get('autoUpdate', true)) setTimeout(() => api.check(), 3000);
  });
  return () => { const el = h('div.version'); lines.add(el); queueMicrotask(draw); return el; };
}
