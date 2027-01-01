// FarmBase Social: giao diện một trang (định tuyến bằng #hash), dùng chung cho máy tính và điện thoại.

const $app = document.getElementById('app');
let me = null; // tài khoản đang đăng nhập

// ---------- Tiện ích ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtNum = (n) => (n === null || n === undefined ? '–' : Number(n).toLocaleString('vi-VN'));
const fmtTime = (t) => (t ? new Date(t * 1000).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '–');

function toast(msg) {
  if (!msg) return;
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), 3200);
}

// Mỗi lần chuyển trang tăng navSeq. Lệnh đọc (GET) của trang cũ trả về sau khi đã chuyển trang
// thì dừng lại (lỗi rỗng, không hiện), để trang cũ không ghi đè hoặc báo lỗi lên trang mới.
let navSeq = 0;
class StaleView extends Error { constructor() { super(''); this.stale = true; } }

async function api(path, { method = 'GET', body, quiet = false } = {}) {
  const seq = navSeq;
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (method === 'GET' && seq !== navSeq) throw new StaleView();
  if (!res.ok) {
    // Việc AI giao cho Claude qua connector: chờ Claude làm xong (hoặc chạy ngay bằng khóa API) rồi tự gửi lại yêu cầu.
    if (!quiet && data.code === 'ai_queued' && data.job_id && method !== 'GET' && (await waitAiJob(data.job_id))) return api(path, { method, body, quiet });
    if (!quiet && data.code === 'unauthenticated') { me = null; go('dang-nhap'); }
    if (!quiet && data.code === 'must_change_password') { go('doi-mat-khau'); }
    const err = new Error(data.error || 'Có lỗi xảy ra, vui lòng thử lại');
    err.code = data.code;
    throw err;
  }
  return data;
}

// Khung chờ Claude (connector): hỏi tình trạng mỗi 5 giây, tối đa 20 phút. true = đã có kết quả, gửi lại yêu cầu để nhận.
function waitAiJob(id) {
  return new Promise((resolve) => {
    const box = document.createElement('div');
    box.className = 'aiwait'; box.setAttribute('role', 'status');
    box.innerHTML = `<div><b>Đang chờ Claude làm…</b><div class="small">Quý khách mở Claude (claude.ai, Claude Desktop hoặc Cowork) và nhắn: <code>Làm các việc AI FarmBase đang chờ</code>. Claude làm xong, kết quả tự hiện, không cần bấm lại.</div></div>
      <div class="row"><button class="btn sm" data-w="api" hidden>Chạy ngay bằng khóa API</button><button class="btn ghost sm" data-w="stop">Thôi chờ</button></div>`;
    document.body.appendChild(box);
    let done = false; let timer = null;
    const end = (ok) => { if (done) return; done = true; clearTimeout(timer); box.remove(); resolve(ok); };
    const t0 = Date.now();
    const tick = async () => {
      if (done) return;
      try {
        const r = await fetch(`/api/ai-jobs/${id}/status`, { credentials: 'same-origin' }).then((x) => x.json());
        if (r.can_api) box.querySelector('[data-w="api"]').hidden = false;
        if (r.status === 'xong') return end(true);
        if (r.status === 'huy' || r.status === 'het' || r.code === 'not_found') { toast('Việc giao Claude đã bị hủy hoặc quá hạn'); return end(false); }
      } catch { /* mạng yếu: thử lại lượt sau */ }
      if (Date.now() - t0 > 20 * 60e3) { toast('Đã chờ 20 phút, Claude chưa làm xong. Claude làm xong thì Quý khách bấm lại nút để nhận kết quả.'); return end(false); }
      timer = setTimeout(tick, 5000);
    };
    box.querySelector('[data-w="stop"]').onclick = () => end(false);
    box.querySelector('[data-w="api"]').onclick = async (e) => {
      e.target.disabled = true; e.target.textContent = 'Đang chạy…';
      try { await api(`/api/ai-jobs/${id}/api`, { method: 'POST' }); end(true); } catch (err) { toast(err.message); e.target.disabled = false; e.target.textContent = 'Chạy ngay bằng khóa API'; }
    };
    tick();
  });
}

function go(route) {
  if (location.hash !== `#/${route}`) location.hash = `#/${route}`;
  else render();
}

function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = h.split('?');
  return { path: path || 'tong-quan', q: new URLSearchParams(query) };
}

function modal(html, onMount) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  const close = () => bg.remove();
  bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
  document.addEventListener('keydown', function onKey(e) {
    if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onKey); }
  });
  document.body.appendChild(bg);
  onMount?.(bg.querySelector('.modal'), close);
  bg.querySelector('input, select, button')?.focus();
  return close;
}

function confirmBox(title, text, okLabel = 'Đồng ý', danger = false) {
  return new Promise((resolve) => {
    modal(`<h2>${esc(title)}</h2><p class="muted" style="white-space:pre-line">${esc(text)}</p>
      <div class="actions"><button class="btn ghost" data-no>Hủy</button><button class="btn ${danger ? 'danger' : ''}" data-yes>${esc(okLabel)}</button></div>`,
    (m, close) => {
      m.querySelector('[data-no]').onclick = () => { close(); resolve(false); };
      m.querySelector('[data-yes]').onclick = () => { close(); resolve(true); };
    });
  });
}

function showSecret(title, email, password) {
  modal(`<h2>${esc(title)}</h2>
    <p class="muted small">Mật khẩu tạm chỉ hiện một lần. Quý khách gửi riêng cho nhân viên; nhân viên phải đổi mật khẩu ở lần đăng nhập đầu.</p>
    <label>Email</label><div class="secret">${esc(email)}</div>
    <label>Mật khẩu tạm</label><div class="secret" id="pw">${esc(password)}</div>
    <div class="actions"><button class="btn ghost" data-copy>Sao chép</button><button class="btn" data-ok>Đã lưu</button></div>`,
  (m, close) => {
    m.querySelector('[data-ok]').onclick = close;
    m.querySelector('[data-copy]').onclick = async () => {
      try { await navigator.clipboard.writeText(`Email: ${email}\nMật khẩu tạm: ${password}\nĐịa chỉ: ${location.origin}`); toast('Đã sao chép'); }
      catch { toast('Không sao chép được, vui lòng chép tay'); }
    };
  });
}

// ---------- Biểu tượng ----------
const I = {
  home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5 10v10h14V10"/>',
  inbox: '<path d="M4 4h16v12H14l-2 3-2-3H4z"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  pages: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5 6.5-5s5.7 1.5 6.5 5"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14c2.3 0 4 1.2 4.6 3.5"/>',
  log: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 11h7M9 15h7"/>',
  plug: '<path d="M9 3v5M15 3v5"/><path d="M6 8h12v3a6 6 0 0 1-12 0z"/><path d="M12 17v4"/>',
  me: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4.2-6 8-6s7 2 8 6"/>',
  report: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  ads: '<path d="M3 10v4l11 5V5z"/><path d="M14 8a4 4 0 0 1 0 8M6 14.5 7.5 20h3l-1.3-4.3"/>',
  lib: '<path d="M4 4h5v16H4zM10 4h4v16h-4z"/><path d="m15.5 5 3.8-1 2.2 15.6-3.8 1z"/>',
  rule: '<path d="M5 3h11l3 3v15H5z"/><path d="m8.5 12 2 2 4-4M8.5 17h7"/>',
  src: '<path d="M4 5h16v14H4z"/><path d="M8 9h8M8 13h5"/><path d="m15 15 2 2 3-3"/>',
  topic: '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="12" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M8.5 6H12v12H8.5M12 12h3.5"/>',
  bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01M9.5 17h5"/>',
  ai: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8zM5 3l.6 1.4L7 5l-1.4.6L5 7l-.6-1.4L3 5l1.4-.6z"/>',
  post: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 13h6M7 16h10"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  yt: '<path d="M2.5 8.2A3 3 0 0 1 5 5.8C7 5.5 9.5 5.4 12 5.4s5 .1 7 .4a3 3 0 0 1 2.5 2.4c.3 1.2.4 2.5.4 3.8s-.1 2.6-.4 3.8a3 3 0 0 1-2.5 2.4c-2 .3-4.5.4-7 .4s-5-.1-7-.4a3 3 0 0 1-2.5-2.4C2.2 14.6 2.1 13.3 2.1 12s.1-2.6.4-3.8z"/><path d="m10 9 5 3-5 3z"/>',
  play: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>',
  spy: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.4-4.4M8 11h6M11 8v6"/>',
  sat: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="8" stroke-dasharray="3 3"/>',
  media: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.5"/><path d="M21 16l-5-5-8 8"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[k]}</svg>`;

// ---------- Khung trang ----------
// Menu chia nhóm: Làm việc hằng ngày · Nội dung · Hiệu quả · Quản trị. Tài khoản nằm ở chân menu.
function navItems() {
  const staff = me.role !== 'agent';
  const mgr = me.role === 'owner' || me.role === 'manager';
  const items = [
    { r: 'tong-quan', label: 'Tổng quan', ic: 'home', sec: '' },
    { r: 'hop-thu', label: 'Hộp thư', ic: 'inbox', sec: '' },
    { r: 'lich-dang', label: 'Lịch đăng', ic: 'cal', sec: '' },
    ...(staff ? [{ r: 'tro-ly', label: 'Trợ lý AI', ic: 'ai', sec: 'Nội dung' }, { r: 'chu-de', label: 'Chủ đề nội dung', ic: 'topic', sec: 'Nội dung' }, { r: 'kho-media', label: 'Kho ảnh, video', ic: 'media', sec: 'Nội dung' }, { r: 'nguon-noi-dung', label: 'Nguồn nội dung', ic: 'src', sec: 'Nội dung' }, { r: 'video-tham-khao', label: 'Video tham khảo', ic: 'play', sec: 'Nội dung' }, { r: 'youtube', label: 'Kênh YouTube', ic: 'yt', sec: 'Nội dung' }] : []),
    { r: 'thu-vien-prompt', href: '/prompt/', label: 'Thư viện prompt', ic: 'lib', sec: 'Nội dung' },
    ...(staff ? [{ r: 'anh-thanh-prompt', label: 'Ảnh, video thành prompt', ic: 'media', sec: 'Nội dung' }] : []),
    ...(me.design_req?.on ? [{ r: 'yeu-cau-thiet-ke', label: 'Yêu cầu thiết kế', ic: 'ai', sec: 'Nội dung' }] : []),
    ...(staff ? [{ r: 'kenh-ve-tinh', label: 'Các kênh vệ tinh', ic: 'sat', sec: 'Kênh vệ tinh' }, { r: 'lich-ve-tinh', label: 'Lịch video vệ tinh', ic: 'cal', sec: 'Kênh vệ tinh' }, { r: 'nhom-khach', label: 'Nhóm khách xem clip', ic: 'users', sec: 'Kênh vệ tinh' }] : []),
    { r: 'bai-dang', label: 'Bài đăng', ic: 'post', sec: 'Hiệu quả' },
    { r: 'bao-cao', label: 'Báo cáo', ic: 'report', sec: 'Hiệu quả' },
    ...(staff ? [{ r: 'bao-cao-video', label: 'Báo cáo video', ic: 'play', sec: 'Hiệu quả' }] : []),
    ...(staff ? [{ r: 'doi-thu', label: 'Theo dõi đối thủ', ic: 'spy', sec: 'Hiệu quả' }] : []),
    ...(mgr ? [{ r: 'quang-cao', label: 'Quảng cáo', ic: 'ads', sec: 'Hiệu quả' }] : []),
    { r: 'fanpage', label: 'Fanpage', ic: 'pages', sec: 'Quản trị' },
    { r: 'quy-dinh', label: 'Quy định đăng bài', ic: 'rule', sec: 'Quản trị' },
    ...(me.role === 'owner' ? [{ r: 'nhan-vien', label: 'Nhân viên', ic: 'users', sec: 'Quản trị' }, { r: 'nhat-ky', label: 'Nhật ký', ic: 'log', sec: 'Quản trị' }, { r: 'ket-noi-api', label: 'Kết nối API, MCP', ic: 'plug', sec: 'Quản trị' }, { r: 'thiet-lap-ai', label: 'Thiết lập AI', ic: 'spark', sec: 'Quản trị' }] : []),
    { r: 'tai-khoan', label: 'Tài khoản', ic: 'me', sec: 'foot' },
  ];
  return items;
}

const navLink = (i, active) => `<a href="${i.href || '#/' + i.r}" class="${i.r === active ? 'on' : ''}" ${i.r === active ? 'aria-current="page"' : ''}>${icon(i.ic)}<span>${i.label}</span>${i.r === 'hop-thu' ? '<span class="tag unread" data-unread hidden></span>' : ''}</a>`;
function navHtml(items, active) {
  let html = '';
  let sec = null;
  for (const i of items.filter((x) => x.sec !== 'foot')) {
    if (i.sec !== sec) { sec = i.sec; if (sec) html += `<div class="nsec">${esc(sec)}</div>`; }
    html += navLink(i, active);
  }
  return html;
}

function layout(active, title, sub, body, actions = '') {
  const items = navItems();
  const side = navHtml(items, active);
  const mob = ['tong-quan', 'hop-thu', 'lich-dang', me.role !== 'agent' ? 'tro-ly' : 'fanpage'].map((r) => items.find((i) => i.r === r)).filter(Boolean);
  const inMob = mob.some((i) => i.r === active);
  const mobile = mob.map((i) => `<a href="#/${i.r}" class="${i.r === active ? 'on' : ''}">${icon(i.ic)}<span>${i.label}</span>${i.r === 'hop-thu' ? '<span class="tag unread" data-unread hidden></span>' : ''}</a>`).join('')
    + `<a href="#" id="navmore" class="${inMob ? '' : 'on'}">${icon('menu')}<span>Thêm</span></a>`;
  $app.innerHTML = `<div class="shell">
    <aside class="side"><div class="brand"><img src="/icons/icon.svg" alt="">FarmBase Social</div>
      <nav class="nav" aria-label="Menu chính">${side}</nav>
      <a class="who ${active === 'tai-khoan' ? 'on' : ''}" href="#/tai-khoan" title="Tài khoản">${icon('me')}<span><b>${esc(me.name || me.email)}</b><span>${esc(me.role_label)}</span></span></a></aside>
    <main class="main"><div class="top"><div><h1>${esc(title)}</h1>${sub ? `<div class="muted">${sub}</div>` : ''}</div><div class="row">${actions}</div></div>
      <div id="view">${body}</div></main>
    <nav class="bottom" aria-label="Menu">${mobile}</nav></div>`;
  document.getElementById("navmore").onclick = (e) => {
    e.preventDefault();
    modal(`<h2>Menu</h2><nav class="nav sheet" aria-label="Menu đầy đủ">${navHtml(items, active)}${navLink(items.find((i) => i.r === 'tai-khoan'), active)}</nav>`, (m, close) => m.querySelectorAll('a').forEach((a) => a.addEventListener('click', close)));
  };
  window.scrollTo(0, 0);
  refreshUnread();
}

// Số cuộc trò chuyện chưa đọc, hiện cạnh mục Hộp thư.
async function refreshUnread(n) {
  if (n === undefined) {
    try { n = (await api('/api/inbox?unread=1', { quiet: true })).unread_total; } catch { return; }
  }
  document.querySelectorAll('[data-unread]').forEach((el) => { el.textContent = n > 99 ? '99+' : String(n); el.hidden = !n; });
}

// ---------- Đăng nhập ----------
function viewLogin() {
  $app.innerHTML = `<div class="auth"><form class="card" id="f" novalidate>
    <div class="brand"><img src="/icons/icon.svg" alt="" width="36" height="36">FarmBase Social</div>
    <p class="muted" style="margin-top:0">Đăng nhập để quản lý Fanpage, tin nhắn và bài viết.</p>
    <label for="email">Email</label><input id="email" type="email" autocomplete="username" required>
    <label for="password">Mật khẩu</label><input id="password" type="password" autocomplete="current-password" required>
    <div id="msg"></div>
    <button class="btn block" style="margin-top:18px">Đăng nhập</button>
    <p class="muted small" style="margin-bottom:0">Quên mật khẩu? Vui lòng liên hệ Chủ hệ thống để được cấp mật khẩu tạm.</p>
    <p class="muted small" style="margin-bottom:0"><a href="/chinh-sach-quyen-rieng-tu.html">Quyền riêng tư</a> · <a href="/dieu-khoan.html">Điều khoản</a> · <a href="/xoa-du-lieu.html">Xóa dữ liệu</a></p>
  </form></div>`;
  const f = document.getElementById('f');
  f.email.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = f.querySelector('button');
    btn.disabled = true;
    try {
      const d = await api('/api/auth/login', { method: 'POST', quiet: true, body: { email: f.email.value, password: f.password.value } });
      me = d.user;
      const dest = me.must_change_password ? 'doi-mat-khau' : 'tong-quan';
      me = null; // tải lại /api/auth/me để có đủ quyền (yêu cầu thiết kế…)
      go(dest);
    } catch (err) {
      document.getElementById('msg').innerHTML = `<div class="alert err">${esc(err.message)}</div>`;
      btn.disabled = false;
    }
  };
}

function passwordForm(forced) {
  return `<form id="pf" novalidate>
    ${forced ? '<div class="alert warn">Đây là lần đăng nhập đầu tiên hoặc mật khẩu vừa được cấp lại. Vui lòng đặt mật khẩu mới để tiếp tục.</div>' : ''}
    <label for="cur">Mật khẩu hiện tại</label><input id="cur" type="password" autocomplete="current-password">
    <label for="nw">Mật khẩu mới</label><input id="nw" type="password" autocomplete="new-password" aria-describedby="hint">
    <div id="hint" class="muted small" style="margin-top:4px">Ít nhất 10 ký tự, có cả chữ và số.</div>
    <label for="nw2">Nhập lại mật khẩu mới</label><input id="nw2" type="password" autocomplete="new-password">
    ${forced ? '' : '<p class="muted small" style="margin-top:10px">Sau khi đổi, các thiết bị khác phải đăng nhập lại và các kết nối Claude của tài khoản này bị ngắt.</p>'}
    <div id="msg"></div>
    <button class="btn ${forced ? 'block' : ''}" style="margin-top:18px">Đổi mật khẩu</button>
  </form>`;
}

function bindPasswordForm(onDone) {
  const f = document.getElementById('pf');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const msg = document.getElementById('msg');
    if (f.nw.value !== f.nw2.value) { msg.innerHTML = '<div class="alert err">Hai lần nhập mật khẩu mới chưa khớp</div>'; return; }
    const btn = f.querySelector('button');
    btn.disabled = true;
    try {
      const d = await api('/api/auth/change-password', { method: 'POST', body: { current_password: f.cur.value, new_password: f.nw.value } });
      me = d.user;
      toast('Đã đổi mật khẩu');
      onDone();
    } catch (err) {
      msg.innerHTML = `<div class="alert err">${esc(err.message)}</div>`;
      btn.disabled = false;
    }
  };
}

function viewForceChange() {
  $app.innerHTML = `<div class="auth"><div class="card">
    <div class="brand"><img src="/icons/icon.svg" alt="" width="36" height="36">Đặt mật khẩu mới</div>
    <p class="muted" style="margin-top:0">${esc(me.email)}</p>${passwordForm(true)}
    <button class="btn ghost block" id="out" style="margin-top:8px">Đăng xuất</button></div></div>`;
  document.getElementById('cur').focus();
  bindPasswordForm(() => go('tong-quan'));
  document.getElementById('out').onclick = logout;
}

async function logout() {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  me = null;
  go('dang-nhap');
}

// ---------- Tổng quan: hoạt động nội dung và tình hình từng Fanpage ----------
async function viewHome() {
  layout('tong-quan', `Chào ${me.name || 'Quý khách'}`, 'Hoạt động nội dung và tình hình các Fanpage Quý khách đang quản lý', '<div class="muted">Đang tải…</div>',
    me.role !== 'agent' ? '<a class="btn" href="#/lich-dang" id="hnew">Soạn bài</a>' : '');
  const [{ pages }, cont, ov] = await Promise.all([
    api('/api/pages'),
    api('/api/content').catch(() => ({ items: [] })),
    api('/api/overview').catch(() => ({ pages: {} })),
  ]);
  const v = document.getElementById('view');
  if (!pages.length) {
    v.innerHTML = `<div class="card"><h2>Bắt đầu</h2><p class="muted">${me.role === 'owner'
      ? 'Chưa có Fanpage nào. Vào mục Fanpage và bấm "Kết nối Fanpage" để đăng nhập Facebook và chọn các Trang cần quản lý.'
      : 'Quý khách chưa được giao Fanpage nào. Vui lòng liên hệ Chủ hệ thống.'}</p>${me.role === 'owner' ? '<a class="btn" href="#/fanpage">Đến mục Fanpage</a>' : ''}</div>`;
    return;
  }
  const t = Date.now() / 1000; const week = t - 7 * 86400;
  const items = cont.items || [];
  const shown = pages.filter((p) => p.status !== 'disconnected');
  const per = Object.fromEntries(shown.map((p) => [p.id, { scheduled: 0, pending: 0, failed: 0, draft: 0, pub7: 0, last: 0, next: 0, ...(ov.pages?.[p.id] || {}) }]));
  for (const c of items) {
    const x = per[c.page_id]; if (!x) continue;
    if (c.status === 'scheduled' && c.scheduled_at > t) { x.scheduled++; if (!x.next || c.scheduled_at < x.next) x.next = c.scheduled_at; }
    if (c.status === 'pending') x.pending++;
    if (c.status === 'failed') x.failed++;
    if (c.status === 'draft' || c.status === 'rejected') x.draft++;
    if (c.status === 'published') { if (c.published_at >= week) x.pub7++; if (c.published_at > x.last) x.last = c.published_at; }
  }
  const sum = (k) => Object.values(per).reduce((a, x) => a + (x[k] || 0), 0);
  const active = shown.filter((p) => p.status === 'active');
  const errors = shown.filter((p) => p.status === 'error');
  const followers = active.reduce((a, p) => a + (p.followers_count || 0), 0);
  const upcoming = items.filter((c) => c.status === 'scheduled' && c.scheduled_at > t).sort((a, b) => a.scheduled_at - b.scheduled_at).slice(0, 6);
  const recent = items.filter((c) => c.status === 'published').sort((a, b) => (b.published_at || 0) - (a.published_at || 0)).slice(0, 5);
  const kpi = (label, n, sub, href, attn) => `<a class="card stat kpi ${attn ? 'attn' : ''}" href="${href}"><div class="muted small">${label}</div><div class="n">${fmtNum(n)}</div>${sub ? `<div class="muted small">${sub}</div>` : ''}</a>`;
  const row = (c, when) => `<a class="hrow" href="#/lich-dang" data-hgo="${c.id}"><span class="mt">${itemThumb(c) || ''}</span>
      <span class="grow"><span class="small"><b>${esc(when)}</b> · ${esc(c.page_name)}</span><span class="muted small ellipsis">${esc((c.message || '(Bài chỉ có ảnh, video hoặc liên kết)').split('\n')[0])}</span></span></a>`;
  const todo = [
    sum('pending') && (me.role === 'owner' || me.role === 'manager') ? `<a class="todo" href="#/lich-dang" data-hst="pending"><b>${sum('pending')}</b> bài chờ duyệt</a>` : '',
    sum('pending') && !(me.role === 'owner' || me.role === 'manager') ? `<a class="todo" href="#/lich-dang" data-hst="pending"><b>${sum('pending')}</b> bài đang chờ Quản lý duyệt</a>` : '',
    sum('failed') ? `<a class="todo err" href="#/lich-dang" data-hst="failed"><b>${sum('failed')}</b> bài đăng lỗi, cần đăng lại</a>` : '',
    sum('waiting') ? `<a class="todo" href="#/hop-thu"><b>${sum('waiting')}</b> khách đang chờ trả lời (7 ngày)</a>` : '',
    sum('unread') ? `<a class="todo" href="#/hop-thu"><b>${sum('unread')}</b> tin nhắn, bình luận chưa đọc</a>` : '',
    errors.length ? `<a class="todo err" href="#/fanpage"><b>${errors.length}</b> Fanpage lỗi kết nối</a>` : '',
    sum('draft') && me.role !== 'agent' ? `<a class="todo" href="#/lich-dang" data-hst="draft"><b>${sum('draft')}</b> bài nháp chưa gửi</a>` : '',
  ].filter(Boolean);
  v.innerHTML = `
    <div class="kpis">
      ${kpi('Fanpage đang hoạt động', active.length, `trên ${shown.length} Trang`, '#/fanpage', errors.length)}
      ${kpi('Người theo dõi', followers, 'tổng các Trang', '#/bao-cao')}
      ${kpi('Chưa đọc', sum('unread'), `${fmtNum(sum('waiting'))} khách chờ trả lời`, '#/hop-thu', sum('waiting'))}
      ${kpi('Chờ duyệt', sum('pending'), `${fmtNum(sum('failed'))} bài lỗi`, '#/lich-dang', sum('failed'))}
      ${kpi('Hẹn giờ sắp đăng', sum('scheduled'), upcoming[0] ? `gần nhất ${fmtTime(upcoming[0].scheduled_at)}` : 'chưa có lịch', '#/lich-dang')}
      ${kpi('Đã đăng 7 ngày', sum('pub7'), `${fmtNum(sum('msg_in'))} tin nhắn · ${fmtNum(sum('cmt_in'))} bình luận`, '#/bai-dang')}
    </div>
    <div class="ovgrid">
      <div class="card"><div class="row between"><h2>Sắp đăng</h2><a class="small" href="#/lich-dang" data-hview="month">Xem lịch tháng</a></div>
        ${upcoming.length ? upcoming.map((c) => row(c, fmtTime(c.scheduled_at))).join('') : `<p class="muted small" style="margin:0">Chưa có bài hẹn giờ.${me.role !== 'agent' ? ' <a href="#/lich-dang">Soạn bài</a> hoặc lấy ý tưởng ở <a href="#/nguon-noi-dung">Nguồn nội dung</a>.' : ''}</p>`}
        ${recent.length ? `<h3 class="sub">Vừa đăng</h3>${recent.map((c) => row(c, fmtTime(c.published_at))).join('')}` : ''}
      </div>
      <div class="card"><h2>Cần xử lý</h2>
        ${todo.length ? `<div class="todos">${todo.join('')}</div>` : '<p class="muted small" style="margin:0">Không có việc tồn đọng. Mọi thứ đang ổn.</p>'}
      </div>
    </div>
    <h2 class="sec">Từng Fanpage</h2>
    <div class="pcards">${shown.map((p) => { const x = per[p.id]; const [sl, sc] = STATUS[p.status] || [p.status, 'off']; return `<div class="card pcard">
      <div class="row pch">${p.picture_url ? `<img class="av" src="${esc(p.picture_url)}" alt="" referrerpolicy="no-referrer">` : '<span class="av"></span>'}
        <div class="grow"><b class="ellipsis">${esc(p.name)}</b><div class="small"><span class="badge ${sc}">${sl}</span>${x.next ? ` <span class="muted">· Bài kế tiếp ${fmtTime(x.next)}</span>` : ''}</div></div></div>
      <div class="pm">
        <div><span>${fmtNum(p.followers_count || 0)}</span>theo dõi</div><div><span>${fmtNum(p.fan_count || 0)}</span>lượt thích</div>
        <div class="${x.unread ? 'hot' : ''}"><span>${fmtNum(x.unread)}</span>chưa đọc</div><div class="${x.waiting ? 'hot' : ''}"><span>${fmtNum(x.waiting)}</span>chờ trả lời</div>
        <div><span>${fmtNum(x.msg_in)}</span>tin nhắn 7 ngày</div><div><span>${fmtNum(x.cmt_in)}</span>bình luận 7 ngày</div>
        <div><span>${fmtNum(x.pub7)}</span>đã đăng 7 ngày</div><div><span>${fmtNum(x.scheduled)}</span>hẹn giờ</div>
      </div>
      <div class="muted small">${x.last ? `Bài gần nhất: ${fmtTime(x.last)}` : 'Chưa có bài đăng qua hệ thống'}${x.pending ? ` · ${x.pending} chờ duyệt` : ''}${x.failed ? ` · <span class="err-t">${x.failed} lỗi</span>` : ''}</div>
      <div class="row pact"><a class="btn ghost sm" href="#/bao-cao" data-hrep="${esc(p.id)}">Báo cáo</a><a class="btn ghost sm" href="#/hop-thu">Hộp thư</a>${me.role !== 'agent' ? `<a class="btn ghost sm" href="#/lich-dang" data-hpage="${esc(p.id)}">Lịch đăng</a>` : ''}</div>
    </div>`; }).join('')}</div>`;
  v.querySelectorAll('[data-hst]').forEach((a) => (a.onclick = () => { calState.status = a.dataset.hst; calState.view = 'list'; }));
  v.querySelectorAll('[data-hview]').forEach((a) => (a.onclick = () => { calState.view = 'month'; calState.status = ''; }));
  v.querySelectorAll('[data-hgo]').forEach((a) => (a.onclick = () => { calState.view = 'list'; calState.status = ''; }));
  v.querySelectorAll('[data-hpage]').forEach((a) => (a.onclick = () => { calState.page = a.dataset.hpage; calState.status = ''; }));
  v.querySelectorAll('[data-hrep]').forEach((a) => (a.onclick = () => { repState.page = a.dataset.hrep; }));
}

// ---------- Fanpage ----------
const STATUS = { active: ['Đang hoạt động', ''], error: ['Lỗi kết nối', 'err'], disconnected: ['Đã ngắt', 'off'] };

async function viewPages(q) {
  const owner = me.role === 'owner';
  const canRefresh = owner || me.role === 'manager';
  layout('fanpage', 'Fanpage', 'Các Trang Facebook đã kết nối với hệ thống', '<div class="muted">Đang tải…</div>',
    owner ? '<a class="btn" href="/api/fb/connect">Kết nối Fanpage</a>' : '');
  let notice = '';
  if (q.get('ket-noi')) notice = `<div class="alert ok">Đã kết nối ${esc(q.get('ket-noi'))} Fanpage.</div>`;
  const err = q.get('loi');
  if (err === 'chua-cau-hinh') notice = '<div class="alert warn">Chưa cài đặt khóa Facebook trên Cloudflare (FB_APP_SECRET, TOKEN_KEY). Xem hướng dẫn trong docs/CAI-DAT.md.</div>';
  if (err === 'huy') notice = '<div class="alert warn">Quý khách đã hủy đăng nhập Facebook.</div>';
  if (err === 'het-han') notice = '<div class="alert err">Phiên kết nối đã hết hạn, vui lòng bấm "Kết nối Fanpage" lại.</div>';
  if (err === 'facebook') notice = `<div class="alert err">Facebook báo lỗi: ${esc(q.get('chi-tiet') || '')}</div>`;

  const [{ pages }, status] = await Promise.all([api('/api/pages'), owner ? api('/api/fb/status') : Promise.resolve(null)]);
  const setup = status && (!status.has_secret || !status.has_token_key)
    ? `<div class="alert warn">Cần cài đặt trước khi kết nối: ${!status.has_secret ? '<code>FB_APP_SECRET</code> ' : ''}${!status.has_token_key ? '<code>TOKEN_KEY</code>' : ''}. Địa chỉ chuyển hướng cần khai báo trong app Facebook: <code>${esc(status.redirect_uri)}</code></div>` : '';

  const rows = pages.map((p) => {
    const [label, cls] = STATUS[p.status] || [p.status, 'off'];
    return `<div class="list-item">
      ${p.picture_url ? `<img class="avatar" src="${esc(p.picture_url)}" alt="" referrerpolicy="no-referrer">` : '<div class="avatar"></div>'}
      <div class="grow"><div class="ellipsis"><b>${esc(p.name)}</b> <span class="badge ${cls}">${label}</span></div>
        <div class="muted small">${fmtNum(p.followers_count)} người theo dõi · ${fmtNum(p.fan_count)} lượt thích${owner ? ` · ${p.staff_count} nhân viên được giao` : ''}</div>
        <div class="muted small">Cập nhật: ${fmtTime(p.stats_at)}${p.last_error ? ` · ${esc(p.last_error)}` : ''}</div></div>
      <div class="row"><a class="btn ghost sm" href="#/bai-dang?trang=${encodeURIComponent(p.id)}">Bài đăng</a>${canRefresh ? `<button class="btn ghost sm" data-auto="${esc(p.id)}" data-name="${esc(p.name)}">Tự trả lời</button><button class="btn ghost sm" data-refresh="${esc(p.id)}">Cập nhật</button>` : ''}
        ${owner ? `<button class="btn ghost sm" data-staff="${esc(p.id)}" data-name="${esc(p.name)}">Giao nhân viên</button><button class="btn danger sm" data-disc="${esc(p.id)}" data-name="${esc(p.name)}">Ngắt</button>` : ''}</div></div>`;
  }).join('');
  document.getElementById('view').innerHTML = `${notice}${setup}<div class="card">${rows || `<p class="muted" style="margin:0">${owner ? 'Chưa có Fanpage nào. Bấm "Kết nối Fanpage", đăng nhập Facebook và chọn các Trang Quý khách quản trị.' : 'Quý khách chưa được giao Fanpage nào.'}</p>`}</div>
    ${owner ? '<p class="muted small">Kết nối lại bất cứ lúc nào để thêm Trang mới hoặc làm mới mã truy cập. Mã truy cập được mã hóa trước khi lưu.</p>' : ''}
    ${status && status.webhook_url ? `<details class="card hook"><summary><b>Cài đặt nhận tin nhắn, bình luận (webhook)</b></summary>
      <p class="muted small">Khai báo một lần trong app Facebook (mục Webhooks của Messenger và của Page). Sau đó bấm "Cập nhật" ở từng Trang để Trang bắt đầu gửi tin nhắn, bình luận về hệ thống.</p>
      <label>Callback URL</label><div class="secret">${esc(status.webhook_url)}</div>
      <label>Verify token</label><div class="secret">${esc(status.webhook_verify_token)}</div>
      <p class="muted small">Trường cần đăng ký: <code>messages</code>, <code>message_echoes</code> (Messenger) và <code>feed</code> (Page).</p></details>` : ''}`;

  document.querySelectorAll('[data-refresh]').forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    try { await api(`/api/pages/${encodeURIComponent(b.dataset.refresh)}/refresh`, { method: 'POST' }); toast('Đã cập nhật số liệu'); viewPages(new URLSearchParams()); }
    catch (e) { toast(e.message); b.disabled = false; }
  }));
  document.querySelectorAll('[data-auto]').forEach((b) => (b.onclick = () => openAutoReply(b.dataset.auto, b.dataset.name)));
  document.querySelectorAll('[data-staff]').forEach((b) => (b.onclick = () => openPageStaff(b.dataset.staff, b.dataset.name)));
  document.querySelectorAll('[data-disc]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Ngắt kết nối Fanpage?', `Hệ thống sẽ xóa mã truy cập của "${b.dataset.name}" và dừng mọi việc tự động trên Trang này. Có thể kết nối lại sau.`, 'Ngắt kết nối', true))) return;
    try { await api(`/api/pages/${encodeURIComponent(b.dataset.disc)}/disconnect`, { method: 'POST' }); toast('Đã ngắt kết nối'); viewPages(new URLSearchParams()); }
    catch (e) { toast(e.message); }
  }));
}

// Giao Fanpage cho nhân viên ngay tại mục Fanpage (chỉ Chủ hệ thống). Lưu vào danh sách Trang của từng người.
function openPageStaff(pageId, pageName) {
  modal(`<h2>Giao nhân viên cho Fanpage</h2><p class="muted small" style="margin-top:0">${esc(pageName)}</p><div id="psbox" class="muted">Đang tải…</div>`, async (m, close) => {
    let users;
    try { ({ users } = await api('/api/users')); } catch (e) { m.querySelector('#psbox').textContent = e.message; return; }
    const staff = users.filter((u) => u.role !== 'owner');
    m.querySelector('#psbox').outerHTML = `
      <p class="muted small">Đánh dấu những người được làm việc trên Trang này. Chủ hệ thống luôn thấy mọi Fanpage.</p>
      ${staff.length ? staff.map((u) => `<label class="check"><input type="checkbox" data-uid="${u.id}" ${u.page_ids.includes(pageId) ? 'checked' : ''}> <span><b>${esc(u.name || u.email)}</b> <span class="muted small">${esc(u.role_label)}${u.status === 'disabled' ? ' · đã vô hiệu' : ''}</span></span></label>`).join('')
        : '<div class="muted small">Chưa có nhân viên. Vào mục Nhân viên để thêm tài khoản.</div>'}
      <div id="psmsg"></div>
      <div class="actions"><button class="btn ghost" data-x>Đóng</button>${staff.length ? '<button class="btn" data-save>Lưu</button>' : ''}</div>`;
    m.querySelector('[data-x]').onclick = close;
    const save = m.querySelector('[data-save]');
    if (save) save.onclick = async () => {
      save.disabled = true;
      try {
        for (const u of staff) {
          const on = m.querySelector(`[data-uid="${u.id}"]`).checked;
          if (on === u.page_ids.includes(pageId)) continue;
          const page_ids = on ? [...u.page_ids, pageId] : u.page_ids.filter((x) => x !== pageId);
          await api(`/api/users/${u.id}`, { method: 'PATCH', body: { page_ids } });
        }
        toast('Đã lưu nhân viên được giao'); close(); viewPages(new URLSearchParams());
      } catch (e) { m.querySelector('#psmsg').innerHTML = `<div class="alert err">${esc(e.message)}</div>`; save.disabled = false; }
    };
  });
}

// ---------- Video tham khảo (YouTube) ----------
const vidState = { kind: 'short', sort: 'new', days: 14, keyword: '', starred: false, comp: '', q: '', yt: null };
const PLAT = { youtube: 'YouTube', facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok' };
const fmtLen = (s) => (s === null || s === undefined ? '' : s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);

async function viewVideos() {
  layout('video-tham-khao', 'Video tham khảo', 'Video YouTube tiếng Việt về truy xuất nguồn gốc, GS1, nông nghiệp, chuyển đổi số, FarmBase, 10.000 ha để học hỏi ý tưởng', '<div class="muted">Đang tải…</div>', '');
  const qs = new URLSearchParams({ kind: vidState.kind, sort: vidState.sort, days: String(vidState.days) });
  if (vidState.keyword) qs.set('keyword', vidState.keyword);
  if (vidState.starred) qs.set('starred', '1');
  if (vidState.comp) qs.set('competitor', vidState.comp);
  if (vidState.q) qs.set('q', vidState.q);
  const d = await api(`/api/videos?${qs}`);
  const v = document.getElementById('view');
  document.querySelector('.top .row').innerHTML = d.can_edit && d.has_key ? '<button class="btn ghost" id="vfetch">Cập nhật ngay</button>' : '';
  const setup = d.has_key ? '' : `<div class="alert warn">Chưa có khóa YouTube nên hệ thống chưa tự lấy video. ${me.role === 'owner' ? 'Quý khách tạo khóa YouTube Data API v3 (miễn phí) trong Google Cloud Console (APIs & Services, Credentials, Create API key; bật YouTube Data API v3), rồi thêm vào Cloudflare: Worker farmbase-social, Settings, Variables and Secrets, tên <code>YOUTUBE_API_KEY</code>. Không cần gửi khóa qua chat.' : 'Vui lòng nhờ Chủ hệ thống thêm khóa.'}</div>`;
  const lr = d.last_run;
  const vcard = (x) => `<div class="vcard ${x.kind}"><a class="vth ${x.thumb ? '' : `noimg ${esc(x.platform)}`}" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${x.thumb ? `<img src="${esc(x.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="vplat">${icon('play')}${esc(PLAT[x.platform] || x.platform)}</span>`}<span class="vdur">${x.kind === 'short' ? 'Shorts' : x.kind === 'reel' ? esc(PLAT[x.platform] || '') : ''} ${esc(fmtLen(x.duration_s))}</span></a>
      <div class="vbody"><a class="vtitle" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a>
      <div class="muted small">${[x.channel ? esc(x.channel) : '', x.views !== null ? `${fmtNum(x.views)} lượt xem` : '', x.published_at ? fmtTime(x.published_at) : x.source === 'manual' ? `lưu ${fmtTime(x.first_seen_at)}` : ''].filter(Boolean).join(' · ')}</div>
      ${x.note && x.note !== x.title ? `<div class="small muted">${esc(x.note.slice(0, 200))}</div>` : ''}
      ${x.idea ? `<div class="small videa">${icon('ai')}<span>${esc(x.idea)}</span></div>` : ''}
      <div class="row">${x.competitor_name ? `<span class="badge warn">${esc(x.competitor_name)}</span>` : x.keyword ? `<span class="badge off">${esc(x.keyword)}</span>` : ''}<span class="grow"></span><button class="btn ghost sm" data-vstar="${x.id}" data-on="${x.starred ? 1 : 0}">${x.starred ? '★ Đã lưu' : '☆ Lưu'}</button>${d.can_edit ? `<button class="btn ghost sm" data-vhide="${x.id}">Ẩn</button>` : ''}</div></div></div>`;
  const cards = d.items.map(vcard).join('');
  v.innerHTML = `${setup}<div class="cmpstat">
      <div class="card stat"><span class="n">${d.new7.short || 0}</span><span class="muted small">Shorts mới 7 ngày</span></div>
      <div class="card stat"><span class="n">${d.new7.clip || 0}</span><span class="muted small">clip mới 7 ngày</span></div></div>
    <div class="card"><h2>Tìm video</h2>
      <div class="cmpform"><div class="grow"><label for="vq">Gõ chữ cần tìm</label><input id="vq" maxlength="100" placeholder="Ví dụ: truy xuất nguồn gốc sầu riêng, GS1 nông sản…" value="${esc(vidState.q || vidState.yt?.q || '')}"></div></div>
      <div class="row"><span class="grow"></span>${vidState.q ? '<button class="btn ghost sm" id="vqclear">Bỏ lọc</button>' : ''}<button class="btn ghost sm" id="vqlocal">Lọc video đã lưu</button>${d.has_key ? '<button class="btn sm" id="vqyt">Tìm trên YouTube</button>' : ''}</div><div class="muted small">"Lọc video đã lưu" tìm trong danh sách bên dưới. "Tìm trên YouTube" lấy video tiếng Việt từ YouTube (miễn phí, tối đa 40 lần mỗi ngày) và lưu vào danh sách.</div><div id="vqmsg"></div>
      ${vidState.yt ? `<div class="row"><b class="grow">Kết quả YouTube cho "${esc(vidState.yt.q)}": ${vidState.yt.items.length} video${vidState.yt.added ? `, ${vidState.yt.added} video mới đã lưu` : ''}</b><button class="btn ghost sm" id="vytclose">Đóng kết quả</button></div>
        ${vidState.yt.items.length ? `<div class="vgrid">${vidState.yt.items.map(vcard).join('')}</div>` : '<div class="muted small">Không có video tiếng Việt phù hợp. Quý khách thử từ khóa khác.</div>'}` : ''}</div>
    <div class="card filters"><div><label>Loại</label><div class="seg"><button data-vk="short" class="${vidState.kind === 'short' ? 'on' : ''}">Shorts</button><button data-vk="clip" class="${vidState.kind === 'clip' ? 'on' : ''}">Clip</button><button data-vk="reel" class="${vidState.kind === 'reel' ? 'on' : ''}">Reels, TikTok</button></div></div>
      <div><label for="vcomp">Đối thủ</label><select id="vcomp"><option value="">Tất cả video</option><option value="any">Chỉ video của đối thủ</option>${d.competitors.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
      <div><label for="vkw">Từ khóa</label><select id="vkw"><option value="">Tất cả</option>${d.keywords.map((k) => `<option>${esc(k)}</option>`).join('')}</select></div>
      <div><label for="vsort">Sắp xếp</label><select id="vsort"><option value="new">Mới lấy về</option><option value="views">Nhiều lượt xem</option></select></div>
      <div><label for="vdays">Đăng trong</label><select id="vdays"><option value="7">7 ngày</option><option value="14">14 ngày</option><option value="30">30 ngày</option><option value="90">90 ngày</option></select></div>
      <div class="end"><label class="check"><input type="checkbox" id="vstar" ${vidState.starred ? 'checked' : ''}> Chỉ video đã lưu</label></div></div>
    <div class="card"><h2>Dán link video của đối thủ hoặc video hay</h2>
      <div class="cmpform"><div class="grow"><label for="vurl">Link (Facebook Reels, Instagram Reels, TikTok, YouTube)</label><input id="vurl" type="url" placeholder="https://www.tiktok.com/@…/video/… hoặc https://www.facebook.com/reel/…"></div>
        <div><label for="vvc">Đối thủ (không bắt buộc)</label><select id="vvc"><option value="">Không gắn</option>${d.competitors.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div></div>
      <label for="vnote">Ghi chú (không bắt buộc)</label><textarea id="vnote" rows="2" maxlength="3000" placeholder="Ví dụ: Reels 20 giây, mở bằng cảnh vườn, chữ to 'Mã vùng trồng là gì?'…"></textarea>
      <div class="row"><span class="muted small grow">Reels và TikTok chưa có API mở nên lưu bằng cách dán link. YouTube tự lấy thêm tiêu đề, lượt xem.</span><button class="btn sm" id="vadd">Lưu video</button></div><div id="vmsg"></div></div>
    ${cards ? `<div class="vgrid ${vidState.kind}">${cards}</div>` : `<div class="card muted">Chưa có video nào${d.has_key ? '. Bấm "Cập nhật ngay" hoặc chờ lượt tự lấy lúc 5h15 sáng.' : '.'}</div>`}
    <div class="card"><h2>Từ khóa tìm video</h2>
      ${d.can_edit ? `<textarea id="vkws" rows="3" maxlength="1200">${esc(d.keywords.join(', '))}</textarea><div class="row"><span class="muted small grow">Tối đa 12 từ khóa, cách nhau bằng dấu phẩy.</span><button class="btn sm" id="vkwsave">Lưu từ khóa</button></div>` : `<div>${d.keywords.map(esc).join(' · ')}</div>`}
      <div class="muted small">Mỗi sáng 5h15 hệ thống tìm video YouTube đăng trong 14 ngày gần nhất theo các từ khóa này và theo tên từng đối thủ đang theo dõi, tách Shorts (dưới 3 phút) và clip. Không dùng AI nên không phát sinh phí. Lần chạy gần nhất: ${lr ? `${fmtTime(lr.at)}, ${lr.added} video mới` : 'chưa chạy'}. TikTok và Reels chưa có API mở nên chưa tự lấy.</div>
      ${lr?.log?.length ? `<details><summary class="small">Nhật ký lần chạy</summary>${lr.log.map((l) => `<div class="small">• ${esc(l)}</div>`).join('')}</details>` : ''}</div>`;
  const doYT = async () => {
    const q = v.querySelector('#vq').value.trim(); const msg = v.querySelector('#vqmsg'); const btn = v.querySelector('#vqyt');
    if (q.length < 2) { msg.innerHTML = '<div class="alert err">Vui lòng nhập ít nhất 2 ký tự.</div>'; return; }
    if (btn) { btn.disabled = true; btn.textContent = 'Đang tìm…'; }
    try { const r = await api('/api/videos/search', { method: 'POST', body: { q } }); vidState.yt = { q: r.q, items: r.items, added: r.added }; viewVideos(); }
    catch (err) { msg.innerHTML = `<div class="alert err">${esc(err.message)}</div>`; if (btn) { btn.disabled = false; btn.textContent = 'Tìm trên YouTube'; } }
  };
  v.querySelector('#vqyt')?.addEventListener('click', doYT);
  v.querySelector('#vqlocal').onclick = () => { vidState.q = v.querySelector('#vq').value.trim(); viewVideos(); };
  v.querySelector('#vq').onkeydown = (e) => { if (e.key === 'Enter') { if (v.querySelector('#vqyt')) doYT(); else { vidState.q = e.target.value.trim(); viewVideos(); } } };
  v.querySelector('#vqclear')?.addEventListener('click', () => { vidState.q = ''; viewVideos(); });
  v.querySelector('#vytclose')?.addEventListener('click', () => { vidState.yt = null; viewVideos(); });
  v.querySelector('#vcomp').value = vidState.comp;
  v.querySelector('#vcomp').onchange = (e) => { vidState.comp = e.target.value; viewVideos(); };
  v.querySelector('#vadd').onclick = async (e) => {
    const msg = v.querySelector('#vmsg'); const url = v.querySelector('#vurl').value.trim();
    if (!url) { msg.innerHTML = '<div class="alert err">Vui lòng dán link video.</div>'; return; }
    e.target.disabled = true; msg.innerHTML = '<div class="muted small">Đang lưu…</div>';
    try {
      const r = await api('/api/videos', { method: 'POST', body: { url, competitor_id: v.querySelector('#vvc').value || null, note: v.querySelector('#vnote').value } });
      toast(r.updated ? 'Video này đã có, đã cập nhật' : 'Đã lưu video');
      if (!r.updated && r.kind) vidState.kind = r.kind;
      viewVideos();
    } catch (err) { msg.innerHTML = `<div class="alert err">${esc(err.message)}</div>`; e.target.disabled = false; }
  };
  v.querySelector('#vkw').value = vidState.keyword; v.querySelector('#vsort').value = vidState.sort; v.querySelector('#vdays').value = String(vidState.days);
  v.querySelectorAll('[data-vk]').forEach((b) => (b.onclick = () => { vidState.kind = b.dataset.vk; viewVideos(); }));
  v.querySelector('#vkw').onchange = (e) => { vidState.keyword = e.target.value; viewVideos(); };
  v.querySelector('#vsort').onchange = (e) => { vidState.sort = e.target.value; viewVideos(); };
  v.querySelector('#vdays').onchange = (e) => { vidState.days = Number(e.target.value); viewVideos(); };
  v.querySelector('#vstar').onchange = (e) => { vidState.starred = e.target.checked; viewVideos(); };
  v.querySelectorAll('[data-vstar]').forEach((b) => (b.onclick = async () => {
    try { await api(`/api/videos/${b.dataset.vstar}`, { method: 'PATCH', body: { starred: b.dataset.on !== '1' } }); vidState.yt?.items.forEach((x) => { if (String(x.id) === b.dataset.vstar) x.starred = b.dataset.on !== '1'; }); viewVideos(); } catch (e) { toast(e.message); }
  }));
  v.querySelectorAll('[data-vhide]').forEach((b) => (b.onclick = async () => {
    try { await api(`/api/videos/${b.dataset.vhide}`, { method: 'PATCH', body: { hidden: true } }); if (vidState.yt) vidState.yt.items = vidState.yt.items.filter((x) => String(x.id) !== b.dataset.vhide); toast('Đã ẩn video'); viewVideos(); } catch (e) { toast(e.message); }
  }));
  v.querySelector('#vkwsave')?.addEventListener('click', async () => {
    try { await api('/api/videos/keywords', { method: 'PUT', body: { keywords: v.querySelector('#vkws').value } }); toast('Đã lưu từ khóa'); viewVideos(); } catch (e) { toast(e.message); }
  });
  document.getElementById('vfetch')?.addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Đang lấy video…';
    try { const r = await api('/api/videos/fetch', { method: 'POST' }); toast(`Đã lấy ${r.total} video mới`); viewVideos(); }
    catch (err) { toast(err.message); e.target.disabled = false; e.target.textContent = 'Cập nhật ngay'; }
  });
}

// ---------- Theo dõi đối thủ ----------
const cmpState = { comp: '', kind: '', days: 30 };
const CMP_KIND_CLS = { ad: 'warn', post: '', article: 'off', news: 'off' };

async function viewCompetitors() {
  layout('doi-thu', 'Theo dõi đối thủ', 'Quảng cáo, bài đăng, bài website và tin báo của đối thủ, mỗi mục có đường dẫn chi tiết', '<div class="muted">Đang tải…</div>', '');
  const qs = new URLSearchParams({ days: String(cmpState.days) });
  if (cmpState.comp) qs.set('competitor_id', cmpState.comp);
  if (cmpState.kind) qs.set('kind', cmpState.kind);
  const d = await api(`/api/competitors?${qs}`);
  const v = document.getElementById('view');
  const edit = d.can_edit;
  document.querySelector('.top .row').innerHTML = edit ? '<button class="btn ghost" id="cfetch">Cập nhật ngay</button><button class="btn" id="cadd">Thêm đối thủ</button>' : '';
  const byId = Object.fromEntries(d.competitors.map((c) => [c.id, c]));
  const opts = d.competitors.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  const new7 = d.competitors.reduce((n, c) => n + (c.counts.new7 || 0), 0);
  const rep = d.report;
  const reportHtml = `<div class="card"><div class="row"><h2 class="grow" style="margin:0">AI tổng hợp đối thủ</h2>${edit && d.has_ai ? '<select id="cdays" class="sm"><option value="7">7 ngày</option><option value="14" selected>14 ngày</option><option value="30">30 ngày</option></select><button class="btn ghost sm" id="cana">Tổng hợp</button>' : ''}</div>
    ${rep ? `<div class="muted small">Lúc ${fmtTime(rep.at)} · ${rep.days} ngày · ${rep.count} mục</div><p>${esc(rep.summary)}</p>
      ${rep.themes.length ? `<div class="small"><b>Chủ đề nổi bật:</b> ${rep.themes.map(esc).join(' · ')}</div>` : ''}
      ${rep.offers.length ? `<div class="small"><b>Ưu đãi, lời kêu gọi:</b> ${rep.offers.map(esc).join(' · ')}</div>` : ''}
      ${rep.ideas.length ? `<div class="small" style="margin-top:8px"><b>Ý tưởng cho FarmBase:</b><ul style="margin:4px 0 0;padding-left:20px">${rep.ideas.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}`
      : `<p class="muted small" style="margin-bottom:0">${d.has_ai ? 'Chưa có bản tổng hợp. Dán link quảng cáo, bài của đối thủ rồi bấm "Tổng hợp".' : 'Chưa bật AI cho hệ thống.'}</p>`}</div>`;
  const pasteHtml = `<div class="card"><h2>Dán link quảng cáo hoặc bài của đối thủ</h2>
    <div class="cmpform"><div><label for="cpc">Đối thủ</label><select id="cpc">${opts}</select></div>
      <div class="grow"><label for="cpu">Link</label><input id="cpu" type="url" placeholder="https://www.facebook.com/ads/library/?id=… hoặc link bài Fanpage, bài website"></div></div>
    <label for="cpt">Nội dung (không bắt buộc, dán chữ của quảng cáo hoặc bài để AI phân tích góc tiếp cận, lời kêu gọi)</label><textarea id="cpt" rows="3" maxlength="8000"></textarea>
    <div class="row"><label for="cps" class="grow">Ngày bắt đầu chạy (nếu có)</label><input id="cps" type="date"><button class="btn" id="cpgo">Lưu</button></div>
    <div class="muted small">Cách lấy link mẫu quảng cáo: bấm "Ad Library" ở đối thủ, chọn mẫu quảng cáo, bấm "Xem chi tiết mẫu quảng cáo", sao chép link có dạng ...ads/library/?id=… Hệ thống lưu theo ngày và không lưu trùng.</div><div id="cpmsg"></div></div>`;
  const itemsHtml = d.items.length ? d.items.map((i) => {
    const c = byId[i.competitor_id];
    return `<div class="list-item cmpitem"><div class="grow">
      <div><span class="badge ${CMP_KIND_CLS[i.kind] || ''}">${esc(d.kinds[i.kind] || i.kind)}</span> <b>${esc(i.competitor_name)}</b> <span class="muted small">· ghi nhận ${fmtTime(i.first_seen_at)}${i.started_at ? ` · ${i.kind === 'ad' ? 'chạy từ' : 'đăng'} ${fmtDate(i.started_at * 1000)}` : ''}${i.source === 'auto' ? ' · tự lấy' : ''}</span></div>
      <div class="ctitle">${esc(i.title)}</div>
      ${i.angle ? `<div class="small"><b>Góc tiếp cận:</b> ${esc(i.angle)}</div>` : i.body ? `<div class="small muted">${esc(i.body.slice(0, 280))}${i.body.length > 280 ? '…' : ''}</div>` : ''}
      ${i.fmt || i.cta ? `<div class="small muted">${i.fmt ? `Định dạng: ${esc(i.fmt)}` : ''}${i.fmt && i.cta ? ' · ' : ''}${i.cta ? `Kêu gọi: ${esc(i.cta)}` : ''}</div>` : ''}</div>
      <div class="row">${i.url ? `<a class="btn ghost sm" href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">Xem chi tiết ↗</a>` : ''}${edit ? `<button class="btn ghost sm danger" data-cidel="${i.id}">Xóa</button>` : ''}</div></div>`;
  }).join('') : '<p class="muted" style="margin:0">Chưa có mục nào trong khoảng thời gian này.</p>';
  const compsHtml = d.competitors.map((c) => `<div class="list-item"><div class="grow">
      <div class="ellipsis"><b>${esc(c.name)}</b>${c.active ? '' : ' <span class="badge off">Tạm dừng</span>'}${c.counts.new7 ? ` <span class="badge">${c.counts.new7} mới 7 ngày</span>` : ''}</div>
      <div class="muted small">${esc(c.kind || '')}</div>
      <div class="muted small">${c.counts.ad} quảng cáo · ${c.counts.post} bài Fanpage · ${c.counts.article} bài website · ${c.counts.news} tin báo${c.last_fetch_at ? ` · tự lấy lúc ${fmtTime(c.last_fetch_at)}` : ''}${c.last_error ? ` · <span class="err-t">${esc(c.last_error)}</span>` : ''}</div>
      ${c.note ? `<details class="small"><summary>Ghi chú</summary>${esc(c.note)}</details>` : ''}</div>
    <div class="row"><a class="btn sm" href="${esc(c.ad_library_url)}" target="_blank" rel="noopener noreferrer">Ad Library ↗</a>${c.fb_url ? `<a class="btn ghost sm" href="${esc(c.fb_url)}" target="_blank" rel="noopener noreferrer">Fanpage ↗</a>` : ''}${c.website ? `<a class="btn ghost sm" href="${esc(c.website)}" target="_blank" rel="noopener noreferrer">Website ↗</a>` : ''}${edit ? `<button class="btn ghost sm" data-cedit="${c.id}">Sửa</button>` : ''}${me.role === 'owner' ? `<button class="btn ghost sm danger" data-cdel="${c.id}">Xóa</button>` : ''}</div></div>`).join('');
  v.innerHTML = `<div class="cmpstat">
      <div class="card stat"><span class="n">${d.competitors.filter((c) => c.active).length}</span><span class="muted small">đối thủ đang theo dõi</span></div>
      <div class="card stat"><span class="n">${new7}</span><span class="muted small">mục mới 7 ngày qua</span></div></div>
    ${reportHtml}${pasteHtml}
    <div class="card filters"><div><label for="cfc">Đối thủ</label><select id="cfc"><option value="">Tất cả</option>${opts}</select></div>
      <div><label for="cfk">Loại</label><select id="cfk"><option value="">Tất cả</option>${Object.entries(d.kinds).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></div>
      <div><label for="cfd">Thời gian</label><select id="cfd"><option value="7">7 ngày</option><option value="30">30 ngày</option><option value="90">90 ngày</option></select></div></div>
    <div class="card">${itemsHtml}</div>
    <h2 class="sec">Danh sách đối thủ</h2><div class="card">${compsHtml || '<p class="muted" style="margin:0">Chưa có đối thủ nào.</p>'}</div>
    <p class="muted small">Meta không có API cho quảng cáo thương mại tại Việt Nam và không cho đọc bài của Trang mình không quản lý, nên quảng cáo và bài Fanpage của đối thủ được lưu bằng cách dán link. Mỗi sáng 6h30, hệ thống tự lấy bài mới trên website đối thủ (nếu website có RSS) và tin báo nhắc tới tên đối thủ.</p>`;
  v.querySelector('#cfc').value = cmpState.comp; v.querySelector('#cfk').value = cmpState.kind; v.querySelector('#cfd').value = String(cmpState.days);
  if (cmpState.comp) v.querySelector('#cpc').value = cmpState.comp;
  v.querySelector('#cfc').onchange = (e) => { cmpState.comp = e.target.value; viewCompetitors(); };
  v.querySelector('#cfk').onchange = (e) => { cmpState.kind = e.target.value; viewCompetitors(); };
  v.querySelector('#cfd').onchange = (e) => { cmpState.days = Number(e.target.value); viewCompetitors(); };
  v.querySelector('#cpgo').onclick = async (e) => {
    const msg = v.querySelector('#cpmsg');
    const url = v.querySelector('#cpu').value.trim();
    if (!url) { msg.innerHTML = '<div class="alert err">Vui lòng dán link.</div>'; return; }
    e.target.disabled = true; msg.innerHTML = `<div class="muted small">${v.querySelector('#cpt').value.trim() && d.has_ai ? 'Đang lưu và cho AI phân tích…' : 'Đang lưu…'}</div>`;
    try {
      const r = await api(`/api/competitors/${v.querySelector('#cpc').value}/items`, { method: 'POST', body: { url, text: v.querySelector('#cpt').value, started: v.querySelector('#cps').value } });
      toast(r.updated ? 'Mục này đã có, đã cập nhật ngày ghi nhận' : `Đã lưu ${d.kinds[r.kind].toLowerCase()}${r.ai ? ', AI đã phân tích' : ''}`);
      viewCompetitors();
    } catch (err) { msg.innerHTML = `<div class="alert err">${esc(err.message)}</div>`; e.target.disabled = false; }
  };
  v.querySelector('#cana')?.addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Đang tổng hợp…';
    try { await api('/api/competitors/analyze', { method: 'POST', body: { days: Number(v.querySelector('#cdays').value) } }); toast('Đã tổng hợp'); viewCompetitors(); }
    catch (err) { toast(err.message); e.target.disabled = false; e.target.textContent = 'Tổng hợp'; }
  });
  document.getElementById('cfetch')?.addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Đang cập nhật…';
    try { const r = await api('/api/competitors/fetch', { method: 'POST', body: {} }); toast(`Đã cập nhật: ${r.total} mục mới${r.left ? `, còn ${r.left} đối thủ sẽ cập nhật ở lần sau` : ''}`); viewCompetitors(); }
    catch (err) { toast(err.message); e.target.disabled = false; e.target.textContent = 'Cập nhật ngay'; }
  });
  document.getElementById('cadd')?.addEventListener('click', () => openCompetitor(null));
  v.querySelectorAll('[data-cedit]').forEach((b) => (b.onclick = () => openCompetitor(byId[b.dataset.cedit])));
  v.querySelectorAll('[data-cdel]').forEach((b) => (b.onclick = async () => {
    const c = byId[b.dataset.cdel];
    if (!(await confirmBox('Xóa đối thủ?', `Xóa "${c.name}" cùng toàn bộ mục đã ghi nhận. Không khôi phục được. Muốn tạm ngừng theo dõi thì bấm Sửa và bỏ chọn "Đang theo dõi".`, 'Xóa', true))) return;
    try { await api(`/api/competitors/${c.id}`, { method: 'DELETE' }); toast('Đã xóa'); if (cmpState.comp === String(c.id)) cmpState.comp = ''; viewCompetitors(); } catch (e) { toast(e.message); }
  }));
  v.querySelectorAll('[data-cidel]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Xóa mục này?', 'Mục ghi nhận sẽ bị xóa khỏi hệ thống, không khôi phục được.', 'Xóa', true))) return;
    try { await api(`/api/competitors/items/${b.dataset.cidel}`, { method: 'DELETE' }); toast('Đã xóa'); viewCompetitors(); } catch (e) { toast(e.message); }
  }));
}

function openCompetitor(c) {
  modal(`<h2>${c ? 'Sửa đối thủ' : 'Thêm đối thủ'}</h2><form id="cf" novalidate>
    <label for="cn">Tên</label><input id="cn" maxlength="120" value="${esc(c?.name || '')}">
    <label for="ck">Lĩnh vực</label><input id="ck" maxlength="200" value="${esc(c?.kind || '')}" placeholder="Ví dụ: Phần mềm truy xuất nguồn gốc">
    <label for="cfb">Link Fanpage</label><input id="cfb" type="url" value="${esc(c?.fb_url || '')}" placeholder="https://www.facebook.com/…">
    <label for="cpid">Mã Trang (Page ID, không bắt buộc)</label><input id="cpid" inputmode="numeric" value="${esc(c?.fb_page_id || '')}">
    <div class="muted small">Có mã Trang thì nút Ad Library mở đúng danh sách quảng cáo của Trang đó. Mã Trang xem ở mục "Giới thiệu, Minh bạch về Trang" trên Fanpage, hoặc trong link Ad Library (view_all_page_id=…).</div>
    <label for="ckw">Từ khóa tìm quảng cáo, tin báo</label><input id="ckw" maxlength="100" value="${esc(c?.keywords || '')}" placeholder="Mặc định là tên đối thủ">
    <label for="cweb">Website (tự lấy bài mới nếu có RSS)</label><input id="cweb" type="url" value="${esc(c?.website || '')}" placeholder="https://…">
    <label for="cnote">Ghi chú</label><textarea id="cnote" rows="3" maxlength="2000">${esc(c?.note || '')}</textarea>
    ${c ? `<label class="check"><input type="checkbox" id="cact" ${c.active ? 'checked' : ''}> Đang theo dõi</label>` : ''}
    <div id="cfmsg"></div>
    <div class="actions"><button type="button" class="btn ghost" data-close>Hủy</button><button type="button" class="btn" id="cfgo">${c ? 'Lưu' : 'Thêm'}</button></div></form>`, (m, close) => {
    m.querySelector('[data-close]').onclick = close;
    m.querySelector('#cfgo').onclick = async (e) => {
      const body = { name: m.querySelector('#cn').value, kind: m.querySelector('#ck').value, fb_url: m.querySelector('#cfb').value, fb_page_id: m.querySelector('#cpid').value.trim(),
        keywords: m.querySelector('#ckw').value, website: m.querySelector('#cweb').value, note: m.querySelector('#cnote').value };
      if (c) body.active = m.querySelector('#cact').checked;
      e.target.disabled = true;
      try { await api(c ? `/api/competitors/${c.id}` : '/api/competitors', { method: c ? 'PATCH' : 'POST', body }); toast(c ? 'Đã lưu' : 'Đã thêm đối thủ'); close(); viewCompetitors(); }
      catch (err) { m.querySelector('#cfmsg').innerHTML = `<div class="alert err">${esc(err.message)}</div>`; e.target.disabled = false; }
    };
  });
}

// ---------- Kênh vệ tinh ----------
// Các kênh nội dung riêng (ví dụ "Cô Pham & Chú Bây") tạo lượt xem tự nhiên, sau này chạy quảng cáo và dẫn về trang dịch vụ.
const SAT_ST_CLS = { chuan_bi: 'warn', dang_chay: '', tam_dung: 'off' };
const SAT_IT_CLS = { y_tuong: 'off', kich_ban: 'off', dang_lam: 'warn', cho_dang: 'warn', da_dang: '', bo: 'off' };
const SAT_DAYS = ['', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ nhật'];
const satState = { tab: 'video', status: '' };
const satCopy = async (txt) => { try { await navigator.clipboard.writeText(txt); toast('Đã sao chép'); } catch { toast('Không sao chép được, vui lòng chép tay'); } };
const satDate = (d) => (d ? d.split('-').reverse().join('/') : '');
const satAcc = (a, P) => {
  const f = a.page_followers ?? a.followers;
  const label = `${esc(P[a.platform] || a.platform)}${a.name || a.page_name ? `: ${esc(a.name || a.page_name)}` : ''}${f !== null && f !== undefined ? ` · ${fmtNum(f)} theo dõi` : ''}`;
  return a.url ? `<a class="badge" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">${label} ↗</a>` : `<span class="badge">${label}</span>`;
};

async function viewSatellite() {
  layout('kenh-ve-tinh', 'Kênh vệ tinh', 'Các kênh nội dung riêng tạo lượt xem tự nhiên, sau đó chạy quảng cáo và dẫn người xem về trang dịch vụ', '<div class="muted">Đang tải…</div>');
  const d = await api('/api/satellite');
  const v = document.getElementById('view');
  const hasCoPham = d.channels.some((c) => c.slug === 'co-pham-chu-bay');
  document.querySelector('.top .row').innerHTML = d.can_edit ? `${hasCoPham ? '' : '<button class="btn ghost" id="satseed">Tạo kênh Cô Pham &amp; Chú Bây</button>'}<button class="btn" id="satadd">Thêm kênh</button>` : '';
  const sum = d.channels.reduce((a, c) => ({ run: a.run + (c.status === 'dang_chay' ? 1 : 0), posted: a.posted + c.totals.posted, views: a.views + c.totals.views, c7: a.c7 + c.totals.clicks_7 }), { run: 0, posted: 0, views: 0, c7: 0 });
  const cards = d.channels.map((c) => `<div class="card satcard"><div class="row"><h2 class="grow" style="margin:0"><a href="#/kenh-ve-tinh?id=${c.id}">${esc(c.name)}</a></h2><span class="badge ${SAT_ST_CLS[c.status]}">${esc(d.statuses[c.status])}</span></div>
      ${c.description ? `<p class="muted small">${esc(c.description.slice(0, 220))}${c.description.length > 220 ? '…' : ''}</p>` : ''}
      <div class="row small">${c.accounts.length ? c.accounts.map((a) => satAcc(a, d.platforms)).join('') : '<span class="muted">Chưa thêm tài khoản nền tảng</span>'}</div>
      <div class="satnums"><div><b>${fmtNum(c.totals.videos)}</b><span>video</span></div><div><b>${fmtNum(c.totals.posted)}</b><span>đã đăng</span></div><div><b>${fmtNum(c.totals.views)}</b><span>lượt xem</span></div><div><b>${c.totals.eng_avg_per_1k ?? '–'}</b><span>bình luận + chia sẻ / 1.000 xem</span></div><div><b>${fmtNum(c.totals.clicks_7)}</b><span>lượt bấm 7 ngày</span></div></div>
      ${c.upcoming.length ? `<div class="small"><b>7 ngày tới:</b> ${c.upcoming.map((i) => `${satDate(i.plan_date)} ${esc(i.code ? `${i.code} · ` : '')}${esc(i.title)}`).join(' · ')}</div>` : ''}
      <div class="row" style="margin-top:10px"><a class="btn sm" href="#/kenh-ve-tinh?id=${c.id}">Quản lý kênh</a></div></div>`).join('');
  v.innerHTML = `<div class="satstat">
      <div class="card stat"><span class="n">${sum.run}</span><span class="muted small">kênh đang chạy / ${d.channels.length} kênh</span></div>
      <div class="card stat"><span class="n">${fmtNum(sum.posted)}</span><span class="muted small">video đã đăng</span></div>
      <div class="card stat"><span class="n">${fmtNum(sum.views)}</span><span class="muted small">lượt xem đã ghi nhận</span></div>
      <div class="card stat"><span class="n">${fmtNum(sum.c7)}</span><span class="muted small">lượt bấm về trang đích 7 ngày</span></div></div>
    ${cards || `<div class="card"><p style="margin-top:0">Chưa có kênh vệ tinh nào.</p><p class="muted small" style="margin-bottom:0">${d.can_edit ? 'Bấm "Tạo kênh Cô Pham &amp; Chú Bây" để tạo sẵn kênh hoạt hình với 8 trụ nội dung, lịch tuần và 6 video V10–V15, hoặc "Thêm kênh" để tạo kênh khác.' : 'Chủ hệ thống hoặc Quản lý thêm kênh.'}</p></div>`}
    <p class="muted small">Mỗi video gắn một liên kết rút gọn (dạng ${esc(location.origin)}/r/abc123). Hệ thống tự gắn UTM, đếm lượt bấm theo ngày (không tính trình xem trước link của Facebook, Zalo), nên biết kênh nào, video nào đưa người xem về trang dịch vụ. Lượt xem, bình luận, chia sẻ nhập từ trang thống kê của từng nền tảng.</p>`;
  document.getElementById('satadd')?.addEventListener('click', () => openSatChannel(null, d));
  document.getElementById('satseed')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try { const r = await api('/api/satellite/seed', { method: 'POST', body: {} }); toast('Đã tạo kênh Cô Pham & Chú Bây'); go(`kenh-ve-tinh?id=${r.id}`); }
    catch (err) { toast(err.message); e.target.disabled = false; }
  });
}

function openSatChannel(c, d) {
  const sch = c?.schedule || {};
  modal(`<h2>${c ? 'Sửa kênh' : 'Thêm kênh vệ tinh'}</h2><form novalidate>
    <label for="sc-n">Tên kênh</label><input id="sc-n" maxlength="120" value="${esc(c?.name || '')}">
    <label for="sc-s">Trạng thái</label><select id="sc-s">${Object.entries(d.statuses).map(([k, l]) => `<option value="${k}" ${c?.status === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
    <label for="sc-d">Mô tả kênh</label><textarea id="sc-d" rows="3" maxlength="2000">${esc(c?.description || '')}</textarea>
    <label for="sc-p">Trụ nội dung (mỗi dòng một trụ, đánh số theo thứ tự)</label><textarea id="sc-p" rows="5">${esc((c?.pillars || []).join('\n'))}</textarea>
    <label for="sc-l">Trang đích của liên kết (mặc định ${esc(d.default_landing)})</label><input id="sc-l" type="url" value="${esc(c?.landing_url || '')}" placeholder="https://…">
    <details ${Object.keys(sch).length ? '' : ''}><summary class="small"><b>Lịch đăng theo tuần</b></summary>${[1, 2, 3, 4, 5, 6, 7].map((n) => `<label for="sc-w${n}">${SAT_DAYS[n]}</label><input id="sc-w${n}" maxlength="160" value="${esc(sch[n] || '')}">`).join('')}</details>
    <label for="sc-note">Ghi chú</label><textarea id="sc-note" rows="2" maxlength="2000">${esc(c?.note || '')}</textarea>
    <div id="scmsg"></div>
    <div class="actions"><button type="button" class="btn ghost" data-close>Hủy</button><button type="button" class="btn" id="scgo">${c ? 'Lưu' : 'Thêm'}</button></div></form>`, (m, close) => {
    m.querySelector('[data-close]').onclick = close;
    m.querySelector('#scgo').onclick = async (e) => {
      const schedule = {}; for (let n = 1; n <= 7; n++) schedule[n] = m.querySelector(`#sc-w${n}`).value;
      const body = { name: m.querySelector('#sc-n').value, status: m.querySelector('#sc-s').value, description: m.querySelector('#sc-d').value, pillars: m.querySelector('#sc-p').value,
        landing_url: m.querySelector('#sc-l').value, schedule, note: m.querySelector('#sc-note').value };
      e.target.disabled = true;
      try {
        const r = await api(c ? `/api/satellite/channels/${c.id}` : '/api/satellite/channels', { method: c ? 'PATCH' : 'POST', body });
        toast(c ? 'Đã lưu' : 'Đã thêm kênh'); close(); c ? viewSatChannel(c.id) : go(`kenh-ve-tinh?id=${r.id}`);
      } catch (err) { m.querySelector('#scmsg').innerHTML = `<div class="alert err">${esc(err.message)}</div>`; e.target.disabled = false; }
    };
  });
}

async function viewSatChannel(id) {
  layout('kenh-ve-tinh', 'Kênh vệ tinh', '', '<div class="muted">Đang tải…</div>');
  const d = await api(`/api/satellite/channels/${encodeURIComponent(id)}`);
  const c = d.channel; const P = d.platforms; const edit = d.can_edit;
  document.querySelector('.top h1').textContent = c.name;
  document.querySelector('.top .muted')?.remove();
  document.querySelector('.top .row').innerHTML = `<a class="btn ghost" href="#/kenh-ve-tinh">← Các kênh</a>${edit ? '<button class="btn ghost" id="sedit">Sửa kênh</button>' : ''}${me.role === 'owner' ? '<button class="btn ghost danger" id="sdel">Xóa kênh</button>' : ''}`;
  const v = document.getElementById('view');
  const T = d.totals;
  const pillarName = (n) => (n ? `Trụ ${n}${c.pillars[n - 1] ? ` · ${c.pillars[n - 1].split('(')[0].trim()}` : ''}` : '');
  const itemsById = Object.fromEntries(d.items.map((i) => [i.id, i]));
  const list = d.items.filter((i) => !satState.status || i.status === satState.status);
  const itemHtml = (i) => {
    const s = i.stats;
    return `<div class="list-item satitem"><div class="grow">
      <div><span class="badge ${SAT_IT_CLS[i.status]}">${esc(d.item_statuses[i.status])}</span> ${i.code ? `<b>${esc(i.code)}</b> · ` : ''}<b>${esc(i.title)}</b>${s.series ? ' <span class="badge warn">Vượt 1,5 lần trung bình: nên làm series</span>' : ''}</div>
      <div class="muted small">${[i.plan_date ? `Dự kiến ${satDate(i.plan_date)}` : 'Chưa xếp ngày', pillarName(i.pillar), i.style].filter(Boolean).map(esc).join(' · ')}</div>
      ${i.hook ? `<div class="small">Hook: ${esc(i.hook)}</div>` : ''}
      ${i.posts.length ? `<div class="small satposts">${i.posts.map((p) => `<span>${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(P[p.platform] || p.platform)} ↗</a>` : esc(P[p.platform] || p.platform)}: ${fmtNum(p.views)} xem · ${fmtNum(p.comments)} bình luận · ${fmtNum(p.shares)} chia sẻ${p.follows ? ` · +${fmtNum(p.follows)} theo dõi` : ''} <button class="linkbtn" data-spost="${p.id}" data-item="${i.id}">sửa số liệu</button></span>`).join('')}</div>
        <div class="muted small">Tổng ${fmtNum(s.views)} lượt xem${s.eng_per_1k !== null ? ` · ${s.eng_per_1k} bình luận + chia sẻ / 1.000 xem` : ''}</div>` : ''}
      ${i.media_note ? `<div class="muted small">File: ${esc(i.media_note)}</div>` : ''}</div>
      <div class="row"><button class="btn sm" data-spadd="${i.id}">${i.posts.length ? 'Thêm nền tảng' : 'Ghi nhận đã đăng'}</button><button class="btn ghost sm" data-slink="${i.id}">Tạo liên kết</button><button class="btn ghost sm" data-sitem="${i.id}">Sửa</button>${edit ? `<button class="btn ghost sm danger" data-sidel="${i.id}">Xóa</button>` : ''}</div></div>`;
  };
  const days = []; for (let k = 29; k >= 0; k--) days.push(new Date(Date.now() + 7 * 3600e3 - k * 86400e3).toISOString().slice(0, 10));
  const max = Math.max(1, ...days.map((x) => d.daily[x] || 0));
  const tabs = {
    video: `<div class="card"><div class="row"><div class="grow"><label for="sfs" style="margin-top:0">Trạng thái</label><select id="sfs" style="max-width:240px"><option value="">Tất cả (${d.items.length})</option>${Object.entries(d.item_statuses).map(([k, l]) => `<option value="${k}" ${satState.status === k ? 'selected' : ''}>${esc(l)} (${T.counts[k] || 0})</option>`).join('')}</select></div><button class="btn" id="siadd">Thêm video</button></div>
      ${list.length ? list.map(itemHtml).join('') : '<p class="muted" style="margin-bottom:0">Chưa có video nào.</p>'}</div>`,
    link: `<div class="card"><div class="row"><h2 class="grow" style="margin:0">Lượt bấm 30 ngày: ${fmtNum(T.clicks_30)}</h2><button class="btn" id="sladd">Tạo liên kết</button></div>
        <div class="satbars" role="img" aria-label="Lượt bấm theo ngày trong 30 ngày">${days.map((x) => `<span title="${satDate(x)}: ${d.daily[x] || 0} lượt" style="height:${Math.round(((d.daily[x] || 0) / max) * 100)}%"></span>`).join('')}</div>
        <div class="muted small">Từ ${satDate(days[0])} đến ${satDate(days[29])}. Trình xem trước link của Facebook, Zalo không được tính.</div></div>
      <div class="card"><div class="tscroll"><table class="rep"><thead><tr><th>Liên kết</th><th>Video</th><th>Lượt bấm</th><th>Lần cuối</th><th></th></tr></thead><tbody>
      ${d.links.map((l) => `<tr><td><b>${esc(l.label || l.code)}</b>${l.platform ? ` <span class="badge off">${esc(P[l.platform])}</span>` : ''}<div class="small"><code>${esc(l.short_url)}</code></div><div class="muted small ellipsis" style="max-width:320px">→ ${esc(l.target_url)}</div></td>
        <td class="small">${l.item_id && itemsById[l.item_id] ? esc(itemsById[l.item_id].code || itemsById[l.item_id].title) : '–'}</td><td>${fmtNum(l.clicks)}</td><td class="small">${fmtTime(l.last_click_at)}</td>
        <td><div class="row"><button class="btn ghost sm" data-scopy="${esc(l.short_url)}">Sao chép</button>${edit ? `<button class="btn ghost sm danger" data-sldel="${l.id}">Xóa</button>` : ''}</div></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Chưa có liên kết. Tạo liên kết rồi dán vào mô tả video, bình luận ghim hoặc trang tiểu sử của kênh.</td></tr>'}
      </tbody></table></div></div>`,
    acc: `<div class="card"><div class="row"><h2 class="grow" style="margin:0">Tài khoản trên các nền tảng</h2>${edit ? '<button class="btn" id="saadd">Thêm tài khoản</button>' : ''}</div>
      ${d.accounts.map((a) => `<div class="list-item"><div class="grow"><div><b>${esc(P[a.platform])}</b>${a.name || a.page_name ? `: ${esc(a.name || a.page_name)}` : ''}${a.page_id ? ' <span class="badge">Fanpage đã kết nối</span>' : ''}</div>
        ${a.url ? `<div class="small"><a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">${esc(a.url)}</a></div>` : ''}
        <div class="muted small">${a.page_followers !== null && a.page_followers !== undefined ? `${fmtNum(a.page_followers)} người theo dõi (tự lấy từ Fanpage, ${fmtTime(a.page_stats_at)})` : a.followers !== null ? `${fmtNum(a.followers)} người theo dõi (cập nhật ${fmtTime(a.followers_at)})` : 'Chưa nhập số người theo dõi'}</div></div>
        <div class="row"><button class="btn ghost sm" data-saedit="${a.id}">${edit ? 'Sửa' : 'Cập nhật người theo dõi'}</button>${edit ? `<button class="btn ghost sm danger" data-sadel="${a.id}">Xóa</button>` : ''}</div></div>`).join('') || '<p class="muted" style="margin-bottom:0">Chưa có tài khoản. Thêm Fanpage, kênh YouTube, TikTok… của kênh này.</p>'}</div>`,
    plan: `<div class="card"><h2>Điểm theo trụ nội dung</h2><div class="tscroll"><table class="rep"><thead><tr><th>Trụ</th><th>Video đã đăng</th><th>Lượt xem TB</th><th>Bình luận + chia sẻ / 1.000 xem</th><th>Theo dõi mới</th></tr></thead><tbody>
        ${c.pillars.map((name, k) => { const r = d.pillars.find((x) => x.pillar === k + 1); return `<tr><td>${k + 1} · ${esc(name)}</td><td>${r ? r.videos : 0}</td><td>${r ? fmtNum(r.avg_views) : '–'}</td><td>${r?.eng_per_1k ?? '–'}</td><td>${r ? fmtNum(r.follows) : '–'}</td></tr>`; }).join('') || '<tr><td colspan="5" class="muted">Chưa khai báo trụ nội dung (Sửa kênh).</td></tr>'}
      </tbody></table></div><p class="muted small" style="margin-bottom:0">Chỉ tính video có từ 200 lượt xem. Video vượt 1,5 lần trung bình kênh (bình luận + chia sẻ trên 1.000 lượt xem) được gắn nhãn "nên làm series".</p></div>
      <div class="card"><h2>Lịch đăng theo tuần</h2>${[1, 2, 3, 4, 5, 6, 7].map((n) => `<div class="list-item"><b style="min-width:90px">${SAT_DAYS[n]}</b><span class="grow">${esc(c.schedule[n] || '–')}</span></div>`).join('')}</div>
      ${c.description || c.note ? `<div class="card">${c.description ? `<h2>Mô tả</h2><p>${esc(c.description)}</p>` : ''}${c.note ? `<h2>Ghi chú</h2><p class="small" style="white-space:pre-line">${esc(c.note)}</p>` : ''}<div class="muted small">Trang đích: ${esc(c.landing_url || d.default_landing)}</div></div>` : ''}`,
  };
  v.innerHTML = `<div class="row small" style="margin-bottom:12px"><span class="badge ${SAT_ST_CLS[c.status]}">${esc(d.statuses[c.status])}</span>${d.accounts.map((a) => satAcc(a, P)).join('')}</div>
    <div class="satstat">
      <div class="card stat"><span class="n">${fmtNum(T.posted)}/${fmtNum(T.videos)}</span><span class="muted small">video đã đăng</span></div>
      <div class="card stat"><span class="n">${fmtNum(T.views)}</span><span class="muted small">lượt xem · +${fmtNum(T.follows)} theo dõi</span></div>
      <div class="card stat"><span class="n">${T.eng_avg_per_1k ?? '–'}</span><span class="muted small">bình luận + chia sẻ / 1.000 xem</span></div>
      <div class="card stat"><span class="n">${fmtNum(T.clicks_7)}</span><span class="muted small">lượt bấm 7 ngày · ${fmtNum(T.clicks_all)} tổng</span></div></div>
    <div class="seg tabs" role="tablist">${[['video', 'Video, lịch đăng'], ['link', 'Liên kết, lượt bấm'], ['acc', 'Tài khoản'], ['plan', 'Trụ nội dung, lịch tuần']].map(([k, l]) => `<button role="tab" data-stab="${k}" class="${satState.tab === k ? 'on' : ''}" aria-selected="${satState.tab === k}">${l}</button>`).join('')}</div>
    ${tabs[satState.tab] || tabs.video}`;
  const reload = () => viewSatChannel(c.id);
  v.querySelectorAll('[data-stab]').forEach((b) => (b.onclick = () => { satState.tab = b.dataset.stab; reload(); }));
  v.querySelector('#sfs')?.addEventListener('change', (e) => { satState.status = e.target.value; reload(); });
  document.getElementById('sedit')?.addEventListener('click', () => openSatChannel(c, d));
  document.getElementById('sdel')?.addEventListener('click', async () => {
    if (!(await confirmBox('Xóa kênh?', `Xóa "${c.name}" cùng toàn bộ video, số liệu và liên kết. Liên kết đã dán ở nơi khác sẽ không còn dẫn về trang đích. Không khôi phục được. Muốn tạm ngừng thì bấm Sửa kênh và chọn "Tạm dừng".`, 'Xóa', true))) return;
    try { await api(`/api/satellite/channels/${c.id}`, { method: 'DELETE' }); toast('Đã xóa kênh'); go('kenh-ve-tinh'); } catch (e) { toast(e.message); }
  });
  v.querySelector('#siadd')?.addEventListener('click', () => openSatItem(null, d, reload));
  v.querySelectorAll('[data-sitem]').forEach((b) => (b.onclick = () => openSatItem(itemsById[b.dataset.sitem], d, reload)));
  v.querySelectorAll('[data-sidel]').forEach((b) => (b.onclick = async () => {
    const i = itemsById[b.dataset.sidel];
    if (!(await confirmBox('Xóa video?', `Xóa "${i.title}" cùng số liệu đã nhập. Liên kết của video vẫn giữ. Không khôi phục được.`, 'Xóa', true))) return;
    try { await api(`/api/satellite/items/${i.id}`, { method: 'DELETE' }); toast('Đã xóa'); reload(); } catch (e) { toast(e.message); }
  }));
  v.querySelectorAll('[data-spadd]').forEach((b) => (b.onclick = () => openSatPost(itemsById[b.dataset.spadd], null, d, reload)));
  v.querySelectorAll('[data-spost]').forEach((b) => (b.onclick = () => { const i = itemsById[b.dataset.item]; openSatPost(i, i.posts.find((p) => String(p.id) === b.dataset.spost), d, reload); }));
  v.querySelectorAll('[data-slink]').forEach((b) => (b.onclick = () => openSatLink(itemsById[b.dataset.slink], d, () => { satState.tab = 'link'; reload(); })));
  v.querySelector('#sladd')?.addEventListener('click', () => openSatLink(null, d, reload));
  v.querySelectorAll('[data-scopy]').forEach((b) => (b.onclick = () => satCopy(b.dataset.scopy)));
  v.querySelectorAll('[data-sldel]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Xóa liên kết?', 'Liên kết đã dán ở mô tả video, bình luận sẽ không còn dẫn về trang đích, số lượt bấm bị xóa. Không khôi phục được.', 'Xóa', true))) return;
    try { await api(`/api/satellite/links/${b.dataset.sldel}`, { method: 'DELETE' }); toast('Đã xóa'); reload(); } catch (e) { toast(e.message); }
  }));
  v.querySelector('#saadd')?.addEventListener('click', () => openSatAccount(null, d, reload));
  v.querySelectorAll('[data-saedit]').forEach((b) => (b.onclick = () => openSatAccount(d.accounts.find((a) => String(a.id) === b.dataset.saedit), d, reload)));
  v.querySelectorAll('[data-sadel]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Xóa tài khoản?', 'Tài khoản bị bỏ khỏi kênh; số liệu video đã nhập vẫn giữ.', 'Xóa', true))) return;
    try { await api(`/api/satellite/accounts/${b.dataset.sadel}`, { method: 'DELETE' }); toast('Đã xóa'); reload(); } catch (e) { toast(e.message); }
  }));
}

function openSatItem(i, d, done) {
  const c = d.channel;
  modal(`<h2>${i ? 'Sửa video' : 'Thêm video'}</h2><form novalidate>
    <div class="sat2"><div><label for="si-c">Mã</label><input id="si-c" maxlength="20" value="${esc(i?.code || '')}" placeholder="V16"></div><div><label for="si-d">Ngày dự kiến đăng</label><input id="si-d" type="date" value="${esc(i?.plan_date || '')}"></div></div>
    <label for="si-t">Tên video</label><input id="si-t" maxlength="200" value="${esc(i?.title || '')}">
    <div class="sat2"><div><label for="si-p">Trụ nội dung</label><select id="si-p"><option value="">Không gắn</option>${c.pillars.map((p, k) => `<option value="${k + 1}" ${i?.pillar === k + 1 ? 'selected' : ''}>${k + 1} · ${esc(p.split('(')[0].trim())}</option>`).join('')}</select></div>
      <div><label for="si-s">Trạng thái</label><select id="si-s">${Object.entries(d.item_statuses).map(([k, l]) => `<option value="${k}" ${(i?.status || 'y_tuong') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div></div>
    <label for="si-st">Dạng video</label><input id="si-st" maxlength="120" value="${esc(i?.style || '')}" placeholder="Hoạt hình phẳng, game 8-bit, lo-fi…">
    <label for="si-h">Hook 3 giây đầu</label><input id="si-h" maxlength="300" value="${esc(i?.hook || '')}">
    <label for="si-sc">Kịch bản, ghi chú nội dung</label><textarea id="si-sc" rows="5" maxlength="20000">${esc(i?.script || '')}</textarea>
    <label for="si-m">Nơi để file (thư mục, Kho ảnh, Drive)</label><input id="si-m" maxlength="1000" value="${esc(i?.media_note || '')}">
    <div class="muted small">Không nêu số hộ, diện tích, số vùng trồng của FarmBase trong video. Liên hệ dùng hotline 0944 374 068.</div>
    <div id="simsg"></div>
    <div class="actions"><button type="button" class="btn ghost" data-close>Hủy</button><button type="button" class="btn" id="sigo">${i ? 'Lưu' : 'Thêm'}</button></div></form>`, (m, close) => {
    m.querySelector('[data-close]').onclick = close;
    m.querySelector('#sigo').onclick = async (e) => {
      const body = { code: m.querySelector('#si-c').value, plan_date: m.querySelector('#si-d').value, title: m.querySelector('#si-t').value, pillar: m.querySelector('#si-p').value, status: m.querySelector('#si-s').value,
        style: m.querySelector('#si-st').value, hook: m.querySelector('#si-h').value, script: m.querySelector('#si-sc').value, media_note: m.querySelector('#si-m').value };
      e.target.disabled = true;
      try { await api(i ? `/api/satellite/items/${i.id}` : `/api/satellite/channels/${c.id}/items`, { method: i ? 'PATCH' : 'POST', body }); toast(i ? 'Đã lưu' : 'Đã thêm video'); close(); done(); }
      catch (err) { m.querySelector('#simsg').innerHTML = `<div class="alert err">${esc(err.message)}</div>`; e.target.disabled = false; }
    };
  });
}

function openSatPost(i, p, d, done) {
  const P = d.platforms;
  const day = p?.posted_at ? new Date((p.posted_at + 7 * 3600) * 1000).toISOString().slice(0, 10) : new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  const num = (k, l) => `<div><label for="sp-${k}">${l}</label><input id="sp-${k}" inputmode="numeric" value="${p ? esc(p[k]) : ''}" placeholder="0"></div>`;
  modal(`<h2>${p ? 'Cập nhật số liệu' : 'Ghi nhận video đã đăng'}</h2><p class="muted small" style="margin-top:0">${esc(i.code ? `${i.code} · ` : '')}${esc(i.title)}</p><form novalidate>
    <div class="sat2"><div><label for="sp-a">Tài khoản</label><select id="sp-a">${d.accounts.map((a) => `<option value="${a.id}" ${p?.account_id === a.id ? 'selected' : ''}>${esc(P[a.platform])}${a.name || a.page_name ? `: ${esc(a.name || a.page_name)}` : ''}</option>`).join('')}<option value="" ${p && !p.account_id ? 'selected' : ''}>Nền tảng khác…</option></select></div>
      <div><label for="sp-pl">Nền tảng</label><select id="sp-pl">${Object.entries(P).map(([k, l]) => `<option value="${k}" ${p?.platform === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div></div>
    <div class="sat2"><div><label for="sp-d">Ngày đăng</label><input id="sp-d" type="date" value="${day}"></div><div><label for="sp-u">Link bài đăng</label><input id="sp-u" type="url" value="${esc(p?.url || '')}" placeholder="https://…"></div></div>
    <div class="sat3">${num('views', 'Lượt xem')}${num('likes', 'Lượt thích')}${num('comments', 'Bình luận')}${num('shares', 'Chia sẻ')}${num('saves', 'Lưu')}${num('follows', 'Theo dõi mới')}</div>
    <div class="muted small">Số liệu lấy ở trang thống kê của nền tảng (Meta Business Suite, YouTube Studio, TikTok Studio). Nên cập nhật sau 1, 7 và 30 ngày.</div>
    <div id="spmsg"></div>
    <div class="actions">${p && d.can_edit ? '<button type="button" class="btn ghost danger" id="spdel">Xóa</button>' : ''}<button type="button" class="btn ghost" data-close>Hủy</button><button type="button" class="btn" id="spgo">Lưu</button></div></form>`, (m, close) => {
    const acc = m.querySelector('#sp-a'); const pl = m.querySelector('#sp-pl');
    const sync = () => { pl.closest('div').hidden = !!acc.value; };
    acc.onchange = sync; sync();
    m.querySelector('[data-close]').onclick = close;
    m.querySelector('#spgo').onclick = async (e) => {
      const body = { account_id: acc.value || null, platform: pl.value, posted_date: m.querySelector('#sp-d').value, url: m.querySelector('#sp-u').value };
      for (const k of ['views', 'likes', 'comments', 'shares', 'saves', 'follows']) body[k] = m.querySelector(`#sp-${k}`).value;
      e.target.disabled = true;
      try { await api(p ? `/api/satellite/posts/${p.id}` : `/api/satellite/items/${i.id}/posts`, { method: p ? 'PATCH' : 'POST', body }); toast('Đã lưu số liệu'); close(); done(); }
      catch (err) { m.querySelector('#spmsg').innerHTML = `<div class="alert err">${esc(err.message)}</div>`; e.target.disabled = false; }
    };
    m.querySelector('#spdel')?.addEventListener('click', async () => {
      try { await api(`/api/satellite/posts/${p.id}`, { method: 'DELETE' }); toast('Đã xóa'); close(); done(); } catch (err) { m.querySelector('#spmsg').innerHTML = `<div class="alert err">${esc(err.message)}</div>`; }
    });
  });
}

function openSatLink(i, d, done) {
  const P = d.platforms; const c = d.channel;
  modal(`<h2>Tạo liên kết đếm lượt bấm</h2><form novalidate>
    <label for="sl-i">Video</label><select id="sl-i"><option value="">Cả kênh (trang tiểu sử, bình luận ghim)</option>${d.items.map((x) => `<option value="${x.id}" ${i?.id === x.id ? 'selected' : ''}>${esc(x.code ? `${x.code} · ` : '')}${esc(x.title)}</option>`).join('')}</select>
    <label for="sl-p">Đặt ở nền tảng</label><select id="sl-p"><option value="">Nhiều nền tảng</option>${Object.entries(P).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select>
    <label for="sl-l">Tên gợi nhớ</label><input id="sl-l" maxlength="120" value="${esc(i ? `${i.code || i.title}` : '')}" placeholder="Ví dụ: V10 mô tả YouTube">
    <label for="sl-t">Trang đích</label><input id="sl-t" type="url" value="${esc(c.landing_url || d.default_landing)}">
    <div class="muted small">Hệ thống tự thêm utm_source=ve-tinh, utm_medium=&lt;nền tảng&gt;, utm_campaign=${esc(c.slug)} để Google Analytics hoặc trang đích nhận biết nguồn.</div>
    <div id="slmsg"></div>
    <div class="actions"><button type="button" class="btn ghost" data-close>Hủy</button><button type="button" class="btn" id="slgo">Tạo</button></div></form>`, (m, close) => {
    m.querySelector('[data-close]').onclick = close;
    m.querySelector('#slgo').onclick = async (e) => {
      e.target.disabled = true;
      try {
        const r = await api(`/api/satellite/channels/${c.id}/links`, { method: 'POST', body: { item_id: m.querySelector('#sl-i').value || null, platform: m.querySelector('#sl-p').value, label: m.querySelector('#sl-l').value, target_url: m.querySelector('#sl-t').value } });
        m.innerHTML = `<h2>Đã tạo liên kết</h2><div class="secret">${esc(r.link.short_url)}</div><p class="muted small">Dán vào mô tả video, bình luận ghim hoặc trang tiểu sử. Mỗi lượt bấm được đếm theo ngày.</p>
          <div class="actions"><button class="btn ghost" data-copy>Sao chép</button><button class="btn" data-ok>Xong</button></div>`;
        m.querySelector('[data-copy]').onclick = () => satCopy(r.link.short_url);
        m.querySelector('[data-ok]').onclick = () => { close(); done(); };
      } catch (err) { m.querySelector('#slmsg').innerHTML = `<div class="alert err">${esc(err.message)}</div>`; e.target.disabled = false; }
    };
  });
}

function openSatAccount(a, d, done) {
  const P = d.platforms; const edit = d.can_edit;
  modal(`<h2>${a ? (edit ? 'Sửa tài khoản' : 'Cập nhật người theo dõi') : 'Thêm tài khoản'}</h2><form novalidate>
    ${edit ? `<label for="sa-p">Nền tảng</label><select id="sa-p">${Object.entries(P).map(([k, l]) => `<option value="${k}" ${a?.platform === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
    <label for="sa-n">Tên tài khoản</label><input id="sa-n" maxlength="120" value="${esc(a?.name || '')}" placeholder="Ví dụ: Cô Pham Chú Bây">
    <label for="sa-u">Link</label><input id="sa-u" type="url" value="${esc(a?.url || '')}" placeholder="https://…">
    <div id="sa-pgw"><label for="sa-pg">Fanpage đã kết nối trong hệ thống (tự lấy số người theo dõi)</label><select id="sa-pg"><option value="">Không gắn</option>${d.pages.map((p) => `<option value="${esc(p.id)}" ${a?.page_id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>` : `<p class="muted small">${esc(P[a.platform])}${a.name ? `: ${esc(a.name)}` : ''}</p>`}
    <label for="sa-f">Số người theo dõi</label><input id="sa-f" inputmode="numeric" value="${a?.followers ?? ''}">
    <div id="samsg"></div>
    <div class="actions"><button type="button" class="btn ghost" data-close>Hủy</button><button type="button" class="btn" id="sago">Lưu</button></div></form>`, (m, close) => {
    const pf = m.querySelector('#sa-p');
    const sync = () => { const w = m.querySelector('#sa-pgw'); if (w) w.hidden = pf.value !== 'facebook'; };
    pf?.addEventListener('change', sync); sync();
    m.querySelector('[data-close]').onclick = close;
    m.querySelector('#sago').onclick = async (e) => {
      const body = edit ? { platform: pf.value, name: m.querySelector('#sa-n').value, url: m.querySelector('#sa-u').value, page_id: m.querySelector('#sa-pg').value, followers: m.querySelector('#sa-f').value } : { followers: m.querySelector('#sa-f').value };
      e.target.disabled = true;
      try { await api(a ? `/api/satellite/accounts/${a.id}` : `/api/satellite/channels/${d.channel.id}/accounts`, { method: a ? 'PATCH' : 'POST', body }); toast('Đã lưu'); close(); done(); }
      catch (err) { m.querySelector('#samsg').innerHTML = `<div class="alert err">${esc(err.message)}</div>`; e.target.disabled = false; }
    };
  });
}

// Lịch video của mọi kênh vệ tinh: 5 tuần (1 tuần trước, 4 tuần tới) và video chưa xếp ngày.
const satCal = { from: '' };
async function viewSatCalendar() {
  layout('lich-ve-tinh', 'Lịch video vệ tinh', 'Video dự kiến và đã đăng của mọi kênh vệ tinh', '<div class="muted">Đang tải…</div>');
  const d = await api(`/api/satellite/items?days=35${satCal.from ? `&from=${satCal.from}` : ''}`);
  const v = document.getElementById('view');
  const shift = (n) => new Date(Date.parse(`${d.from}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
  document.querySelector('.top .row').innerHTML = '<button class="btn ghost" id="scprev">← 5 tuần trước</button><button class="btn ghost" id="scnow">Hôm nay</button><button class="btn ghost" id="scnext">5 tuần sau →</button>';
  const byDay = {}; const none = [];
  for (const i of d.items) (i.plan_date ? (byDay[i.plan_date] ||= []) : none).push(i);
  const row = (i) => `<a class="satcal-i" href="#/kenh-ve-tinh?id=${i.channel_id}"><span class="badge ${SAT_IT_CLS[i.status]}">${esc(d.item_statuses[i.status])}</span> <b>${esc(i.code ? `${i.code} · ` : '')}${esc(i.title)}</b> <span class="muted small">${esc(i.channel_name)}${i.views ? ` · ${fmtNum(i.views)} xem` : ''}</span></a>`;
  const days = Object.keys(byDay).sort();
  v.innerHTML = `<div class="card">${days.length ? days.map((x) => { const wd = new Date(`${x}T00:00:00Z`).getUTCDay(); return `<div class="satcal-d ${x === d.today ? 'today' : ''}"><div class="satcal-h">${SAT_DAYS[wd || 7]} ${satDate(x)}${x === d.today ? ' · Hôm nay' : ''}</div>${byDay[x].map(row).join('')}</div>`; }).join('') : `<p class="muted" style="margin:0">Không có video nào từ ${satDate(d.from)} đến ${satDate(d.to)}.</p>`}</div>
    ${none.length ? `<h2 class="sec">Chưa xếp ngày (${none.length})</h2><div class="card">${none.map(row).join('')}</div>` : ''}`;
  document.getElementById('scprev').onclick = () => { satCal.from = shift(-35); viewSatCalendar(); };
  document.getElementById('scnext').onclick = () => { satCal.from = shift(35); viewSatCalendar(); };
  document.getElementById('scnow').onclick = () => { satCal.from = ''; viewSatCalendar(); };
}

// ---------- Nhóm khách xem clip ----------
const clipState = { page: '', days: 90 };
const secs = (ms) => (ms === null || ms === undefined ? '–' : `${(ms / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} giây`);
const numOr = (n) => (n === null || n === undefined ? '–' : fmtNum(n));
async function viewAudiences() {
  layout('nhom-khach', 'Nhóm khách xem clip', 'Clip Reels đăng từ FarmBase Social, xếp theo nhóm khách; lấy danh sách clip để Trang khác tạo tệp người xem khi chạy quảng cáo', '<div class="muted">Đang tải…</div>');
  const v = document.getElementById('view');
  const get = () => api(`/api/audiences?days=${clipState.days}${clipState.page ? `&page_id=${encodeURIComponent(clipState.page)}` : ''}`);
  let d; let o;
  try { [d, o] = await Promise.all([get(), api('/api/clip-options')]); } catch (e) { if (!e.stale) v.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; return; }
  const mgr = me.role === 'owner' || me.role === 'manager';
  v.innerHTML = `<div class="card filters f3">
      <div><label for="apg">Fanpage</label><select id="apg"><option value="">Mọi Trang cộng đồng</option>${d.pages.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></div>
      <div><label for="adays">Khoảng thời gian</label><select id="adays">${[[30, '30 ngày'], [90, '90 ngày'], [365, '365 ngày']].map(([n, l]) => `<option value="${n}">${l} gần nhất</option>`).join('')}</select></div></div>
    <div id="audst" class="muted small" role="status"></div><div id="audbox"></div>
    ${mgr ? `<details class="card" id="plc" style="margin-top:16px"><summary><b>Mã địa điểm Facebook của từng tỉnh</b> <span class="muted small">Đã có ${Object.keys(o.places).length}/${o.provinces.length}</span></summary>
      <p class="muted small">Mỗi tỉnh chỉ cần nhập một lần. Mở trang địa điểm của tỉnh trên Facebook, sao chép liên kết có dãy số ở cuối rồi dán vào đây.</p>
      <form id="plf" class="row" novalidate><select id="plp" aria-label="Tỉnh, thành">${o.provinces.map((p) => `<option value="${esc(p)}">${esc(p)}${o.places[p] ? ' (đã có mã)' : ''}</option>`).join('')}</select>
      <input id="plv" class="grow" placeholder="Liên kết hoặc dãy số, để trống là bỏ mã" aria-label="Liên kết hoặc mã địa điểm"><button class="btn sm">Lưu</button></form></details>` : ''}`;
  const pg = v.querySelector('#apg'); const dy = v.querySelector('#adays');
  pg.value = clipState.page; dy.value = String(clipState.days);
  pg.onchange = () => { clipState.page = pg.value; viewAudiences(); };
  dy.onchange = () => { clipState.days = Number(dy.value); viewAudiences(); };
  if (mgr) {
    const pv = () => { v.querySelector('#plv').value = o.places[v.querySelector('#plp').value] || ''; };
    v.querySelector('#plp').onchange = pv; pv();
    v.querySelector('#plf').onsubmit = async (e) => {
      e.preventDefault();
      const province = v.querySelector('#plp').value;
      try {
        o.places = (await api('/api/places', { method: 'PUT', body: { province, value: v.querySelector('#plv').value } })).places; pv();
        v.querySelector('#plp').selectedOptions[0].textContent = `${province}${o.places[province] ? ' (đã có mã)' : ''}`;
        v.querySelector('#plc summary .small').textContent = `Đã có ${Object.keys(o.places).length}/${o.provinces.length}`;
        toast(`Đã lưu mã địa điểm ${province}`);
      } catch (err) { toast(err.message); }
    };
  }
  const box = v.querySelector('#audbox');
  const draw = () => {
    if (!d.clips.length) {
      box.innerHTML = `<div class="card" style="margin-top:16px"><p style="margin:0">${!clipState.page && !d.pages.some((p) => p.community) ? 'Chưa có Trang nào bật "Trang cộng đồng". Bật ở <a href="#/quy-dinh">Quy định đăng bài</a>, phần Thiết lập theo từng Fanpage, hoặc chọn một Fanpage ở trên.' : 'Chưa có Reels nào đăng từ FarmBase Social trong khoảng này.'}</p></div>`;
      return;
    }
    const line = (g, name) => `<tr><td>${name}</td><td data-l="Clip">${fmtNum(g.clips)}</td><td data-l="Lượt xem">${numOr(g.views)}</td><td data-l="Xem trung bình">${secs(g.avg_ms)}</td><td data-l="Chia sẻ">${numOr(g.shares)}</td><td data-l="Theo dõi mới">${numOr(g.follows)}</td>`;
    const head = (x) => `<thead><tr><th>${x}</th><th>Clip</th><th>Lượt xem</th><th>Xem trung bình</th><th>Chia sẻ</th><th>Theo dõi mới</th>`;
    box.innerHTML = `<div class="card" style="margin-top:16px"><h2 style="margin-top:0">Theo nhóm khách</h2>
        <table class="cards rep">${head('Nhóm khách')}<th></th></tr></thead><tbody>${d.groups.filter((g) => g.key || g.clips).map((g) => `${line(g, `<b>${esc(g.label)}</b>`)}<td>${g.clips && g.key ? `<button class="btn ghost sm" data-copy="${g.key}">Sao chép mã clip</button>` : ''}</td></tr>`).join('')}</tbody></table>
        <p class="muted small">Dùng mã clip: trong Trình quản lý quảng cáo, tạo Đối tượng tùy chỉnh từ nguồn Video, chọn lọc theo mã video rồi dán vào. Lượt xem là số lần phát, một người có thể xem nhiều lần. Dấu – là Facebook chưa cho số liệu.</p></div>
      ${d.provinces.length ? `<details class="card" style="margin-top:16px"><summary><b>Theo tỉnh được nhắc trong clip</b></summary><table class="cards rep">${head('Tỉnh, thành')}</tr></thead><tbody>${d.provinces.map((g) => `${line(g, esc(g.name))}</tr>`).join('')}</tbody></table><p class="muted small">Đây là nơi clip nói tới, không phải nơi ở của người xem. Clip nhắc nhiều tỉnh được tính cho từng tỉnh.</p></details>` : ''}
      <div class="card" style="margin-top:16px"><h2 style="margin-top:0">Từng clip</h2><div class="audclips">${d.clips.map((c) => `<div class="audclip"><div class="grow"><div class="ellipsis"><a href="#/bao-cao-video?id=${c.id}"><b>${esc(c.message.split('\n')[0] || 'Clip không có chú thích')}</b></a></div>
          <div class="muted small">${esc(c.page_name)} · ${fmtTime(c.at)} · ${numOr(c.views)} lượt xem · ${secs(c.avg_ms)}${c.provinces.length ? ` · ${esc(c.provinces.join(', '))}` : ''}</div>${c.error ? `<div class="small" style="color:var(--danger)">Chưa đọc được số liệu: ${esc(c.error)}</div>` : ''}</div>
        <select data-tag="${c.id}" aria-label="Nhóm khách của clip" ${c.can_tag ? '' : 'disabled'}><option value="">Chưa chọn nhóm</option>${Object.entries(d.audiences).map(([k, l]) => `<option value="${k}" ${c.audience === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`).join('')}</div>${d.truncated ? '<p class="muted small">Chỉ hiện 500 clip mới nhất. Chọn từng Fanpage hoặc khoảng ngắn hơn để xem đủ.</p>' : ''}</div>`;
    box.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = async () => {
      const ids = d.clips.filter((c) => c.audience === b.dataset.copy).map((c) => c.fb_post_id);
      try { await navigator.clipboard.writeText(ids.join(', ')); toast(`Đã sao chép mã của ${ids.length} clip`); } catch { modal(`<h2>Mã clip</h2><textarea rows="6" readonly>${esc(ids.join(', '))}</textarea><div class="actions"><button class="btn" data-close>Đóng</button></div>`, (m, close) => { m.querySelector('[data-close]').onclick = close; m.querySelector('textarea').select(); }); }
    }));
    box.querySelectorAll('[data-tag]').forEach((x) => (x.onchange = async () => {
      try { await api(`/api/content/${x.dataset.tag}/clip`, { method: 'PATCH', body: { audience: x.value } }); d = await get(); draw(); toast('Đã lưu nhóm khách'); } catch (e) { if (!e.stale) toast(e.message); }
    }));
  };
  draw();
  // Số liệu cũ hơn 6 giờ: đọc lại từng lượt 20 clip, tối đa 5 lượt mỗi lần mở trang.
  const seq = navSeq; const st = v.querySelector('#audst');
  try {
    for (let i = 0, left = d.stale; left && i < 5; i++) {
      st.textContent = `Đang đọc số liệu mới từ Facebook, còn ${left} clip…`;
      const r = await api(`/api/audiences/refresh?days=${clipState.days}${clipState.page ? `&page_id=${encodeURIComponent(clipState.page)}` : ''}`, { method: 'POST' });
      if (seq !== navSeq) return;
      left = r.left;
      d = await get(); draw();
    }
    st.textContent = '';
  } catch (e) { if (!e.stale) st.textContent = `Chưa đọc được số liệu mới: ${e.message}`; }
}

// ---------- Báo cáo từng video ----------
const vrState = { page: '', days: 90, sort: 'views', by: 'hour' };
const pct = (n) => (n === null || n === undefined ? '–' : `${(n * 100).toLocaleString('vi-VN', { maximumFractionDigits: 0 })}%`);
const dec1 = (n) => (n === null || n === undefined ? '–' : n.toLocaleString('vi-VN', { maximumFractionDigits: 1 }));
const dayVN = (d) => d.split('-').reverse().slice(0, 2).join('/');
const hoursOf = (ms) => (ms === null || ms === undefined ? '–' : ms < 3600000 ? `${fmtNum(Math.round(ms / 60000))} phút` : `${dec1(ms / 3600000)} giờ`);
const VID_SORT = { views: 'Lượt xem', at: 'Mới đăng', hook: 'Còn xem sau 3 giây', watched: 'Phần clip được xem', finish: 'Xem gần hết', share_1k: 'Chia sẻ trên 1.000 lượt xem', follows: 'Theo dõi mới' };
const VID_BY = { hour: 'Giờ đăng', length: 'Độ dài', audience: 'Nhóm khách', province: 'Tỉnh nhắc trong clip' };
const statBox = (label, val, sub = '') => `<div class="card stat"><div class="muted small">${label}</div><div class="n">${val}</div>${sub ? `<div class="muted small">${sub}</div>` : ''}</div>`;

// Cột lượt xem tăng thêm mỗi ngày: chạm hoặc rê chuột để xem số của từng ngày.
function growthChart(list) {
  if (!list.length) return '<p class="muted small" style="margin:0">Hệ thống lưu số liệu mỗi sáng. Biểu đồ hiện sau khi có số của 2 buổi sáng.</p>';
  const max = Math.max(...list.map((d) => d.views), 1); const top = list.reduce((a, d) => (d.views > a.views ? d : a));
  return `<div class="vread small" aria-live="polite">Cao nhất: <b>${fmtNum(top.views)}</b> lượt xem ngày ${dayVN(top.day)}</div>
    <div class="vbw" style="max-width:${list.length * 50}px"><div class="vbars">${list.map((d) => `<button type="button" data-tip="Ngày ${dayVN(d.day)}: ${fmtNum(d.views)} lượt xem" aria-label="Ngày ${dayVN(d.day)}: ${fmtNum(d.views)} lượt xem"><i style="height:${Math.max(d.views ? 2 : 0, (d.views / max) * 100)}%"></i></button>`).join('')}</div>
    <div class="row between muted small"><span>${dayVN(list[0].day)}</span>${list.length > 1 ? `<span>${dayVN(list[list.length - 1].day)}</span>` : ''}</div></div>`;
}
function wireGrowth(root) {
  root.querySelectorAll('.vbars').forEach((b) => {
    const out = b.parentElement.previousElementSibling; const base = out.innerHTML;
    b.querySelectorAll('button').forEach((x) => { const on = () => { out.textContent = x.dataset.tip; }; x.onpointerenter = on; x.onfocus = on; x.onclick = on; });
    b.onpointerleave = (e) => { if (e.pointerType === 'mouse') out.innerHTML = base; };
  });
}

// Đường giữ chân người xem theo thời gian clip; đường đứt là trung bình các clip khác của Trang.
function retentionChart(c, avg) {
  const W = 640; const H = 220; const s = (c.length_ms || 0) / 1000;
  const top = Math.max(1, ...c.retention.map((p) => p[1]), ...(avg || []).map((p) => p[1]));
  const X = (p) => Math.round(p * W * 10) / 10; const Y = (v) => Math.round((H - (v / top) * H) * 10) / 10;
  const path = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0])} ${Y(p[1])}`).join('');
  return `<div class="vread small" id="rtread" aria-live="polite"></div>
    <div class="vline" id="rtc"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Biểu đồ tỷ lệ người còn xem theo thời gian clip">
      ${[0.25, 0.5, 0.75, 1].map((g) => `<line class="g" x1="0" x2="${W}" y1="${Y(g)}" y2="${Y(g)}"/>`).join('')}
      <path class="a" d="${path(c.retention)}L${X(c.retention[c.retention.length - 1][0])} ${H}L0 ${H}Z"/>${avg ? `<path class="v" d="${path(avg)}"/>` : ''}<path class="l" d="${path(c.retention)}"/></svg>
      ${[0.5, 1].map((g) => `<span class="yl" style="top:${(Y(g) / H) * 100}%">${g * 100}%</span>`).join('')}<i class="cur" hidden></i></div>
    <div class="row between muted small"><span>0 giây</span><span>${s ? `${dec1(s / 2)} giây` : 'Giữa clip'}</span><span>${s ? `${dec1(s)} giây` : 'Cuối clip'}</span></div>
    <div class="vkey small"><span><i></i>Clip này</span>${avg ? '<span><i class="v"></i>Trung bình các clip khác của Trang</span>' : ''}</div>`;
}
function wireRetention(root, c, avg) {
  const box = root.querySelector('#rtc'); if (!box) return;
  const out = root.querySelector('#rtread'); const cur = box.querySelector('.cur'); const s = (c.length_ms || 0) / 1000;
  const val = (pts, p) => { const i = pts.findIndex((x) => x[0] >= p); if (i <= 0) return pts[i < 0 ? pts.length - 1 : 0][1]; const a = pts[i - 1]; const b = pts[i]; return a[1] + ((b[1] - a[1]) * (p - a[0])) / (b[0] - a[0]); };
  const base = 'Chạm vào biểu đồ để xem tỷ lệ ở từng giây.'; out.textContent = base;
  const move = (e) => {
    const r = box.getBoundingClientRect(); const p = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    cur.hidden = false; cur.style.left = `${p * 100}%`;
    out.innerHTML = `${s ? `Giây ${dec1(p * s)}` : `${pct(p)} clip`}: còn <b>${pct(val(c.retention, p))}</b>${avg ? `, trung bình Trang ${pct(val(avg, p))}` : ''}`;
  };
  box.onpointermove = move; box.onpointerdown = move;
  box.onpointerleave = (e) => { if (e.pointerType === 'mouse') { cur.hidden = true; out.textContent = base; } };
}

async function viewVideoReport() {
  layout('bao-cao-video', 'Báo cáo video', 'Clip Reels đăng từ FarmBase Social: người xem ở lại bao lâu, clip nào được chia sẻ, giờ và độ dài nào tốt hơn', '<div class="muted">Đang tải…</div>');
  const v = document.getElementById('view'); const seq = navSeq;
  const qs = () => `days=${vrState.days}&all=1${vrState.page ? `&page_id=${encodeURIComponent(vrState.page)}` : ''}`;
  let d;
  try { d = await api(`/api/clips?${qs()}`); } catch (e) { if (!e.stale) v.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; return; }
  v.innerHTML = `<div class="card filters f3">
      <div><label for="vpg">Fanpage</label><select id="vpg"><option value="">Mọi Fanpage</option>${d.pages.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></div>
      <div><label for="vdays">Clip đăng trong</label><select id="vdays">${[7, 30, 90, 365].map((n) => `<option value="${n}">${n} ngày</option>`).join('')}</select></div></div>
    <div id="vst" class="muted small" role="status"></div><div id="vbox"></div>`;
  const pg = v.querySelector('#vpg'); const dy = v.querySelector('#vdays');
  pg.value = vrState.page; dy.value = String(vrState.days);
  pg.onchange = () => { vrState.page = pg.value; viewVideoReport(); };
  dy.onchange = () => { vrState.days = Number(dy.value); viewVideoReport(); };
  const box = v.querySelector('#vbox');
  const rank = () => [...d.clips].sort((a, b) => (b[vrState.sort] ?? -1) - (a[vrState.sort] ?? -1));
  const drawRank = () => {
    box.querySelector('#vrank').innerHTML = `<table class="cards rep"><thead><tr><th>Clip</th><th>Lượt xem</th><th>Còn xem sau 3 giây</th><th>Phần clip được xem</th><th>Xem gần hết</th><th>Chia sẻ/1.000</th><th>Theo dõi mới</th></tr></thead><tbody>${rank().map((c) => `<tr><td class="vname"><a href="#/bao-cao-video?id=${c.id}"><b>${esc(c.title || 'Clip không có chú thích')}</b></a><div class="muted small">${esc(c.page_name)} · ${fmtTime(c.at)}${c.length_ms ? ` · dài ${dec1(c.length_ms / 1000)} giây` : ''}</div>${c.error ? `<div class="small verr">Chưa đọc được số liệu: ${esc(c.error)}</div>` : ''}</td>
      <td data-l="Lượt xem">${numOr(c.views)}</td><td data-l="Còn xem sau 3 giây">${pct(c.hook)}</td><td data-l="Phần clip được xem">${pct(c.watched)}</td><td data-l="Xem gần hết">${pct(c.finish)}</td><td data-l="Chia sẻ/1.000">${dec1(c.share_1k)}</td><td data-l="Theo dõi mới">${numOr(c.follows)}</td></tr>`).join('')}</tbody></table>`;
  };
  const drawBy = () => {
    const g = d.groups[vrState.by];
    box.querySelector('#vcmp').innerHTML = g.length ? `<table class="cards rep"><thead><tr><th>${VID_BY[vrState.by]}</th><th>Số clip</th><th>Lượt xem mỗi clip</th><th>Còn xem sau 3 giây</th><th>Phần clip được xem</th><th>Chia sẻ/1.000</th></tr></thead><tbody>${g.map((x) => `<tr><td><b>${esc(x.label)}</b>${x.measured < 3 ? ' <span class="badge warn">Ít clip</span>' : ''}</td><td data-l="Số clip">${fmtNum(x.clips)}</td><td data-l="Lượt xem mỗi clip">${numOr(x.views)}</td><td data-l="Còn xem sau 3 giây">${pct(x.hook)}</td><td data-l="Phần clip được xem">${pct(x.watched)}</td><td data-l="Chia sẻ/1.000">${dec1(x.share_1k)}</td></tr>`).join('')}</tbody></table>
      <p class="muted small" style="margin-bottom:0">Nhóm có dưới 3 clip chưa đủ để kết luận. Clip mới đăng còn ít thời gian nên lượt xem thường thấp hơn.</p>` : `<p class="muted small" style="margin:0">Chưa có dữ liệu để so sánh theo ${VID_BY[vrState.by].toLowerCase()}.</p>`;
  };
  const draw = () => {
    if (!d.clips.length) { box.innerHTML = '<div class="card" style="margin-top:16px"><p style="margin:0">Chưa có Reels nào đăng từ FarmBase Social trong khoảng này.</p></div>'; return; }
    const t = d.total;
    box.innerHTML = `<div class="kpis vkpis">${statBox('Lượt xem', numOr(t.views), `${fmtNum(t.clips)} clip`)}${statBox('Tổng thời gian xem', hoursOf(t.watch_ms))}${statBox('Còn xem sau 3 giây', pct(t.hook), 'trung bình mỗi clip')}${statBox('Phần clip được xem', pct(t.watched), `trung bình ${secs(t.avg_ms)}`)}${statBox('Chia sẻ', numOr(t.shares), `${numOr(t.comments)} bình luận, ${numOr(t.likes)} thích`)}${statBox('Theo dõi mới', numOr(t.follows))}</div>
      <div class="card"><h2>Lượt xem tăng thêm mỗi ngày</h2>${growthChart(d.growth)}</div>
      <div class="card" style="margin-top:16px"><div class="row between vhead"><h2>Xếp hạng clip</h2><div class="row"><select id="vsort" class="sm" aria-label="Xếp theo">${Object.entries(VID_SORT).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select><button class="btn ghost sm" id="vcsv">Tải bảng Excel</button></div></div><div id="vrank"></div></div>
      <div class="card" style="margin-top:16px"><div class="row between vhead"><h2>So sánh</h2><select id="vby" class="sm" aria-label="So sánh theo">${Object.entries(VID_BY).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div><div id="vcmp"></div></div>
      <p class="muted small">Lượt xem là số lần phát, không tính xem lại. "Phần clip được xem" là thời gian xem trung bình chia cho độ dài clip. Dấu – là Facebook chưa cho số liệu.</p>`;
    const so = box.querySelector('#vsort'); so.value = vrState.sort; so.onchange = () => { vrState.sort = so.value; drawRank(); };
    const by = box.querySelector('#vby'); by.value = vrState.by; by.onchange = () => { vrState.by = by.value; drawBy(); };
    box.querySelector('#vcsv').onclick = () => {
      // Ô bắt đầu bằng = + - @ bị Excel hiểu là công thức: thêm dấu nháy đơn.
      const cell = (x) => { let s = x === null || x === undefined ? '' : String(x); if (typeof x === 'string' && /^[=+\-@\t]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
      const p2 = (x) => (x === null || x === undefined ? '' : Math.round(x * 100));
      const lines = [['Clip', 'Fanpage', 'Giờ đăng', 'Độ dài (giây)', 'Lượt xem', 'Xem lại', 'Xem trung bình (giây)', 'Phần clip được xem (%)', 'Còn xem sau 3 giây (%)', 'Xem gần hết (%)', 'Thích', 'Bình luận', 'Chia sẻ', 'Theo dõi mới', 'Nhóm khách', 'Tỉnh', 'Liên kết'], ...rank().map((c) => [c.title, c.page_name, fmtTime(c.at), c.length_ms ? Math.round(c.length_ms / 1000) : '', c.views, c.replays, c.avg_ms === null ? '' : Math.round(c.avg_ms / 1000), p2(c.watched), p2(c.hook), p2(c.finish), c.likes, c.comments, c.shares, c.follows, c.audience_label || '', c.provinces.join(', '), `https://www.facebook.com/reel/${c.fb_post_id}`])].map((r) => r.map(cell).join(','));
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })); a.download = `bao-cao-video-${vrState.days}-ngay.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    };
    drawRank(); drawBy(); wireGrowth(box);
  };
  draw();
  const st = v.querySelector('#vst');
  try {
    for (let i = 0, left = d.stale; left && i < 5; i++) {
      st.textContent = `Đang đọc số liệu mới từ Facebook, còn ${left} clip…`;
      const r = await api(`/api/audiences/refresh?${qs()}`, { method: 'POST' });
      if (seq !== navSeq) return;
      left = r.left; d = await api(`/api/clips?${qs()}`); draw();
      if (!r.done) break;
    }
    st.textContent = '';
  } catch (e) { if (!e.stale) st.textContent = `Chưa đọc được số liệu mới: ${e.message}`; }
}

async function viewVideoDetail(id) {
  layout('bao-cao-video', 'Chi tiết video', '', '<div class="muted">Đang tải…</div>', '<a class="btn ghost" href="#/bao-cao-video">Tất cả video</a>');
  const v = document.getElementById('view'); const seq = navSeq; const url = `/api/clips/${encodeURIComponent(id)}`;
  let d;
  try { d = await api(url); } catch (e) { if (!e.stale) v.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; return; }
  const draw = (note = '') => {
    const c = d.clip; const a = d.page_avg;
    // So với trung bình các clip khác của Trang; chênh dưới 10% coi như ngang nhau.
    const cmp = (x, y, f) => { if (!a || x === null || x === undefined || !y) return ''; const r = x / y; return `${r >= 1.1 ? '▲ cao hơn' : r <= 0.9 ? '▼ thấp hơn' : 'ngang'} trung bình (${f(y)})`; };
    const tips = [];
    if (a && c.hook !== null && a.hook && c.hook < a.hook * 0.9) tips.push('Mở đầu giữ người xem kém hơn các clip khác. Clip sau nên vào thẳng câu hỏi hoặc hình ảnh chính trong 3 giây đầu.');
    if (a && c.hook !== null && a.hook && c.hook >= a.hook * 1.1) tips.push('Mở đầu giữ người xem tốt hơn các clip khác, nên dùng lại cách mở này.');
    if (c.drop) tips.push(`Sau phần mở đầu, người xem rời đi nhiều nhất ở giây ${dec1(c.drop.from)} đến ${dec1(c.drop.to)} (mất ${pct(c.drop.lost)} số lượt xem). Nên xem lại đoạn này.`);
    if (a && c.share_1k !== null && a.share_1k && c.share_1k >= a.share_1k * 1.3) tips.push('Clip được chia sẻ nhiều hơn hẳn. Chủ đề này đáng làm thêm tập.');
    v.innerHTML = `<div class="card"><h2 style="margin-bottom:4px">${esc(c.title || 'Clip không có chú thích')}</h2><div class="muted small">${esc(c.page_name)} · đăng ${fmtTime(c.at)}${c.length_ms ? ` · dài ${dec1(c.length_ms / 1000)} giây` : ''}${c.audience_label ? ` · ${esc(c.audience_label)}` : ''}${c.provinces.length ? ` · ${esc(c.provinces.join(', '))}` : ''}</div>
        <div class="row" style="margin-top:10px"><a class="btn ghost sm" href="${esc(c.link)}" target="_blank" rel="noopener">Xem trên Facebook</a><button class="btn ghost sm" id="vre">Đọc lại số liệu</button><span class="muted small" id="vnote" role="status">${esc(note || (c.fetched_at ? `Số liệu lúc ${fmtTime(c.fetched_at)}` : 'Chưa có số liệu'))}</span></div>${c.error ? `<div class="alert err small" style="margin:10px 0 0">Lần đọc gần nhất bị lỗi: ${esc(c.error)}</div>` : ''}</div>
      <div class="kpis vkpis">${statBox('Lượt xem', numOr(c.views), Date.now() / 1000 - c.at < 3 * 86400 ? 'clip mới đăng, chưa so sánh' : cmp(c.views, a?.views, fmtNum))}${c.reach !== null ? statBox('Số người xem', numOr(c.reach)) : ''}${statBox('Còn xem sau 3 giây', pct(c.hook), cmp(c.hook, a?.hook, pct))}${statBox('Xem trung bình', secs(c.avg_ms), c.watched === null ? '' : `${pct(c.watched)} độ dài clip`)}${statBox('Xem gần hết clip', pct(c.finish), cmp(c.finish, a?.finish, pct))}${statBox('Chia sẻ', numOr(c.shares), c.share_1k === null ? '' : `${dec1(c.share_1k)} trên 1.000 lượt xem`)}${statBox('Bình luận', numOr(c.comments))}${statBox('Thích', numOr(c.likes))}${statBox('Theo dõi mới', numOr(c.follows))}${statBox('Lượt xem lại', numOr(c.replays), c.watch_ms === null ? '' : `tổng ${hoursOf(c.watch_ms)} xem`)}</div>
      ${tips.length ? `<div class="card"><h2>Nhận xét</h2><ul class="vtips">${tips.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      <div class="card" style="margin-top:16px"><h2>Người xem ở lại đến đâu</h2>${c.retention ? `${retentionChart(c, d.page_curve)}<details class="small" style="margin-top:8px"><summary>Xem dạng bảng</summary><table class="vtable"><thead><tr><th>Thời điểm</th><th>Còn xem</th></tr></thead><tbody>${c.retention.map((p) => `<tr><td>${c.length_ms ? `${dec1((p[0] * c.length_ms) / 1000)} giây` : pct(p[0])}</td><td>${pct(p[1])}</td></tr>`).join('')}</tbody></table></details>` : '<p class="muted small" style="margin:0">Facebook chưa cho biểu đồ này, thường vì clip còn ít lượt xem.</p>'}</div>
      <div class="card" style="margin-top:16px"><h2>Lượt xem tăng thêm mỗi ngày</h2>${growthChart(d.growth)}</div>
      ${a ? '' : '<p class="muted small">Trang cần thêm ít nhất 3 clip khác có số liệu trong 90 ngày để so sánh với trung bình.</p>'}`;
    wireGrowth(v); if (c.retention) wireRetention(v, c, d.page_curve);
    v.querySelector('#vre').onclick = refresh;
  };
  const refresh = async () => {
    v.querySelector('#vre').disabled = true; v.querySelector('#vnote').textContent = 'Đang đọc số liệu mới từ Facebook…';
    try { const r = await api(`${url}/refresh`, { method: 'POST' }); if (seq !== navSeq) return; d = await api(url); draw(r.skipped ? 'Vừa đọc cách đây chưa tới 2 phút' : ''); } catch (e) { if (!e.stale && seq === navSeq) draw(`Chưa đọc được số liệu mới: ${e.message}`); }
  };
  draw();
  if (d.stale) await refresh();
}

// ---------- Hộp thư ----------
const CHANNEL = { message: '', comment: 'Bình luận', public_reply: 'Trả lời bình luận', private_reply: 'Nhắn riêng' };
const inboxState = { kind: '', page: '', unread: false };

function openAutoReply(pageId, pageName) {
  modal(`<h2>Tự trả lời khi khách bình luận</h2><p class="muted small" style="margin-top:0">${esc(pageName)}</p><div id="arbox" class="muted">Đang tải…</div>`, async (m, close) => {
    let d;
    try { d = await api(`/api/pages/${encodeURIComponent(pageId)}/autoreply`); } catch (e) { m.querySelector('#arbox').textContent = e.message; return; }
    const a = d.autoreply;
    m.querySelector('#arbox').outerHTML = `
      <p class="muted small">Khi khách bình luận lần đầu trên một bài, hệ thống tự gửi. Mỗi khách chỉ nhận 1 lần cho mỗi bài. Viết <code>{ten}</code> để chèn tên khách.</p>
      <label class="check"><input type="checkbox" id="aron" ${a.enabled ? 'checked' : ''}> Nhắn tin riêng (Messenger) cho khách</label>
      <textarea id="armsg" rows="4" maxlength="2000" placeholder="Ví dụ: Chào {ten}, cảm ơn Quý khách đã quan tâm. FarmBase xin gửi thông tin chi tiết…">${esc(a.message)}</textarea>
      <label class="check"><input type="checkbox" id="arpub" ${a.public_enabled ? 'checked' : ''}> Trả lời công khai dưới bình luận</label>
      <textarea id="artxt" rows="2" maxlength="1000" placeholder="Ví dụ: FarmBase đã nhắn tin cho {ten}, Quý khách kiểm tra hộp thư nhé.">${esc(a.public_text)}</textarea>
      <p class="muted small">Tin nhắn gửi thật tới khách trên Facebook. Facebook chỉ cho nhắn riêng 1 lần cho mỗi bình luận, trong vòng 7 ngày.</p>
      <div class="actions"><button class="btn ghost" data-x>Đóng</button>${d.can_edit ? '<button class="btn" data-save>Lưu</button>' : ''}</div>`;
    m.querySelector('[data-x]').onclick = close;
    const save = m.querySelector('[data-save]');
    if (save) save.onclick = async () => {
      save.disabled = true;
      try {
        await api(`/api/pages/${encodeURIComponent(pageId)}/autoreply`, { method: 'PUT', body: {
          enabled: m.querySelector('#aron').checked, message: m.querySelector('#armsg').value,
          public_enabled: m.querySelector('#arpub').checked, public_text: m.querySelector('#artxt').value } });
        toast('Đã lưu cài đặt tự trả lời'); close();
      } catch (e) { toast(e.message); save.disabled = false; }
    };
  });
}

const custAvatar = (c, big = false) => c.customer_pic
  ? `<img class="avatar ${big ? 'big' : 'ini'}" src="${esc(c.customer_pic)}" alt="" referrerpolicy="no-referrer">`
  : `<div class="avatar ini ${big ? 'big' : ''}">${esc((c.customer_name || '?').trim().charAt(0).toUpperCase())}</div>`;

async function viewInbox(q) {
  const cid = Number(q.get('c')) || 0;
  layout('hop-thu', 'Hộp thư', 'Tin nhắn Messenger và bình luận của các Fanpage Quý khách quản lý', '<div class="muted">Đang tải…</div>');
  const params = new URLSearchParams();
  if (inboxState.kind) params.set('kind', inboxState.kind);
  if (inboxState.page) params.set('page_id', inboxState.page);
  if (inboxState.unread) params.set('unread', '1');
  const [d, { pages }] = await Promise.all([api(`/api/inbox?${params}`), api('/api/pages')]);
  refreshUnread(d.unread_total);
  const chips = [['', 'Tất cả'], ['message', 'Tin nhắn'], ['comment', 'Bình luận']]
    .map(([k, l]) => `<button class="chip ${inboxState.kind === k ? 'on' : ''}" data-kind="${k}">${l}</button>`).join('')
    + `<button class="chip ${inboxState.unread ? 'on' : ''}" data-unr>Chưa đọc <span>${d.unread_total}</span></button>`
    + (pages.length > 1 ? `<select id="ipage" class="sm"><option value="">Mọi Fanpage</option>${pages.map((p) => `<option value="${esc(p.id)}" ${inboxState.page === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : '');
  const list = d.conversations.map((c) => `<a class="conv ${c.id === cid ? 'on' : ''} ${c.unread ? 'new' : ''}" href="#/hop-thu?c=${c.id}">
      ${custAvatar(c)}
      <div class="grow"><div class="row between"><b class="ellipsis">${esc(c.customer_name || 'Khách Facebook')}</b><span class="muted small">${fmtTime(c.last_at)}</span></div>
        <div class="ellipsis small">${c.kind === 'comment' ? '<span class="badge warn">Bình luận</span> ' : ''}${esc(c.last_text || '')}</div>
        <div class="muted small ellipsis">${esc(c.page_name)}</div></div>
      ${c.unread ? `<span class="dot" aria-label="${c.unread} chưa đọc">${c.unread}</span>` : ''}</a>`).join('');
  const empty = `<p class="muted">Chưa có tin nhắn hay bình luận nào. Tin mới sẽ hiện ở đây sau khi webhook được cài đặt (xem mục Fanpage).</p>`;
  document.getElementById('view').innerHTML = `<div class="chips">${chips}</div>
    <div class="inbox ${cid ? 'has-conv' : ''}"><div class="card convs">${list || empty}</div><div class="card thread" id="thread">${cid ? '<div class="muted">Đang tải…</div>' : '<p class="muted">Chọn một cuộc trò chuyện để xem và trả lời.</p>'}</div></div>`;
  document.querySelectorAll('[data-kind]').forEach((b) => (b.onclick = () => { inboxState.kind = b.dataset.kind; viewInbox(q); }));
  document.querySelector('[data-unr]').onclick = () => { inboxState.unread = !inboxState.unread; viewInbox(q); };
  const sel = document.getElementById('ipage');
  if (sel) sel.onchange = () => { inboxState.page = sel.value; viewInbox(q); };
  if (cid) await loadThread(cid);
}

async function loadThread(cid, data) {
  const box = document.getElementById('thread');
  let d = data;
  try { d = d || await api(`/api/inbox/${cid}`); } catch (e) { box.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; return; }
  const c = d.conversation;
  if (!data) { const a = document.querySelector(`.conv[href="#/hop-thu?c=${cid}"]`); a?.classList.remove('new'); a?.querySelector('.dot')?.remove(); refreshUnread(); }
  const msgs = d.messages.map((m) => `<div class="msg ${m.direction}">
      ${CHANNEL[m.channel] ? `<div class="muted small">${CHANNEL[m.channel]}${m.auto ? ' · tự động' : ''}</div>` : (m.auto ? '<div class="muted small">tự động</div>' : '')}
      <div class="bubble">${esc(m.text || '')}</div>
      <div class="muted small">${fmtTime(m.created_at)}${m.sent_by_name ? ` · ${esc(m.sent_by_name)}` : ''}
        ${m.channel === 'comment' ? ` · <button class="link" data-reply="${esc(m.comment_id)}">Trả lời</button>${m.can_private ? ` · <button class="link" data-priv="${esc(m.comment_id)}">Nhắn riêng</button>` : ''}` : ''}</div></div>`).join('');
  const isMsg = c.kind === 'message';
  const note = isMsg && !c.can_message ? '<div class="alert warn">Đã quá 24 giờ kể từ tin nhắn cuối của khách. Facebook chỉ cho Trang trả lời trong 24 giờ; chờ khách nhắn lại.</div>' : '';
  const L = c.links || {};
  const linkBtns = [
    L.inbox ? `<a class="btn ghost sm" href="${esc(L.inbox)}" target="_blank" rel="noopener">Mở trong Meta Business Suite</a>` : '',
    L.comment ? `<a class="btn ghost sm" href="${esc(L.comment)}" target="_blank" rel="noopener">Xem bình luận</a>` : '',
  ].join('');
  box.innerHTML = `<div class="thead"><a class="btn ghost sm only-mobile" href="#/hop-thu">← Danh sách</a>
      <div class="cust">${custAvatar(c, true)}<div class="grow"><b>${esc(c.customer_name || 'Khách Facebook')}</b>
        <div class="muted small">${esc(c.page_name)} · ${isMsg ? 'Tin nhắn Messenger' : 'Bình luận trên bài viết'}</div>
        <div class="muted small">Liên hệ lần đầu: ${fmtTime(c.created_at)} · ${c.counts ? `${c.counts.in} tin của khách, ${c.counts.out} tin đã trả lời` : ''}</div></div></div>
      ${linkBtns ? `<div class="row">${linkBtns}</div>` : ''}
      ${c.profile_error ? `<div class="muted small">Chưa lấy được tên khách: ${esc(c.profile_error)}</div>` : ''}
      <div class="muted small">Facebook không cho phần mềm ngoài mở trực tiếp trang cá nhân của khách. ${isMsg ? 'Bấm "Mở trong Meta Business Suite"' : 'Bấm "Xem bình luận"'}, rồi bấm tên khách ở đó để xem trang cá nhân.</div></div>
    <div class="msgs" id="msgs">${msgs || '<p class="muted">Chưa có nội dung.</p>'}</div>${note}
    <form id="rf" class="reply">${isMsg ? '' : `<div class="row small" id="rmode"><label class="check"><input type="radio" name="mode" value="public" checked> Trả lời công khai</label><label class="check"><input type="radio" name="mode" value="private"> Nhắn riêng (Messenger)</label><span class="muted" id="rto"></span></div>`}
      <textarea id="rt" rows="2" maxlength="2000" placeholder="Nhập nội dung trả lời…" ${isMsg && !c.can_message ? 'disabled' : ''}></textarea>
      <div class="row between"><span class="muted small">Gửi thật tới khách trên Facebook</span><button class="btn" id="rs" ${isMsg && !c.can_message ? 'disabled' : ''}>Gửi</button></div></form>`;
  const ml = document.getElementById('msgs'); ml.scrollTop = ml.scrollHeight;
  let commentId = '';
  const setTarget = (id, mode) => {
    commentId = id;
    const r = box.querySelector(`input[name=mode][value=${mode}]`); if (r) r.checked = true;
    const m = d.messages.find((x) => x.comment_id === id && x.channel === 'comment');
    document.getElementById('rto').textContent = m ? `→ "${(m.text || '').slice(0, 40)}"` : '';
    document.getElementById('rt').focus();
  };
  box.querySelectorAll('[data-reply]').forEach((b) => (b.onclick = () => setTarget(b.dataset.reply, 'public')));
  box.querySelectorAll('[data-priv]').forEach((b) => (b.onclick = () => setTarget(b.dataset.priv, 'private')));
  document.getElementById('rf').onsubmit = async (e) => {
    e.preventDefault();
    const text = document.getElementById('rt').value.trim();
    if (!text) return;
    const btn = document.getElementById('rs'); btn.disabled = true;
    const mode = isMsg ? 'message' : box.querySelector('input[name=mode]:checked').value;
    try {
      const nd = await api(`/api/inbox/${cid}/reply`, { method: 'POST', body: { text, mode, comment_id: commentId || undefined } });
      toast('Đã gửi'); loadThread(cid, nd);
    } catch (err) { toast(err.message); btn.disabled = false; }
  };
}

// ---------- Lịch đăng ----------
const CSTATUS = {
  draft: ['Nháp', 'off'], pending: ['Chờ duyệt', 'warn'], rejected: ['Bị từ chối', 'err'],
  scheduled: ['Đã hẹn giờ', ''], published: ['Đã đăng', 'ok'], failed: ['Đăng lỗi', 'err'],
};
const calState = { status: '', page: '', view: 'list', month: '', focus: null };
// Bộ lọc, sắp xếp trang Lịch đăng (nhớ trên máy). q: tìm chữ; src: ai|manual; when: today|next7|upcoming|past|month; media: has|none; by: người soạn; sort.
const calFilter = (() => { try { return { q: '', src: '', when: '', media: '', by: '', sort: 'date_desc', ...JSON.parse(localStorage.getItem('fbsCalFilter') || '{}'), q: '' }; } catch { return { q: '', src: '', when: '', media: '', by: '', sort: 'date_desc' }; } })();
function saveCalFilter() { try { const { q, ...rest } = calFilter; localStorage.setItem('fbsCalFilter', JSON.stringify(rest)); } catch {} }
const calTime = (c) => (c.status === 'published' ? c.published_at : (c.scheduled_at || c.created_at)) || 0;
function applyCalFilter(items) {
  const f = calFilter;
  const nowS = Date.now() / 1000;
  const dayStart = Math.floor((nowS + 7 * 3600) / 86400) * 86400 - 7 * 3600;
  const d = new Date((nowS + 7 * 3600) * 1000);
  const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000 - 7 * 3600;
  const monthEnd = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000 - 7 * 3600;
  const q = f.q.trim().toLowerCase().normalize('NFC');
  let out = items.filter((c) => {
    const t = calTime(c);
    if (f.src === 'ai' && !(c.ai && !c.ai.manual)) return false;
    if (f.src === 'manual' && c.ai && !c.ai.manual) return false;
    if (f.media === 'has' && !(c.media?.length || c.image_url)) return false;
    if (f.media === 'none' && (c.media?.length || c.image_url)) return false;
    if (f.by && String(c.created_by_name || '') !== f.by) return false;
    if (f.when === 'today' && !(t >= dayStart && t < dayStart + 86400)) return false;
    if (f.when === 'next7' && !(t >= dayStart && t < dayStart + 7 * 86400)) return false;
    if (f.when === 'upcoming' && !(t >= nowS)) return false;
    if (f.when === 'past' && !(t < nowS)) return false;
    if (f.when === 'month' && !(t >= monthStart && t < monthEnd)) return false;
    if (q && !`${c.message || ''} ${c.page_name || ''} ${c.created_by_name || ''} ${c.ai?.topic_title || ''}`.toLowerCase().normalize('NFC').includes(q)) return false;
    return true;
  });
  const cmp = {
    date_desc: (x, y) => calTime(y) - calTime(x),
    date_asc: (x, y) => calTime(x) - calTime(y),
    created_desc: (x, y) => (y.created_at || 0) - (x.created_at || 0),
    updated_desc: (x, y) => (y.updated_at || 0) - (x.updated_at || 0),
  }[f.sort] || ((x, y) => calTime(y) - calTime(x));
  out = out.slice().sort(cmp);
  return out;
}
function calFilterHtml() {
  const o = (v, l, cur) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`;
  const f = calFilter;
  const n = ['src', 'when', 'media', 'by'].filter((k) => f[k]).length;
  return `<details class="calmore" ${window.innerWidth >= 900 || n ? 'open' : ''}><summary>Bộ lọc và sắp xếp${n ? ` (${n} đang lọc)` : ''}</summary><div class="calfil">
    <div class="grow2"><label for="cfq">Tìm trong bài</label><input id="cfq" type="search" placeholder="Từ khóa, chủ đề, người soạn" value="${esc(f.q)}"></div>
    <div><label for="cfsrc">Nguồn bài</label><select id="cfsrc">${o('', 'Tất cả', f.src)}${o('ai', 'Trợ lý AI', f.src)}${o('manual', 'Soạn tay', f.src)}</select></div>
    <div><label for="cfwhen">Thời gian</label><select id="cfwhen">${o('', 'Mọi lúc', f.when)}${o('today', 'Hôm nay', f.when)}${o('next7', '7 ngày tới', f.when)}${o('upcoming', 'Sắp tới', f.when)}${o('past', 'Đã qua', f.when)}${o('month', 'Tháng này', f.when)}</select></div>
    <div><label for="cfmedia">Hình ảnh</label><select id="cfmedia">${o('', 'Tất cả', f.media)}${o('has', 'Đã có hình', f.media)}${o('none', 'Chưa có hình', f.media)}</select></div>
    <div><label for="cfby">Người soạn</label><select id="cfby"><option value="">Tất cả</option></select></div>
    <div><label for="cfsort">Sắp xếp</label><select id="cfsort">${o('date_desc', 'Ngày đăng: mới đến cũ', f.sort)}${o('date_asc', 'Ngày đăng: cũ đến mới', f.sort)}${o('created_desc', 'Mới soạn trước', f.sort)}${o('updated_desc', 'Mới sửa trước', f.sort)}</select></div>
    <div class="cfreset"><button class="btn ghost sm" id="cfreset" type="button">Bỏ lọc</button></div>
  </div></details>`;
}
function bindCalFilter() {
  const redraw = () => { saveCalFilter(); drawCalendar(); };
  const q = document.getElementById('cfq');
  if (!q) return;
  let tm;
  q.oninput = () => { clearTimeout(tm); tm = setTimeout(() => { calFilter.q = q.value; drawCalendar(); }, 200); };
  for (const [id, k] of [['cfsrc', 'src'], ['cfwhen', 'when'], ['cfmedia', 'media'], ['cfby', 'by'], ['cfsort', 'sort']]) {
    const el = document.getElementById(id);
    el.onchange = () => { calFilter[k] = el.value; redraw(); };
  }
  document.getElementById('cfreset').onclick = () => {
    Object.assign(calFilter, { q: '', src: '', when: '', media: '', by: '', sort: 'date_desc' });
    calState.status = '';
    for (const [id, v] of [['cfq', ''], ['cfsrc', ''], ['cfwhen', ''], ['cfmedia', ''], ['cfsort', 'date_desc']]) document.getElementById(id).value = v;
    redraw();
  };
}
const slotLabel = (t) => { const d = new Date(t * 1000); return `${['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][d.getDay()]} ${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const toLocalInput = (t) => { if (!t) return ''; const d = new Date(t * 1000); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const dayKey = (t) => new Date(t * 1000).toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });

async function uploadFile(file, opt = {}) {
  const qs = new URLSearchParams({ name: file.name });
  for (const k of ['page_id', 'topic_id', 'source', 'note']) if (opt[k]) qs.set(k, opt[k]);
  const res = await fetch(`/api/media?${qs}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Tải lên lỗi, vui lòng thử lại');
  return data;
}

// ---------- Footer riêng từng Fanpage (lời kêu gọi, hotline, website, hashtag) ----------
let stylesCache = null;
async function loadStyles(force) {
  if (!stylesCache || force) stylesCache = await api('/api/styles').catch(() => ({ global: {}, pages: [] }));
  return stylesCache;
}
function pageFooter(st, pageId) {
  const ps = (st?.pages || []).find((p) => p.id === pageId)?.style || {};
  if (ps.community) return ps.hashtags || ''; // Trang cộng đồng: không gắn liên hệ, kể cả liên hệ chung
  const has = ps.cta || ps.hotline || ps.website || ps.hashtags;
  const contact = has ? [ps.cta, ps.hotline, ps.website ? `Website: ${ps.website}` : ''].filter(Boolean).join('\n') : (st?.global?.contact || '');
  const tags = has ? ps.hashtags : (st?.global?.hashtags || '');
  return [contact, tags].filter(Boolean).join('\n\n');
}
const isCommunity = (st, pageId) => !!(st?.pages || []).find((p) => p.id === pageId)?.style?.community;
const composeFor = (st, pageId, main) => [String(main || '').trim(), pageFooter(st, pageId)].filter(Boolean).join('\n\n');

function contentForm(pages, item, perms, pre) {
  const editing = !!item;
  const v = item || pre || {};
  const pagePick = editing
    ? `<div class="muted">${esc(item.page_name)}</div>`
    : `<div class="pick">${pages.map((p) => `<label class="check"><input type="checkbox" name="pg" value="${esc(p.id)}" ${pages.length === 1 ? 'checked' : ''}> ${esc(p.name)}</label>`).join('')}</div>`;
  const btns = editing && item.status === 'scheduled'
    ? '<button type="button" class="btn" data-act="reschedule">Lưu và cập nhật lịch</button>'
    : perms.can_approve
    ? `<button type="button" class="btn ghost" data-act="draft">Lưu nháp</button><button type="button" class="btn" data-act="publish">Duyệt và đăng</button>`
    : `<button type="button" class="btn ghost" data-act="draft">Lưu nháp</button><button type="button" class="btn" data-act="submit">Gửi duyệt</button>`;
  return `<h2>${editing ? 'Sửa bài' : 'Soạn bài mới'}</h2>
    <form id="cf" novalidate>
      <label>Fanpage</label>${pagePick}
      <details class="ai" id="aibox" ${pre?.brief ? 'open' : ''}><summary>✨ Viết bằng AI theo quy định đăng bài</summary>
        <label for="brief">Ý chính cần viết</label>
        <textarea id="brief" rows="3" maxlength="2000" placeholder="Ví dụ: Mời bà con dự hội thảo kỹ thuật chăm sóc sầu riêng sau thu hoạch, sáng 25/11 tại HTX...">${esc(pre?.brief || '')}</textarea>
        <div class="row ai-row"><select id="alen" aria-label="Độ dài"><option value="ngan">Ngắn</option><option value="vua" selected>Vừa</option><option value="dai">Dài</option></select>
          <button type="button" class="btn sm" id="aigo">Viết bài</button><button type="button" class="btn ghost sm" id="airew">Viết lại nội dung bên dưới</button>
          <a class="small" href="#/quy-dinh" target="_blank" rel="noopener">Xem quy định</a></div>
        <div id="aimsg"></div>
      </details>
      <label for="msg">${editing ? 'Nội dung' : 'Nội dung chung'}</label><textarea id="msg" rows="7" maxlength="5000" placeholder="Viết nội dung bài đăng…">${esc(v.message || '')}</textarea>
      <div class="muted small" id="cnt"></div>
      ${editing ? '' : '<div id="pv"></div>'}
      <div id="cwarn"></div>
      <label for="lnk">Liên kết (không bắt buộc)</label><input id="lnk" type="url" placeholder="https://farmbase.vn/…" value="${esc(v.link || '')}">
      <label>Ảnh hoặc video</label>
      ${perms.media_enabled
        ? `<div class="media-pick"><div class="media-list" id="mlist"></div>
            <label class="check small" id="reelw" hidden><input type="checkbox" id="asreel"> Đăng dạng Reels (video dọc 9:16, dài 3 đến 90 giây)</label>
            <div class="row"><label class="btn ghost sm upl">Tải ảnh, video lên<input id="mfile" type="file" accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime" multiple hidden></label><button type="button" class="btn ghost sm" id="mlib">Chọn từ kho</button></div>
            <div class="muted small">Tối đa 10 ảnh (mỗi ảnh 10 MB) hoặc 1 video MP4 (95 MB). Có ảnh hoặc video thì nội dung làm chú thích.</div><div id="mmsg"></div></div>`
        : '<div class="muted small">Chưa bật kho lưu ảnh, video. Tạm thời dán đường dẫn ảnh công khai bên dưới.</div>'}
      <fieldset class="clipset" id="clipw" hidden></fieldset>
      <details class="ai" id="mpbox" ${v.ai?.media_prompt ? 'open' : ''}><summary>✨ Tạo prompt hình ảnh, video từ nội dung bài</summary>
        <div class="muted small">AI đọc nội dung bài, chọn mẫu phù hợp trong <a href="/prompt/" target="_blank" rel="noopener">Thư viện prompt</a>, rồi viết prompt hoàn chỉnh để Quý khách dán vào Claude tạo hình. Video có kèm storyline và storyboard.</div>
        <input id="mpnote" maxlength="500" placeholder="Yêu cầu thêm (không bắt buộc), ví dụ: khổ 1:1, dùng ảnh chụp thật tại vườn" aria-label="Yêu cầu thêm cho prompt">
        <div class="row ai-row"><button type="button" class="btn sm" data-mp="image">Tạo prompt hình ảnh</button><button type="button" class="btn sm" data-mp="video">Tạo prompt video</button></div>
        <div id="mpout"></div>
      </details>
      <label for="img">Hoặc địa chỉ ảnh có sẵn (không bắt buộc)</label><input id="img" type="url" placeholder="https://… .jpg" value="${esc(v.image_url || '')}">
      <label for="when">Thời gian đăng</label><input id="when" type="datetime-local" value="${toLocalInput(item?.scheduled_at)}">
      <div id="slots" class="slots"></div>
      <div class="muted small">${editing && item.status === 'scheduled' ? 'Bài đang hẹn giờ trên Facebook: khi lưu, lịch cũ được thay bằng nội dung và giờ mới. Giờ đăng cách hiện tại ít nhất 10 phút.' : 'Để trống: đăng ngay khi duyệt. Hẹn giờ: cách hiện tại ít nhất 10 phút, tối đa 30 ngày; Facebook tự đăng đúng giờ.'}</div>
      <div id="fmsg"></div>
      <div class="actions"><button type="button" class="btn ghost" data-close>Hủy</button>${editing && !perms.can_approve ? '' : ''}${btns}</div>
    </form>`;
}

function openContentForm(pages, item, perms, pre) {
  modal(contentForm(pages, item, perms, pre), (m, close) => {
    const f = m.querySelector('#cf');
    const cnt = m.querySelector('#cnt');
    const upd = () => (cnt.textContent = `${f.msg.value.length}/5000 ký tự`);
    // Bài mới: mỗi Trang một bản = nội dung chung + footer riêng của Trang; sửa riêng từng bản được.
    const variants = {};
    let st = null;
    const pv = m.querySelector('#pv');
    const drawVariants = () => {
      if (!pv || !st) return;
      const ids = pickedPages();
      for (const id of ids) if (!variants[id]) variants[id] = { text: composeFor(st, id, f.msg.value), edited: false };
      for (const id of ids) if (!variants[id].edited) variants[id].text = composeFor(st, id, f.msg.value);
      checkWarn();
      if (!ids.length) { pv.innerHTML = ''; return; }
      pv.innerHTML = `<div class="pvhead"><b>Bài sẽ đăng trên từng Trang</b><span class="muted small">Tự gắn lời kêu gọi, hotline, website, hashtag của từng Trang. <a href="#/quy-dinh" target="_blank" rel="noopener">Thiết lập</a></span></div>
        ${ids.map((id) => { const p = pages.find((x) => x.id === id); const note = (st.pages.find((x) => x.id === id)?.style || {}).note; return `<div class="pvar" data-pid="${esc(id)}">
          <div class="row between"><b class="small">${esc(p?.name || id)}</b><span class="tag ${variants[id].edited ? '' : 'muted'}">${variants[id].edited ? 'Đã sửa riêng' : 'Theo nội dung chung'}</span></div>
          <textarea rows="${ids.length > 1 ? 6 : 5}" maxlength="5000" data-var="${esc(id)}">${esc(variants[id].text)}</textarea>
          <div class="row sact"><button type="button" class="btn ghost sm" data-adapt="${esc(id)}">✨ AI chỉnh cho Trang này</button>${variants[id].edited ? `<button type="button" class="btn ghost sm" data-resync="${esc(id)}">Lấy lại theo nội dung chung</button>` : ''}${note ? `<span class="muted small" title="${esc(note)}">Có lưu ý riêng</span>` : ''}</div></div>`; }).join('')}`;
      pv.querySelectorAll('[data-var]').forEach((t) => (t.oninput = () => {
        const v = variants[t.dataset.var]; const was = v.edited; v.text = t.value; v.edited = true; checkWarn();
        if (!was) { const tag = t.closest('.pvar').querySelector('.tag'); tag.textContent = 'Đã sửa riêng'; tag.classList.remove('muted'); }
      }));
      pv.querySelectorAll('[data-resync]').forEach((b) => (b.onclick = () => { variants[b.dataset.resync].edited = false; drawVariants(); }));
      pv.querySelectorAll('[data-adapt]').forEach((b) => (b.onclick = async () => {
        const id = b.dataset.adapt;
        if (!f.msg.value.trim()) return toast('Chưa có nội dung chung để chỉnh');
        b.disabled = true; b.textContent = 'AI đang chỉnh…';
        try {
          const d = await api('/api/ai/adapt', { method: 'POST', body: { text: f.msg.value, page_id: id } });
          variants[id] = { text: composeFor(st, id, d.body), edited: true }; drawVariants();
        } catch (e) { toast(e.message); b.disabled = false; b.textContent = '✨ AI chỉnh cho Trang này'; }
      }));
    };
    // Thiết lập clip: nhóm khách, tỉnh, nhãn AI (chỉ hiện khi bài có video).
    let clipOpt = null;
    const clip = { audience: item?.audience || '', provinces: [...(item?.provinces || [])], ai: item ? !!item.ai_label : null };
    const community = () => pickedPages().some((id) => isCommunity(st, id));
    const drawClip = () => {
      const w = m.querySelector('#clipw');
      if (!w || !clipOpt) return;
      w.hidden = !media.some((x) => x.kind === 'video');
      if (w.hidden) return;
      const need = community();
      const first = clip.provinces[0];
      w.innerHTML = `<legend>Thiết lập clip</legend>
        <label for="caud">Clip này dành cho ai${need ? ' (bắt buộc với Trang cộng đồng)' : ''}</label>
        <select id="caud"><option value="">Chọn nhóm khách</option>${Object.entries(clipOpt.audiences).map(([k, l]) => `<option value="${k}" ${clip.audience === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
        <div class="muted small">Chỉ dùng nội bộ để xem báo cáo và gom người xem. Người xem Facebook không thấy.</div>
        <label for="cprov">Tỉnh được nhắc trong clip</label>
        ${clip.provinces.length ? `<div class="chips">${clip.provinces.map((p, i) => `<button type="button" class="chip${i === 0 ? ' on' : ''}" data-prm="${i}" aria-label="Bỏ ${esc(p)}">${esc(p)} ×</button>`).join('')}</div>` : ''}
        <select id="cprov" ${clip.provinces.length >= 10 ? 'disabled' : ''}><option value="">${clip.provinces.length ? 'Thêm tỉnh khác' : 'Chọn tỉnh, thành'}</option>${clipOpt.provinces.filter((p) => !clip.provinces.includes(p)).map((p) => `<option>${esc(p)}</option>`).join('')}</select>
        <div class="muted small">${!first ? 'Chọn được nhiều tỉnh. Facebook chỉ hiện một vị trí: tỉnh chọn đầu tiên.' : clipOpt.places[first] ? `Facebook hiện vị trí: ${esc(first)}. Các tỉnh khác chỉ lưu trong hệ thống.` : `Chưa có mã địa điểm của ${esc(first)} nên Facebook chưa hiện vị trí. Quản lý thêm mã ở trang <a href="#/nhom-khach" target="_blank" rel="noopener">Nhóm khách xem clip</a>.`}</div>
        <label class="check"><input type="checkbox" id="cai" ${(clip.ai === null ? need : clip.ai) ? 'checked' : ''}> Gắn nhãn AI trên Facebook</label>
        <div class="muted small">Bật khi clip có giọng đọc AI hoặc hình AI giống thật. Nhãn và vị trí chỉ gửi được khi đăng dạng Reels.</div>`;
      w.querySelector('#caud').onchange = (e) => { clip.audience = e.target.value; };
      w.querySelector('#cprov').onchange = (e) => { if (e.target.value) { clip.provinces.push(e.target.value); drawClip(); w.querySelector('#cprov').focus(); } };
      w.querySelectorAll('[data-prm]').forEach((b) => (b.onclick = () => { clip.provinces.splice(Number(b.dataset.prm), 1); drawClip(); }));
      w.querySelector('#cai').onchange = (e) => { clip.ai = e.target.checked; };
    };
    api('/api/clip-options', { quiet: true }).then((x) => { clipOpt = x; drawClip(); }).catch(() => {});
    // Trang cộng đồng: cảnh báo khi bài có tên công ty, giá, số điện thoại (máy chủ kiểm tra, chờ ngừng gõ 0,6 giây).
    let warnT; let warnSeq = 0;
    const checkWarn = () => {
      clearTimeout(warnT);
      warnT = setTimeout(async () => {
        const box = m.querySelector('#cwarn'); const seq = ++warnSeq;
        const texts = Object.fromEntries(pickedPages().filter((id) => isCommunity(st, id)).map((id) => [id, pv ? variants[id]?.text ?? '' : f.msg.value]));
        if (!Object.keys(texts).length) { box.innerHTML = ''; return; }
        try {
          const d = await api('/api/content/check', { method: 'POST', body: { texts } });
          if (seq !== warnSeq) return;
          box.innerHTML = Object.entries(d.warnings).filter(([, l]) => l.length).map(([id, l]) => `<div class="alert warn small"><b>${esc(pages.find((p) => p.id === id)?.name || item?.page_name || 'Trang cộng đồng')}</b> là Trang cộng đồng, bài đang có: ${esc(l.join(', '))}.</div>`).join('');
        } catch { /* cảnh báo không chặn việc soạn bài */ }
      }, 600);
    };
    if (!pv) loadStyles().then((x) => { st = x; drawClip(); checkWarn(); });
    if (pv) {
      loadStyles().then((x) => { st = x; drawVariants(); drawClip(); });
      f.querySelectorAll('input[name=pg]').forEach((c) => c.addEventListener('change', drawClip));
      f.querySelectorAll('input[name=pg]').forEach((c) => c.addEventListener('change', drawVariants));
    }
    let syncT;
    f.msg.oninput = () => { upd(); clearTimeout(syncT); syncT = setTimeout(pv ? drawVariants : checkWarn, 200); };
    upd();
    m.querySelector('[data-close]').onclick = close;
    const media = [...(item?.media || pre?.media || [])];
    const mlist = m.querySelector('#mlist');
    let reelTouched = !!item;
    const ar = m.querySelector('#asreel');
    if (ar) { ar.checked = !!item?.as_reel; ar.onchange = () => { reelTouched = true; }; }
    const drawMedia = () => {
      if (!mlist) return;
      drawClip();
      mlist.innerHTML = media.map((x, i) => `<div class="mi">${x.kind === 'video' ? `<video src="${esc(x.url)}" muted preload="metadata"></video><span class="tag">Video</span>` : `<img src="${esc(x.url)}" alt="">`}
        <button type="button" class="mx" data-mrm="${i}" aria-label="Bỏ file này">×</button></div>`).join('');
      mlist.querySelectorAll('[data-mrm]').forEach((b) => (b.onclick = () => { media.splice(Number(b.dataset.mrm), 1); drawMedia(); }));
      // Có video thì hiện lựa chọn Reels; video dọc vừa thêm thì tự chọn sẵn.
      const rw = m.querySelector('#reelw'); const vid = media.find((x) => x.kind === 'video');
      if (rw) {
        rw.hidden = !vid;
        if (!vid) m.querySelector('#asreel').checked = false;
        const v = vid && mlist.querySelector('video');
        if (v && !reelTouched) v.addEventListener('loadedmetadata', () => { if (!reelTouched && v.videoHeight > v.videoWidth && v.duration <= 90) m.querySelector('#asreel').checked = true; }, { once: true });
      }
    };
    drawMedia();
    const mfile = m.querySelector('#mfile');
    if (mfile) mfile.onchange = async () => {
      const mmsg = m.querySelector('#mmsg');
      const files = [...mfile.files];
      mfile.value = '';
      for (const [i, file] of files.entries()) {
        mmsg.innerHTML = `<div class="muted small">Đang tải ${i + 1}/${files.length}: ${esc(file.name)}…</div>`;
        try { media.push((await uploadFile(file, { page_id: pickedPages()[0] || '', topic_id: item?.topic_id || '' })).media); drawMedia(); }
        catch (e) { mmsg.innerHTML = `<div class="alert err small">${esc(file.name)}: ${esc(e.message)}</div>`; return; }
      }
      mmsg.innerHTML = '';
    };
    const pickedPages = () => (item ? [item.page_id] : [...f.querySelectorAll('input[name=pg]:checked')].map((i) => i.value));
    // Gợi ý 3 khung giờ còn trống trong 5 ngày tới cho các Trang đang chọn (bấm để điền vào Thời gian đăng).
    const slotBox = m.querySelector('#slots');
    const loadSlots = async () => {
      const ids = pickedPages();
      if (!slotBox) return;
      if (!ids.length) { slotBox.innerHTML = ''; return; }
      try {
        const d = await api(`/api/content/free-slots?page_ids=${encodeURIComponent(ids.join(','))}&days=5&n=3`, { quiet: true });
        slotBox.innerHTML = d.slots.length ? `<span class="muted small">Giờ còn trống (5 ngày tới):</span> ${d.slots.map((x) => `<button type="button" class="chip${x.preferred ? ' on' : ''}" data-slot="${x.at}" title="${x.preferred ? 'Giờ đăng gợi ý của Trang' : 'Khung giờ phổ biến'}">${esc(slotLabel(x.at))}</button>`).join(' ')}` : '<span class="muted small">5 ngày tới chưa còn khung giờ trống.</span>';
        slotBox.querySelectorAll('[data-slot]').forEach((b) => (b.onclick = () => { f.when.value = toLocalInput(Number(b.dataset.slot)); f.when.dispatchEvent(new Event('change')); }));
      } catch { slotBox.innerHTML = ''; }
    };
    f.querySelectorAll('input[name=pg]').forEach((c) => c.addEventListener('change', loadSlots));
    loadSlots();
    const mlib = m.querySelector('#mlib');
    if (mlib) mlib.onclick = () => {
      const pid = pickedPages()[0];
      if (!pid) { m.querySelector('#mmsg').innerHTML = '<div class="alert err small">Vui lòng chọn Fanpage trước.</div>'; return; }
      pickMedia(pid, (picked) => { for (const x of picked) if (!media.some((y) => y.id === x.id)) media.push(x); drawMedia(); });
    };
    const runAi = async (rewrite) => {
      const aimsg = m.querySelector('#aimsg');
      const brief = f.brief.value.trim();
      if (!rewrite && !brief) { aimsg.innerHTML = '<div class="alert err small">Vui lòng nhập ý chính.</div>'; return; }
      if (rewrite && !f.msg.value.trim()) { aimsg.innerHTML = '<div class="alert err small">Chưa có nội dung để viết lại.</div>'; return; }
      if (!rewrite && f.msg.value.trim() && !(await confirmBox('Thay nội dung hiện tại?', 'Bài AI viết sẽ thay cho nội dung đang có trong ô Nội dung.', 'Thay'))) return;
      const btns = [m.querySelector('#aigo'), m.querySelector('#airew')];
      btns.forEach((b) => (b.disabled = true));
      aimsg.innerHTML = '<div class="muted small">AI đang viết, khoảng 10 đến 20 giây…</div>';
      try {
        const d = await api('/api/ai/write', { method: 'POST', body: { brief, length: f.alen.value, page_ids: pickedPages(), current: rewrite ? f.msg.value : '', body_only: !!pv } });
        f.msg.value = pv ? (d.body ?? d.text) : d.text; upd(); drawVariants();
        aimsg.innerHTML = '<div class="muted small">Đã viết xong. Quý khách đọc lại, sửa số liệu và tên riêng cho đúng trước khi gửi.</div>';
      } catch (e) { aimsg.innerHTML = `<div class="alert err small">${esc(e.message)}</div>`; }
      btns.forEach((b) => (b.disabled = false));
    };
    m.querySelector('#aigo').onclick = () => runAi(false);
    m.querySelector('#airew').onclick = () => runAi(true);
    // Prompt hình ảnh, video từ nội dung bài (mẫu trong Thư viện prompt); lưu cùng bài khi bấm lưu.
    const am0 = (item || pre)?.ai;
    let aiMedia = am0?.media_prompt ? { media_kind: am0.media_kind || (am0.storyline || am0.storyboard ? 'video' : 'image'), prompt_id: am0.prompt_id || '', prompt_name: am0.prompt_name || '', visual: am0.visual || '', media_prompt: am0.media_prompt, storyline: am0.storyline || '', storyboard: am0.storyboard || '' } : null;
    const mpout = m.querySelector('#mpout');
    const readMp = () => {
      if (!aiMedia) return null;
      for (const k of ['media_prompt', 'storyline', 'storyboard']) { const t = mpout.querySelector(`[data-mpf="${k}"]`); if (t) aiMedia[k] = t.value; }
      return aiMedia;
    };
    const mpCopy = async (txt) => { try { await navigator.clipboard.writeText(txt); toast('Đã sao chép'); } catch { toast('Không sao chép được, vui lòng chép tay'); } };
    const drawMp = (extra = {}) => {
      if (!aiMedia) { mpout.innerHTML = ''; return; }
      const a = aiMedia, video = a.media_kind === 'video';
      const ta = (k, label, rows) => `<div class="mpf"><div class="row between"><span class="muted small">${label}</span><button type="button" class="btn ghost sm" data-mpcp="${k}">Sao chép</button></div><textarea rows="${rows}" data-mpf="${k}">${esc(a[k] || '')}</textarea></div>`;
      mpout.innerHTML = `<div class="mpres">
        <div class="small"><b>${video ? 'Prompt video' : 'Prompt hình ảnh'}</b>${a.prompt_id ? ` · Mẫu gốc: <span class="tag">${esc(a.prompt_id)}${a.prompt_name ? ` · ${esc(a.prompt_name)}` : ''}</span>` : ''}</div>
        ${extra.why ? `<div class="muted small">Vì sao chọn mẫu này: ${esc(extra.why)}</div>` : ''}
        ${extra.candidates?.length ? `<div class="muted small">Mẫu đã cân nhắc: ${extra.candidates.map((c) => esc(c.id)).join(', ')}</div>` : ''}
        ${a.visual ? `<div class="small">${esc(a.visual)}</div>` : ''}
        ${(extra.issues || []).length ? `<div class="alert warn small">Cần xem lại: ${esc(extra.issues.join('; '))}</div>` : ''}
        ${video ? ta('storyline', 'Storyline (mạch truyện)', 4) : ''}
        ${ta('media_prompt', video ? 'Prompt dựng video (dán vào Claude)' : 'Prompt tạo hình (dán vào Claude)', 8)}
        ${video ? ta('storyboard', 'Storyboard từng cảnh', 7) : ''}
        <div class="row sact">${video ? '<button type="button" class="btn ghost sm" data-mpcp="all">Sao chép cả bộ</button>' : ''}<button type="button" class="btn ghost sm" data-mprm>Bỏ prompt này</button></div>
        <div class="muted small">Prompt được lưu cùng bài khi bấm ${item?.status === 'scheduled' ? 'Lưu và cập nhật lịch' : 'Lưu nháp, Gửi duyệt hoặc Duyệt và đăng'}. Quý khách có thể sửa trực tiếp trong các ô trên.</div></div>`;
      mpout.querySelectorAll('[data-mpcp]').forEach((b) => (b.onclick = () => {
        const x = readMp(); const k = b.dataset.mpcp;
        mpCopy(k === 'all' ? [`STORYLINE:\n${x.storyline}`, `PROMPT DỰNG VIDEO:\n${x.media_prompt}`, `STORYBOARD:\n${x.storyboard}`].join('\n\n') : x[k] || '');
      }));
      mpout.querySelector('[data-mprm]').onclick = () => { aiMedia = null; drawMp(); };
    };
    drawMp();
    m.querySelectorAll('[data-mp]').forEach((b) => (b.onclick = async () => {
      const kind = b.dataset.mp;
      if (f.msg.value.trim().length < 20) { mpout.innerHTML = '<div class="alert err small">Viết nội dung bài trước rồi mới tạo prompt.</div>'; return; }
      if (aiMedia && !(await confirmBox('Tạo prompt mới?', 'Prompt mới sẽ thay cho prompt đang có.', 'Tạo mới'))) return;
      const all = m.querySelectorAll('[data-mp]'); all.forEach((x) => (x.disabled = true));
      mpout.innerHTML = `<div class="muted small">AI đang chọn mẫu và viết prompt ${kind === 'video' ? 'video, storyline, storyboard' : 'hình ảnh'}, khoảng 15 đến 40 giây…</div>`;
      try {
        const d = await api('/api/ai/media-prompt', { method: 'POST', body: { text: f.msg.value, kind, page_ids: pickedPages(), note: m.querySelector('#mpnote').value } });
        aiMedia = { media_kind: d.media_kind, prompt_id: d.prompt_id, prompt_name: d.prompt_name, visual: d.visual, media_prompt: d.media_prompt, storyline: d.storyline, storyboard: d.storyboard };
        drawMp(d);
      } catch (e) { mpout.innerHTML = `<div class="alert err small">${esc(e.message)}</div>`; }
      all.forEach((x) => (x.disabled = false));
    }));
    m.querySelectorAll('[data-act]').forEach((b) => (b.onclick = async () => {
      const act = b.dataset.act;
      const page_ids = pickedPages();
      const body = {
        message: f.msg.value, link: f.lnk.value.trim(), image_url: f.img.value.trim(), media_ids: media.map((x) => x.id), as_reel: !!(m.querySelector('#asreel')?.checked && media.some((x) => x.kind === 'video')),
        scheduled_at: f.when.value ? Math.floor(new Date(f.when.value).getTime() / 1000) : null,
      };
      if (clipOpt && media.some((x) => x.kind === 'video')) {
        body.audience = clip.audience; body.provinces = clip.provinces;
        if (clip.ai !== null) body.ai_label = clip.ai;
      }
      const am = readMp();
      if (am?.media_prompt?.trim()) body.ai_media = am;
      const msgBox = m.querySelector('#fmsg');
      if (!item && !page_ids.length) { msgBox.innerHTML = '<div class="alert err">Vui lòng chọn ít nhất một Fanpage.</div>'; return; }
      if (act !== 'draft' && clipOpt && community() && media.some((x) => x.kind === 'video') && !clip.audience) {
        msgBox.innerHTML = '<div class="alert err">Vui lòng chọn "Clip này dành cho ai" trong phần Thiết lập clip.</div>'; m.querySelector('#caud')?.focus(); return;
      }
      if (act === 'reschedule') {
        if (!body.scheduled_at) { msgBox.innerHTML = '<div class="alert err">Vui lòng chọn giờ đăng. Muốn đăng ngay, bấm Hủy lịch rồi Duyệt và đăng.</div>'; return; }
        if (!(await confirmBox('Cập nhật bài hẹn giờ?', `Lịch trên Facebook sẽ được thay bằng nội dung mới, đăng lúc ${fmtTime(body.scheduled_at)} trên: ${item.page_name}.`, 'Cập nhật'))) return;
      }
      if (act === 'publish') {
        const names = item ? item.page_name : pages.filter((p) => page_ids.includes(p.id)).map((p) => p.name).join(', ');
        const when = body.scheduled_at && body.scheduled_at > Date.now() / 1000 + 600 ? `hẹn giờ đăng lúc ${fmtTime(body.scheduled_at)}` : 'đăng ngay';
        if (!(await confirmBox('Đăng thật lên Fanpage?', `Bài sẽ được ${when} trên: ${names}.`, 'Đăng'))) return;
      }
      m.querySelectorAll('button').forEach((x) => (x.disabled = true));
      try {
        let items;
        if (item) {
          const d = await api(`/api/content/${item.id}`, { method: 'PATCH', body });
          items = [d.item];
          if (act === 'submit') items = [(await api(`/api/content/${item.id}/submit`, { method: 'POST' })).item];
          if (act === 'publish') items = [(await api(`/api/content/${item.id}/approve`, { method: 'POST' })).item];
        } else {
          const messages = pv && st ? Object.fromEntries(page_ids.map((id) => [id, (variants[id]?.text ?? composeFor(st, id, f.msg.value))])) : undefined;
          items = (await api('/api/content', { method: 'POST', body: { ...body, page_ids, action: act, messages } })).items;
        }
        close();
        const failed = items.filter((i) => i.status === 'failed');
        toast(failed.length ? `Có ${failed.length} bài đăng lỗi, xem chi tiết trong danh sách` : { draft: 'Đã lưu nháp', submit: 'Đã gửi duyệt', publish: 'Đã gửi lên Facebook', reschedule: 'Đã cập nhật bài hẹn giờ' }[act]);
        if (document.getElementById('cal')) loadCalendar();
      } catch (e) {
        msgBox.innerHTML = `<div class="alert err">${esc(e.message)}</div>`;
        m.querySelectorAll('button').forEach((x) => (x.disabled = false));
      }
    }));
  });
}

function cardThumb(c) {
  const first = c.media?.[0];
  const n = c.media?.length || 0;
  if (first) return `<div class="thumbw">${first.kind === 'video' ? `<video class="thumb" src="${esc(first.url)}" muted preload="metadata"></video>` : `<img class="thumb" src="${esc(first.url)}" alt="" loading="lazy">`}${first.kind === 'video' ? `<span class="tag">${c.as_reel ? 'Reels' : 'Video'}</span>` : n > 1 ? `<span class="tag">${n} ảnh</span>` : ''}</div>`;
  return c.image_url ? `<img class="thumb" src="${esc(c.image_url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<div class="thumb empty"></div>';
}

// Lịch tháng: mỗi ô ngày có ảnh nhỏ, giờ đăng, màu theo trạng thái; bấm để xem bài trong danh sách.
const pad2 = (n) => String(n).padStart(2, '0');
// Giây Unix sang giá trị ô datetime-local (giờ máy người dùng)
const dtLocal = (sec) => { const d = new Date(sec * 1000); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
function itemThumb(c) {
  const m = c.media?.[0];
  if (m && m.kind !== 'video') return `<img src="${esc(m.url)}" alt="" loading="lazy">`;
  if (m) return '<span class="vid">▶</span>';
  if (c.image_url) return `<img src="${esc(c.image_url)}" alt="" loading="lazy" referrerpolicy="no-referrer">`;
  return '';
}
function monthGrid(items) {
  const now = new Date();
  if (!calState.month) calState.month = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
  const [y, mo] = calState.month.split('-').map(Number);
  const first = new Date(y, mo - 1, 1);
  const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7)); // bắt đầu từ thứ Hai
  const byDay = {};
  for (const c of items) {
    const t = c.status === 'published' ? c.published_at : (c.scheduled_at || c.created_at);
    if (!t) continue;
    (byDay[ymd(new Date(t * 1000))] ||= []).push({ c, t });
  }
  Object.values(byDay).forEach((l) => l.sort((a, b) => a.t - b.t));
  const prev = new Date(y, mo - 2, 1); const next = new Date(y, mo, 1);
  const today = ymd(now);
  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    if (i === 35 && d.getMonth() !== mo - 1) break;
    const list = byDay[ymd(d)] || [];
    cells += `<div class="mc ${d.getMonth() !== mo - 1 ? 'out' : ''} ${ymd(d) === today ? 'today' : ''}"><div class="mn">${d.getDate()}</div>
      ${list.slice(0, 3).map(({ c, t }) => `<button class="mi2 st-${esc(c.status)}" data-goto="${c.id}" title="${esc(`${c.page_name}: ${(c.message || '').slice(0, 120)}`)}">${itemThumb(c) ? `<span class="mt">${itemThumb(c)}</span>` : ''}<span class="mx2"><b>${new Date(t * 1000).toTimeString().slice(0, 5)}</b> <span class="mp">${esc((c.message || c.page_name || '').slice(0, 40))}</span></span></button>`).join('')}
      ${list.length > 3 ? `<button class="more2" data-goto="${list[3].c.id}">+${list.length - 3} bài</button>` : ''}</div>`;
  }
  return `<div class="card month">
    <div class="row between mhead"><button class="btn ghost sm" data-mon="${prev.getFullYear()}-${pad2(prev.getMonth() + 1)}" aria-label="Tháng trước">‹</button><b>Tháng ${mo}/${y}</b><button class="btn ghost sm" data-mon="${next.getFullYear()}-${pad2(next.getMonth() + 1)}" aria-label="Tháng sau">›</button></div>
    <div class="mgrid">${['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((w) => `<div class="mw">${w}</div>`).join('')}${cells}</div>
    <div class="mlegend small muted"><span class="lg st-scheduled"></span>Hẹn giờ <span class="lg st-published"></span>Đã đăng <span class="lg st-pending"></span>Chờ duyệt <span class="lg st-draft"></span>Nháp <span class="lg st-failed"></span>Lỗi</div></div>`;
}

function contentCard(c, perms) {
  const [label, cls] = CSTATUS[c.status] || [c.status, 'off'];
  const mine = c.created_by === me.id;
  const editable = ['draft', 'pending', 'rejected', 'failed'].includes(c.status) && (perms.can_approve || (perms.can_create && mine));
  const t = c.status === 'published' ? c.published_at : c.scheduled_at;
  const when = c.status === 'published' ? `Đăng lúc ${fmtTime(t)}` : (c.scheduled_at ? `Hẹn ${fmtTime(c.scheduled_at)}` : 'Đăng ngay khi duyệt');
  const acts = [];
  if (editable) acts.push(`<button class="btn ghost sm" data-c-edit="${c.id}">Sửa</button>`);
  if (['draft', 'rejected'].includes(c.status) && !perms.can_approve && perms.can_create && mine) acts.push(`<button class="btn sm" data-c-submit="${c.id}">Gửi duyệt</button>`);
  if (perms.can_approve && ['pending', 'draft', 'rejected', 'failed'].includes(c.status)) acts.push(`<button class="btn sm" data-c-approve="${c.id}">${c.status === 'failed' ? 'Đăng lại' : 'Duyệt và đăng'}</button>`);
  if (perms.can_approve && c.status === 'pending') acts.push(`<button class="btn danger sm" data-c-reject="${c.id}">Từ chối</button>`);
  if (perms.can_approve && c.status === 'scheduled') acts.push(`<button class="btn ghost sm" data-c-edit="${c.id}">Sửa</button>`);
  if (perms.can_approve && c.status === 'scheduled') acts.push(`<button class="btn danger sm" data-c-cancel="${c.id}">Hủy lịch</button>`);
  if (editable) acts.push(`<button class="btn ghost sm" data-c-del="${c.id}">Xóa</button>`);
  if (c.fb_post_id && c.status === 'published') acts.push(`<a class="btn ghost sm" href="https://www.facebook.com/${esc(c.fb_post_id)}" target="_blank" rel="noopener">Xem trên Facebook</a>`);
  acts.push(`<button class="btn ghost sm" data-c-story="${c.id}">Hành trình</button>`);
  return `<article class="post" id="c-${c.id}">
    ${cardThumb(c)}
    <div class="grow">
      <div class="muted small ellipsis"><b>${esc(c.page_name)}</b> · ${when} <span class="badge ${cls}">${label}</span></div>
      <div class="msg">${c.message ? esc(c.message) : '<span class="muted">(Bài chỉ có ảnh, video hoặc liên kết)</span>'}</div>
      ${c.link ? `<div class="small ellipsis"><a href="${esc(c.link)}" target="_blank" rel="noopener">${esc(c.link)}</a></div>` : ''}
      ${c.media?.some((x) => x.kind === 'video') && (c.audience_label || c.provinces?.length || c.ai_label) ? `<div class="small cliptags">${[c.audience_label, ...(c.provinces || []), c.ai_label && c.as_reel ? 'Nhãn AI' : ''].filter(Boolean).map((x) => `<span class="badge">${esc(x)}</span>`).join(' ')}</div>` : ''}
      ${c.warnings?.length && c.status !== 'published' ? `<div class="alert warn small">Trang cộng đồng, bài đang có: ${esc(c.warnings.join(', '))}.</div>` : ''}
      ${c.reject_reason ? `<div class="alert warn small">Lý do từ chối: ${esc(c.reject_reason)}</div>` : ''}
      ${c.status === 'failed' && c.last_error ? `<div class="alert err small">Facebook báo lỗi: ${esc(c.last_error)}</div>` : ''}
      ${c.ai?.reason ? `<div class="small aiwhy">${icon('ai')} ${esc(c.ai.topic_title ? `${c.ai.topic_title}: ` : '')}${esc(c.ai.reason)}${c.ai.check && !c.ai.check.ok ? ' <span class="badge warn">Cần xem lại</span>' : ''}</div>` : ''}
      ${c.ai?.media_prompt ? `<details class="small cmp"><summary>${c.ai.media_kind === 'video' || c.ai.storyboard ? 'Prompt video' : 'Prompt hình ảnh'}${c.ai.prompt_id ? ` · mẫu ${esc(c.ai.prompt_id)}` : ''}</summary>${c.ai.storyline ? `<div class="muted small">Storyline</div><div class="pre small mprompt">${esc(c.ai.storyline)}</div>` : ''}<div class="pre small mprompt">${esc(c.ai.media_prompt)}</div>${c.ai.storyboard ? `<div class="muted small">Storyboard</div><div class="pre small mprompt">${esc(c.ai.storyboard)}</div>` : ''}<button type="button" class="btn ghost sm" data-c-mp="${c.id}">Sao chép</button></details>` : ''}
      <div class="muted small">Soạn: ${c.ai && !c.created_by_name ? `<span class="aibadge">${icon('ai')}Trợ lý AI</span>` : esc(c.created_by_name || '–')}${c.approved_by_name ? ` · Duyệt: ${esc(c.approved_by_name)}` : ''}</div>
      ${acts.length ? `<div class="row" style="margin-top:8px">${acts.join('')}</div>` : ''}
    </div></article>`;
}

// ---------- Hành trình bài đăng: soạn → duyệt, lên lịch → Facebook đăng ----------
const tlCache = {};
const fmtSpan = (sec) => {
  sec = Math.abs(Math.round(sec));
  if (sec < 60) return 'chưa tới 1 phút';
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} phút`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} giờ${m % 60 ? ` ${m % 60} phút` : ''}`;
  const d = Math.floor(h / 24);
  return `${d} ngày${h % 24 ? ` ${h % 24} giờ` : ''}`;
};
async function loadTimeline(ids, force) {
  const need = ids.filter((id) => force || !tlCache[id]);
  for (let i = 0; i < need.length; i += 60) {
    const d = await api(`/api/content/timeline?ids=${need.slice(i, i + 60).join(',')}`);
    for (const it of d.items) tlCache[it.id] = it;
  }
  return ids.map((id) => tlCache[id]).filter(Boolean);
}
function storyCard(it, c) {
  const st = it.steps; const cr = st.created; const ap = st.approved; const fb = st.facebook;
  const nowS = Date.now() / 1000;
  const step = (cls, n, ic, title, lines) => `<li class="sstep ${cls}"><span class="sdot" aria-hidden="true">${ic}</span><div class="sbody"><div class="sname">${n}. ${title}</div>${lines.filter(Boolean).join('')}</div></li>`;
  const ln = (h, cls = '') => `<div class="sl ${cls}">${h}</div>`;
  // Mốc 1: soạn bài
  const who = cr.source === 'ai' ? `<span class="aibadge">${icon('ai')}Trợ lý AI</span>` : cr.source === 'api' ? `Qua API${cr.key ? ` (${esc(cr.key)})` : ''}` : esc(cr.by || 'Nhân viên');
  const s1 = step('s-done', 1, '✎', cr.source === 'ai' ? 'Trợ lý AI soạn bài' : 'Nhân viên soạn bài', [
    ln(`<b>${fmtTime(cr.at)}</b>`), ln(`Người soạn: ${who}`, 'muted'),
    cr.topic ? ln(`Chủ đề: ${esc(cr.topic)}`, 'muted') : '',
    cr.submitted_at && cr.source !== 'ai' ? ln(`Gửi duyệt ${fmtTime(cr.submitted_at)}`, 'muted') : '']);
  // Mốc 2: duyệt và lên lịch trên FarmBase Social
  let s2;
  const rej = [...it.events].reverse().find((e) => e.action === 'post_rejected');
  if (ap) {
    const lines = [ln(`<b>${ap.at ? fmtTime(ap.at) : 'Không rõ giờ duyệt'}</b>`), ap.by ? ln(`Người duyệt: ${esc(ap.by)}`, 'muted') : ''];
    if (ap.at) lines.push(ln(`Sau ${fmtSpan(ap.at - cr.at)} kể từ khi soạn`, 'gap'));
    if (ap.mode === 'scheduled' && ap.scheduled_at) lines.push(ln(`Lên lịch đăng: <b>${fmtTime(ap.scheduled_at)}</b>`));
    if (ap.mode === 'now') lines.push(ln('Duyệt và đăng ngay'));
    if (ap.mode === 'failed') lines.push(ln(`Gửi lên Facebook lỗi${ap.error ? `: ${esc(ap.error)}` : ''}`, 'err'));
    s2 = step(ap.mode === 'failed' ? 's-err' : 's-done', 2, '✓', ap.mode === 'now' ? 'Duyệt và đăng ngay' : ap.mode === 'failed' ? 'Duyệt, đăng lỗi' : 'Duyệt và lên lịch', lines);
  } else if (it.status === 'rejected') {
    s2 = step('s-err', 2, '✕', 'Bị từ chối', [rej ? ln(`<b>${fmtTime(rej.at)}</b>`) : '', rej?.by ? ln(`Người từ chối: ${esc(rej.by)}`, 'muted') : '', rej?.reason ? ln(`Lý do: ${esc(rej.reason)}`, 'muted') : '']);
  } else if (it.status === 'pending') {
    s2 = step('s-wait', 2, '…', 'Đang chờ duyệt', [ln(`Đã chờ ${fmtSpan(nowS - (cr.submitted_at || cr.at))}`, 'muted')]);
  } else {
    s2 = step('s-todo', 2, '2', 'Chưa duyệt', [ln(it.status === 'draft' ? 'Bài còn là nháp, chưa gửi duyệt' : 'Chưa lên lịch', 'muted')]);
  }
  // Mốc 3: Facebook đăng thật
  let s3;
  if (fb?.upcoming) {
    s3 = step('s-wait', 3, 'f', 'Facebook sẽ tự đăng', [ln(`<b>${fmtTime(fb.at)}</b>`), ln(`Còn ${fmtSpan(fb.at - nowS)}`, 'muted'), ln('Lịch đã nằm trên Facebook, không cần mở máy', 'muted')]);
  } else if (fb) {
    const lines = [ln(`<b>${fmtTime(fb.at)}</b>`)];
    lines.push(ln(fb.confirmed ? 'Giờ đăng đọc từ Facebook' : fb.missing ? 'Chưa đọc được bài trên Facebook (có thể đã bị xóa); giờ theo FarmBase Social' : 'Giờ theo FarmBase Social', 'muted'));
    if (fb.at && ap?.at) lines.push(ln(`Sau ${fmtSpan(fb.at - ap.at)} kể từ khi duyệt`, 'gap'));
    if (fb.confirmed && ap?.mode === 'scheduled' && ap.scheduled_at && Math.abs(fb.at - ap.scheduled_at) > 300) lines.push(ln(`Lệch ${fmtSpan(fb.at - ap.scheduled_at)} so với giờ hẹn`, 'warn'));
    if (it.fb_post_id) lines.push(ln(`<a href="https://www.facebook.com/${esc(it.fb_post_id)}" target="_blank" rel="noopener">Xem trên Facebook</a>`));
    s3 = step('s-done', 3, 'f', 'Facebook đã đăng', lines);
  } else if (it.status === 'failed') {
    s3 = step('s-err', 3, '!', 'Facebook chưa đăng', [ln('Bài gửi lên lỗi, cần đăng lại', 'muted')]);
  } else {
    s3 = step('s-todo', 3, '3', 'Facebook chưa đăng', [ln('Chờ duyệt và lên lịch', 'muted')]);
  }
  const evs = it.events.map((e) => `<li><span class="muted">${fmtTime(e.at)}</span> ${esc(ACTIONS[e.action] || e.action)}${e.by ? ` · ${esc(e.by)}` : ''}${e.action === 'post_time_changed' && e.to ? ` → ${fmtTime(e.to)}` : ''}${e.reason ? ` · ${esc(e.reason)}` : ''}${e.error ? ` · <span class="err">${esc(e.error)}</span>` : ''}</li>`);
  const [label, cls] = CSTATUS[it.status] || [it.status, 'off'];
  return `<article class="story" id="s-${it.id}">
    <div class="shead">${c ? `<span class="mt">${itemThumb(c) || ''}</span>` : ''}<div class="grow"><div class="small ellipsis"><b>${esc(it.page_name)}</b> <span class="badge ${cls}">${label}</span></div>
      <div class="small ellipsis smsg">${esc((it.message || '(Bài chỉ có ảnh, video hoặc liên kết)').split('\n')[0])}</div></div>
      <button type="button" class="btn ghost sm" data-s-open="${it.id}">Xem bài</button></div>
    <ol class="stl">${s1}${s2}${s3}</ol>
    ${evs.length ? `<details class="slog small"><summary>Toàn bộ thao tác (${evs.length})</summary><ul>${evs.join('')}</ul></details>` : ''}
  </article>`;
}
function openStory(c) {
  modal(`<h2>Hành trình bài đăng</h2><div id="stbox"><div class="muted">Đang tải…</div></div><div class="actions"><button type="button" class="btn ghost" data-close>Đóng</button></div>`, async (m, close) => {
    m.querySelector('[data-close]').onclick = close;
    try {
      const [it] = await loadTimeline([c.id], true);
      m.querySelector('#stbox').innerHTML = it ? storyCard(it, c) : '<div class="muted">Không tìm thấy bài.</div>';
      const b = m.querySelector('[data-s-open]'); if (b) b.remove();
    } catch (e) { m.querySelector('#stbox').innerHTML = `<div class="alert err">${esc(e.message)}</div>`; }
  });
}
async function drawTimeline(box, items) {
  const list = box.querySelector('#tl');
  const n = calState.tlN || 20;
  const shown = items.slice(0, n);
  if (!shown.length) { list.innerHTML = '<div class="card"><p class="muted" style="margin:0">Không có bài nào khớp bộ lọc.</p></div>'; return; }
  list.innerHTML = '<div class="card"><div class="muted">Đang tải hành trình bài đăng…</div></div>';
  try {
    const tl = await loadTimeline(shown.map((c) => c.id));
    if (!document.body.contains(list)) return;
    const byId = Object.fromEntries(items.map((c) => [c.id, c]));
    list.innerHTML = `<p class="muted small tlnote">Mỗi bài có 3 mốc: soạn bài, duyệt và lên lịch trên FarmBase Social, Facebook đăng thật. Giờ đăng thật đọc từ Facebook.</p>
      <div class="card">${tl.map((it) => storyCard(it, byId[it.id])).join('')}</div>
      ${items.length > n ? `<div class="row" style="justify-content:center;margin-top:12px"><button class="btn ghost" id="tlmore">Xem thêm ${Math.min(20, items.length - n)} bài (còn ${items.length - n})</button></div>` : ''}`;
    list.querySelectorAll('[data-s-open]').forEach((b) => (b.onclick = () => { calState.view = 'list'; calState.focus = Number(b.dataset.sOpen); drawCalendar(); }));
    const more = list.querySelector('#tlmore');
    if (more) more.onclick = () => { calState.tlN = n + 20; drawTimeline(box, items); };
  } catch (e) { list.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; }
}

// Bước duyệt: người duyệt chọn Fanpage (một hoặc nhiều) và giờ đăng, rồi đăng ngay hoặc hẹn giờ.
function openApprove(c) {
  const pages = calPages.some((p) => p.id === c.page_id) ? calPages : [{ id: c.page_id, name: c.page_name }, ...calPages];
  modal(`<h2>Duyệt và lên lịch đăng</h2>
    <div class="muted small ellipsis">${esc((c.message || '(Bài chỉ có ảnh hoặc liên kết)').slice(0, 140))}</div>
    <form id="apf" novalidate>
      <label>Đăng lên Fanpage</label>
      <div class="pick">${pages.map((p) => `<label class="check"><input type="checkbox" name="pg" value="${esc(p.id)}" ${p.id === c.page_id ? 'checked' : ''}> ${esc(p.name)}</label>`).join('')}</div>
      <label for="apw">Thời gian đăng</label><input id="apw" type="datetime-local" value="${toLocalInput(c.scheduled_at)}">
      <div class="muted small">Để trống: đăng ngay. Hẹn giờ: cách hiện tại ít nhất 10 phút, tối đa 30 ngày; Facebook tự đăng đúng giờ.</div>
      <div id="apaud"></div>
      ${c.warnings?.length ? `<div class="alert warn small">Trang cộng đồng, bài đang có: ${esc(c.warnings.join(', '))}.</div>` : ''}
      <div id="apmsg"></div>
      <div class="actions"><button type="button" class="btn ghost" data-close>Hủy</button><button type="button" class="btn" data-go>Đăng</button></div>
    </form>`, (m, close) => {
    const f = m.querySelector('#apf');
    const go = m.querySelector('[data-go]');
    const msgBox = m.querySelector('#apmsg');
    const label = () => {
      const t = f.apw.value ? Math.floor(new Date(f.apw.value).getTime() / 1000) : null;
      const n = f.querySelectorAll('input[name=pg]:checked').length;
      go.textContent = `${t && t > Date.now() / 1000 + 600 ? 'Hẹn giờ đăng' : 'Đăng ngay'}${n > 1 ? ` lên ${n} Fanpage` : ''}`;
    };
    f.oninput = label; f.onchange = label; label();
    // Clip chưa có nhóm khách (ví dụ bài tạo qua API): chọn ngay ở bước duyệt.
    if (!c.audience && c.media?.some((x) => x.kind === 'video')) api('/api/clip-options', { quiet: true }).then((o) => {
      m.querySelector('#apaud').innerHTML = `<label for="apa">Clip này dành cho ai${c.community ? ' (bắt buộc với Trang cộng đồng)' : ''}</label><select id="apa"><option value="">Chọn nhóm khách</option>${Object.entries(o.audiences).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select>`;
    }).catch(() => {});
    m.querySelector('[data-close]').onclick = close;
    go.onclick = async () => {
      const page_ids = [...f.querySelectorAll('input[name=pg]:checked')].map((i) => i.value);
      if (!page_ids.length) { msgBox.innerHTML = '<div class="alert err">Vui lòng chọn ít nhất một Fanpage.</div>'; return; }
      const scheduled_at = f.apw.value ? Math.floor(new Date(f.apw.value).getTime() / 1000) : null;
      m.querySelectorAll('button').forEach((x) => (x.disabled = true));
      try {
        const r = await api(`/api/content/${c.id}/approve`, { method: 'POST', body: { page_ids, scheduled_at, ...(m.querySelector('#apa')?.value ? { audience: m.querySelector('#apa').value } : {}) } });
        close();
        const failed = r.items.filter((i) => i.status === 'failed').length;
        toast(failed ? `Có ${failed} bài đăng lỗi, xem chi tiết trong danh sách` : 'Đã gửi lên Facebook');
        loadCalendar();
      } catch (e) {
        msgBox.innerHTML = `<div class="alert err">${esc(e.message)}</div>`;
        m.querySelectorAll('button').forEach((x) => (x.disabled = false));
      }
    };
  });
}

let calPages = [];
let calMedia = false;
async function loadCalendar() {
  const box = document.getElementById('cal');
  if (!box) return;
  const qs = new URLSearchParams();
  if (calState.page) qs.set('page_id', calState.page);
  calData = await api(`/api/content?${qs}`);
  for (const k of Object.keys(tlCache)) delete tlCache[k];
  // Danh sách người soạn cho bộ lọc
  const bySel = document.getElementById('cfby');
  if (bySel) {
    const names = [...new Set(calData.items.map((c) => c.created_by_name).filter(Boolean))].sort((x, y) => x.localeCompare(y, 'vi'));
    if (calFilter.by && !names.includes(calFilter.by)) calFilter.by = '';
    bySel.innerHTML = '<option value="">Tất cả</option>' + names.map((n) => `<option ${n === calFilter.by ? 'selected' : ''}>${esc(n)}</option>`).join('');
  }
  return drawCalendar();
}
let calData = null;
function drawCalendar() {
  const box = document.getElementById('cal');
  if (!box || !calData) return;
  const base = applyCalFilter(calData.items);
  const counts = {};
  for (const c of base) counts[c.status] = (counts[c.status] || 0) + 1;
  const d = { ...calData, counts, items: calState.status ? base.filter((c) => c.status === calState.status) : base };
  const filtered = Object.entries(calFilter).some(([k, v]) => k !== 'sort' && v) ;
  const perms = { can_create: d.can_create, can_approve: d.can_approve, media_enabled: d.media_enabled };
  calMedia = !!d.media_enabled;
  const total = Object.values(d.counts).reduce((a, b) => a + b, 0);
  const chips = [['', 'Tất cả', total], ...Object.entries(CSTATUS).map(([k, [l]]) => [k, l, d.counts[k] || 0])]
    .map(([k, l, n]) => `<button class="chip ${calState.status === k ? 'on' : ''}" data-st="${k}">${l} <span>${n}</span></button>`).join('');
  const groups = {};
  for (const c of d.items) {
    const t = c.status === 'published' ? c.published_at : (c.scheduled_at || c.created_at);
    (groups[dayKey(t)] ||= []).push(c);
  }
  const seg = `<div class="seg" role="group" aria-label="Kiểu xem"><button class="${calState.view === 'list' ? 'on' : ''}" data-view="list">Danh sách</button><button class="${calState.view === 'month' ? 'on' : ''}" data-view="month">Lịch tháng</button><button class="${calState.view === 'timeline' ? 'on' : ''}" data-view="timeline">Hành trình</button></div>`;
  if (calState.view === 'timeline') {
    box.innerHTML = `<div class="calbar"><div class="chips">${chips}</div>${seg}</div><div id="tl"></div>`;
    box.querySelectorAll('[data-st]').forEach((b) => (b.onclick = () => { calState.status = b.dataset.st; calState.tlN = 20; drawCalendar(); }));
    box.querySelectorAll('[data-view]').forEach((b) => (b.onclick = () => { calState.view = b.dataset.view; drawCalendar(); }));
    drawTimeline(box, d.items);
    return;
  }
  if (calState.view === 'month') {
    box.innerHTML = `<div class="calbar"><div class="chips">${chips}</div>${seg}</div>${monthGrid(d.items)}`;
    box.querySelectorAll('[data-st]').forEach((b) => (b.onclick = () => { calState.status = b.dataset.st; drawCalendar(); }));
    box.querySelectorAll('[data-view]').forEach((b) => (b.onclick = () => { calState.view = b.dataset.view; drawCalendar(); }));
    box.querySelectorAll('[data-mon]').forEach((b) => (b.onclick = () => { calState.month = b.dataset.mon; drawCalendar(); }));
    box.querySelectorAll('[data-goto]').forEach((b) => (b.onclick = async () => {
      calState.view = 'list'; drawCalendar();
      const el = document.getElementById(`c-${b.dataset.goto}`);
      if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2000); }
    }));
    return;
  }
  box.innerHTML = `<div class="calbar"><div class="chips">${chips}</div>${seg}</div>
    ${d.items.length ? Object.entries(groups).map(([day, list]) => `<h3 class="day">${esc(day)}</h3><div class="card">${list.map((c) => contentCard(c, perms)).join('')}</div>`).join('')
      : `<div class="card"><p class="muted" style="margin:0">${filtered || calState.status ? 'Không có bài nào khớp bộ lọc. Bấm "Bỏ lọc" để xem tất cả.' : perms.can_create ? 'Chưa có bài nào. Bấm "Soạn bài" để bắt đầu.' : 'Chưa có bài nào.'}</p></div>`}`;
  box.querySelectorAll('[data-st]').forEach((b) => (b.onclick = () => { calState.status = b.dataset.st; drawCalendar(); }));
  box.querySelectorAll('[data-view]').forEach((b) => (b.onclick = () => { calState.view = b.dataset.view; drawCalendar(); }));
  const byId = Object.fromEntries(d.items.map((c) => [c.id, c]));
  const act = async (btn, fn, ok) => { btn.disabled = true; try { await fn(); toast(ok); loadCalendar(); } catch (e) { toast(e.message); btn.disabled = false; } };
  box.querySelectorAll('[data-c-edit]').forEach((b) => (b.onclick = () => openContentForm(calPages, byId[b.dataset.cEdit], perms)));
  box.querySelectorAll('[data-c-mp]').forEach((b) => (b.onclick = async () => {
    const a = byId[b.dataset.cMp]?.ai || {};
    const txt = [a.storyline && `STORYLINE:\n${a.storyline}`, a.media_prompt, a.storyboard && `STORYBOARD:\n${a.storyboard}`].filter(Boolean).join('\n\n');
    try { await navigator.clipboard.writeText(txt); toast('Đã sao chép prompt'); } catch { toast('Không sao chép được, vui lòng chép tay'); }
  }));
  box.querySelectorAll('[data-c-submit]').forEach((b) => (b.onclick = () => act(b, () => api(`/api/content/${b.dataset.cSubmit}/submit`, { method: 'POST' }), 'Đã gửi duyệt')));
  box.querySelectorAll('[data-c-approve]').forEach((b) => (b.onclick = () => openApprove(byId[b.dataset.cApprove])));
  box.querySelectorAll('[data-c-story]').forEach((b) => (b.onclick = () => openStory(byId[b.dataset.cStory])));
  if (calState.focus) { const el = document.getElementById(`c-${calState.focus}`); calState.focus = null; if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2000); } }
  box.querySelectorAll('[data-c-reject]').forEach((b) => (b.onclick = () => {
    modal(`<h2>Từ chối bài</h2><label for="why">Lý do (người soạn sẽ thấy)</label><textarea id="why" rows="3" maxlength="500"></textarea>
      <div class="actions"><button class="btn ghost" data-no>Hủy</button><button class="btn danger" data-yes>Từ chối</button></div>`, (m, close) => {
      m.querySelector('[data-no]').onclick = close;
      m.querySelector('[data-yes]').onclick = () => { close(); act(b, () => api(`/api/content/${b.dataset.cReject}/reject`, { method: 'POST', body: { reason: m.querySelector('#why').value } }), 'Đã từ chối'); };
    });
  }));
  box.querySelectorAll('[data-c-cancel]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Hủy lịch đăng?', 'Bài hẹn giờ sẽ bị gỡ khỏi lịch của Facebook và quay về nháp.', 'Hủy lịch', true))) return;
    act(b, () => api(`/api/content/${b.dataset.cCancel}/cancel`, { method: 'POST' }), 'Đã hủy lịch, bài quay về nháp');
  }));
  box.querySelectorAll('[data-c-del]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Xóa bài này?', 'Bài chưa lên Facebook sẽ bị xóa khỏi hệ thống, không khôi phục được.', 'Xóa', true))) return;
    act(b, () => api(`/api/content/${b.dataset.cDel}`, { method: 'DELETE' }), 'Đã xóa');
  }));
}

async function viewCalendar(q) {
  const canCreate = me.role !== 'agent';
  layout('lich-dang', 'Lịch đăng', 'Soạn bài, duyệt, đăng ngay hoặc hẹn giờ lên Fanpage', '<div class="muted">Đang tải…</div>',
    `<a class="btn ghost" href="#/quy-dinh">Quy định</a>${canCreate ? '<button class="btn" id="new">Soạn bài</button>' : ''}`);
  const { pages } = await api('/api/pages');
  calPages = pages.filter((p) => p.status !== 'disconnected');
  document.getElementById('view').innerHTML = `
    ${calPages.length ? `<div class="card calfilters"><div class="calfil"><div class="grow2"><label for="cpg">Fanpage</label><select id="cpg"><option value="">Tất cả Fanpage</option>${calPages.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></div></div>${calFilterHtml()}</div>` : ''}
    <div id="cal"></div>`;
  const sel = document.getElementById('cpg');
  if (sel) { sel.value = calState.page; sel.onchange = () => { calState.page = sel.value; loadCalendar(); }; }
  bindCalFilter();
  const nb = document.getElementById('new');
  if (nb) nb.onclick = () => {
    if (!calPages.length) return toast(me.role === 'owner' ? 'Vui lòng kết nối Fanpage trước' : 'Quý khách chưa được giao Fanpage nào');
    openContentForm(calPages, null, { can_create: true, can_approve: me.role === 'owner' || me.role === 'manager', media_enabled: calMedia });
  };
  await loadCalendar();
}

// ---------- Quy định đăng bài ----------
const RULES_SAMPLE = `1. Xưng hô: gọi khách là "Quý khách", gọi nông dân là "bà con"; doanh nghiệp xưng "FarmBase" hoặc "chúng tôi".
2. Giọng văn: thân thiện, rõ ràng, chuyên nghiệp; câu ngắn; không dùng tiếng lóng.
3. Cấu trúc: câu mở đầu thu hút, 2 đến 4 đoạn ngắn, kết bằng lời kêu gọi (liên hệ, đăng ký, nhắn tin).
4. Biểu tượng cảm xúc: tối đa 3 biểu tượng mỗi bài.
5. Hashtag: cuối bài, 2 đến 4 hashtag, luôn có #FarmBase.
6. Không được: bịa số liệu, hứa hẹn kết quả, nói xấu đối thủ, đăng thông tin cá nhân của bà con.
7. Liên hệ cuối bài: (ghi số điện thoại, Zalo, website của Trang).`;

async function viewRules() {
  layout('quy-dinh', 'Quy định đăng bài', 'Văn phong chung cho mọi bài; AI viết bài luôn làm theo quy định này', '<div class="muted">Đang tải…</div>');
  const d = await api('/api/rules');
  const meta = d.updated_at ? `Cập nhật ${fmtTime(d.updated_at)}${d.updated_by_name ? ` bởi ${esc(d.updated_by_name)}` : ''}` : 'Chưa có quy định';
  document.getElementById('view').innerHTML = `<div class="card">
    <p class="muted small" style="margin-top:0">${meta}</p>
    ${d.can_edit ? `<form id="rf" novalidate>
      <label for="rules">Quy định (xưng hô, giọng văn, độ dài, hashtag, từ cấm, thông tin liên hệ…)</label>
      <textarea id="rules" rows="16" maxlength="8000" placeholder="${esc(RULES_SAMPLE)}">${esc(d.text)}</textarea>
      <div class="muted small" id="rcnt"></div>
      <label for="rcontact">Liên hệ cuối bài (AI luôn gắn đúng dòng này, không tự viết số khác)</label>
      <input id="rcontact" maxlength="500" placeholder="Ví dụ: Hotline BVI: 0944 374 068 · Website: https://farmbase.vn" value="${esc(d.contact || '')}">
      <label for="rtags">Hashtag được dùng (AI chỉ chọn trong danh sách này, luôn có #FarmBase)</label>
      <input id="rtags" maxlength="600" placeholder="#FarmBase #BVI #MaSoVungTrong" value="${esc(d.hashtags || '')}">
      <div class="muted small">Sau khi AI viết, hệ thống tự bỏ số điện thoại, website, hashtag AI tự đặt ra, giới hạn số biểu tượng cảm xúc theo quy định, rồi gắn dòng liên hệ và 2 đến 4 hashtag ở trên vào cuối bài.</div>
      <div id="rmsg"></div>
      <div class="actions">${d.text ? '' : '<button type="button" class="btn ghost" id="sample">Dùng mẫu gợi ý</button>'}<button type="submit" class="btn">Lưu quy định</button></div>
    </form>` : `<div class="rules">${d.text ? esc(d.text) : '<span class="muted">Quản lý chưa soạn quy định.</span>'}</div>${d.contact || d.hashtags ? `<p class="small"><b>Liên hệ cuối bài:</b> ${esc(d.contact || '(chưa có)')}<br><b>Hashtag:</b> ${esc(d.hashtags || '(chưa có)')}</p>` : ''}`}
  </div>`;
  renderPageStyles();
  const f = document.getElementById('rf');
  if (!f) return;
  const cnt = document.getElementById('rcnt');
  const upd = () => (cnt.textContent = `${f.rules.value.length}/8000 ký tự`);
  f.rules.oninput = upd; upd();
  const sample = document.getElementById('sample');
  if (sample) sample.onclick = () => { f.rules.value = RULES_SAMPLE; upd(); f.rules.focus(); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/api/rules', { method: 'PUT', body: { text: f.rules.value, contact: f.rcontact.value, hashtags: f.rtags.value } }); toast('Đã lưu quy định'); viewRules(); }
    catch (err) { document.getElementById('rmsg').innerHTML = `<div class="alert err">${esc(err.message)}</div>`; }
  };
}

async function renderPageStyles() {
  const view = document.getElementById('view');
  const box = document.createElement('div');
  box.className = 'card'; box.id = 'pstyles'; box.style.marginTop = '16px';
  box.innerHTML = '<div class="muted">Đang tải thiết lập từng Fanpage…</div>';
  view.appendChild(box);
  const d = await loadStyles(true);
  if (!d.pages.length) { box.innerHTML = '<p class="muted" style="margin:0">Chưa có Fanpage nào để thiết lập.</p>'; return; }
  const ed = d.can_edit;
  box.innerHTML = `<h2 style="margin-top:0">Thiết lập theo từng Fanpage</h2>
    <p class="muted small">Khi soạn một bài cho nhiều Trang, mỗi Trang tự gắn phần cuối bài riêng dưới đây. Trang để trống thì dùng liên hệ và hashtag chung ở trên. "Lưu ý nội dung" giúp AI chỉnh bài cho hợp từng Trang.</p>
    <div class="pslist">${d.pages.map((p) => { const s = p.style || {}; return `<details class="pstyle" ${d.pages.length === 1 ? 'open' : ''}><summary><b>${esc(p.name)}</b> ${s.community ? '<span class="badge">Trang cộng đồng</span> ' : ''}<span class="muted small">${s.hotline || s.hashtags || s.cta ? 'Đã thiết lập' : 'Dùng thiết lập chung'}</span></summary>
      <form data-ps="${esc(p.id)}" novalidate>
        <label class="check"><input type="checkbox" name="community" ${s.community ? 'checked' : ''} ${ed ? '' : 'disabled'}> Trang cộng đồng</label>
        <div class="muted small">Bật: cuối bài chỉ gắn hashtag, không gắn lời kêu gọi, hotline, website; clip bật sẵn nhãn AI và phải chọn nhóm khách; cảnh báo khi bài có tên công ty, giá hoặc số điện thoại.</div>
        <label>Lời kêu gọi (call-to-action)</label><input name="cta" maxlength="300" placeholder="Ví dụ: 👉 Nhắn tin cho Trang để đăng ký tham gia" value="${esc(s.cta || '')}" ${ed ? '' : 'disabled'}>
        <label>Hotline</label><input name="hotline" maxlength="200" placeholder="Ví dụ: Hotline BVI: 0944 374 068" value="${esc(s.hotline || '')}" ${ed ? '' : 'disabled'}>
        <label>Website</label><input name="website" maxlength="200" placeholder="https://farmbase.vn" value="${esc(s.website || '')}" ${ed ? '' : 'disabled'}>
        <label>Hashtag</label><input name="hashtags" maxlength="600" placeholder="#FarmBase #MaSoVungTrong" value="${esc(s.hashtags || '')}" ${ed ? '' : 'disabled'}>
        <label>Lưu ý nội dung cho Trang này</label><textarea name="note" rows="3" maxlength="1500" placeholder="Ví dụ: Trang hướng tới bà con nông dân, lời lẽ gần gũi; nhấn mạnh tập huấn miễn phí; không nói về giá." ${ed ? '' : 'disabled'}>${esc(s.note || '')}</textarea>
        <div class="muted small">Xem trước phần cuối bài:</div><pre class="pfoot">${esc(pageFooter(d, p.id) || '(trống)')}</pre>
        ${ed ? '<div class="actions"><button type="submit" class="btn sm">Lưu cho Trang này</button></div>' : ''}
      </form></details>`; }).join('')}</div>`;
  box.querySelectorAll('form[data-ps]').forEach((fm) => {
    const prev = fm.querySelector('.pfoot');
    const live = () => { const tmp = { ...d, pages: d.pages.map((p) => (p.id === fm.dataset.ps ? { ...p, style: { cta: fm.cta.value, hotline: fm.hotline.value, website: fm.website.value, hashtags: fm.hashtags.value, community: fm.community.checked } } : p)) }; prev.textContent = pageFooter(tmp, fm.dataset.ps) || '(trống)'; };
    fm.querySelectorAll('input').forEach((i) => (i.oninput = live));
    fm.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api(`/api/styles/${encodeURIComponent(fm.dataset.ps)}`, { method: 'PUT', body: { cta: fm.cta.value, hotline: fm.hotline.value, website: fm.website.value, hashtags: fm.hashtags.value, note: fm.note.value, community: fm.community.checked } });
        toast('Đã lưu thiết lập Trang'); stylesCache = null;
      } catch (err) { toast(err.message); }
    };
  });
}

// ---------- Bài đăng ----------
const postState = { page: 'all', sort: 'new', posts: [], after: null, errors: [] };

function postCard(p, showPage) {
  const time = fmtTime(p.created_time);
  return `<article class="post">
    ${p.picture ? `<img class="thumb" src="${esc(p.picture)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<div class="thumb empty"></div>'}
    <div class="grow">
      <div class="muted small ellipsis">${showPage ? `<b>${esc(p.page_name)}</b> · ` : ''}${time}</div>
      <div class="msg">${p.message ? esc(p.message) : '<span class="muted">(Bài không có chữ)</span>'}</div>
      <div class="metrics">
        <span title="Cảm xúc (thích, yêu thích…)">👍 <b>${fmtNum(p.reactions)}</b> cảm xúc</span>
        <span title="Bình luận">💬 <b>${fmtNum(p.comments)}</b> bình luận</span>
        <span title="Chia sẻ">↗ <b>${fmtNum(p.shares)}</b> chia sẻ</span>
        ${p.permalink_url ? `<a href="${esc(p.permalink_url)}" target="_blank" rel="noopener">Xem trên Facebook</a>` : ''}
      </div>
    </div></article>`;
}

function renderPosts() {
  const list = [...postState.posts];
  if (postState.sort === 'top') list.sort((a, b) => b.engagement - a.engagement);
  const sum = (k) => list.reduce((s, p) => s + (p[k] || 0), 0);
  const n = list.length;
  const avg = n ? Math.round(sum('engagement') / n) : 0;
  const all = postState.page === 'all';
  const errs = postState.errors.map((e) => `<div class="alert err">${esc(e.page_name)}: ${esc(e.message)}</div>`).join('');
  document.getElementById('posts').innerHTML = `${errs}
    <div class="grid stats4">
      <div class="card stat"><div class="muted small">Số bài đang xem</div><div class="n">${fmtNum(n)}</div></div>
      <div class="card stat"><div class="muted small">Tổng cảm xúc</div><div class="n">${fmtNum(sum('reactions'))}</div></div>
      <div class="card stat"><div class="muted small">Tổng bình luận</div><div class="n">${fmtNum(sum('comments'))}</div></div>
      <div class="card stat"><div class="muted small">Tổng chia sẻ</div><div class="n">${fmtNum(sum('shares'))}</div></div>
    </div>
    <p class="muted small">Trung bình ${fmtNum(avg)} tương tác mỗi bài. Số liệu lấy trực tiếp từ Facebook lúc tải trang.</p>
    <div class="card">${n ? list.map((p) => postCard(p, all)).join('') : '<p class="muted" style="margin:0">Chưa có bài đăng nào.</p>'}</div>
    ${!all && postState.after ? '<div class="row" style="justify-content:center;margin-top:16px"><button class="btn ghost" id="more">Tải thêm bài</button></div>' : ''}`;
  const more = document.getElementById('more');
  if (more) more.onclick = async () => {
    more.disabled = true; more.textContent = 'Đang tải…';
    try {
      const d = await api(`/api/pages/${encodeURIComponent(postState.page)}/posts?limit=25&after=${encodeURIComponent(postState.after)}`);
      postState.posts.push(...d.posts); postState.after = d.after; renderPosts();
    } catch (e) { toast(e.message); more.disabled = false; more.textContent = 'Tải thêm bài'; }
  };
}

async function loadPosts() {
  const box = document.getElementById('posts');
  box.innerHTML = '<div class="muted">Đang tải bài đăng từ Facebook…</div>';
  try {
    if (postState.page === 'all') {
      const d = await api('/api/posts?limit=10');
      Object.assign(postState, { posts: d.posts, after: null, errors: d.errors || [] });
    } else {
      const d = await api(`/api/pages/${encodeURIComponent(postState.page)}/posts?limit=25`);
      Object.assign(postState, { posts: d.posts, after: d.after, errors: [] });
    }
    renderPosts();
  } catch (e) {
    box.innerHTML = `<div class="alert err">${esc(e.message)}</div>`;
  }
}

async function viewPosts(q) {
  layout('bai-dang', 'Bài đăng', 'Bài đã đăng và số tương tác theo từng Fanpage', '<div class="muted">Đang tải…</div>');
  const { pages } = await api('/api/pages');
  const usable = pages.filter((p) => p.status !== 'disconnected');
  if (!usable.length) {
    document.getElementById('view').innerHTML = `<div class="card"><p class="muted" style="margin:0">${me.role === 'owner'
      ? 'Chưa có Fanpage nào. Vào mục Fanpage và bấm "Kết nối Fanpage" trước.' : 'Quý khách chưa được giao Fanpage nào.'}</p></div>`;
    return;
  }
  const want = q.get('trang');
  postState.page = want && usable.some((p) => p.id === want) ? want : (usable.length === 1 ? usable[0].id : 'all');
  document.getElementById('view').innerHTML = `
    <div class="card filters">
      <div><label for="pg">Fanpage</label><select id="pg">
        ${usable.length > 1 ? '<option value="all">Tất cả Fanpage (10 bài mới nhất mỗi Trang)</option>' : ''}
        ${usable.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></div>
      <div><label for="sort">Sắp xếp</label><select id="sort">
        <option value="new">Mới nhất</option><option value="top">Nhiều tương tác nhất</option></select></div>
      <div class="end"><button class="btn ghost" id="reload">Tải lại</button></div>
    </div>
    <div id="posts"></div>`;
  const pg = document.getElementById('pg');
  const sort = document.getElementById('sort');
  pg.value = postState.page; sort.value = postState.sort;
  pg.onchange = () => { postState.page = pg.value; loadPosts(); };
  sort.onchange = () => { postState.sort = sort.value; renderPosts(); };
  document.getElementById('reload').onclick = loadPosts;
  await loadPosts();
}

// ---------- Báo cáo hiệu quả Fanpage ----------
const repState = { page: '', days: 30, group: 'day', metric: 'messages_in', heat: 'all' };
// Chỉ số vẽ biểu đồ: [khóa, nhãn, cách lấy giá trị từ một ngày]
const REP_SERIES = [
  ['messages_in', 'Tin nhắn từ khách', (d) => d.messages_in],
  ['comments_in', 'Bình luận của khách', (d) => d.comments_in],
  ['new_chats', 'Khách nhắn mới', (d) => d.new_chats],
  ['replies', 'Trả lời của Trang', (d) => d.replies],
  ['engagement', 'Tương tác bài đăng', (d) => d.reactions + d.post_comments + d.shares + (d.post_views || 0)],
  ['post_views', 'Lượt xem bài, Reels, video', (d) => d.post_views || 0],
  ['page_post_engagements', 'Tương tác với nội dung', (d) => d.insights.page_post_engagements],
  ['page_impressions_unique', 'Người tiếp cận', (d) => d.insights.page_impressions_unique],
  ['page_media_view', 'Lượt xem nội dung', (d) => d.insights.page_media_view],
  ['page_views_total', 'Lượt xem Trang', (d) => d.insights.page_views_total],
  ['page_total_actions', 'Lượt nhấp nút liên hệ', (d) => d.insights.page_total_actions],
  ['page_daily_follows_unique', 'Người theo dõi mới', (d) => d.insights.page_daily_follows_unique],
];
const fmtDur = (s) => (s === null || s === undefined ? '–' : s < 60 ? `${s} giây` : s < 3600 ? `${Math.round(s / 60)} phút` : `${(s / 3600).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} giờ`);
const ddmm = (k) => `${k.slice(8, 10)}/${k.slice(5, 7)}`;
// So với kỳ trước: mũi tên và phần trăm (chữ màu chữ thường, không dùng màu để báo tốt xấu).
const delta = (cur, prev) => {
  if (prev === null || prev === undefined) return '';
  if (!prev) return cur ? '<span class="delta">kỳ trước 0</span>' : '';
  const p = Math.round(((cur - prev) / prev) * 100);
  return `<span class="delta">${p > 0 ? '▲' : p < 0 ? '▼' : '='} ${Math.abs(p)}% so với kỳ trước</span>`;
};

// Gộp theo tuần (bắt đầu thứ Hai).
function groupWeeks(daily) {
  const weeks = [];
  for (const d of daily) {
    const dt = new Date(`${d.date}T00:00:00Z`);
    const mon = new Date(dt.getTime() - ((dt.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
    let w = weeks[weeks.length - 1];
    if (!w || w.key !== mon) { w = { key: mon, date: d.date, end: d.date, days: [] }; weeks.push(w); }
    w.end = d.date; w.days.push(d);
  }
  return weeks;
}

// ---------- Nguồn nội dung: website và Fanpage để chọn bài chia sẻ hoặc cho AI viết lại ----------
const SRC_TYPE = { article: 'Bài viết', post: 'Bài đăng', video: 'Video' };
let srcState = { id: null, type: '', kw: (() => { try { return localStorage.getItem('fbsKw') || ''; } catch { return ''; } })() };
let srcCache = { key: '', items: [], errors: [] };
// Bỏ dấu để tìm "sau rieng" vẫn khớp "sầu riêng".
const fold = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
const kwList = (t) => String(t || '').split(/[,;\n]/).map((k) => fold(k).trim()).filter(Boolean);
async function viewSources() {
  layout('nguon-noi-dung', 'Nguồn nội dung', 'Xem bài viết, bài đăng, video từ website và Fanpage để chia sẻ hoặc cho AI viết bài mới', '<div class="muted">Đang tải…</div>', '<button class="btn" id="addsrc">Thêm nguồn</button>');
  const [{ sources, ai_provider }, { pages }] = await Promise.all([api('/api/sources'), api('/api/pages')]);
  const usable = pages.filter((p) => p.status !== 'disconnected');
  const v = document.getElementById('view');
  const aiNote = ai_provider
    ? `<div class="muted small">AI đang dùng: <b>${esc(ai_provider)}</b>.</div>`
    : `<div class="muted small">Chưa bật AI.${me.role === 'owner' ? ' Để dùng Claude hoặc DeepSeek, Quý khách thêm biến bí mật ANTHROPIC_API_KEY hoặc DEEPSEEK_API_KEY trong Cloudflare (Worker farmbase-social, Settings, Variables and Secrets).' : ''}</div>`;
  if (!sources.length) {
    v.innerHTML = `<div class="card"><p style="margin-top:0">Chưa có nguồn nào. Bấm <b>Thêm nguồn</b> để thêm tin tức theo từ khóa (ví dụ sầu riêng), website hoặc Fanpage đã kết nối.</p>${aiNote}</div>`;
  } else {
    if (srcState.id !== 'all' && !sources.some((s) => String(s.id) === String(srcState.id))) srcState.id = sources.length > 1 ? 'all' : sources[0].id;
    v.innerHTML = `<div class="card filters fsrc">
        <div><label for="ssel">Nguồn</label><select id="ssel">${sources.length > 1 ? `<option value="all">Tất cả nguồn (${sources.length})</option>` : ''}${sources.map((s) => `<option value="${s.id}">${{ fanpage: 'Fanpage: ', news: 'Tin tức: ' }[s.kind] || 'Website: '}${esc(s.name)}</option>`).join('')}</select></div>
        <div><label for="stype">Loại</label><select id="stype"><option value="">Tất cả</option><option value="article">Bài viết</option><option value="post">Bài đăng</option><option value="video">Video</option></select></div>
        <div class="kw"><label for="skw">Từ khóa</label><input id="skw" type="search" placeholder="Ví dụ: sầu riêng, truy xuất nguồn gốc" value="${esc(srcState.kw)}"></div>
        <div class="end row"><button class="btn ghost" id="sreload">Tải lại</button>${me.role === 'owner' || me.role === 'manager' ? '<button class="btn ghost danger" id="srm">Bỏ nguồn</button>' : ''}</div></div>
      <div class="card">${aiNote}<div class="muted small">Chia sẻ: AI viết lời giới thiệu ngắn kèm liên kết bài gốc. AI viết bài: AI đọc bài gốc và viết bài mới, cuối bài luôn ghi "Nguồn:". Bài chỉ lên Fanpage sau khi Quý khách duyệt.</div></div>
      <div id="sitems"></div>`;
    const sel = document.getElementById('ssel'); const ty = document.getElementById('stype'); const kw = document.getElementById('skw');
    const rm = document.getElementById('srm');
    const syncRm = () => { if (rm) rm.disabled = srcState.id === 'all'; };
    sel.value = String(srcState.id); ty.value = srcState.type; syncRm();
    sel.onchange = () => { srcState.id = sel.value; syncRm(); loadSourceItems(usable, sources); };
    ty.onchange = () => { srcState.type = ty.value; renderSourceItems(usable); };
    let t;
    kw.oninput = () => { clearTimeout(t); t = setTimeout(() => { srcState.kw = kw.value; try { localStorage.setItem('fbsKw', kw.value); } catch {} renderSourceItems(usable); }, 250); };
    document.getElementById('sreload').onclick = () => { srcCache.key = ''; loadSourceItems(usable, sources); };
    if (rm) rm.onclick = () => removeSource(sources.find((s) => String(s.id) === String(srcState.id)));
    loadSourceItems(usable, sources);
  }
  document.getElementById('addsrc').onclick = () => openAddSource(usable);
}

function openAddSource(pages) {
  modal(`<h2>Thêm nguồn nội dung</h2>
    <form id="sf" novalidate>
      <label>Loại nguồn</label>
      <div class="pick"><label class="check"><input type="radio" name="kind" value="news" checked> Tin tức theo từ khóa</label><label class="check"><input type="radio" name="kind" value="website"> Website</label><label class="check"><input type="radio" name="kind" value="fanpage"> Fanpage đã kết nối</label></div>
      <div id="sfn"><label for="skey">Từ khóa</label><input id="skey" maxlength="100" placeholder="Ví dụ: sầu riêng">
        <label for="ssite">Chỉ lấy từ báo, website (không bắt buộc)</label><input id="ssite" placeholder="Ví dụ: nongnghiepmoitruong.vn">
        <div class="muted small">Hệ thống tìm tin mới trong ${15} ngày gần nhất trên các báo (qua Bing News), có ảnh và liên kết bài gốc. Bài trên Fanpage của báo thường lấy từ website của báo, nên Quý khách nhập website báo để lấy cùng nội dung.</div></div>
      <div id="sfw" hidden><label for="surl">Địa chỉ website</label><input id="surl" type="url" placeholder="https://farmbase.vn">
        <div class="muted small">Hệ thống tự tìm RSS hoặc dữ liệu bài viết công khai của website. Có thể dán thẳng địa chỉ RSS.</div></div>
      <div id="sfp" hidden><label for="spg">Fanpage</label>${pages.length ? `<select id="spg">${pages.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>` : '<div class="muted">Chưa có Fanpage nào được kết nối.</div>'}
        <div class="muted small">Facebook chỉ cho đọc bài của Fanpage mà Quý khách quản lý và đã kết nối vào hệ thống.</div></div>
      <div id="sfmsg"></div>
      <div class="actions"><button type="button" class="btn ghost" data-close>Hủy</button><button type="button" class="btn" id="sfgo">Thêm</button></div>
    </form>`, (m, close) => {
    const f = m.querySelector('#sf');
    const sw = () => { const k = f.querySelector('input[name=kind]:checked').value; m.querySelector('#sfw').hidden = k !== 'website'; m.querySelector('#sfp').hidden = k !== 'fanpage'; m.querySelector('#sfn').hidden = k !== 'news'; };
    f.querySelectorAll('input[name=kind]').forEach((r) => (r.onchange = sw));
    m.querySelector('[data-close]').onclick = close;
    m.querySelector('#sfgo').onclick = async (e) => {
      const kind = f.querySelector('input[name=kind]:checked').value;
      const body = kind === 'website' ? { kind, url: f.surl.value.trim() } : kind === 'news' ? { kind, keyword: f.skey.value.trim(), site: f.ssite.value.trim() } : { kind, page_id: f.spg?.value };
      if (kind === 'news' && !body.keyword) { m.querySelector('#sfmsg').innerHTML = '<div class="alert err">Vui lòng nhập từ khóa.</div>'; return; }
      const box = m.querySelector('#sfmsg');
      if (kind === 'website' && !body.url) { box.innerHTML = '<div class="alert err">Vui lòng nhập địa chỉ website.</div>'; return; }
      if (kind === 'fanpage' && !body.page_id) { box.innerHTML = '<div class="alert err">Chưa có Fanpage để chọn.</div>'; return; }
      e.target.disabled = true; box.innerHTML = '<div class="muted small">Đang kiểm tra nguồn…</div>';
      try { const r = await api('/api/sources', { method: 'POST', body }); srcState.id = r.id; close(); toast('Đã thêm nguồn'); viewSources(); }
      catch (err) { box.innerHTML = `<div class="alert err">${esc(err.message)}</div>`; e.target.disabled = false; }
    };
  });
}

async function removeSource(s) {
  if (!s) return;
  if (!(await confirmBox('Bỏ nguồn này?', `"${s.name}" sẽ không còn trong danh sách nguồn. Bài trên website và Fanpage không bị ảnh hưởng.`, 'Bỏ nguồn', true))) return;
  try { await api(`/api/sources/${s.id}`, { method: 'DELETE' }); srcState.id = null; toast('Đã bỏ nguồn'); viewSources(); } catch (e) { toast(e.message); }
}

async function loadSourceItems(pages, sources) {
  const box = document.getElementById('sitems');
  if (!box) return;
  const list = srcState.id === 'all' ? sources : sources.filter((s) => String(s.id) === String(srcState.id));
  const key = list.map((s) => s.id).join(',');
  if (srcCache.key !== key) {
    box.innerHTML = `<div class="muted">Đang đọc nội dung${list.length > 1 ? ` từ ${list.length} nguồn` : ''}…</div>`;
    const res = await Promise.allSettled(list.map((s) => api(`/api/sources/${encodeURIComponent(s.id)}/items`, { quiet: true })));
    const items = []; const errors = [];
    res.forEach((r, i) => {
      if (r.status === 'fulfilled') r.value.items.forEach((it) => items.push({ ...it, src: list[i].name }));
      else errors.push(`${list[i].name}: ${r.reason.message}`);
    });
    items.sort((a, b) => (b.date || 0) - (a.date || 0));
    const seen = new Set();
    srcCache = { key, items: items.filter((it) => (seen.has(it.url) ? false : seen.add(it.url))), errors };
  }
  await loadShared();
  renderSourceItems(pages);
}

// Liên kết đã có bài ở Fanpage nào (chia sẻ hoặc AI viết lại có "Nguồn:"), để không đăng trùng.
let srcShared = { at: 0, items: {} };
const POST_ST = { published: 'Đã đăng', scheduled: 'Hẹn', pending: 'Chờ duyệt', draft: 'Nháp', failed: 'Lỗi' };
const normUrl = (u) => String(u || '').trim().replace(/[.,;!?]+$/, '').replace(/#.*$/, '').replace(/\/+$/, '').replace(/^http:/, 'https:').toLowerCase();
async function loadShared(force) {
  if (!force && Date.now() - srcShared.at < 60000) return;
  try { srcShared = { at: Date.now(), items: (await api('/api/content/shared', { quiet: true })).items }; } catch { /* bỏ qua */ }
}
function renderSourceItems(pages) {
  const box = document.getElementById('sitems');
  if (!box) return;
  const kws = kwList(srcState.kw);
  const many = srcState.id === 'all';
  const items = srcCache.items.filter((i) => (!srcState.type || i.type === srcState.type)
    && (!kws.length || kws.some((k) => fold(`${i.title} ${i.summary}`).includes(k))));
  const err = srcCache.errors.length ? `<div class="alert err small">Không đọc được: ${srcCache.errors.map(esc).join('; ')}</div>` : '';
  const head = kws.length ? `<div class="muted small srccount">Có <b>${items.length}</b> bài khớp từ khóa (${kws.length > 1 ? 'chứa một trong các từ' : 'chứa từ'} đã nhập), trong ${srcCache.items.length} bài mới nhất.</div>` : '';
  if (!items.length) { box.innerHTML = `${err}${head}<div class="card"><p class="muted" style="margin:0">${kws.length ? 'Chưa có bài nào khớp từ khóa. Quý khách thử từ khóa khác hoặc chọn "Tất cả nguồn".' : 'Chưa có nội dung phù hợp.'}</p></div>`; return; }
  const posted = (it) => (srcShared.items[normUrl(it.url)] || []);
  box.innerHTML = `${err}${head}<div class="srcgrid">${items.map((it, i) => `<article class="srcitem${posted(it).length ? ' posted' : ''}">
      ${it.image ? `<img src="${esc(it.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<div class="noimg"></div>'}
      <div class="sbody"><div class="muted small"><span class="tag">${SRC_TYPE[it.type] || 'Bài viết'}</span> ${it.date ? fmtTime(it.date) : ''}</div>${many || it.publisher ? `<div class="muted small">${esc([it.publisher, many ? it.src : ''].filter(Boolean).join(' · '))}</div>` : ''}
        <h3>${esc(it.title)}</h3><p class="muted small">${esc(it.summary || '')}</p>
        ${posted(it).length ? `<div class="sposted small">✓ Đã có bài: ${posted(it).map((x) => `<b>${esc(x.page_name)}</b> <span class="muted">(${esc(POST_ST[x.status] || x.status)} ${fmtTime(x.at)})</span>`).join(', ')}</div>` : ''}</div>
      <div class="row sact"><button class="btn sm" data-share="${i}">Chia sẻ</button><button class="btn ghost sm" data-rew="${i}">AI viết bài</button><a class="btn ghost sm" href="${esc(it.url)}" target="_blank" rel="noopener">Mở</a></div>
    </article>`).join('')}</div>`;
  const run = (it, mode) => {
    if (!pages.length) return toast(me.role === 'owner' ? 'Vui lòng kết nối Fanpage trước' : 'Quý khách chưa được giao Fanpage nào');
    modal(`<h2>${mode === 'share' ? 'Chia sẻ bài này' : 'AI viết bài mới từ bài này'}</h2>
      <p class="muted small">${esc(it.title)}</p>
      ${posted(it).length ? `<div class="alert warn small">Bài này đã có ở: ${posted(it).map((x) => `${esc(x.page_name)} (${esc(POST_ST[x.status] || x.status)} ${fmtTime(x.at)})`).join(', ')}. Chọn Fanpage khác để tránh đăng trùng.</div>` : ''}
      <label>Đăng lên Fanpage</label><div class="pick">${pages.map((p) => `<label class="check"><input type="checkbox" name="wpg" value="${esc(p.id)}" ${pages.length === 1 ? 'checked' : ''}> ${esc(p.name)}</label>`).join('')}</div>
      ${mode === 'rewrite' ? '<label for="wlen">Độ dài</label><select id="wlen"><option value="ngan">Ngắn</option><option value="vua" selected>Vừa</option><option value="dai">Dài</option></select>' : ''}
      <div id="wmsg"></div>
      <div class="actions"><button type="button" class="btn ghost" data-close>Hủy</button><button type="button" class="btn" id="wgo">Viết bằng AI</button></div>`, (m, close) => {
      m.querySelector('[data-close]').onclick = close;
      m.querySelector('#wgo').onclick = async (e) => {
        const page_ids = [...m.querySelectorAll('input[name=wpg]:checked')].map((x) => x.value);
        const box2 = m.querySelector('#wmsg');
        if (!page_ids.length) { box2.innerHTML = '<div class="alert err">Vui lòng chọn ít nhất một Fanpage.</div>'; return; }
        e.target.disabled = true; box2.innerHTML = '<div class="muted small">AI đang viết, khoảng 10 đến 30 giây…</div>';
        try {
          const [r, c] = await Promise.all([
            api('/api/sources/write', { method: 'POST', body: { url: it.url, title: it.title, summary: it.summary, mode, length: m.querySelector('#wlen')?.value || 'vua', page_ids } }),
            api('/api/content?status=draft').catch(() => ({})),
          ]);
          close();
          srcShared.at = 0;
          const chosen = pages.filter((p) => page_ids.includes(p.id));
          const isFb = /facebook\.com/.test(it.url);
          openContentForm(chosen, null, { can_create: true, can_approve: me.role === 'owner' || me.role === 'manager', media_enabled: !!c.media_enabled },
            { message: r.body ?? r.text, link: r.link || '', image_url: mode === 'rewrite' && it.image && !isFb ? it.image : '' });
          toast('AI đã viết xong. Quý khách đọc lại trước khi lưu hoặc đăng.');
        } catch (err) { box2.innerHTML = `<div class="alert err">${esc(err.message)}</div>`; e.target.disabled = false; }
      };
    });
  };
  box.querySelectorAll('[data-share]').forEach((b) => (b.onclick = () => run(items[Number(b.dataset.share)], 'share')));
  box.querySelectorAll('[data-rew]').forEach((b) => (b.onclick = () => run(items[Number(b.dataset.rew)], 'rewrite')));
}

async function viewReport() {
  layout('bao-cao', 'Báo cáo', 'Hiệu quả tương tác, tin nhắn, bình luận của từng Fanpage theo ngày, theo tuần', '<div class="muted">Đang tải…</div>');
  const { pages } = await api('/api/pages');
  const usable = pages.filter((p) => p.status !== 'disconnected');
  const v = document.getElementById('view');
  if (!usable.length) { v.innerHTML = '<div class="card"><p class="muted" style="margin:0">Chưa có Fanpage nào để báo cáo.</p></div>'; return; }
  if (!usable.some((p) => p.id === repState.page)) repState.page = usable[0].id;
  v.innerHTML = `<div class="card filters f3">
      <div><label for="rpg">Fanpage</label><select id="rpg">${usable.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></div>
      <div><label for="rdays">Khoảng thời gian</label><select id="rdays">${[7, 15, 30, 90].map((n) => `<option value="${n}">${n} ngày gần nhất</option>`).join('')}</select></div>
      <div><label for="rgrp">Xem theo</label><select id="rgrp"><option value="day">Ngày</option><option value="week">Tuần</option></select></div>
      <div class="end"><button class="btn ghost" id="reload">Tải lại</button></div></div><div id="rep"></div>`;
  const pg = document.getElementById('rpg'); const dy = document.getElementById('rdays'); const gr = document.getElementById('rgrp');
  pg.value = repState.page; dy.value = String(repState.days); gr.value = repState.group;
  let data = null;
  const load = async () => {
    const box = document.getElementById('rep');
    box.innerHTML = '<div class="muted">Đang tổng hợp số liệu…</div>';
    try { data = await api(`/api/report?page_id=${encodeURIComponent(repState.page)}&days=${repState.days}`, { quiet: true }); } catch (e) { box.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; return; }
    renderReport(data);
  };
  pg.onchange = () => { repState.page = pg.value; load(); };
  dy.onchange = () => { repState.days = Number(dy.value); load(); };
  gr.onchange = () => { repState.group = gr.value; if (data) renderReport(data); };
  document.getElementById('reload').onclick = load;
  await load();
}

function renderReport(d) {
  const box = document.getElementById('rep');
  const ib = d.inbox; const pv = d.inbox_prev; const m = d.metrics;
  const has = (k) => m[k] !== undefined;
  const stat = (label, n, sub) => `<div class="card stat"><div class="muted small">${label}</div><div class="n">${n}</div><div class="muted small">${sub || '&nbsp;'}</div></div>`;
  const insightCards = ['page_post_engagements', 'page_impressions_unique', 'page_media_view', 'page_views_total', 'page_total_actions']
    .filter(has).map((k) => stat(esc(m[k].label), fmtNum(m[k].total), delta(m[k].total, m[k].prev))).join('');
  const series = REP_SERIES.filter(([k]) => !k.startsWith('page_') || has(k));
  if (!series.some(([k]) => k === repState.metric)) repState.metric = 'messages_in';
  const [mk, ml, mf] = series.find(([k]) => k === repState.metric);
  const periods = repState.group === 'week'
    ? groupWeeks(d.daily).map((w) => ({ label: `${ddmm(w.date)}–${ddmm(w.end)}`, sum: (f) => w.days.reduce((s, x) => s + (f(x) || 0), 0), days: w.days }))
    : d.daily.map((x) => ({ label: ddmm(x.date), sum: (f) => f(x) || 0, days: [x] }));
  const vals = periods.map((p) => p.sum(mf));
  const max = Math.max(0, ...vals);
  const chips = series.map(([k, l]) => `<button class="chip ${k === mk ? 'on' : ''}" data-m="${k}">${l}</button>`).join('');
  const chart = `<div class="card"><h2>${esc(ml)} theo ${repState.group === 'week' ? 'tuần' : 'ngày'}</h2><div class="chips">${chips}</div>
    <div class="bars ${periods.length > 40 ? 'dense' : ''}" role="img" aria-label="${esc(ml)}, cao nhất ${fmtNum(max)}">${periods.map((p, i) => `<div class="bar" tabindex="0" data-tip="${esc(p.label)}: ${fmtNum(vals[i])}"><span style="height:${max ? Math.max(vals[i] ? 2 : 0, Math.round((vals[i] / max) * 100)) : 0}%"></span></div>`).join('')}</div>
    <div class="row between muted small" style="flex-wrap:nowrap"><span>${esc(periods[0].label)}</span><span>Cao nhất ${fmtNum(max)}</span><span>${esc(periods[periods.length - 1].label)}</span></div></div>`;
  const cols = [
    ['Tin nhắn', (x) => x.messages_in], ['Bình luận', (x) => x.comments_in], ['Khách mới', (x) => x.new_chats + x.new_commenters], ['Trả lời', (x) => x.replies],
    ['Bài đăng', (x) => x.posts], ['Lượt xem bài', (x) => x.post_views || 0], ['Tương tác bài', (x) => x.reactions + x.post_comments + x.shares + (x.post_views || 0)],
    ...['page_post_engagements', 'page_impressions_unique', 'page_media_view', 'page_total_actions', 'page_daily_follows_unique'].filter(has).map((k) => [REP_SERIES.find(([s]) => s === k)[1], (x) => x.insights[k]]),
  ];
  const table = `<details class="card" ${window.innerWidth >= 900 ? 'open' : ''}><summary><h2 style="display:inline">Bảng số liệu theo ${repState.group === 'week' ? 'tuần' : 'ngày'}</h2></summary><div class="tscroll"><table class="cards rep"><thead><tr><th>${repState.group === 'week' ? 'Tuần' : 'Ngày'}</th>${cols.map(([l]) => `<th>${esc(l)}</th>`).join('')}</tr></thead><tbody>
    ${[...periods].reverse().map((p) => `<tr><td><b>${esc(p.label)}</b></td>${cols.map(([l, f]) => `<td data-l="${esc(l)}">${fmtNum(p.sum(f))}</td>`).join('')}</tr>`).join('')}
    <tr class="total"><td><b>Tổng</b></td>${cols.map(([l, f]) => `<td data-l="${esc(l)}"><b>${fmtNum(d.daily.reduce((s, x) => s + (f(x) || 0), 0))}</b></td>`).join('')}</tr></tbody></table></div></details>`;
  const insightErr = Object.keys(m).length === 0 && d.errors.some((e) => e.source.startsWith('page_'));
  const notes = [
    d.inbox_since ? `Tin nhắn, bình luận được hệ thống ghi nhận từ ${fmtTime(d.inbox_since)} (lúc bật nhận tin tự động); trước đó chưa có số liệu.` : 'Hệ thống chưa ghi nhận tin nhắn, bình luận nào của Fanpage này.',
    'Tương tác bài đăng là tổng lượt xem, cảm xúc (thích), bình luận, chia sẻ của các bài viết, video, Reels đăng trong ngày đó (tính đến hiện tại). Lượt xem Reels là số lượt phát.',
    insightErr ? 'Chưa lấy được lượt xem, người tiếp cận, người theo dõi mới từ Facebook: Chủ hệ thống cần kết nối lại Fanpage để cấp thêm quyền xem thống kê Trang.' : '',
    d.errors.some((e) => e.source === 'posts') ? `Chưa lấy được bài đăng: ${esc(d.errors.find((e) => e.source === 'posts').message)}` : '',
  ].filter(Boolean).map((t) => `<li>${t}</li>`).join('');
  // Hôm nay so với hôm qua cùng giờ.
  const td = d.today;
  const cmp = (k, label) => {
    const a = td.today[k]; const b = td.yesterday_same_time[k];
    return stat(label, fmtNum(a), `${delta(a, b).replace('so với kỳ trước', 'so với hôm qua') || `Hôm qua cùng giờ: ${fmtNum(b)}`} · cả ngày hôm qua ${fmtNum(td.yesterday[k])}`);
  };
  const todayBox = `<h2 class="sec">Hôm nay so với hôm qua <span class="muted small" style="font-weight:400">(tính tới ${td.hour} giờ, so với cùng giờ hôm qua)</span></h2>
    <div class="grid stats4">${cmp('messages_in', 'Tin nhắn hôm nay')}${cmp('comments_in', 'Bình luận hôm nay')}${cmp('new_customers', 'Khách mới hôm nay')}${cmp('replies', 'Trang trả lời hôm nay')}</div>`;
  const follows = m.page_daily_follows_unique;
  const unf = m.page_daily_unfollows_unique;
  const pageCards = (d.stats.fan_count !== null ? stat('Lượt thích Trang', fmtNum(d.stats.fan_count), 'Số hiện tại') : '')
    + (d.stats.followers_count !== null ? stat('Người theo dõi', fmtNum(d.stats.followers_count), follows ? `+${fmtNum(follows.total)} trong kỳ${unf ? `, bỏ theo dõi ${fmtNum(unf.total)}` : ''}` : 'Số hiện tại') : '');
  // Khung giờ: lưới thứ × giờ, màu một sắc đậm dần theo số tương tác. Chọn lớp: tất cả, tin nhắn và bình luận, lượt xem, thích và chia sẻ.
  const WD = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];
  const HEAT_MODES = [['all', 'Tất cả', d.heat], ['inbox', 'Tin nhắn, bình luận', d.heat_inbox || d.heat], ['views', 'Lượt xem bài', d.heat_views], ['reacts', 'Thích, chia sẻ bài', d.heat_reacts]].filter((x) => x[2]);
  if (!HEAT_MODES.some((x) => x[0] === repState.heat)) repState.heat = 'all';
  const [hk, , hgrid] = HEAT_MODES.find((x) => x[0] === repState.heat);
  const hmax = Math.max(0, ...hgrid.flat());
  const hourTot = Array.from({ length: 24 }, (_, h) => hgrid.reduce((s2, r) => s2 + r[h], 0));
  const dayTot = hgrid.map((r) => r.reduce((a, b) => a + b, 0));
  const topH = hourTot.indexOf(Math.max(...hourTot)); const topD = dayTot.indexOf(Math.max(...dayTot));
  const lvl = (v) => (!v || !hmax ? 0 : Math.min(4, Math.ceil((v / hmax) * 4)));
  const when = `<b>${topH}–${topH + 1} giờ</b> và vào <b>${WD[topD]}</b>`;
  const heatText = !hmax
    ? { all: 'Chưa có tương tác nào trong kỳ để tính khung giờ.', inbox: 'Chưa có tin nhắn, bình luận nào trong kỳ để tính khung giờ.', views: 'Chưa lấy được lượt xem bài trong kỳ.', reacts: 'Chưa có lượt thích, chia sẻ bài nào trong kỳ.' }[hk]
    : { all: `Khách tương tác (xem, thích, bình luận, nhắn tin) nhiều nhất lúc ${when}. Nên đăng bài và trực hộp thư trước khung giờ này.`,
      inbox: `Khách nhắn tin, bình luận nhiều nhất lúc ${when}. Nên trực hộp thư trước khung giờ này.`,
      views: `Bài đăng lúc ${when} được xem nhiều nhất.`, reacts: `Bài đăng lúc ${when} được thích, chia sẻ nhiều nhất.` }[hk];
  const heatChips = HEAT_MODES.map(([k, l]) => `<button class="chip ${k === hk ? 'on' : ''}" data-heat="${k}">${l}</button>`).join('');
  const heat = `<div class="card"><h2>Khung giờ khách tương tác</h2><div class="chips">${heatChips}</div>
    <p class="muted small" style="margin-top:0">${heatText}</p>
    <div class="tscroll"><div class="heat" role="img" aria-label="Số tương tác của khách theo thứ và giờ">
      <span></span>${Array.from({ length: 24 }, (_, h) => `<span class="hh">${h % 3 === 0 ? h : ''}</span>`).join('')}
      ${hgrid.map((r, i) => `<span class="hd">${WD[i].replace('Thứ ', 'T').replace('Chủ Nhật', 'CN')}</span>${r.map((v, h) => `<span class="hc l${lvl(v)}" title="${WD[i]}, ${h}–${h + 1} giờ: ${fmtNum(v)} tương tác"></span>`).join('')}`).join('')}
    </div></div>
    <div class="row muted small heat-key">Ít <span class="hc l0"></span><span class="hc l1"></span><span class="hc l2"></span><span class="hc l3"></span><span class="hc l4"></span> Nhiều</div>
    <p class="muted small" style="margin-bottom:0">Tin nhắn, bình luận tính theo giờ khách gửi. Lượt xem, thích, chia sẻ của bài viết, video, Reels tính vào giờ đăng bài, vì Facebook không cho biết giờ của từng lượt xem, lượt thích.</p></div>`;
  // Hiệu quả từng bài gần đây.
  const vLabel = d.views_metric === 'post_impressions_unique' ? 'người tiếp cận' : 'lượt xem';
  const recent = d.recent_posts.length ? `<div class="card"><h2>Bài đăng gần đây</h2><div class="rposts">${d.recent_posts.map((p) => `<a class="rpost" ${p.permalink_url ? `href="${esc(p.permalink_url)}" target="_blank" rel="noopener"` : ''}>
      ${p.picture ? `<img src="${esc(p.picture)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<div class="rtext">${esc(p.message || '(Không có chữ)')}</div>`}
      <div class="rbody"><div class="muted small">${fmtTime(p.created_time)}${p.kind === 'reel' ? ' · Reels' : p.kind === 'video' ? ' · Video' : ''}</div>
        ${p.views !== null ? `<div class="rv"><b>${fmtNum(p.views)}</b> ${vLabel}</div>` : `<div class="rv"><b>${fmtNum(p.engagement)}</b> tương tác</div>`}
        <div class="muted small">👍 ${fmtNum(p.reactions)} · 💬 ${fmtNum(p.comments)} · ↗ ${fmtNum(p.shares)}</div>
        ${p.views !== null ? `<div class="muted small">Tổng tương tác ${fmtNum(p.engagement)}</div>` : ''}</div></a>`).join('')}</div>
      ${d.views_metric ? '' : '<p class="muted small" style="margin-bottom:0">Lượt xem từng bài sẽ hiện sau khi Chủ hệ thống kết nối lại Fanpage và cấp quyền xem thống kê Trang.</p>'}</div>` : '';
  box.innerHTML = `<p class="muted small" style="margin-top:0">${esc(d.page.name)} · từ ${d.from.split('-').reverse().join('/')} đến ${d.to.split('-').reverse().join('/')}</p>
    ${todayBox}
    <h2 class="sec">Tin nhắn và bình luận trong kỳ</h2>
    <div class="grid stats4">
      ${stat('Tin nhắn từ khách', fmtNum(ib.messages_in), delta(ib.messages_in, pv.messages_in))}
      ${stat('Bình luận của khách', fmtNum(ib.comments_in), delta(ib.comments_in, pv.comments_in))}
      ${stat('Khách mới', fmtNum(ib.new_chats + ib.new_commenters), `${fmtNum(ib.new_chats)} nhắn tin, ${fmtNum(ib.new_commenters)} bình luận`)}
      ${stat('Thời gian trả lời tin nhắn', fmtDur(ib.median_response_secs), `${fmtNum(ib.replies)} lượt trả lời${ib.auto_replies ? `, ${fmtNum(ib.auto_replies)} tự động` : ''}${ib.unanswered ? ` · ${fmtNum(ib.unanswered)} khách chờ` : ''}`)}
    </div>
    <h2 class="sec">Nội dung và Trang</h2>
    <div class="grid stats4">
      ${pageCards}
      ${d.posts ? stat('Bài đăng', fmtNum(d.posts.posts), `${fmtNum(d.posts.reactions)} cảm xúc, ${fmtNum(d.posts.post_comments)} bình luận, ${fmtNum(d.posts.shares)} chia sẻ`) : ''}
      ${d.posts && d.posts.with_views ? stat('Lượt xem bài, Reels, video', fmtNum(d.posts.views), `Tổng tương tác bài ${fmtNum(d.posts.views + d.posts.reactions + d.posts.post_comments + d.posts.shares)}`) : ''}
      ${insightCards}
    </div>
    ${chart}${heat}${recent}${table}<div class="card"><ul class="muted small" style="margin:0;padding-left:18px">${notes}</ul></div>`;
  box.querySelectorAll('[data-m]').forEach((b) => { b.onclick = () => { repState.metric = b.dataset.m; renderReport(d); }; });
  box.querySelectorAll('[data-heat]').forEach((b) => { b.onclick = () => { repState.heat = b.dataset.heat; renderReport(d); }; });
  box.querySelectorAll('.bar').forEach((b) => { b.onclick = () => toast(b.dataset.tip); });
}

// ---------- Quảng cáo (chỉ xem) ----------
const ADS_PRESETS = [['today', 'Hôm nay'], ['yesterday', 'Hôm qua'], ['last_7d', '7 ngày qua'], ['last_30d', '30 ngày qua'], ['this_month', 'Tháng này'], ['last_month', 'Tháng trước'], ['maximum', 'Toàn thời gian']];
const CAMP_STATUS = {
  ACTIVE: ['Đang chạy', ''], PAUSED: ['Tạm dừng', 'off'], CAMPAIGN_PAUSED: ['Tạm dừng', 'off'], ARCHIVED: ['Lưu trữ', 'off'], DELETED: ['Đã xóa', 'off'],
  IN_PROCESS: ['Đang xử lý', 'warn'], WITH_ISSUES: ['Có vấn đề', 'err'], PENDING_REVIEW: ['Chờ duyệt', 'warn'], DISAPPROVED: ['Bị từ chối', 'err'], PENDING_BILLING_INFO: ['Thiếu thanh toán', 'err'],
};
const ACC_STATUS = { active: ['Đang hoạt động', ''], disabled: ['Bị vô hiệu hóa', 'err'], unsettled: ['Chưa thanh toán', 'err'], pending_review: ['Đang xét duyệt', 'warn'], grace_period: ['Gia hạn thanh toán', 'warn'], closed: ['Đã đóng', 'off'] };
const OBJECTIVE = {
  OUTCOME_ENGAGEMENT: 'Tương tác', OUTCOME_TRAFFIC: 'Lưu lượng truy cập', OUTCOME_AWARENESS: 'Nhận biết', OUTCOME_LEADS: 'Khách hàng tiềm năng',
  OUTCOME_SALES: 'Doanh số', OUTCOME_APP_PROMOTION: 'Quảng bá ứng dụng', MESSAGES: 'Tin nhắn', POST_ENGAGEMENT: 'Tương tác bài viết', LINK_CLICKS: 'Lượt nhấp',
};
const adsState = { account: '', preset: 'last_7d', accounts: [] };
const fmtMoney = (v, cur) => (v === null || v === undefined ? '–' : Number(v).toLocaleString('vi-VN', { maximumFractionDigits: cur === 'VND' ? 0 : 2 }) + (cur === 'VND' ? ' ₫' : ` ${cur}`));

async function viewAds(q) {
  if (q && q.get('cd')) return viewCampaign(q.get('cd'));
  layout('quang-cao', 'Quảng cáo', 'Chiến dịch, chi tiêu và kết quả của các tài khoản quảng cáo Facebook', '<div class="muted">Đang tải…</div>');
  const v = document.getElementById('view');
  let d;
  try { d = await api('/api/ads/accounts', { quiet: true }); } catch (e) {
    v.innerHTML = `<div class="card"><h2>Chưa xem được quảng cáo</h2><p class="muted">${esc(e.message)}</p>
      ${me.role === 'owner' ? '<a class="btn" href="#/fanpage">Đến mục Fanpage</a>' : ''}</div>`;
    return;
  }
  adsState.accounts = d.accounts;
  if (!d.accounts.length) {
    v.innerHTML = `<div class="card"><p class="muted" style="margin:0">Tài khoản Facebook đã kết nối chưa có tài khoản quảng cáo nào, hoặc chưa đồng ý quyền xem quảng cáo khi đăng nhập. Chủ hệ thống có thể bấm "Kết nối Fanpage" ở mục Fanpage để đăng nhập lại và chọn tài khoản quảng cáo.</p></div>`;
    return;
  }
  if (!d.accounts.some((a) => a.id === adsState.account)) adsState.account = (d.accounts.find((a) => a.status === 'active') || d.accounts[0]).id;
  v.innerHTML = `
    <div class="card filters">
      <div><label for="acc">Tài khoản quảng cáo</label><select id="acc">${d.accounts.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></div>
      <div><label for="pre">Thời gian</label><select id="pre">${ADS_PRESETS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div>
      <div class="end"><button class="btn ghost" id="reload">Tải lại</button></div>
    </div>
    <div id="ads"></div>`;
  const acc = document.getElementById('acc');
  const pre = document.getElementById('pre');
  acc.value = adsState.account; pre.value = adsState.preset;
  acc.onchange = () => { adsState.account = acc.value; loadAds(); };
  pre.onchange = () => { adsState.preset = pre.value; loadAds(); };
  document.getElementById('reload').onclick = loadAds;
  await loadAds();
}

async function loadAds() {
  const box = document.getElementById('ads');
  box.innerHTML = '<div class="muted">Đang tải số liệu từ Facebook…</div>';
  let d;
  try { d = await api(`/api/ads/accounts/${encodeURIComponent(adsState.account)}/campaigns?preset=${adsState.preset}`, { quiet: true }); } catch (e) {
    box.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; return;
  }
  const cur = d.account.currency;
  const t = d.totals;
  const info = adsState.accounts.find((a) => a.id === d.account.id) || {};
  const [al, ac] = ACC_STATUS[d.account.status] || ['Khác', 'off'];
  const rows = d.campaigns.map((c) => {
    const [sl, sc] = CAMP_STATUS[c.status] || [c.status, 'off'];
    const i = c.insights;
    const budget = c.daily_budget !== null ? `${fmtMoney(c.daily_budget, cur)}/ngày` : c.lifetime_budget !== null ? `${fmtMoney(c.lifetime_budget, cur)} trọn đời` : 'Theo nhóm quảng cáo';
    return `<tr>
      <td><b><a href="#/quang-cao?cd=${encodeURIComponent(c.id)}">${esc(c.name)}</a></b><div class="muted small">${esc(OBJECTIVE[c.objective] || c.objective || '')}</div></td>
      <td><span class="badge ${sc}">${esc(sl)}</span></td>
      <td data-l="Ngân sách">${budget}</td>
      <td data-l="Chi tiêu"><b>${c.has_data ? fmtMoney(i.spend, cur) : '–'}</b></td>
      <td data-l="Hiển thị">${c.has_data ? fmtNum(i.impressions) : '–'}</td>
      <td data-l="Lượt nhấp">${c.has_data ? fmtNum(i.clicks) : '–'}</td>
      <td data-l="Tin nhắn">${c.has_data ? fmtNum(i.messages) : '–'}</td>
      <td data-l="Chi phí/tin nhắn">${i.cost_per_message !== null ? fmtMoney(i.cost_per_message, cur) : '–'}</td>
    </tr>`;
  }).join('');
  box.innerHTML = `
    <div class="row between ads-head"><div><span class="badge ${ac}">${esc(al)}</span> <span class="muted small">Đã chi từ trước tới nay: ${fmtMoney(info.amount_spent, cur)}</span></div>
      ${info.link ? `<a class="btn ghost sm" href="${esc(info.link)}" target="_blank" rel="noopener">Mở trong Trình quản lý quảng cáo</a>` : ''}</div>
    <div class="grid stats4">
      <div class="card stat"><div class="muted small">Chi tiêu</div><div class="n">${fmtMoney(t.spend, cur)}</div></div>
      <div class="card stat"><div class="muted small">Tin nhắn mới</div><div class="n">${fmtNum(t.messages)}</div><div class="muted small">${t.cost_per_message !== null ? `${fmtMoney(t.cost_per_message, cur)} mỗi tin nhắn` : '&nbsp;'}</div></div>
      <div class="card stat"><div class="muted small">Người tiếp cận</div><div class="n">${fmtNum(t.reach)}</div><div class="muted small">${fmtNum(t.impressions)} lượt hiển thị</div></div>
      <div class="card stat"><div class="muted small">Lượt nhấp</div><div class="n">${fmtNum(t.clicks)}</div><div class="muted small">${t.ctr !== null ? `Tỷ lệ nhấp ${t.ctr.toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%` : '&nbsp;'}</div></div>
    </div>
    <p class="muted small">Số liệu lấy trực tiếp từ Facebook lúc tải trang, có thể chênh nhẹ so với Trình quản lý quảng cáo trong vài giờ gần nhất. Ở đây chỉ xem; bấm tên chiến dịch để xem chi tiết; muốn bật, tắt hay sửa thì mở Trình quản lý quảng cáo.</p>
    <div class="card">${rows ? `<table class="cards ads"><thead><tr><th>Chiến dịch</th><th>Trạng thái</th><th>Ngân sách</th><th>Chi tiêu</th><th>Hiển thị</th><th>Lượt nhấp</th><th>Tin nhắn</th><th>Chi phí/tin nhắn</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="muted" style="margin:0">Tài khoản này chưa có chiến dịch nào.</p>'}</div>`;
}

const GENDER = { male: 'Nam', female: 'Nữ', unknown: 'Không rõ' };
const PLATFORM = { facebook: 'Facebook', instagram: 'Instagram', messenger: 'Messenger', audience_network: 'Audience Network', threads: 'Threads', whatsapp: 'WhatsApp' };
const fmtDate = (s) => (s ? new Date(s).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
const fmtPct = (v) => (v === null || v === undefined ? '–' : `${Number(v).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%`);

// Thanh ngang cho bảng (độ lớn tương đối), kèm số ở bên phải.
const hbar = (v, max, label) => `<div class="hbar"><span style="width:${max ? Math.max(2, Math.round((v / max) * 100)) : 0}%"></span><b>${label}</b></div>`;

function insightsCells(i, cur, hasData) {
  if (!hasData) return '<td data-l="Chi tiêu">–</td><td data-l="Tiếp cận">–</td><td data-l="Lượt nhấp">–</td><td data-l="Tin nhắn">–</td><td data-l="Chi phí/tin nhắn">–</td>';
  return `<td data-l="Chi tiêu"><b>${fmtMoney(i.spend, cur)}</b></td><td data-l="Tiếp cận">${fmtNum(i.reach)}</td><td data-l="Lượt nhấp">${fmtNum(i.clicks)}</td>
    <td data-l="Tin nhắn">${fmtNum(i.messages)}</td><td data-l="Chi phí/tin nhắn">${i.cost_per_message !== null ? fmtMoney(i.cost_per_message, cur) : '–'}</td>`;
}

async function viewCampaign(id) {
  layout('quang-cao', 'Chi tiết chiến dịch', '<a href="#/quang-cao">← Danh sách chiến dịch</a>', '<div class="muted">Đang tải…</div>');
  const v = document.getElementById('view');
  v.innerHTML = `<div class="card filters"><div><label for="pre">Thời gian</label><select id="pre">${ADS_PRESETS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div><div></div>
    <div class="end"><button class="btn ghost" id="reload">Tải lại</button></div></div><div id="cd"></div>`;
  const pre = document.getElementById('pre');
  pre.value = adsState.preset;
  const load = async () => {
    const box = document.getElementById('cd');
    box.innerHTML = '<div class="muted">Đang tải số liệu từ Facebook…</div>';
    let d;
    try { d = await api(`/api/ads/campaigns/${encodeURIComponent(id)}?preset=${adsState.preset}`, { quiet: true }); } catch (e) {
      box.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; return;
    }
    renderCampaign(box, d);
  };
  pre.onchange = () => { adsState.preset = pre.value; load(); };
  document.getElementById('reload').onclick = load;
  await load();
}

function renderCampaign(box, d) {
  const cur = d.currency;
  const c = d.campaign;
  const t = d.totals;
  const [sl, sc] = CAMP_STATUS[c.status] || [c.status, 'off'];
  const budget = c.daily_budget !== null ? `${fmtMoney(c.daily_budget, cur)}/ngày` : c.lifetime_budget !== null ? `${fmtMoney(c.lifetime_budget, cur)} trọn đời` : 'Đặt ở nhóm quảng cáo';
  const presetLabel = (ADS_PRESETS.find(([k]) => k === d.preset) || [, ''])[1].toLowerCase();
  const head = `<div class="card"><div class="row between ads-head" style="margin:0"><div class="grow"><h2 style="margin:0 0 4px">${esc(c.name)}</h2>
      <div class="muted small"><span class="badge ${sc}">${esc(sl)}</span> ${esc(OBJECTIVE[c.objective] || c.objective || '')} · Tài khoản ${esc(d.account.name)}</div>
      <div class="muted small">Ngân sách ${budget}${c.start_time ? ` · Bắt đầu ${fmtDate(c.start_time)}` : ''}${c.stop_time ? ` · Kết thúc ${fmtDate(c.stop_time)}` : ''}</div></div>
      <a class="btn ghost sm" href="${esc(c.link)}" target="_blank" rel="noopener">Mở trong Trình quản lý quảng cáo</a></div></div>`;
  if (!d.has_data) {
    box.innerHTML = `${head}<div class="card"><p class="muted" style="margin:0">Chiến dịch không có số liệu trong khoảng ${esc(presetLabel)}. Quý khách thử chọn "Toàn thời gian".</p></div>`;
    return;
  }
  const main = t.messages ? ['Tin nhắn mới', fmtNum(t.messages), `${fmtMoney(t.cost_per_message, cur)} mỗi tin nhắn`]
    : t.link_clicks ? ['Lượt nhấp liên kết', fmtNum(t.link_clicks), `${fmtMoney(t.cost_per_link_click, cur)} mỗi lượt`]
    : t.actions[0] ? [t.actions[0].label, fmtNum(t.actions[0].value), t.actions[0].cost !== null ? `${fmtMoney(t.actions[0].cost, cur)} mỗi kết quả` : '&nbsp;'] : ['Kết quả', '0', '&nbsp;'];
  const stats = `<div class="grid stats4">
      <div class="card stat"><div class="muted small">Chi tiêu</div><div class="n">${fmtMoney(t.spend, cur)}</div><div class="muted small">CPM ${fmtMoney(t.cpm, cur)}</div></div>
      <div class="card stat"><div class="muted small">${esc(main[0])}</div><div class="n">${main[1]}</div><div class="muted small">${main[2]}</div></div>
      <div class="card stat"><div class="muted small">Người tiếp cận</div><div class="n">${fmtNum(t.reach)}</div><div class="muted small">${fmtNum(t.impressions)} lượt hiển thị${t.frequency ? `, tần suất ${t.frequency.toLocaleString('vi-VN', { maximumFractionDigits: 2 })}` : ''}</div></div>
      <div class="card stat"><div class="muted small">Lượt nhấp</div><div class="n">${fmtNum(t.clicks)}</div><div class="muted small">Tỷ lệ nhấp ${fmtPct(t.ctr)}${t.cpc ? `, ${fmtMoney(t.cpc, cur)}/lượt` : ''}</div></div></div>`;
  const acts = t.actions.length ? `<div class="card"><h2>Tất cả kết quả</h2><table class="cards ads2"><thead><tr><th>Kết quả</th><th>Số lượng</th><th>Chi phí mỗi kết quả</th></tr></thead><tbody>
      ${t.actions.map((a) => `<tr><td>${esc(a.label)}</td><td data-l="Số lượng"><b>${fmtNum(a.value)}</b></td><td data-l="Chi phí mỗi kết quả">${a.cost !== null ? fmtMoney(a.cost, cur) : '–'}</td></tr>`).join('')}</tbody></table></div>` : '';
  // Biểu đồ chi tiêu theo ngày: một chuỗi, cột mảnh, rê chuột hoặc chạm để xem số.
  const maxS = Math.max(...d.daily.map((x) => x.spend), 0);
  const days = d.daily.length > 1 ? `<div class="card"><h2>Chi tiêu theo ngày</h2>
      <div class="bars" role="img" aria-label="Chi tiêu theo ngày, cao nhất ${fmtMoney(maxS, cur)}">${d.daily.map((x) => `<div class="bar" tabindex="0" data-tip="${esc(fmtDate(x.date))}: ${esc(fmtMoney(x.spend, cur))} · ${fmtNum(x.messages)} tin nhắn · ${fmtNum(x.clicks)} lượt nhấp"><span style="height:${maxS ? Math.max(2, Math.round((x.spend / maxS) * 100)) : 0}%"></span></div>`).join('')}</div>
      <div class="row between muted small" style="flex-wrap:nowrap"><span>${fmtDate(d.daily[0].date)}</span><span>Cao nhất ${fmtMoney(maxS, cur)}/ngày</span><span>${fmtDate(d.daily[d.daily.length - 1].date)}</span></div>
      <details><summary class="small">Xem bảng số liệu theo ngày</summary><table class="cards ads2"><thead><tr><th>Ngày</th><th>Chi tiêu</th><th>Lượt nhấp</th><th>Tin nhắn</th></tr></thead><tbody>
      ${[...d.daily].reverse().map((x) => `<tr><td>${fmtDate(x.date)}</td><td data-l="Chi tiêu">${fmtMoney(x.spend, cur)}</td><td data-l="Lượt nhấp">${fmtNum(x.clicks)}</td><td data-l="Tin nhắn">${fmtNum(x.messages)}</td></tr>`).join('')}</tbody></table></details></div>` : '';
  const head5 = '<th>Chi tiêu</th><th>Tiếp cận</th><th>Lượt nhấp</th><th>Tin nhắn</th><th>Chi phí/tin nhắn</th>';
  const adsets = d.adsets.length ? `<div class="card"><h2>Nhóm quảng cáo (${d.adsets.length})</h2><table class="cards ads"><thead><tr><th>Nhóm quảng cáo</th><th>Trạng thái</th>${head5}</tr></thead><tbody>
      ${d.adsets.map((a) => { const [l, k] = CAMP_STATUS[a.status] || [a.status, 'off']; return `<tr><td><b>${esc(a.name)}</b>${a.targeting ? `<div class="muted small">${esc(a.targeting)}</div>` : ''}</td><td><span class="badge ${k}">${esc(l)}</span></td>${insightsCells(a.insights, cur, a.has_data)}</tr>`; }).join('')}</tbody></table></div>` : '';
  const ads = d.ads.length ? `<div class="card"><h2>Mẫu quảng cáo (${d.ads.length})</h2>${d.ads.map((a) => { const [l, k] = CAMP_STATUS[a.status] || [a.status, 'off']; const i = a.insights; return `<article class="post">
      ${a.thumbnail ? `<img class="thumb" src="${esc(a.thumbnail)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<div class="thumb empty"></div>'}
      <div class="grow"><div class="row between" style="flex-wrap:nowrap"><b class="ellipsis">${esc(a.name)}</b><span class="badge ${k}">${esc(l)}</span></div>
        <div class="muted small ellipsis">${esc(a.adset || '')}</div>
        ${a.text ? `<div class="msg">${esc(a.text)}</div>` : ''}
        <div class="metrics">${a.has_data ? `<span>Chi tiêu <b>${fmtMoney(i.spend, cur)}</b></span><span>Tiếp cận <b>${fmtNum(i.reach)}</b></span><span>Nhấp <b>${fmtNum(i.clicks)}</b></span><span>Tin nhắn <b>${fmtNum(i.messages)}</b></span>${i.cost_per_message !== null ? `<span><b>${fmtMoney(i.cost_per_message, cur)}</b>/tin nhắn</span>` : ''}` : '<span>Không có số liệu trong khoảng này</span>'}
        ${a.post_link ? `<a href="${esc(a.post_link)}" target="_blank" rel="noopener">Xem bài quảng cáo</a>` : ''}</div></div></article>`; }).join('')}</div>` : '';
  // Độ tuổi và giới tính: gộp theo nhóm tuổi, tách nam/nữ.
  const ages = [...new Set(d.demographics.map((x) => x.age))].sort();
  const cell = (age, g) => d.demographics.filter((x) => x.age === age && x.gender === g).reduce((s, x) => ({ spend: s.spend + x.spend, reach: s.reach + x.reach, messages: s.messages + x.messages }), { spend: 0, reach: 0, messages: 0 });
  const maxD = Math.max(0, ...ages.map((a) => cell(a, 'male').spend + cell(a, 'female').spend + cell(a, 'unknown').spend));
  const demo = ages.length ? `<div class="card"><h2>Độ tuổi và giới tính</h2><table class="cards ads2"><thead><tr><th>Độ tuổi</th><th>Chi tiêu</th><th>Nam (tiếp cận · tin nhắn)</th><th>Nữ (tiếp cận · tin nhắn)</th></tr></thead><tbody>
      ${ages.map((a) => { const m = cell(a, 'male'); const f = cell(a, 'female'); const all = m.spend + f.spend + cell(a, 'unknown').spend; return `<tr><td><b>${esc(a)}</b></td><td data-l="Chi tiêu">${hbar(all, maxD, fmtMoney(all, cur))}</td><td data-l="Nam">${fmtNum(m.reach)} · ${fmtNum(m.messages)}</td><td data-l="Nữ">${fmtNum(f.reach)} · ${fmtNum(f.messages)}</td></tr>`; }).join('')}</tbody></table></div>` : '';
  const maxP = Math.max(0, ...d.platforms.map((x) => x.spend));
  const plat = d.platforms.length ? `<div class="card"><h2>Nền tảng hiển thị</h2><table class="cards ads2"><thead><tr><th>Nền tảng</th><th>Chi tiêu</th><th>Tiếp cận</th><th>Tin nhắn</th></tr></thead><tbody>
      ${d.platforms.map((p) => `<tr><td><b>${esc(PLATFORM[p.platform] || p.platform)}</b></td><td data-l="Chi tiêu">${hbar(p.spend, maxP, fmtMoney(p.spend, cur))}</td><td data-l="Tiếp cận">${fmtNum(p.reach)}</td><td data-l="Tin nhắn">${fmtNum(p.messages)}</td></tr>`).join('')}</tbody></table></div>` : '';
  box.innerHTML = `${head}${stats}<p class="muted small">Số liệu ${esc(presetLabel)}, lấy trực tiếp từ Facebook lúc tải trang.</p>${acts}${days}${adsets}${ads}${demo}${plat}`;
  box.querySelectorAll('.bar').forEach((b) => { b.onclick = () => toast(b.dataset.tip); });
}

// ---------- Nhân viên ----------
async function viewUsers() {
  layout('nhan-vien', 'Nhân viên', 'Cấp tài khoản và giao Fanpage cho từng người', '<div class="muted">Đang tải…</div>', '<button class="btn" id="add">Thêm nhân viên</button>');
  const [{ users, roles }, { pages }] = await Promise.all([api('/api/users'), api('/api/pages')]);
  const pageName = Object.fromEntries(pages.map((p) => [p.id, p.name]));
  const rows = users.map((u) => {
    const badges = [
      u.status === 'disabled' ? '<span class="badge off">Đã vô hiệu</span>' : '',
      u.locked ? '<span class="badge err">Tạm khóa</span>' : '',
      u.must_change_password ? '<span class="badge warn">Chưa đổi mật khẩu</span>' : '',
      u.design_req?.on ? `<span class="badge">Yêu cầu thiết kế ${u.design_req.limit}/ngày</span>` : '',
    ].join(' ');
    const pg = u.role === 'owner' ? 'Tất cả' : (u.page_ids.map((id) => esc(pageName[id] || id)).join(', ') || '<span class="muted">Chưa giao</span>');
    return `<tr><td><b>${esc(u.name || '–')}</b><div class="muted small">${esc(u.email)}</div>${badges}</td>
      <td>${esc(u.role_label)}</td><td class="small">${pg}</td><td class="small muted">${fmtTime(u.last_login_at)}</td>
      <td><div class="row"><button class="btn ghost sm" data-edit="${u.id}">Sửa</button>
        ${u.locked ? `<button class="btn ghost sm" data-unlock="${u.id}">Mở khóa</button>` : ''}
        <button class="btn ghost sm" data-reset="${u.id}">Cấp lại mật khẩu</button><button class="btn ghost sm" data-ulog="${u.id}">Nhật ký</button></div></td></tr>`;
  }).join('');
  document.getElementById('view').innerHTML = `<div class="card"><table class="cards"><thead><tr><th>Nhân viên</th><th>Vai trò</th><th>Fanpage được giao</th><th>Đăng nhập gần nhất</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="card"><h2>Quyền của từng vai trò</h2><ul class="muted small" style="margin:0;padding-left:20px">
      <li><b>Chủ hệ thống:</b> mọi quyền, kết nối Fanpage, quản lý nhân viên, xem nhật ký.</li>
      <li><b>Quản lý:</b> duyệt và đăng bài, sửa kịch bản trả lời, xem báo cáo trên các Fanpage được giao.</li>
      <li><b>Biên tập:</b> soạn bài và lên lịch nháp, chờ Quản lý duyệt.</li>
      <li><b>Chăm sóc khách hàng:</b> trả lời tin nhắn và bình luận, ghi đơn.</li></ul></div>`;

  const userForm = (u) => `<h2>${u ? 'Sửa nhân viên' : 'Thêm nhân viên'}</h2>
    <form id="uf" novalidate>
      <label for="u-name">Họ tên</label><input id="u-name" value="${esc(u?.name || '')}" maxlength="100">
      <label for="u-email">Email đăng nhập</label><input id="u-email" type="email" value="${esc(u?.email || '')}" ${u ? 'disabled' : ''}>
      <label for="u-role">Vai trò</label><select id="u-role">${roles.map((r) => `<option value="${r.id}" ${(u?.role || 'agent') === r.id ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}</select>
      ${u ? `<label for="u-status">Trạng thái</label><select id="u-status"><option value="active" ${u.status === 'active' ? 'selected' : ''}>Đang hoạt động</option><option value="disabled" ${u.status === 'disabled' ? 'selected' : ''}>Vô hiệu hóa (nghỉ việc)</option></select>` : ''}
      <div id="u-pages"><label>Fanpage được giao</label>
      ${pages.length > 1 ? '<label class="check"><input type="checkbox" id="u-all"> <b>Chọn tất cả</b></label>' : ''}
      ${pages.length ? pages.map((p) => `<label class="check"><input type="checkbox" data-pg value="${esc(p.id)}" ${u?.page_ids.includes(p.id) ? 'checked' : ''}>${esc(p.name)}</label>`).join('') : '<div class="muted small">Chưa có Fanpage nào được kết nối.</div>'}
      </div><div class="muted small" id="u-ownernote">Chủ hệ thống luôn thấy mọi Fanpage.</div>
      ${u ? `<fieldset class="dqset"><legend>Yêu cầu thiết kế cho Cowork</legend>
        <label class="check"><input type="checkbox" id="u-dq" ${u.design_req?.on ? 'checked' : ''}> Cho gửi yêu cầu thiết kế (prompt, zip tài nguyên, zip mẫu)</label>
        <label for="u-dqn">Số lần gửi tối đa mỗi ngày</label><input id="u-dqn" type="number" min="1" max="20" value="${u.design_req?.limit || 5}" style="max-width:120px">
        <div class="muted small">Cowork nhận việc lúc 11h30 và 14h30. Mỗi lần gửi mới hoặc yêu cầu sửa tính 1 lần.</div></fieldset>` : ''}
      <div id="umsg"></div>
      <div class="actions"><button type="button" class="btn ghost" data-cancel>Hủy</button><button class="btn">${u ? 'Lưu' : 'Tạo tài khoản'}</button></div>
    </form>`;

  const openForm = (u) => modal(userForm(u), (m, close) => {
    m.querySelector('[data-cancel]').onclick = close;
    const role = m.querySelector('#u-role'); const all = m.querySelector('#u-all');
    const pgs = [...m.querySelectorAll('[data-pg]')];
    const sync = () => { m.querySelector('#u-pages').hidden = role.value === 'owner'; if (all) all.checked = pgs.length && pgs.every((i) => i.checked); };
    role.onchange = sync; sync();
    if (all) all.onchange = () => pgs.forEach((i) => (i.checked = all.checked));
    pgs.forEach((i) => i.addEventListener('change', sync));
    m.querySelector('#uf').onsubmit = async (e) => {
      e.preventDefault();
      const body = {
        name: m.querySelector('#u-name').value,
        role: m.querySelector('#u-role').value,
        page_ids: [...m.querySelectorAll('[data-pg]:checked')].map((i) => i.value),
      };
      try {
        if (u) {
          body.status = m.querySelector('#u-status').value;
          body.design_req = { on: m.querySelector('#u-dq').checked, limit: Number(m.querySelector('#u-dqn').value) || 5 };
          await api(`/api/users/${u.id}`, { method: 'PATCH', body });
          close(); toast('Đã lưu'); viewUsers();
        } else {
          body.email = m.querySelector('#u-email').value;
          const d = await api('/api/users', { method: 'POST', body });
          close(); viewUsers(); showSecret('Đã tạo tài khoản', d.user.email, d.temp_password);
        }
      } catch (err) {
        m.querySelector('#umsg').innerHTML = `<div class="alert err">${esc(err.message)}</div>`;
      }
    };
  });

  document.getElementById('add').onclick = () => openForm(null);
  document.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => openForm(users.find((u) => u.id === Number(b.dataset.edit)))));
  document.querySelectorAll('[data-unlock]').forEach((b) => (b.onclick = async () => {
    try { await api(`/api/users/${b.dataset.unlock}/unlock`, { method: 'POST' }); toast('Đã mở khóa'); viewUsers(); } catch (e) { toast(e.message); }
  }));
  document.querySelectorAll('[data-ulog]').forEach((b) => (b.onclick = () => { Object.assign(audState, { user: b.dataset.ulog, group: '', from: '', to: '', q: '', failed: false }); location.hash = '#/nhat-ky'; }));
  document.querySelectorAll('[data-reset]').forEach((b) => (b.onclick = async () => {
    const u = users.find((x) => x.id === Number(b.dataset.reset));
    if (!(await confirmBox('Cấp lại mật khẩu?', `${u.email} sẽ bị đăng xuất khỏi mọi thiết bị và phải đổi mật khẩu khi đăng nhập lại.`, 'Cấp lại'))) return;
    try { const d = await api(`/api/users/${u.id}/reset-password`, { method: 'POST' }); showSecret('Mật khẩu tạm mới', u.email, d.temp_password); viewUsers(); } catch (e) { toast(e.message); }
  }));
}

// ---------- Nhật ký ----------
const ACTIONS = {
  login: 'Đăng nhập', logout: 'Đăng xuất', logout_all: 'Đăng xuất mọi thiết bị', login_failed: 'Đăng nhập sai',
  account_locked: 'Tạm khóa do nhập sai', password_changed: 'Đổi mật khẩu', password_reset: 'Cấp lại mật khẩu',
  user_created: 'Tạo tài khoản', user_updated: 'Sửa tài khoản', user_unlocked: 'Mở khóa tài khoản',
  clip_tagged: 'Chọn nhóm khách cho clip', place_updated: 'Sửa mã địa điểm của tỉnh', post_created: 'Soạn bài nháp', post_updated: 'Sửa bài', post_time_changed: 'Đổi giờ đăng', post_submitted: 'Gửi duyệt bài', post_rejected: 'Từ chối bài',
  post_published: 'Đăng bài lên Fanpage', post_scheduled: 'Hẹn giờ đăng bài', post_publish_failed: 'Đăng bài lỗi',
  post_cancelled: 'Hủy lịch đăng', post_rescheduled: 'Sửa bài hẹn giờ', page_style_updated: 'Thiết lập footer Fanpage', source_added: 'Thêm nguồn nội dung', competitor_added: 'Thêm đối thủ', sat_channel_added: 'Thêm kênh vệ tinh', sat_channel_updated: 'Sửa kênh vệ tinh', sat_channel_removed: 'Xóa kênh vệ tinh', sat_account_added: 'Thêm tài khoản kênh vệ tinh', sat_account_updated: 'Sửa tài khoản kênh vệ tinh', sat_account_removed: 'Xóa tài khoản kênh vệ tinh', sat_item_added: 'Thêm video kênh vệ tinh', sat_item_updated: 'Sửa video kênh vệ tinh', sat_item_removed: 'Xóa video kênh vệ tinh', sat_post_added: 'Ghi nhận video vệ tinh đã đăng', sat_post_updated: 'Cập nhật số liệu video vệ tinh', sat_post_removed: 'Xóa số liệu video vệ tinh', sat_link_added: 'Tạo liên kết đếm lượt bấm', sat_link_removed: 'Xóa liên kết đếm lượt bấm', competitor_updated: 'Sửa đối thủ', competitor_removed: 'Xóa đối thủ', competitor_item_added: 'Lưu quảng cáo, bài đối thủ', competitor_item_removed: 'Xóa mục đối thủ', competitors_fetched: 'Cập nhật dữ liệu đối thủ', competitor_report: 'AI tổng hợp đối thủ', video_keywords_updated: 'Sửa từ khóa video tham khảo', videos_fetched: 'Lấy video tham khảo', videos_searched: 'Tìm video YouTube', video_added: 'Lưu video tham khảo', source_removed: 'Bỏ nguồn nội dung', post_deleted: 'Xóa bài nháp',
  media_uploaded: 'Tải ảnh/video lên', media_updated: 'Sửa thông tin ảnh/video', media_deleted: 'Xóa ảnh/video khỏi kho', ai_models_updated: 'Đổi model Claude', prompt_accepted: 'Thêm prompt bổ sung', prompt_dismissed: 'Bỏ qua prompt đề xuất', rules_updated: 'Sửa quy định đăng bài', ai_written: 'AI viết bài', ai_media_prompt: 'AI tạo prompt hình ảnh, video', media_to_prompt: 'Ảnh, video thành prompt', prompt_extra_added: 'Lưu prompt bổ sung', api_key_created: 'Tạo mã API', api_key_revoked: 'Thu hồi mã API', api_post_created: 'API tạo bài chờ duyệt', api_knowledge_added: 'API thêm tài liệu kiến thức', api_media_uploaded: 'API tải ảnh/clip vào Kho', api_post_updated: 'API sửa bài chờ duyệt', api_key_updated: 'Đổi quyền tin nhắn của mã API', webhook_created: 'Thêm webhook', webhook_updated: 'Sửa webhook', webhook_deleted: 'Xóa webhook', webhook_rotated: 'Đổi khóa ký webhook', webhook_tested: 'Gửi thử webhook', webhook_retried: 'Gửi lại webhook',
  inbox_replied: 'Trả lời khách', autoreply_updated: 'Sửa tự trả lời bình luận',
  topics_seeded: 'Nạp bộ chủ đề mẫu', topics_replaced: 'Thay bộ chủ đề mẫu', topic_created: 'Thêm chủ đề', topic_updated: 'Sửa chủ đề', topic_deleted: 'Xóa chủ đề', page_brief_updated: 'Sửa hồ sơ Fanpage',
  knowledge_added: 'Nạp tài liệu', knowledge_updated: 'Sửa tài liệu kiến thức', knowledge_deleted: 'Xóa kiến thức', suggestion_accepted: 'Chấp nhận đề xuất chủ đề', suggestion_dismissed: 'Bỏ qua đề xuất chủ đề',
  assistant_run: 'Trợ lý AI chạy', assistant_settings: 'Cài đặt trợ lý AI, Cowork',
  cowork_key_created: 'Tạo mã kết nối Cowork', cowork_key_revoked: 'Thu hồi mã kết nối Cowork', cowork_claimed: 'Cowork nhận việc thiết kế', cowork_uploaded: 'Cowork tải hình thiết kế', cowork_delivered: 'Cowork giao hình thiết kế', cowork_released: 'Cowork trả việc thiết kế',
  design_requested: 'Gửi bài cho Cowork thiết kế', design_revise: 'Yêu cầu Cowork sửa hình', design_more: 'Yêu cầu Cowork thêm phương án', design_used: 'Gắn hình Cowork vào bài', design_cancelled: 'Hủy việc thiết kế', plan_regenerated: 'Lập lại kế hoạch tuần', ai_revised: 'AI viết lại theo góp ý',
  design_req_sent: 'Gửi yêu cầu thiết kế cho Cowork', design_req_revise: 'Yêu cầu Cowork sửa thiết kế', design_req_cancelled: 'Hủy yêu cầu thiết kế', cowork_req_claimed: 'Cowork nhận yêu cầu thiết kế', cowork_req_uploaded: 'Cowork tải kết quả yêu cầu', cowork_req_delivered: 'Cowork giao yêu cầu thiết kế', cowork_req_released: 'Cowork trả yêu cầu thiết kế',
  claude_connected: 'Cho phép Claude kết nối', claude_disconnected: 'Ngắt kết nối Claude', claude_oauth_settings: 'Bật, tắt kết nối Claude', ai_route_settings: 'Đổi thiết lập AI (khóa API hay Claude)', ai_job_api: 'Chạy việc AI bằng khóa API', ai_job_cancelled: 'Hủy việc AI giao Claude', ai_wake_settings: 'Đổi thiết lập Tự gọi Claude', ai_wake_test: 'Gọi thử Claude', ai_job_done: 'Claude trả kết quả việc AI',
  yt_channel_connected: 'Kết nối kênh YouTube', yt_connect_failed: 'Kết nối kênh YouTube lỗi', yt_channel_updated: 'Gắn kênh YouTube với Fanpage', yt_channel_disconnected: 'Ngắt kênh YouTube', yt_video_created: 'Soạn video YouTube nháp', yt_video_updated: 'Sửa video YouTube', yt_video_submitted: 'Gửi duyệt video YouTube', yt_video_rejected: 'Từ chối video YouTube', yt_video_published: 'Đăng video lên YouTube', yt_video_scheduled: 'Hẹn giờ video YouTube', yt_video_failed: 'Đăng video YouTube lỗi', yt_video_cancelled: 'Hủy hẹn giờ video YouTube', yt_video_deleted: 'Xóa video YouTube nháp',
  pages_connected: 'Kết nối Fanpage', pages_connect_failed: 'Kết nối Fanpage lỗi', page_disconnected: 'Ngắt Fanpage',
};

const audState = { user: '', group: '', from: '', to: '', q: '', failed: false };
const AUD_GROUPS = [['', 'Tất cả thao tác'], ['dang-nhap', 'Đăng nhập, mật khẩu'], ['bai-dang', 'Bài đăng'], ['tin-nhan', 'Tin nhắn, bình luận'], ['chu-de-ai', 'Chủ đề, trợ lý AI'], ['kho-media', 'Kho ảnh, video'], ['nghien-cuu', 'Nguồn, đối thủ, video'], ['quan-tri', 'Nhân viên, Fanpage']];
const AUD_BAD = new Set(['login_failed', 'account_locked', 'post_publish_failed', 'pages_connect_failed', 'yt_video_failed', 'yt_connect_failed']);
// Rút gọn thông tin trình duyệt thành "Máy, trình duyệt" dễ đọc.
function shortUA(ua) {
  if (!ua) return '';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Thiết bị khác';
  const br = /Zalo/i.test(ua) ? 'Zalo' : /FBAN|FBAV/.test(ua) ? 'Facebook' : /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /CocCoc|coc_coc/i.test(ua) ? 'Cốc Cốc' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return br ? `${os}, ${br}` : os;
}
const vnDay = (d, add = 0) => (d ? Math.floor(Date.parse(`${d}T00:00:00+07:00`) / 1000) + add : 0);
function audQuery(extra = {}) {
  const qs = new URLSearchParams({ limit: '100' });
  if (audState.user) qs.set('user', audState.user);
  if (audState.group) qs.set('group', audState.group);
  if (audState.from) qs.set('from', String(vnDay(audState.from)));
  if (audState.to) qs.set('to', String(vnDay(audState.to, 86400)));
  if (audState.q) qs.set('q', audState.q);
  if (audState.failed) qs.set('failed', '1');
  for (const [k, v] of Object.entries(extra)) qs.set(k, v);
  return qs;
}
function audRow(e) {
  const dev = [shortUA(e.user_agent), e.ip].filter(Boolean).join(' · ');
  return `<tr><td class="small muted">${fmtTime(e.created_at)}</td><td class="small">${esc(e.user_name || e.user_email || (e.action === 'login_failed' ? 'Không rõ' : 'Hệ thống'))}</td>
    <td>${AUD_BAD.has(e.action) ? `<span class="badge err">${esc(ACTIONS[e.action] || e.action)}</span>` : esc(ACTIONS[e.action] || e.action)}</td><td class="small">${esc(e.target || '')}</td><td class="small muted">${esc(dev)}</td></tr>`;
}

async function viewAudit() {
  layout('nhat-ky', 'Nhật ký', 'Giám sát đăng nhập và thao tác của nhân sự', '<div class="muted">Đang tải…</div>');
  const d = await api(`/api/audit?${audQuery()}`);
  const v = document.getElementById('view');
  const staff = d.staff || [];
  const sRows = staff.map((u) => {
    const locked = u.locked_until && u.locked_until > Date.now() / 1000;
    return `<tr><td><b>${esc(u.name || '–')}</b><div class="muted small">${esc(u.email)}</div>${u.status !== 'active' ? '<span class="badge off">Đã khóa</span>' : ''}${locked ? '<span class="badge err">Tạm khóa do nhập sai</span>' : ''}</td>
      <td class="small">${u.last_login_at ? fmtTime(u.last_login_at) : '–'}<div class="muted">${esc([shortUA(u.last_ua), u.last_ip].filter(Boolean).join(' · '))}</div></td>
      <td class="small">${u.last_seen_at ? fmtTime(u.last_seen_at) : '–'}</td>
      <td class="small">${u.logins || 0}</td><td class="small">${u.failed ? `<span class="badge err">${u.failed}</span>` : '0'}</td><td class="small">${u.actions || 0}</td>
      <td><button class="btn ghost sm" data-aud-user="${u.id}">Xem nhật ký</button></td></tr>`;
  }).join('');
  v.innerHTML = `<div class="card"><h2>Nhân sự 7 ngày qua</h2>
      <table class="cards"><thead><tr><th>Nhân viên</th><th>Đăng nhập gần nhất</th><th>Hoạt động gần nhất</th><th>Lần đăng nhập</th><th>Đăng nhập sai</th><th>Thao tác</th><th></th></tr></thead><tbody>${sRows}</tbody></table>
      ${d.unknown_failed ? `<div class="alert warn">${d.unknown_failed} lần đăng nhập sai bằng email không có trong hệ thống trong 7 ngày qua. Chọn loại "Đăng nhập, mật khẩu" để xem.</div>` : ''}
      <div class="muted small">"Hoạt động gần nhất" là lần cuối nhân viên mở hệ thống (cập nhật 5 phút một lần). "Thao tác" gồm soạn, sửa, duyệt, đăng bài, trả lời khách, sửa chủ đề… không tính đăng nhập.</div></div>
    <div class="card filters audf">
      <div><label for="aud-user">Nhân viên</label><select id="aud-user"><option value="">Tất cả</option>${staff.map((u) => `<option value="${u.id}">${esc(u.name || u.email)}</option>`).join('')}<option value="system">Hệ thống tự chạy, không rõ</option></select></div>
      <div><label for="aud-group">Loại thao tác</label><select id="aud-group">${AUD_GROUPS.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></div>
      <div><label for="aud-from">Từ ngày</label><input type="date" id="aud-from" value="${esc(audState.from)}"></div>
      <div><label for="aud-to">Đến ngày</label><input type="date" id="aud-to" value="${esc(audState.to)}"></div>
      <div><label for="aud-q">Tìm theo đối tượng</label><input id="aud-q" maxlength="80" placeholder="Tên bài, email, Fanpage…" value="${esc(audState.q)}"></div>
      <div class="end"><label class="check"><input type="checkbox" id="aud-failed" ${audState.failed ? 'checked' : ''}> Chỉ lỗi, đăng nhập sai</label></div>
      <div class="end row"><button class="btn sm" id="aud-go">Lọc</button><button class="btn ghost sm" id="aud-reset">Bỏ lọc</button><button class="btn ghost sm" id="aud-csv">Tải CSV</button></div></div>
    <div class="card"><table class="cards"><thead><tr><th>Thời gian</th><th>Người thực hiện</th><th>Thao tác</th><th>Đối tượng</th><th>Thiết bị, IP</th></tr></thead><tbody id="aud-rows">
      ${d.entries.map(audRow).join('') || '<tr><td colspan="5" class="muted">Không có thao tác nào khớp bộ lọc.</td></tr>'}</tbody></table>
      ${d.more ? '<div class="row"><button class="btn ghost sm" id="aud-more">Xem thêm</button></div>' : ''}</div>`;
  v.querySelector('#aud-user').value = audState.user;
  v.querySelector('#aud-group').value = audState.group;
  const read = () => Object.assign(audState, { user: v.querySelector('#aud-user').value, group: v.querySelector('#aud-group').value, from: v.querySelector('#aud-from').value, to: v.querySelector('#aud-to').value, q: v.querySelector('#aud-q').value.trim(), failed: v.querySelector('#aud-failed').checked });
  v.querySelector('#aud-go').onclick = () => { read(); viewAudit(); };
  v.querySelector('#aud-q').onkeydown = (e) => { if (e.key === 'Enter') { read(); viewAudit(); } };
  ['#aud-user', '#aud-group', '#aud-failed'].forEach((sel) => { v.querySelector(sel).onchange = () => { read(); viewAudit(); }; });
  v.querySelector('#aud-reset').onclick = () => { Object.assign(audState, { user: '', group: '', from: '', to: '', q: '', failed: false }); viewAudit(); };
  v.querySelectorAll('[data-aud-user]').forEach((b) => { b.onclick = () => { audState.user = b.dataset.audUser; viewAudit(); }; });
  let lastId = d.entries.length ? d.entries[d.entries.length - 1].id : 0;
  const more = v.querySelector('#aud-more');
  if (more) more.onclick = async () => {
    more.disabled = true;
    const r = await api(`/api/audit?${audQuery({ before: String(lastId), summary: '0' })}`);
    v.querySelector('#aud-rows').insertAdjacentHTML('beforeend', r.entries.map(audRow).join(''));
    if (r.entries.length) lastId = r.entries[r.entries.length - 1].id;
    if (r.more) more.disabled = false; else more.remove();
  };
  v.querySelector('#aud-csv').onclick = async (e) => {
    read(); e.target.disabled = true;
    const r = await api(`/api/audit?${audQuery({ limit: '500', summary: '0' })}`).finally(() => { e.target.disabled = false; });
    const cell = (x) => `"${String(x ?? '').replace(/"/g, '""')}"`;
    const lines = [['Thời gian', 'Người thực hiện', 'Email', 'Thao tác', 'Đối tượng', 'Thiết bị', 'IP'].map(cell).join(',')]
      .concat(r.entries.map((x) => [new Date(x.created_at * 1000).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }), x.user_name || '', x.user_email || '', ACTIONS[x.action] || x.action, x.target || '', shortUA(x.user_agent), x.ip || ''].map(cell).join(',')));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `nhat-ky-farmbase-social-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
  };
}

// ---------- Tài khoản ----------
function viewAccount() {
  layout('tai-khoan', 'Tài khoản', esc(`${me.email} · ${me.role_label}`), `
    ${me.role === 'owner' ? '<div class="card only-mobile"><h2>Quản trị</h2><div class="row"><a class="btn ghost" href="#/nhan-vien">Nhân viên</a><a class="btn ghost" href="#/nhat-ky">Nhật ký</a><a class="btn ghost" href="#/ket-noi-api">Kết nối API, MCP</a><a class="btn ghost" href="#/thiet-lap-ai">Thiết lập AI</a></div></div>' : ''}
    <div class="card only-mobile"><h2>Mục khác</h2><div class="row"><a class="btn ghost" href="#/bai-dang">Bài đăng</a><a class="btn ghost" href="#/quy-dinh">Quy định đăng bài</a><a class="btn ghost" href="#/bao-cao">Báo cáo</a><a class="btn ghost" href="/prompt/">Thư viện prompt</a>${me.role !== 'agent' ? '<a class="btn ghost" href="#/nguon-noi-dung">Nguồn nội dung</a>' : ''}${me.role === 'owner' || me.role === 'manager' ? '<a class="btn ghost" href="#/quang-cao">Quảng cáo</a>' : ''}</div></div>
    <div class="card"><h2>Đổi mật khẩu</h2>${passwordForm(false)}</div>
    <div class="card"><h2>Cài lên điện thoại</h2><p class="muted small" style="margin-top:0">
      <b>Android:</b> mở trang này bằng Chrome, bấm menu ⋮ rồi "Cài đặt ứng dụng".<br>
      <b>iPhone:</b> mở bằng Safari, bấm nút Chia sẻ rồi "Thêm vào Màn hình chính".</p></div>
    <div class="card"><h2>Phiên đăng nhập</h2><div class="row">
      <button class="btn ghost" id="out">Đăng xuất</button><button class="btn danger" id="outall">Đăng xuất mọi thiết bị</button></div></div>`);
  bindPasswordForm(() => viewAccount());
  document.getElementById('out').onclick = logout;
  document.getElementById('outall').onclick = async () => {
    if (!(await confirmBox('Đăng xuất mọi thiết bị?', 'Mọi máy tính và điện thoại đang đăng nhập tài khoản này sẽ phải đăng nhập lại. Các kết nối Claude do tài khoản này cho phép cũng bị ngắt.', 'Đăng xuất hết', true))) return;
    await api('/api/auth/logout-all', { method: 'POST' }).catch(() => {});
    me = null; go('dang-nhap');
  };
}

// ---------- Định tuyến ----------
// ---------- Chủ đề nội dung: chủ đề → chủ đề con → bài viết, hình ảnh, video, ads ----------
const topicState = { page: localStorage.getItem('fbsTopicPage') || '', tab: 'chu-de' };
const TOPIC_LABELS = { goal: 'Mục tiêu truyền thông', audience: 'Đối tượng', hook: 'Câu móc (hook), mỗi dòng một phương án', message: 'Thông điệp chính', cta: 'Lời kêu gọi hành động (CTA)', facts: 'Dữ kiện được phép dùng, mỗi dòng một ý', ideas: 'Ý bài viết, mỗi dòng một ý', formats: 'Định dạng', visual: 'Hình ảnh, video cần làm', prompt_ids: 'Mẫu prompt (Thư viện prompt)', storyboard_id: 'Storyboard mẫu', ads: 'Gợi ý chạy quảng cáo', keywords: 'Từ khóa đọc tin (cách nhau dấu phẩy)' };
const canEditTopics = () => ['owner', 'manager', 'editor'].includes(me.role);
const isMgr = () => me.role === 'owner' || me.role === 'manager';

// Thư viện prompt (tải một lần từ /prompt/, dùng để hiện tên mẫu và nội dung prompt cạnh chủ đề).
let promptLib = null;
function loadPromptLib() {
  if (promptLib) return promptLib;
  const load = (src) => new Promise((res) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = res; document.head.appendChild(s); });
  promptLib = Promise.all([window.PROMPTS ? null : load('/prompt/data.js'), window.SB_MAU ? null : load('/prompt/storyboard-mau.js')]).then(() => ({
    prompts: Object.fromEntries((window.PROMPTS || []).map((p) => [p.id, p])),
    list: window.PROMPTS || [],
    sbs: Object.fromEntries((window.SB_MAU || []).map((s) => [s.id, s])),
  }));
  return promptLib;
}
const promptChip = (lib, id) => { const p = lib?.prompts[id]; return `<button type="button" class="chip pchip" data-prompt="${esc(id)}" title="${esc(p?.name || id)}">${esc(id)}${p ? ` · ${esc(p.name.slice(0, 42))}` : ''}</button>`; };

function openPrompt(lib, id) {
  const p = lib.prompts[id];
  if (!p) { toast('Không tìm thấy mẫu prompt này'); return; }
  modal(`<h2>${esc(p.id)} · ${esc(p.name)}</h2>
    <div class="muted small">${esc(p.groupName)} · ${esc({ video: 'Video', image: 'Hình ảnh', doc: 'Tài liệu' }[p.kind] || p.kind)} · Công cụ: ${esc(p.tool || '')}</div>
    ${p.dungcho ? `<p class="small">Dùng cho: ${esc(p.dungcho)}</p>` : ''}
    <div class="secret pre">${esc(p.text)}</div>
    <div class="actions"><a class="btn ghost" href="/prompt/" target="_blank" rel="noopener">Mở Thư viện prompt</a><button class="btn ghost" data-copy>Sao chép prompt</button><button class="btn" data-close>Đóng</button></div>`,
  (m, close) => {
    m.querySelector('[data-close]').onclick = close;
    m.querySelector('[data-copy]').onclick = async () => { try { await navigator.clipboard.writeText(p.text); toast('Đã sao chép prompt'); } catch { toast('Không sao chép được, vui lòng chép tay'); } };
  });
}
function bindPrompts(root, lib) { root.querySelectorAll('[data-prompt]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); openPrompt(lib, b.dataset.prompt); })); }

function storyboardHtml(lib, id) {
  const s = lib?.sbs[id];
  if (!s) return '';
  return `<details class="sb"><summary>Storyboard mẫu: ${esc(s.ten)} (${esc(s.kho || '')}, ${s.dur} giây)</summary>
    <table class="sbt"><thead><tr><th>Cảnh</th><th>Hình ảnh</th><th>Chữ trên màn hình</th><th>Lời đọc</th></tr></thead><tbody>
    ${(s.scenes || []).map((c, i) => `<tr><td>${i + 1}${c[1] ? ` <button type="button" class="link" data-prompt="${esc(c[1])}">${esc(c[1])}</button>` : ''}</td><td>${esc(c[2] || '')}</td><td>${esc(c[3] || '')}</td><td>${esc(c[4] || '')}</td></tr>`).join('')}
    </tbody></table></details>`;
}

async function topicPagePick(active) {
  const { pages } = await api('/api/pages');
  const usable = pages.filter((p) => p.status !== 'disconnected');
  if (!usable.some((p) => p.id === topicState.page)) topicState.page = usable[0]?.id || '';
  const sel = usable.length > 1 ? `<select id="tpage" class="sm" aria-label="Fanpage">${usable.map((p) => `<option value="${esc(p.id)}" ${p.id === topicState.page ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : '';
  return { usable, sel, bind: () => { const s = document.getElementById('tpage'); if (s) s.onchange = () => { topicState.page = s.value; try { localStorage.setItem('fbsTopicPage', s.value); } catch {} render(); }; } };
}

async function viewTopics(q) {
  if (q?.get('tab')) topicState.tab = q.get('tab');
  layout('chu-de', 'Chủ đề nội dung', 'Chủ đề, chủ đề con, kho kiến thức: nền để AI soạn bài, chọn hình ảnh, video và chạy quảng cáo', '<div class="muted">Đang tải…</div>');
  const pick = await topicPagePick();
  const v = document.getElementById('view');
  document.querySelector('.top .row').innerHTML = pick.sel;
  pick.bind();
  if (!topicState.page) { v.innerHTML = '<div class="card">Chưa có Fanpage nào. Vui lòng kết nối Fanpage trước.</div>'; return; }
  const [d, lib] = await Promise.all([api(`/api/topics?page_id=${encodeURIComponent(topicState.page)}`), loadPromptLib()]);
  if (d.seeded) toast(`Đã nạp bộ chủ đề mẫu "${d.templates.find((t) => t.key === d.seeded)?.name}" cho Trang này`);
  const tabs = [['chu-de', 'Chủ đề'], ['kien-thuc', 'Kho kiến thức'], ['de-xuat', `Đề xuất cập nhật${d.pending_suggestions ? ` (${d.pending_suggestions})` : ''}`], ['ho-so', 'Hồ sơ Fanpage']];
  v.innerHTML = `<div class="seg tabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" class="${topicState.tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div><div id="tbody"></div>`;
  v.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { topicState.tab = b.dataset.tab; viewTopicsTab(d, lib); v.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b)); }));
  viewTopicsTab(d, lib);
}

function viewTopicsTab(d, lib) {
  const box = document.getElementById('tbody');
  if (topicState.tab === 'kien-thuc') return renderKnowledge(box, d);
  if (topicState.tab === 'de-xuat') return renderSuggestions(box, d);
  if (topicState.tab === 'ho-so') return renderBrief(box, d);
  return renderTopicTree(box, d, lib);
}

function renderTopicTree(box, d, lib) {
  const total = d.topics.reduce((a, t) => a + (t.share || 0), 0);
  const tplPick = `<select id="tpl" class="sm">${d.templates.map((t) => `<option value="${t.key}" ${t.key === d.suggested_template ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>`;
  if (!d.topics.length) {
    box.innerHTML = `<div class="card"><h2>Trang "${esc(d.page.name)}" chưa có chủ đề</h2>
      <p class="muted">Quý khách nạp bộ chủ đề mẫu (đã có hook, thông điệp, CTA, dữ kiện, hình ảnh, prompt, gợi ý ads) rồi chỉnh lại, hoặc tự tạo chủ đề.</p>
      <div class="row">${isMgr() ? `${tplPick}<button class="btn" id="seed">Nạp bộ mẫu</button>` : ''}${d.can_edit ? '<button class="btn ghost" id="addtop">Tạo chủ đề</button>' : ''}</div></div>`;
  } else {
    box.innerHTML = `<div class="card row between"><div class="muted small">${d.topics.length} chủ đề, ${d.topics.reduce((a, t) => a + t.children.length, 0)} chủ đề con · tổng tỷ trọng ${total}%${total !== 100 ? ' (nên bằng 100%)' : ''}. Trợ lý AI chỉ soạn bài theo chủ đề con đang bật.</div>
      <div class="row">${d.can_edit ? '<button class="btn sm" id="addtop">Thêm chủ đề</button>' : ''}${isMgr() && d.suggested_template ? '<button class="btn ghost sm" id="reseed">Thay bằng bộ mẫu mới nhất</button>' : ''}<a class="btn ghost sm" href="#/tro-ly">Trợ lý AI</a></div></div>
      ${d.topics.map((t) => `<section class="card topic ${t.status === 'paused' ? 'paused' : ''}">
        <div class="row between thead2"><div class="grow"><h2 style="margin:0">${esc(t.title)} ${t.share ? `<span class="badge">${t.share}%</span>` : ''} ${t.status === 'paused' ? '<span class="badge off">Tạm dừng</span>' : ''}</h2>
          ${t.goal ? `<div class="muted small">${esc(t.goal)}</div>` : ''}${t.message ? `<div class="small">Thông điệp: ${esc(t.message)}</div>` : ''}</div>
          ${d.can_edit ? `<div class="row"><button class="btn ghost sm" data-edit="${t.id}">Sửa</button><button class="btn sm" data-addsub="${t.id}">+ Chủ đề con</button></div>` : ''}</div>
        <div class="subs">${t.children.map((c) => `<div class="sub ${c.status === 'paused' ? 'paused' : ''}" data-view-sub="${c.id}" tabindex="0">
          <div class="row between"><b>${esc(c.title)}</b>${c.status === 'paused' ? '<span class="badge off">Tạm dừng</span>' : ''}</div>
          ${c.hook ? `<div class="small hk">“${esc(c.hook.split('\n')[0])}”</div>` : ''}
          ${c.cta ? `<div class="small muted">👉 ${esc(c.cta)}</div>` : ''}
          <div class="chips">${c.formats ? `<span class="chip">${esc(c.formats)}</span>` : ''}${(c.prompt_ids || '').split(',').filter(Boolean).slice(0, 3).map((id) => promptChip(lib, id)).join('')}</div>
        </div>`).join('') || '<div class="muted small">Chưa có chủ đề con.</div>'}</div></section>`).join('')}`;
  }
  const byId = {};
  for (const t of d.topics) { byId[t.id] = t; for (const c of t.children) byId[c.id] = { ...c, parent: t }; }
  box.querySelector('#seed')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try { await api('/api/topics/seed', { method: 'POST', body: { page_id: d.page.id, template: box.querySelector('#tpl').value } }); toast('Đã nạp bộ chủ đề mẫu'); render(); } catch (err) { toast(err.message); e.target.disabled = false; }
  });
  box.querySelector('#reseed')?.addEventListener('click', async (e) => {
    const name = d.templates.find((t) => t.key === d.suggested_template)?.name || '';
    if (!(await confirmBox('Thay bằng bộ mẫu mới nhất?', `Toàn bộ chủ đề hiện tại của Trang sẽ bị xóa và thay bằng bộ mẫu "${name}" mới nhất; Hồ sơ Fanpage cũng được thay theo bộ mẫu. Bài đã soạn vẫn giữ nguyên. Không khôi phục được chủ đề cũ.`, 'Thay bộ mẫu', true))) return;
    e.target.disabled = true;
    try { await api('/api/topics/seed', { method: 'POST', body: { page_id: d.page.id, template: d.suggested_template, replace: true } }); toast('Đã thay bằng bộ chủ đề mẫu mới nhất'); render(); } catch (err) { toast(err.message); e.target.disabled = false; }
  });
  box.querySelector('#addtop')?.addEventListener('click', () => openTopicForm(d, null, null, lib));
  box.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => openTopicForm(d, byId[b.dataset.edit], null, lib)));
  box.querySelectorAll('[data-addsub]').forEach((b) => (b.onclick = () => openTopicForm(d, null, byId[b.dataset.addsub], lib)));
  box.querySelectorAll('[data-view-sub]').forEach((el) => {
    const open = () => openSubTopic(d, byId[el.dataset.viewSub], lib);
    el.onclick = open; el.onkeydown = (e) => { if (e.key === 'Enter') open(); };
  });
  bindPrompts(box, lib);
}

function openSubTopic(d, c, lib) {
  const row = (k, pre = false) => (c[k] ? `<div class="tf"><div class="muted small">${TOPIC_LABELS[k]}</div><div class="${pre ? 'pre' : ''}">${esc(c[k])}</div></div>` : '');
  modal(`<div class="muted small">${esc(c.parent.title)}</div><h2>${esc(c.title)}</h2>
    <div class="tgrid">${row('goal')}${row('audience')}</div>${row('hook', true)}${row('message')}${row('cta')}${row('facts', true)}${row('ideas', true)}
    <div class="tgrid">${row('formats')}${row('visual')}</div>
    ${c.prompt_ids ? `<div class="tf"><div class="muted small">${TOPIC_LABELS.prompt_ids}</div><div class="chips">${c.prompt_ids.split(',').map((id) => promptChip(lib, id)).join('')}</div></div>` : ''}
    ${storyboardHtml(lib, c.storyboard_id)}
    ${row('ads', true)}${row('keywords')}
    <div class="actions">${d.can_edit ? '<button class="btn ghost" data-edit>Sửa</button>' : ''}<button class="btn ghost" data-write>Soạn bài từ chủ đề này</button><button class="btn" data-close>Đóng</button></div>`,
  (m, close) => {
    m.querySelector('[data-close]').onclick = close;
    m.querySelector('[data-edit]')?.addEventListener('click', () => { close(); openTopicForm(d, c, c.parent, lib); });
    m.querySelector('[data-write]').onclick = () => {
      close();
      const brief = [`Chủ đề: ${c.title}`, c.hook ? `Hook: ${c.hook.split('\n')[0]}` : '', c.message ? `Thông điệp: ${c.message}` : '', c.cta ? `CTA: ${c.cta}` : '', c.facts ? `Dữ kiện: ${c.facts.replace(/\n/g, '; ')}` : ''].filter(Boolean).join('\n');
      openContentForm([{ id: d.page.id, name: d.page.name }], null, { can_create: true, can_approve: isMgr(), media_enabled: true }, { brief });
    };
    bindPrompts(m, lib);
  });
}

function openTopicForm(d, item, parent, lib) {
  const isSub = item ? !!item.parent_id : !!parent;
  const v = item || {};
  const fields = isSub ? Object.keys(TOPIC_LABELS) : ['goal', 'audience', 'message'];
  const ta = (k, rows = 2) => `<label for="tf-${k}">${TOPIC_LABELS[k]}</label><textarea id="tf-${k}" rows="${rows}">${esc(v[k] || '')}</textarea>`;
  const inp = (k) => `<label for="tf-${k}">${TOPIC_LABELS[k]}</label><input id="tf-${k}" value="${esc(v[k] || '')}">`;
  const sbs = Object.values(lib.sbs);
  const body = fields.map((k) => {
    if (k === 'prompt_ids') return `${inp(k)}<details class="ppick"><summary>Chọn từ Thư viện prompt</summary><input id="psearch" type="search" placeholder="Tìm mẫu: ảnh 4:5, Reels, sự kiện..."><div id="plist" class="plist"></div></details>`;
    if (k === 'storyboard_id') return `<label for="tf-${k}">${TOPIC_LABELS[k]}</label><select id="tf-${k}"><option value="">(Không dùng)</option>${sbs.map((s) => `<option value="${esc(s.id)}" ${s.id === v[k] ? 'selected' : ''}>${esc(s.ten)}</option>`).join('')}</select>`;
    if (['facts', 'ideas', 'hook', 'ads'].includes(k)) return ta(k, k === 'facts' ? 5 : 3);
    if (['formats', 'keywords', 'audience', 'cta'].includes(k)) return inp(k);
    return ta(k);
  }).join('');
  modal(`<h2>${item ? 'Sửa' : 'Thêm'} ${isSub ? 'chủ đề con' : 'chủ đề'}</h2>${parent && !item ? `<div class="muted small">Thuộc chủ đề: ${esc(parent.title)}</div>` : ''}
    <form id="tf" novalidate><label for="tf-title">Tên ${isSub ? 'chủ đề con' : 'chủ đề'}</label><input id="tf-title" maxlength="160" value="${esc(v.title || '')}">
      ${!isSub ? `<label for="tf-share">Tỷ trọng trong kế hoạch (%)</label><input id="tf-share" type="number" min="0" max="100" value="${v.share || 0}">` : ''}
      ${body}
      <label class="check"><input type="checkbox" id="tf-paused" ${v.status === 'paused' ? 'checked' : ''}> Tạm dừng (trợ lý AI không soạn bài theo ${isSub ? 'chủ đề con' : 'chủ đề'} này)</label>
      <div id="tfmsg"></div>
      <div class="actions">${item && isMgr() ? '<button type="button" class="btn ghost danger" data-del>Xóa</button>' : ''}<button type="button" class="btn ghost" data-close>Hủy</button><button type="button" class="btn" data-save>Lưu</button></div></form>`,
  (m, close) => {
    m.querySelector('[data-close]').onclick = close;
    const pl = m.querySelector('#plist');
    if (pl) {
      const ids = () => m.querySelector('#tf-prompt_ids').value.split(/[\s,;]+/).filter(Boolean);
      const draw = () => {
        const qv = m.querySelector('#psearch').value.toLowerCase();
        const cur = new Set(ids());
        pl.innerHTML = lib.list.filter((p) => !qv || `${p.id} ${p.name} ${p.groupName}`.toLowerCase().includes(qv)).slice(0, 60)
          .map((p) => `<label class="check"><input type="checkbox" value="${esc(p.id)}" ${cur.has(p.id) ? 'checked' : ''}> <b>${esc(p.id)}</b> ${esc(p.name)} <span class="muted">· ${esc(p.groupName)}</span></label>`).join('');
        pl.querySelectorAll('input').forEach((i) => (i.onchange = () => {
          const s = new Set(ids()); if (i.checked) s.add(i.value); else s.delete(i.value);
          m.querySelector('#tf-prompt_ids').value = [...s].slice(0, 8).join(',');
        }));
      };
      m.querySelector('#psearch').oninput = draw; draw();
    }
    m.querySelector('[data-del]')?.addEventListener('click', async () => {
      if (!(await confirmBox('Xóa chủ đề?', `Xóa "${v.title}"${!isSub ? ' và toàn bộ chủ đề con' : ''}. Bài đã soạn vẫn giữ nguyên. Không hoàn tác được.`, 'Xóa', true))) return;
      try { await api(`/api/topics/${item.id}`, { method: 'DELETE' }); close(); toast('Đã xóa'); render(); } catch (e) { toast(e.message); }
    });
    m.querySelector('[data-save]').onclick = async (e) => {
      const b = { title: m.querySelector('#tf-title').value, status: m.querySelector('#tf-paused').checked ? 'paused' : 'active' };
      for (const k of fields) b[k] = m.querySelector(`#tf-${k}`).value;
      if (!isSub) b.share = m.querySelector('#tf-share').value;
      if (!b.title.trim()) { m.querySelector('#tfmsg').innerHTML = '<div class="alert err">Vui lòng nhập tên.</div>'; return; }
      e.target.disabled = true;
      try {
        if (item) await api(`/api/topics/${item.id}`, { method: 'PATCH', body: b });
        else await api('/api/topics', { method: 'POST', body: { ...b, page_id: d.page.id, parent_id: parent?.id || null } });
        close(); toast('Đã lưu'); render();
      } catch (err) { m.querySelector('#tfmsg').innerHTML = `<div class="alert err">${esc(err.message)}</div>`; e.target.disabled = false; }
    };
  });
}

const KKIND = { doc: ['Tài liệu', ''], news: ['Tin tức', 'warn'], feedback: ['Góp ý', 'ok'] };
async function renderKnowledge(box, d) {
  box.innerHTML = '<div class="muted">Đang tải…</div>';
  const k = await api(`/api/knowledge?page_id=${encodeURIComponent(d.page.id)}`);
  box.innerHTML = `<div class="card row between"><div class="muted small">AI chỉ đọc bản tóm tắt ngắn của mỗi mục (tiết kiệm chi phí). Tin tức được trợ lý tự đọc mỗi sáng từ <a href="#/nguon-noi-dung">Nguồn nội dung</a>, chọn tin khớp từ khóa của chủ đề.</div>
    <div class="row">${k.can_edit ? '<button class="btn sm" id="addk">Nạp tài liệu</button>' : ''}${isMgr() ? '<button class="btn ghost sm" id="learn">Đọc tin ngay</button>' : ''}</div></div>
    <div class="card">${k.items.length ? k.items.map((i) => `<div class="list-item kitem"><div class="grow">
      <div class="row"><span class="badge ${KKIND[i.kind][1]}">${KKIND[i.kind][0]}</span><b>${esc(i.title)}</b>${!i.page_id ? '<span class="badge off">Mọi Trang</span>' : ''}</div>
      <div class="small">${esc(i.digest || i.preview || '')}</div>
      <div class="muted small">${fmtTime(i.created_at)}${i.created_by_name ? ` · ${esc(i.created_by_name)}` : ''}${i.url ? ` · <a href="${esc(i.url)}" target="_blank" rel="noopener">Nguồn</a>` : ''}</div></div>
      <div class="row">${k.can_edit ? `<button class="btn ghost sm" data-kedit="${i.id}">Sửa</button>` : ''}${isMgr() ? `<button class="btn ghost sm danger" data-kdel="${i.id}">Xóa</button>` : ''}</div></div>`).join('') : '<div class="muted">Chưa có kiến thức. Nạp tài liệu (hồ sơ năng lực, kế hoạch sự kiện, báo cáo, bài báo) để AI viết đúng dữ kiện.</div>'}</div>`;
  const byId = Object.fromEntries(k.items.map((i) => [i.id, i]));
  box.querySelector('#addk')?.addEventListener('click', () => openKnowledgeForm(d));
  box.querySelector('#learn')?.addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Đang đọc tin…';
    try { const r = await api('/api/assistant/run', { method: 'POST', body: { page_id: d.page.id, steps: ['learn'] } }); toast(r.log?.[r.log.length - 1] || 'Đã đọc tin'); renderKnowledge(box, d); } catch (err) { toast(err.message); e.target.disabled = false; }
  });
  box.querySelectorAll('[data-kedit]').forEach((b) => (b.onclick = async () => {
    let i = byId[b.dataset.kedit];
    try { i = (await api(`/api/knowledge/${i.id}`)).item; } catch (e) { toast(e.message); return; }
    modal(`<h2>Sửa tài liệu</h2>
      <label for="kt2">Tên</label><input id="kt2" maxlength="200" value="${esc(i.title)}">
      <label for="kb2">Nội dung (tối đa 20.000 ký tự)</label><textarea id="kb2" rows="12" maxlength="20000">${esc(i.body || '')}</textarea>
      <label for="kd">Bản tóm tắt AI đọc khi viết bài</label><textarea id="kd" rows="5">${esc(i.digest || '')}</textarea>
      <label class="check"><input type="checkbox" id="kre"> AI tóm tắt lại theo nội dung mới</label>
      <div class="actions"><button class="btn ghost" data-close>Hủy</button><button class="btn" data-save>Lưu</button></div>`, (m, close) => {
      m.querySelector('[data-close]').onclick = close;
      m.querySelector('[data-save]').onclick = async (e) => {
        const re = m.querySelector('#kre').checked;
        e.target.disabled = true; e.target.textContent = re ? 'AI đang tóm tắt…' : 'Đang lưu…';
        try { await api(`/api/knowledge/${i.id}`, { method: 'PATCH', body: { title: m.querySelector('#kt2').value, body: m.querySelector('#kb2').value, ...(re ? { redigest: true } : { digest: m.querySelector('#kd').value }) } }); close(); renderKnowledge(box, d); } catch (err) { toast(err.message); e.target.disabled = false; e.target.textContent = 'Lưu'; }
      };
    });
  }));
  box.querySelectorAll('[data-kdel]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Xóa mục kiến thức?', `Xóa "${byId[b.dataset.kdel].title}". Không hoàn tác được.`, 'Xóa', true))) return;
    try { await api(`/api/knowledge/${b.dataset.kdel}`, { method: 'DELETE' }); renderKnowledge(box, d); } catch (e) { toast(e.message); }
  }));
}

function openKnowledgeForm(d) {
  modal(`<h2>Nạp tài liệu vào kho kiến thức</h2>
    <form id="kf" novalidate><label for="kt">Tên tài liệu</label><input id="kt" maxlength="200" placeholder="Ví dụ: Kế hoạch tập huấn tháng 12 tại Krông Pắc">
      <label for="kfile">Chọn file chữ (.txt, .md, .csv) hoặc dán nội dung bên dưới</label><input id="kfile" type="file" accept=".txt,.md,.csv,text/plain,text/markdown,text/csv">
      <label for="kb">Nội dung</label><textarea id="kb" rows="8" placeholder="Dán nội dung tài liệu (tối đa 20.000 ký tự). Với PDF, Word: mở file, chép phần chữ rồi dán vào đây."></textarea>
      <label for="ku">Liên kết nguồn (không bắt buộc)</label><input id="ku" type="url" placeholder="https://">
      <label class="check"><input type="checkbox" id="kall"> Dùng cho mọi Fanpage</label>
      <div class="muted small">AI tóm tắt tài liệu thành bản ngắn để dùng khi soạn bài. Không dán dữ liệu cá nhân của bà con (tên, số điện thoại, CCCD).</div>
      <div id="kmsg"></div>
      <div class="actions"><button type="button" class="btn ghost" data-close>Hủy</button><button type="button" class="btn" data-save>Nạp</button></div></form>`,
  (m, close) => {
    m.querySelector('[data-close]').onclick = close;
    m.querySelector('#kfile').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      if (f.size > 400000) { toast('File quá lớn (tối đa khoảng 400 KB chữ)'); return; }
      m.querySelector('#kb').value = (await f.text()).slice(0, 20000);
      if (!m.querySelector('#kt').value) m.querySelector('#kt').value = f.name.replace(/\.[^.]+$/, '');
    };
    m.querySelector('[data-save]').onclick = async (e) => {
      e.target.disabled = true; m.querySelector('#kmsg').innerHTML = '<div class="muted small">Đang nạp và tóm tắt…</div>';
      try {
        await api('/api/knowledge', { method: 'POST', body: { page_id: d.page.id, title: m.querySelector('#kt').value, body: m.querySelector('#kb').value, url: m.querySelector('#ku').value, all_pages: m.querySelector('#kall').checked } });
        close(); toast('Đã nạp tài liệu'); renderKnowledge(document.getElementById('tbody'), d);
      } catch (err) { m.querySelector('#kmsg').innerHTML = `<div class="alert err">${esc(err.message)}</div>`; e.target.disabled = false; }
    };
  });
}

async function renderSuggestions(box, d) {
  box.innerHTML = '<div class="muted">Đang tải…</div>';
  const s = await api(`/api/topics/suggestions?page_id=${encodeURIComponent(d.page.id)}`);
  const F = { title: 'Tên', hook: 'Hook', message: 'Thông điệp', cta: 'CTA', facts: 'Dữ kiện mới', formats: 'Định dạng', keywords: 'Từ khóa' };
  box.innerHTML = `<div class="card row between"><div class="muted small">Trợ lý xem tương tác bài đã đăng (7, 15, 30 ngày), tin tức, tài liệu và góp ý rồi đề xuất cân chỉnh chủ đề vào sáng thứ Hai và thứ Năm. Quý khách chấp nhận thì chủ đề được cập nhật, bỏ qua thì giữ nguyên.</div>
    ${isMgr() ? '<button class="btn ghost sm" id="sugnow">Đề xuất ngay</button>' : ''}</div>
    ${s.items.length ? s.items.map((x) => `<div class="card sugg"><div class="row between"><b>${Array.isArray(x.payload.shares) ? 'Cân chỉnh tỷ trọng chủ đề' : x.action === 'new' ? `Thêm chủ đề con${x.parent_title ? ` vào "${esc(x.parent_title)}"` : ''}` : `Cập nhật "${esc(x.topic_title || '')}"`}</b><span class="muted small">${fmtTime(x.created_at)}</span></div>
      ${x.reason ? `<div class="small">Lý do: ${esc(x.reason)}</div>` : ''}
      ${Array.isArray(x.payload.shares) ? `<div class="tf"><div class="muted small">Cân chỉnh tỷ trọng chủ đề</div>${x.payload.shares.map((r) => `<div class="small">${esc(r.title)}: ${r.old}% → <b>${r.share}%</b></div>`).join('')}</div>` : ''}
      <div class="tgrid">${Object.entries(F).filter(([k]) => x.payload[k]).map(([k, l]) => `<div class="tf"><div class="muted small">${l}</div><div class="pre small">${esc(x.payload[k])}</div></div>`).join('')}</div>
      ${d.can_edit ? `<div class="row"><button class="btn sm" data-acc="${x.id}">Chấp nhận</button><button class="btn ghost sm" data-dis="${x.id}">Bỏ qua</button></div>` : ''}</div>`).join('') : '<div class="card muted">Chưa có đề xuất nào đang chờ.</div>'}`;
  box.querySelector('#sugnow')?.addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Đang đề xuất…';
    try { const r = await api('/api/assistant/run', { method: 'POST', body: { page_id: d.page.id, steps: ['suggest'] } }); toast(r.log?.[r.log.length - 1] || 'Xong'); renderSuggestions(box, d); } catch (err) { toast(err.message); e.target.disabled = false; }
  });
  box.querySelectorAll('[data-acc],[data-dis]').forEach((b) => (b.onclick = async () => {
    const id = b.dataset.acc || b.dataset.dis;
    try { await api(`/api/topics/suggestions/${id}/${b.dataset.acc ? 'accept' : 'dismiss'}`, { method: 'POST' }); toast(b.dataset.acc ? 'Đã cập nhật chủ đề' : 'Đã bỏ qua'); renderSuggestions(box, d); } catch (e) { toast(e.message); }
  }));
}

function renderBrief(box, d) {
  box.innerHTML = `<div class="card"><h2>Hồ sơ Fanpage "${esc(d.page.name)}"</h2>
    <p class="muted small">AI đọc phần này trước mọi bài: Trang là ai, nói với ai, giọng văn, liên hệ, điều bắt buộc và điều không được viết. Lời kêu gọi, hotline, hashtag cuối bài thiết lập ở <a href="#/quy-dinh">Quy định đăng bài</a>.</p>
    <textarea id="brief" rows="14" ${d.can_edit ? '' : 'readonly'}>${esc(d.brief)}</textarea>
    ${d.can_edit ? '<div class="actions"><button class="btn" id="savebrief">Lưu hồ sơ</button></div>' : ''}</div>`;
  box.querySelector('#savebrief')?.addEventListener('click', async () => {
    try { await api('/api/topics/brief', { method: 'PUT', body: { page_id: d.page.id, brief: box.querySelector('#brief').value } }); d.brief = box.querySelector('#brief').value; toast('Đã lưu hồ sơ Fanpage'); } catch (e) { toast(e.message); }
  });
}

// ---------- Trợ lý AI: kế hoạch tuần, bài cho ngày mai, tự kiểm tra, góp ý ----------
const DSTATUS = { pending: ['Chờ duyệt', 'warn'], draft: ['Nháp', 'off'], scheduled: ['Đã hẹn giờ', 'ok'], published: ['Đã đăng', 'ok'], rejected: ['Từ chối', 'err'], failed: ['Lỗi', 'err'] };
// Chi phí AI theo ngày và theo tác vụ (số liệu ghi từng lần gọi AI).
const AI_TASKS = {
  draft: 'Soạn bài trợ lý (các phương án)', share: 'Bài chia sẻ tin báo', plan: 'Lập kế hoạch tuần', check: 'Tự kiểm tra bài',
  revise: 'Viết lại theo góp ý', digest: 'Đọc, tóm tắt tin báo hằng ngày', suggest: 'Đề xuất cân chỉnh chủ đề', prompts: 'Đề xuất prompt mới',
  media: 'Tạo prompt hình ảnh, video', summary: 'Tóm tắt tài liệu kho kiến thức', write: 'AI viết bài (Soạn bài, Nguồn nội dung)',
  vision: 'Ảnh, video thành prompt', cmp_item: 'Phân tích tin đối thủ', cmp_report: 'Báo cáo tổng hợp đối thủ',
};
const usdTxt = (n) => (n ? `${n.toLocaleString('vi-VN', { maximumFractionDigits: n < 0.01 ? 4 : 3 })} USD` : '0 USD');
// Tác vụ dùng model viết bài (Sonnet) hay model nhanh (Haiku): để ước tính chi phí mỗi lần khi chưa có số liệu theo tác vụ.
const TASK_TIER = { draft: 'write', share: 'write', plan: 'write', revise: 'write', media: 'write', write: 'write', cmp_report: 'write', check: 'fast', suggest: 'fast', prompts: 'fast', summary: 'fast', vision: 'fast', cmp_item: 'fast' };
function usageTables(usage, choices, period, models) {
  const days = usage.days || [];
  const r4 = (n) => Math.round(n * 1e4) / 1e4;
  const vnToday = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  const today = days[0]?.date === vnToday ? days[0] : null;
  const inMonth = days.filter((d) => d.date.startsWith(usage.month));
  const dayOfMonth = usage.month === vnToday.slice(0, 7) ? Number(vnToday.slice(8)) : 30;
  const avg = inMonth.length >= 3 ? inMonth.reduce((x, d) => x + d.usd, 0) / inMonth.length : (usage.usd || 0) / dayOfMonth;
  const rows = usage.rows || [];
  const perCall = Object.fromEntries(rows.map((r) => [r.model, r.calls ? r.usd / r.calls : 0]));
  const modelRows = rows.length ? `<div class="tablewrap"><table class="small"><thead><tr><th>Model (tháng này)</th><th>Lượt</th><th>Token vào / ra</th><th>Chi phí</th><th>TB mỗi lượt</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${esc(MODEL_NAME(r.model, choices))}</td><td>${fmtNum(r.calls)}</td><td>${fmtNum(r.in + r.cache)} / ${fmtNum(r.out)}</td><td>${usdTxt(r.usd)}</td><td>${usdTxt(r4(perCall[r.model]))}</td></tr>`).join('')}
    </tbody></table></div>` : '';
  // Theo tác vụ: số liệu thật từ các ngày đã ghi; chưa có thì ước tính mỗi lần theo trung bình tháng của model mà tác vụ dùng.
  const pick = period === 'today' ? (today ? [today] : []) : period === '7' ? days.slice(0, 7) : inMonth;
  const agg = {};
  for (const d of pick) for (const [k, t] of Object.entries(d.tasks)) {
    const x = agg[k] || (agg[k] = { n: 0, usd: 0, free: 0, cn: 0, m: '' });
    x.n += t.n || 0; x.usd += t.usd || 0; x.free += t.free || 0; x.cn += t.cn || 0; if (t.m) x.m = t.m;
  }
  const trows = Object.entries(agg).sort((p, q) => q[1].usd - p[1].usd || q[1].n - p[1].n);
  const mdl = (x) => [x.m ? MODEL_NAME(x.m, choices) : '', x.free ? `Workers AI miễn phí ${x.free} lượt` : '', x.cn ? `Claude qua connector ${x.cn} lượt` : ''].filter(Boolean).join(', ');
  const taskReal = `<div class="row"><b class="grow small">Theo tác vụ (số liệu thật)</b><select id="uper" class="sm" aria-label="Khoảng thời gian">
      <option value="today" ${period === 'today' ? 'selected' : ''}>Hôm nay</option><option value="7" ${period === '7' ? 'selected' : ''}>7 ngày gần nhất</option><option value="month" ${period === 'month' ? 'selected' : ''}>Tháng này</option></select></div>
    ${trows.length ? `<div class="tablewrap"><table class="small"><thead><tr><th>Tác vụ</th><th>Lượt</th><th>Chi phí</th><th>TB mỗi lượt</th></tr></thead><tbody>
      ${trows.map(([k, x]) => `<tr><td>${esc(AI_TASKS[k] || k)}<div class="muted">${esc(mdl(x))}</div></td><td>${x.n}</td><td>${x.usd ? usdTxt(r4(x.usd)) : 'Miễn phí'}</td><td>${x.usd ? usdTxt(r4(x.usd / Math.max(1, x.n - x.free - x.cn))) : '–'}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="muted small">Chưa có lượt gọi AI trong khoảng này.</div>'}`;
  const est = models && rows.length ? Object.entries(TASK_TIER).filter(([, tier]) => perCall[models[tier]]).map(([k, tier]) => [k, models[tier], perCall[models[tier]]]) : [];
  const taskEst = est.length ? `<b class="small">Theo tác vụ (ước tính mỗi lần, theo trung bình tháng của model)</b><div class="tablewrap"><table class="small"><thead><tr><th>Tác vụ</th><th>Model</th><th>Ước tính mỗi lần</th></tr></thead><tbody>
      ${est.map(([k, m, c]) => `<tr><td>${esc(AI_TASKS[k] || k)}</td><td>${esc(MODEL_NAME(m, choices))}</td><td>~${usdTxt(r4(c))}</td></tr>`).join('')}
      <tr><td>Đọc, tóm tắt tin báo hằng ngày</td><td>Workers AI</td><td>Miễn phí</td></tr></tbody></table></div>` : '';
  return `<div class="ucost">
    <div class="ustat"><div><span class="muted small">Hôm nay</span><b>${today ? usdTxt(today.usd) : '–'}</b><span class="muted small">${today ? `${today.calls} lượt gọi` : 'chưa có lượt ghi theo ngày'}</span></div>
      <div><span class="muted small">Trung bình mỗi ngày</span><b>${usdTxt(r4(avg))}</b><span class="muted small">${inMonth.length >= 3 ? `${inMonth.length} ngày có số liệu` : `tổng tháng chia ${dayOfMonth} ngày`}</span></div></div>
    ${modelRows}
    ${days.length ? taskReal : `<div class="muted small">Số liệu thật theo ngày và theo tác vụ bắt đầu ghi từ lần gọi AI tiếp theo (bản cập nhật ngày 30/11/2026); tổng tháng phía trên gồm cả các lượt trước đó.</div>${taskEst}`}
    ${days.length ? `<details><summary class="small">Chi phí từng ngày</summary><div class="tablewrap"><table class="small"><thead><tr><th>Ngày</th><th>Lượt</th><th>Chi phí</th></tr></thead><tbody>
      ${days.map((d) => `<tr><td>${esc(d.date.slice(8))}/${esc(d.date.slice(5, 7))}</td><td>${d.calls}${d.free ? ` <span class="muted">(${d.free} miễn phí)</span>` : ''}</td><td>${usdTxt(d.usd)}</td></tr>`).join('')}
    </tbody></table></div></details>` : ''}
    <div class="muted small">Chi phí ước tính theo bảng giá tham khảo của Anthropic; số thật xem ở trang thanh toán Claude Console.</div></div>`;
}
const MODEL_NAME = (id, choices) => choices.find((c) => c.id === id)?.name || id;
function modelBox(a) {
  const ch = a.model_choices || [];
  const usd = (n) => `${n.toLocaleString('vi-VN', { maximumFractionDigits: 4 })} USD`;
  const opts = (sel) => ch.map((c) => `<option value="${esc(c.id)}" ${c.id === sel ? 'selected' : ''}>${esc(c.name)}: ${esc(c.note)}</option>`).join('');
  const per = ch.find((c) => c.id === a.models.write)?.per_post;
  const cheap = a.models.cheap === 'workers' ? 'Workers AI (miễn phí)' : 'Claude Haiku';
  const info = `<div class="small">Viết bài, kế hoạch tuần, prompt hình: <b>${esc(MODEL_NAME(a.models.write, ch))}</b> · Tự kiểm tra, đề xuất: <b>${esc(MODEL_NAME(a.models.fast, ch))}</b> · Đọc tin báo hằng ngày: <b>${esc(cheap)}</b></div>
    ${per ? `<div class="muted small">Ước tính mỗi bài khoảng ${usd(per)}. Mỗi ngày 2 phương án và 1 bài chia sẻ tin báo khoảng ${usd(Math.round(per * 2.5 * 10000) / 10000)}; 2 Trang cả tháng khoảng ${usd(Math.round(per * 2.5 * 60 * 100 + 30) / 100)} (đã gồm kế hoạch tuần).</div>` : ''}`;
  if (!a.can_models) return info;
  return `${info}<details class="pfb"><summary>Đổi model Claude</summary>
    <label for="mw">Viết bài, kế hoạch tuần</label><select id="mw">${opts(a.models.write)}</select>
    <label for="mf">Việc nhanh (tự kiểm tra, đề xuất)</label><select id="mf">${opts(a.models.fast)}</select>
    <label for="mc">Đọc, tóm tắt tin báo hằng ngày</label><select id="mc"><option value="workers" ${a.models.cheap === 'workers' ? 'selected' : ''}>Workers AI của Cloudflare: miễn phí, Claude kiểm lại khi đọc lỗi (khuyên dùng)</option><option value="claude" ${a.models.cheap === 'claude' ? 'selected' : ''}>Claude Haiku: chính xác hơn, tốn thêm chút ít</option></select>
    <div class="muted small">Giá tham khảo cho 1 triệu token (vào/ra): ${ch.map((c) => `${esc(c.name)} ${c.price[0]}/${c.price[1]} USD`).join(' · ')}. Khuyên dùng: Sonnet để viết bài, Haiku cho việc nhanh. Muốn tiết kiệm tối đa: chọn Haiku cho cả hai.</div>
    <button class="btn sm" id="msave2">Lưu model</button></details>`;
}

const ENG_CLS = { topic: 'Gắn chủ đề', guess: 'Đoán theo từ khóa', share: 'Chia sẻ tin báo, liên kết', other: 'Khác', profile: 'Đổi ảnh đại diện, ảnh bìa (không tính)' };
function engClass(p) {
  if (p.cls === 'topic') return `Chủ đề: ${p.topic}`;
  if (p.cls === 'guess') return `Đoán: ${p.topic}${p.hits?.length ? ` (khớp "${p.hits.join('", "')}")` : ''}`;
  if (p.cls === 'other') return p.source === 'facebook' ? 'Khác: đăng thẳng trên Facebook, không khớp chủ đề nào' : 'Khác: soạn trên hệ thống, chưa gắn chủ đề';
  if (p.cls === 'share') return p.source === 'system' ? 'Chia sẻ tin báo (trợ lý AI)' : 'Chia sẻ liên kết trên Facebook';
  return ENG_CLS[p.cls] || '';
}
function engagementHtml(a) {
  const e = a.engagement;
  if (!e) return '';
  if (!e.windows?.length) return `<div class="card"><h2>Tương tác bài đã đăng</h2><div class="muted small">${e.error ? `Chưa đọc được số liệu từ Facebook: ${esc(e.error)}` : 'Chưa có bài nào trong 30 ngày qua.'}</div></div>`;
  const w = e.windows.map((x) => `<div class="stat"><span class="muted small">${x.days} ngày qua</span><span class="n">${fmtNum(x.posts)} bài</span><span class="small">${fmtNum(x.engagement)} thích, bình luận, chia sẻ · TB ${fmtNum(x.avg)}/bài</span>${x.views ? `<span class="small">${fmtNum(x.views)} lượt xem · TB ${fmtNum(x.avg_views)}/bài</span>` : ''}</div>`).join('');
  const x = e.extra;
  let tp = (e.topics || []).filter((t) => t.share || t.posts).map((t) => `<tr><td data-l="Chủ đề">${esc(t.title)}</td><td data-l="Kế hoạch">${t.share}%</td><td data-l="Thực tế">${t.posts ? `${t.actual}% (${t.posts} bài${t.guessed ? `, ${t.guessed} đoán` : ''})` : '–'}</td><td data-l="TB tương tác">${t.posts ? fmtNum(t.avg) : '–'}</td></tr>`).join('');
  if (x) {
    tp += `<tr class="engx"><td data-l="Chủ đề">Chia sẻ tin báo, liên kết<div class="muted small">bài trợ lý chia sẻ tin báo và liên kết chia sẻ trên Facebook</div></td><td data-l="Kế hoạch">–</td><td data-l="Thực tế">${x.share.posts ? `${x.share.actual}% (${x.share.posts} bài)` : '–'}</td><td data-l="TB tương tác">${x.share.posts ? fmtNum(x.share.avg) : '–'}</td></tr>`;
    tp += `<tr class="engx"><td data-l="Chủ đề">Khác, không khớp chủ đề${x.other.posts ? `<div class="muted small">${x.other.facebook} bài đăng thẳng trên Facebook, ${x.other.system} bài soạn trên hệ thống chưa gắn chủ đề</div>` : ''}</td><td data-l="Kế hoạch">–</td><td data-l="Thực tế">${x.other.posts ? `${x.other.actual}% (${x.other.posts} bài)` : '–'}</td><td data-l="TB tương tác">${x.other.posts ? fmtNum(x.other.avg) : '–'}</td></tr>`;
  }
  const head = e.evaluated !== undefined
    ? `Theo chủ đề (30 ngày, ${e.evaluated} bài nội dung: ${e.tagged} gắn chủ đề khi soạn, ${e.guessed} đoán theo từ khóa)`
    : `Theo chủ đề (30 ngày, ${e.tagged}/${e.total} bài do hệ thống đăng có gắn chủ đề)`;
  const pl = (list) => list.map((p) => `<div class="small">• <b>${fmtNum(p.engagement)}</b>${p.views ? ` <span class="muted">(${fmtNum(p.views)} xem)</span>` : ''} ${p.permalink_url ? `<a href="${esc(p.permalink_url)}" target="_blank" rel="noopener">${esc(p.line || '(không có chữ)')}</a>` : esc(p.line)}${p.cls ? ` <span class="muted">[${esc(engClass(p))}]</span>` : p.topic ? ` <span class="muted">[${esc(p.topic)}]</span>` : ''}</div>`).join('');
  const items = e.items || [];
  return `<section class="card eng"><div class="row between"><h2 style="margin:0">Tương tác bài đã đăng</h2><span class="muted small">cập nhật ${fmtTime(e.at)}${e.error ? ' · lần đọc gần nhất lỗi' : ''}</span></div>
    <div class="grid g3">${w}</div>
    ${tp ? `<h3>${esc(head)}</h3><div class="tscroll"><table class="cards"><thead><tr><th>Chủ đề</th><th>Tỷ trọng kế hoạch</th><th>Thực tế</th><th>TB tương tác/bài</th></tr></thead><tbody>${tp}</tbody></table></div>
      <div class="muted small">Thực tế tính trên mọi bài nội dung trong 30 ngày${x?.profile ? `, không tính ${x.profile} bài đổi ảnh đại diện, ảnh bìa` : ''}. Bài chưa gắn chủ đề được đoán theo từ khóa của chủ đề con (sửa từ khóa ở mục Chủ đề nội dung); không khớp thì xếp vào Khác.</div>` : ''}
    ${items.length ? `<details id="engitems"><summary class="small">Xem phân loại từng bài (${items.length})</summary>${items.map((p) => `<div class="small engi">• ${fmtTime(p.created_time)} · <b>${fmtNum(p.engagement)}</b> tương tác · ${p.permalink_url ? `<a href="${esc(p.permalink_url)}" target="_blank" rel="noopener">${esc(p.line || '(không có chữ)')}</a>` : esc(p.line)}<div class="muted">${esc(engClass(p))}</div></div>`).join('')}</details>` : ''}
    <div class="grid g2">${e.top?.length ? `<div><h3>Tương tác cao</h3>${pl(e.top)}</div>` : ''}${e.low?.length ? `<div><h3>Tương tác thấp</h3>${pl(e.low)}</div>` : ''}</div>
    <div class="muted small">Trợ lý dùng số liệu này khi lập kế hoạch, soạn bài, và đề xuất cân chỉnh chủ đề vào sáng thứ Hai, thứ Năm. Đề xuất chỉ áp dụng khi Quý khách bấm Chấp nhận.</div>
    ${a.can_run ? '<div class="row"><button class="btn ghost sm" id="engsug">Phân tích và đề xuất cân chỉnh chủ đề</button></div>' : ''}</section>`;
}
function promptsHtml(a) {
  const extra = a.prompt_extra || [];
  if (!extra.length) return '';
  const kind = (k) => (k === 'video' ? 'Video' : 'Ảnh');
  return `<h2 class="sec">Prompt cho hình ảnh, video</h2>
    <div class="card">
    ${extra.length ? `<details style="margin-top:12px"><summary>Prompt bổ sung đã duyệt (${extra.length})</summary>${extra.map((x) => `<div class="tf"><div class="row between"><b>${esc(x.id)} · ${esc(x.name)}</b><button class="btn ghost sm" data-cpx="${esc(x.id)}">Sao chép</button></div><div class="pre small mprompt">${esc(x.text)}</div></div>`).join('')}</details>` : ''}</div>`;
}
// Khối Cowork thiết kế trong thẻ bài trợ lý: trạng thái, hình đã giao, chọn hình gắn vào bài, yêu cầu sửa hoặc thêm phương án.
function designHtml(d, a) {
  const m = d.ai_meta; const j = d.design;
  const open = ['pending', 'draft', 'failed'].includes(d.status);
  const attached = (() => { try { return JSON.parse(d.media_ids || '[]'); } catch { return []; } })();
  if (m.kind === 'share' || !m.media_prompt) return '';
  if (!j) return a.cfg.design && ['pending', 'draft'].includes(d.status) ? `<div class="tf dsg"><div class="muted small">Cowork thiết kế</div>${attached.length ? `<div class="small">Bài đã có ${attached.length} hình.</div>` : ''}<button class="btn ghost sm" data-dreq="${d.id}">Gửi Cowork thiết kế hình</button></div>` : '';
  const cls = { moi: 'warn', dang_lam: 'warn', da_giao: 'ok', huy: 'off' }[j.status] || 'off';
  const rounds = [...new Set(j.files.map((f) => f.round))].sort((x, y) => y - x);
  const files = rounds.map((r) => `<div class="muted small">Vòng ${r}</div><div class="dsgrid">${j.files.filter((f) => f.round === r).map((f) => {
    const on = attached.includes(f.media_id);
    return `<label class="dsfile${on ? ' on' : ''}">${f.kind === 'video' ? `<video src="${esc(f.url)}" muted controls preload="metadata"></video>` : `<a href="${esc(f.url)}" target="_blank" rel="noopener"><img src="${esc(f.url)}" alt="Phương án ${esc(f.label)}" loading="lazy"></a>`}
      <span class="small">${open ? `<input type="checkbox" data-dpick="${j.id}" value="${f.id}" ${on ? 'checked' : ''}> ` : ''}Phương án ${esc(f.label)}${on ? ' · <b>đang gắn vào bài</b>' : ''}</span>${f.note ? `<span class="muted small" title="${esc(f.note)}">${esc(f.note)}</span>` : ''}</label>`;
  }).join('')}</div>`).join('');
  const req = j.round > 1 && j.request_type !== 'new' ? `<div class="small">Yêu cầu vòng ${j.round}: ${j.request_type === 'more' ? `thêm ${j.want} phương án` : 'sửa'}${j.request_note ? `, "${esc(j.request_note)}"` : ''}</div>` : '';
  return `<div class="tf dsg"><div class="row between"><span class="muted small">Cowork thiết kế · ${esc(j.code)}</span><span class="badge ${cls}">${esc(j.status_label)}</span></div>${req}
    ${j.worker_note ? `<div class="small">Ghi chú của Cowork: ${esc(j.worker_note)}</div>` : ''}
    ${files || (j.status === 'huy' ? '' : '<div class="muted small">Hình sẽ có sau lượt Cowork kế tiếp (mỗi sáng khi máy Mac bật).</div>')}
    ${open && j.files.length ? `<div class="row"><button class="btn sm" data-duse="${j.id}">Gắn hình đã chọn vào bài</button></div>` : ''}
    ${open && j.status !== 'dang_lam' ? `<details class="pfb"><summary>Yêu cầu Cowork sửa hoặc thêm phương án</summary><textarea rows="2" data-dnote="${j.id}" placeholder="Ví dụ: dùng ảnh vườn sầu riêng buổi sáng, chữ tiêu đề to hơn, bớt chữ"></textarea>
      <div class="row"><button class="btn sm" data-dfb="${j.id}" data-t="revise">Yêu cầu sửa</button><select class="sm" data-dwant="${j.id}"><option value="1">1 phương án</option><option value="2" selected>2 phương án</option><option value="3">3 phương án</option></select><button class="btn ghost sm" data-dfb="${j.id}" data-t="more">Thêm phương án</button>${j.status !== 'huy' ? `<button class="btn ghost sm danger" data-dcancel="${j.id}">Hủy việc thiết kế</button>` : ''}</div></details>` : ''}
  </div>`;
}
function bindDesign(v, reload) {
  v.querySelectorAll('[data-dreq]').forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    try { await api('/api/design/request', { method: 'POST', body: { content_id: Number(b.dataset.dreq) } }); toast('Đã gửi Cowork, hình sẽ có sau lượt chạy kế tiếp'); reload(); } catch (e) { toast(e.message); b.disabled = false; }
  }));
  v.querySelectorAll('[data-duse]').forEach((b) => (b.onclick = async () => {
    const ids = [...v.querySelectorAll(`[data-dpick="${b.dataset.duse}"]:checked`)].map((x) => Number(x.value));
    if (!ids.length) { toast('Vui lòng tích chọn hình'); return; }
    try { await api(`/api/design/${b.dataset.duse}/use`, { method: 'POST', body: { file_ids: ids } }); toast('Đã gắn hình vào bài. Khi duyệt, bài đăng kèm hình này.'); reload(); } catch (e) { toast(e.message); }
  }));
  v.querySelectorAll('[data-dfb]').forEach((b) => (b.onclick = async () => {
    const id = b.dataset.dfb;
    const note = v.querySelector(`[data-dnote="${id}"]`).value.trim();
    if (b.dataset.t === 'revise' && !note) { toast('Vui lòng ghi cần sửa gì'); return; }
    try { await api(`/api/design/${id}/feedback`, { method: 'POST', body: { type: b.dataset.t, note, want: Number(v.querySelector(`[data-dwant="${id}"]`).value) } }); toast('Đã gửi về Cowork, sẽ làm ở lượt kế tiếp'); reload(); } catch (e) { toast(e.message); }
  }));
  v.querySelectorAll('[data-dcancel]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Hủy việc thiết kế?', 'Cowork sẽ không làm hình cho bài này nữa. Hình đã giao vẫn còn trong Kho ảnh, video.', 'Hủy việc', true))) return;
    try { await api(`/api/design/${b.dataset.dcancel}/cancel`, { method: 'POST' }); reload(); } catch (e) { toast(e.message); }
  }));
}
// Danh sách bài trợ lý đã xử lý (đã duyệt, hẹn giờ, đã đăng, từ chối): xem lại, không lẫn với bài đang chờ duyệt.
async function loadAssistantHistory(v, pageId, offset = 0) {
  const box = v.querySelector('#ahist');
  if (!box) return;
  try {
    const r = await api(`/api/assistant/history?page_id=${encodeURIComponent(pageId)}&offset=${offset}`);
    const rows = r.items.map((x) => { const [lb, cls] = DSTATUS[x.status] || [x.status, 'off']; return `<tr><td data-l="Ngày">${x.date ? `${esc(x.date.slice(8))}/${esc(x.date.slice(5, 7))}` : fmtTime(x.created_at)}</td><td data-l="Bài"><b>${esc(x.topic_title || 'Bài trợ lý')}</b>${x.option ? ` <span class="badge opt">Phương án ${esc(x.option)}</span>` : ''}${x.kind === 'share' ? ' <span class="badge share">Chia sẻ tin</span>' : ''}${x.media_kind === 'video' ? ' <span class="badge">Video</span>' : ''}<div class="muted small">${esc(x.excerpt)}</div></td><td data-l="Trạng thái"><span class="badge ${cls}">${lb}</span>${x.reject_reason ? `<div class="muted small">${esc(x.reject_reason)}</div>` : ''}</td><td data-l="Giờ đăng" class="small">${x.scheduled_at ? fmtTime(x.scheduled_at) : ''}</td><td><button class="btn ghost sm" data-hopen="${x.id}">Xem</button></td></tr>`; }).join('');
    const html = `${rows}`;
    if (!offset) box.innerHTML = r.items.length ? `<div class="tscroll"><table class="cards"><thead><tr><th>Ngày</th><th>Bài</th><th>Trạng thái</th><th>Giờ đăng</th><th></th></tr></thead><tbody>${html}</tbody></table></div><div class="row" id="ahmore"></div>` : '<div class="muted">Chưa có bài trợ lý nào đã duyệt, đã đăng hoặc từ chối.</div>';
    else box.querySelector('tbody').insertAdjacentHTML('beforeend', html);
    const more = box.querySelector('#ahmore');
    if (more) more.innerHTML = r.more ? '<button class="btn ghost sm">Xem thêm</button>' : '';
    more?.querySelector('button')?.addEventListener('click', () => loadAssistantHistory(v, pageId, offset + r.items.length));
    box.querySelectorAll('[data-hopen]').forEach((b) => (b.onclick = () => { Object.assign(calState, { status: '', page: pageId, view: 'list', focus: Number(b.dataset.hopen) }); go('lich-dang'); }));
  } catch (e) { box.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; }
}
// Kết nối Cowork (Chủ hệ thống): tạo, thu hồi mã kết nối; tải tiện ích cho Claude Desktop.
async function coworkKeysHtml() {
  let items = [];
  try { items = (await api('/api/cowork-keys')).items; } catch { return ''; }
  return `<section class="card"><h2>Kết nối Cowork (Claude Desktop)</h2>
    <p class="small">Cowork trên máy Mac lấy các bài trợ lý chưa có hình, thiết kế bằng ảnh thật rồi tải lên đây; Quý khách chọn hình gắn vào bài. Bật Cowork cho từng Fanpage ở mục Chạy tự động.</p>
    <ol class="small"><li>Bấm "Tạo mã kết nối", sao chép mã (chỉ hiện một lần).</li><li><a href="/cowork/farmbase-thiet-ke.mcpb" download>Tải tiện ích farmbase-thiet-ke.mcpb</a>, mở bằng Claude Desktop, dán mã vào ô "Mã kết nối" khi cài.</li><li>Trong Cowork, đặt lịch mỗi sáng (07h30) với lệnh: "Làm các việc thiết kế FarmBase đang chờ".</li></ol>
    <div class="row"><input id="cwname" class="grow" placeholder="Tên mã, ví dụ: Mac văn phòng" maxlength="80"><button class="btn sm" id="cwnew">Tạo mã kết nối</button></div><div id="cwout"></div>
    ${items.length ? `<div class="tscroll"><table class="cards"><thead><tr><th>Tên</th><th>Mã</th><th>Dùng lần cuối</th><th></th></tr></thead><tbody>${items.map((k) => `<tr><td data-l="Tên">${esc(k.name)}<div class="muted small">${esc(k.user_name || k.user_email)}</div></td><td data-l="Mã"><code>${esc(k.prefix)}…</code></td><td data-l="Dùng lần cuối" class="small">${k.revoked_at ? `Đã thu hồi ${fmtTime(k.revoked_at)}` : k.last_used_at ? fmtTime(k.last_used_at) : 'chưa dùng'}</td><td>${k.revoked_at ? '' : `<button class="btn ghost sm danger" data-cwrev="${k.id}">Thu hồi</button>`}</td></tr>`).join('')}</tbody></table></div>` : ''}
  </section>`;
}
function bindCoworkKeys(v, reload) {
  v.querySelector('#cwnew')?.addEventListener('click', async () => {
    try {
      const r = await api('/api/cowork-keys', { method: 'POST', body: { name: v.querySelector('#cwname').value } });
      v.querySelector('#cwout').innerHTML = `<div class="alert warn"><div class="small">Mã kết nối "${esc(r.name)}" (chỉ hiện lần này, không gửi mã qua chat hay email):</div><code class="pre" id="cwkey">${esc(r.key)}</code><div class="row"><button class="btn sm" id="cwcopy">Sao chép mã</button></div></div>`;
      v.querySelector('#cwcopy').onclick = async () => { try { await navigator.clipboard.writeText(r.key); toast('Đã sao chép mã'); } catch { toast('Vui lòng chép tay'); } };
    } catch (e) { toast(e.message); }
  });
  v.querySelectorAll('[data-cwrev]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Thu hồi mã kết nối?', 'Cowork dùng mã này sẽ không lấy việc hay tải hình lên được nữa.', 'Thu hồi', true))) return;
    try { await api(`/api/cowork-keys/${b.dataset.cwrev}/revoke`, { method: 'POST' }); reload(); } catch (e) { toast(e.message); }
  }));
}

// ---------- Kết nối API, MCP cho hệ thống bên ngoài (Chủ hệ thống) ----------
// Thiết lập AI (chỉ Chủ hệ thống): từng nhóm việc chạy bằng khóa API trên máy chủ hay giao cho Claude của Quý khách qua connector.
// Khối "Tự gọi Claude": FarmBase gọi tác vụ định kỳ (routine) Claude Code khi có việc mới. Mã gọi chỉ nhập, không bao giờ hiện lại.
function wakeHtml(w) {
  const st = w.last_at ? (w.last_ok ? `<span class="badge ok">Gọi được</span> lần cuối ${fmtTime(w.last_at)}${w.last_session ? ` · <a href="${esc(w.last_session)}" target="_blank" rel="noopener">xem phiên Claude</a>` : ''}` : `<span class="badge warn">Lỗi</span> ${fmtTime(w.last_at)}: ${esc(w.last_error || '')}`) : '<span class="muted">Chưa gọi lần nào</span>';
  return `<section class="card" id="wake"><h2>Tự gọi Claude khi có việc <span class="badge ${w.enabled ? 'ok' : 'off'}">${w.enabled ? 'Đang bật' : 'Đang tắt'}</span></h2>
      <p class="small">Bật thì mỗi khi có việc giao cho Claude, FarmBase tự mở một phiên Claude Code (tác vụ định kỳ "Làm việc AI FarmBase" trong tài khoản Claude của Quý khách) để làm ngay, không cần Quý khách nhắn Claude. Tối đa 1 lần gọi mỗi 3 phút; tính vào gói Claude đang dùng. Dự phòng 7h45 vẫn giữ.</p>
      <ol class="small"><li>Mở <a href="https://claude.ai/code/routines" target="_blank" rel="noopener">claude.ai/code/routines</a>, chọn tác vụ <b>Làm việc AI FarmBase</b>, bấm sửa.</li>
        <li>Mục Select a trigger: bấm <b>Add another trigger › API</b>, bấm <b>Generate token</b>.</li>
        <li>Sao chép địa chỉ (có mã trig_…) và mã gọi (sk-ant-oat01-…, chỉ hiện 1 lần), dán vào 2 ô dưới đây. Không gửi mã này qua chat hay email.</li></ol>
      <div class="grid2"><label>Địa chỉ hoặc mã tác vụ<input id="wkroutine" value="${esc(w.routine_id)}" placeholder="https://api.anthropic.com/v1/claude_code/routines/trig_…/fire" autocomplete="off"></label>
        <label>Mã gọi ${w.has_token ? `<span class="muted small">(đã lưu, đuôi …${esc(w.hint)}; để trống để giữ)</span>` : ''}<input id="wktoken" type="password" placeholder="sk-ant-oat01-…" autocomplete="off"></label></div>
      <label class="check"><input type="checkbox" id="wkon" ${w.enabled ? 'checked' : ''}> <span><b>Tự gọi Claude</b> khi có việc mới</span></label>
      <p class="small">Tình trạng: ${st}${w.today ? ` · hôm nay đã gọi ${w.today} lần` : ''}</p>
      <div class="actions"><button class="btn" id="wksave">Lưu</button>${w.routine_id && w.has_token ? '<button class="btn ghost" id="wktest">Gọi thử</button><button class="btn ghost danger" id="wkclear">Xóa mã gọi</button>' : ''}</div></section>`;
}

async function viewAiSettings() {
  layout('thiet-lap-ai', 'Thiết lập AI', 'Chọn việc AI chạy bằng khóa API trên máy chủ hay giao cho Claude của Quý khách qua connector', '<div class="muted">Đang tải…</div>');
  const d = await api('/api/ai-settings');
  const v = document.getElementById('view');
  const ST = { moi: ['warn', 'Chờ Claude'], nhan: ['', 'Claude đang làm'], xong: ['ok', 'Xong'], dung: ['ok', 'Đã dùng'], huy: ['off', 'Đã hủy'], het: ['off', 'Quá hạn'] };
  const BY = { claude: 'Claude', api: 'Khóa API' };
  const coOk = d.connector.enabled && d.connector.grants > 0;
  const groupRow = (g) => `<div class="aigrp"><div><b>${esc(g.name)}</b> ${g.bg ? '<span class="badge">Theo lịch</span>' : '<span class="badge off">Bấm trên giao diện</span>'}<div class="muted small">${esc(g.note)}</div></div>
      <div class="row aipick" role="radiogroup" aria-label="${esc(g.name)}">
        <label class="check"><input type="radio" name="ai_${esc(g.key)}" value="api" ${g.route === 'api' ? 'checked' : ''}> Khóa API</label>
        <label class="check"><input type="radio" name="ai_${esc(g.key)}" value="connector" ${g.route === 'connector' ? 'checked' : ''}> Claude qua connector</label>
        <label class="check"><input type="radio" name="ai_${esc(g.key)}" value="free" ${g.route === 'free' ? 'checked' : ''} ${d.free ? '' : 'disabled'}> Miễn phí (Workers AI)</label></div></div>`;
  const jobRow = (j) => {
    const [cls, label] = ST[j.status] || ['', j.status];
    const open = j.status === 'moi' || j.status === 'nhan';
    return `<tr><td data-l="Việc"><b>${esc(j.label)}</b>${j.page_name ? `<div class="muted small">${esc(j.page_name)}</div>` : ''}</td>
      <td data-l="Giao lúc" class="small">${fmtTime(j.created_at)}${j.auto ? '<div class="muted">tự chạy tiếp khi xong</div>' : ''}</td>
      <td data-l="Tình trạng" class="small"><span class="badge ${cls}">${label}</span>${j.done_by ? `<div class="muted">${esc(BY[j.done_by] || j.done_by)}${j.done_at ? ', ' + fmtTime(j.done_at) : ''}</div>` : ''}</td>
      <td>${open ? `<div class="row">${d.provider ? `<button class="btn ghost sm" data-jobapi="${j.id}">Chạy bằng khóa API</button>` : ''}<button class="btn ghost sm danger" data-jobcancel="${j.id}">Hủy</button></div>` : ''}</td></tr>`;
  };
  v.innerHTML = `<section class="card"><h2>Cách chạy từng nhóm việc AI</h2>
      <p class="small"><b>Khóa API</b>: máy chủ tự gọi AI bằng khóa đã cài (${d.provider ? `đang dùng <b>${esc(d.provider)}</b>${d.models ? `: viết bài ${esc(d.models.write)}, việc nhanh ${esc(d.models.fast)}, đọc tin ${esc(d.models.cheap)}` : ''}` : '<b>chưa cài khóa API</b>'}), có kết quả ngay, tính phí theo lượt.<br>
        <b>Miễn phí (Workers AI)</b>: máy chủ dùng AI miễn phí của Cloudflare (Llama 3.3 70B), trả lời ngay, không tốn phí; viết tiếng Việt kém Claude, hợp việc ngắn như chia sẻ bài, viết lại từ bài có sẵn; hệ thống vẫn ép bài theo Quy định đăng bài (biểu tượng, hashtag, liên hệ), người duyệt nên đọc lại trước khi duyệt.<br>
                <b>Claude qua connector</b>: hệ thống ghi việc vào hàng chờ, Claude của Quý khách (claude.ai, Claude Desktop, Cowork) nhận và làm bằng gói Claude đang dùng, không tốn phí khóa API; cần Quý khách mở Claude và nhờ "làm các việc AI FarmBase đang chờ" (hoặc đặt tác vụ định kỳ trong Cowork).</p>
      <div class="alert ${coOk ? '' : 'warn'} small">${coOk ? `Connector Claude: <b>đang bật</b>, ${d.connector.grants} kết nối quyền ghi.` : d.connector.enabled ? 'Connector Claude đang bật nhưng chưa có kết nối quyền ghi: việc giao cho Claude sẽ chờ mãi.' : 'Connector Claude <b>đang tắt</b>: việc giao cho Claude sẽ không ai nhận.'} <a href="#/ket-noi-api">Kết nối API, MCP</a></div>
      <div id="aigroups">${d.groups.map(groupRow).join('')}</div>
      <label class="check"><input type="checkbox" id="aifb" ${d.fallback ? 'checked' : ''}> <span><b>Dự phòng</b>: 7h45 sáng, việc theo lịch Claude chưa làm xong thì máy chủ tự chạy bằng khóa API${d.provider ? '' : ' <span class="muted">(cần cài khóa API)</span>'}</span></label>
      <p class="muted small">Luôn dùng khóa API: ${d.api_only.map(esc).join('; ')}.</p>
      <div class="actions"><button class="btn" id="aisave">Lưu thiết lập</button></div></section>
    ${wakeHtml(d.wake)}
    <section class="card"><h2>Việc giao cho Claude ${d.open ? `<span class="badge warn">${d.open} đang chờ</span>` : ''}</h2>
      <p class="small">Trong Claude, nhắn: <code>Làm các việc AI FarmBase đang chờ</code>. Claude dùng công cụ list_ai_jobs, get_ai_job, submit_ai_job; việc theo lịch xong thì hệ thống tự chạy tiếp (bài soạn vào trang Trợ lý AI ở trạng thái chờ duyệt). Việc bấm trên giao diện: màn hình hiện khung "Đang chờ Claude", Claude làm xong thì kết quả tự hiện. Lượt Cowork buổi sáng (7h24, thử lại mỗi giờ đến 11h24) làm các việc AI đang chờ trước, rồi mới thiết kế hình.</p>
      ${d.jobs.length ? `<div class="tscroll"><table class="cards"><thead><tr><th>Việc</th><th>Giao lúc</th><th>Tình trạng</th><th></th></tr></thead><tbody>${d.jobs.map(jobRow).join('')}</tbody></table></div>` : '<div class="muted small">Chưa có việc nào giao cho Claude.</div>'}
    </section>`;
  const wk = (b) => api('/api/ai-settings/wake', { method: 'PUT', body: b });
  document.getElementById('wksave').onclick = async (e) => {
    const routine = document.getElementById('wkroutine').value.trim();
    const token = document.getElementById('wktoken').value.trim();
    e.target.disabled = true;
    try { await wk({ routine, ...(token ? { token } : {}), enabled: document.getElementById('wkon').checked }); toast('Đã lưu Tự gọi Claude'); viewAiSettings(); } catch (err) { toast(err.message); e.target.disabled = false; }
  };
  const wt = document.getElementById('wktest');
  if (wt) wt.onclick = async () => {
    wt.disabled = true; wt.textContent = 'Đang gọi…';
    try { const r = await api('/api/ai-settings/wake/test', { method: 'POST' }); toast(r.ok ? 'Claude đã nhận lời gọi, phiên làm việc đang mở' : r.error); viewAiSettings(); } catch (err) { toast(err.message); wt.disabled = false; wt.textContent = 'Gọi thử'; }
  };
  const wc = document.getElementById('wkclear');
  if (wc) wc.onclick = async () => {
    if (!(await confirmBox('Xóa mã gọi?', 'FarmBase sẽ không tự gọi Claude được nữa đến khi Quý khách dán mã mới.', 'Xóa mã', true))) return;
    try { await wk({ clear_token: true, enabled: false }); toast('Đã xóa mã gọi'); viewAiSettings(); } catch (err) { toast(err.message); }
  };
  document.getElementById('aisave').onclick = async (e) => {
    const groups = Object.fromEntries(d.groups.map((g) => [g.key, v.querySelector(`input[name="ai_${g.key}"]:checked`)?.value || 'api']));
    const toCo = Object.values(groups).includes('connector');
    if (toCo && !coOk && !(await confirmBox('Connector Claude chưa sẵn sàng', 'Chưa có kết nối Claude quyền ghi, việc giao cho Claude sẽ chờ đến khi Quý khách kết nối (hoặc dự phòng 7h45 chạy bằng khóa API). Vẫn lưu?', 'Vẫn lưu'))) return;
    if (['daily', 'suggest', 'competitor'].some((k) => groups[k] === 'free' && d.groups.find((g) => g.key === k)?.route !== 'free') && !(await confirmBox('AI miễn phí cho việc dài', 'Workers AI miễn phí viết tiếng Việt và trả JSON kém Claude, việc soạn bài trợ lý, đề xuất chủ đề, phân tích đối thủ có thể lỗi hoặc bài kém hơn. Nên dùng cho Soạn bài trên giao diện. Vẫn lưu?', 'Vẫn lưu'))) return;
    e.target.disabled = true;
    try { await api('/api/ai-settings', { method: 'PUT', body: { groups, fallback: document.getElementById('aifb').checked } }); toast('Đã lưu thiết lập AI'); viewAiSettings(); } catch (err) { toast(err.message); e.target.disabled = false; }
  };
  v.querySelectorAll('[data-jobapi]').forEach((b) => (b.onclick = async () => {
    b.disabled = true; b.textContent = 'Đang chạy…';
    try { const r = await api(`/api/ai-jobs/${b.dataset.jobapi}/api`, { method: 'POST' }); toast(r.log?.length ? r.log.slice(0, 3).join(' · ') : 'Đã chạy bằng khóa API'); viewAiSettings(); } catch (err) { toast(err.message); b.disabled = false; b.textContent = 'Chạy bằng khóa API'; }
  }));
  v.querySelectorAll('[data-jobcancel]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Hủy việc này?', 'Claude sẽ không làm việc này nữa. Bước theo lịch liên quan sẽ chạy lại vào sáng mai.', 'Hủy việc', true))) return;
    try { await api(`/api/ai-jobs/${b.dataset.jobcancel}/cancel`, { method: 'POST' }); toast('Đã hủy việc'); viewAiSettings(); } catch (err) { toast(err.message); }
  }));
}

async function viewApi() {
  layout('ket-noi-api', 'Kết nối API, MCP', 'Cho phần mềm khác, Claude hoặc đối tác truy cập FarmBase Social bằng mã API', '<div class="muted">Đang tải…</div>');
  const [d, wh, co] = await Promise.all([api('/api/api-keys'), api('/api/webhooks'), api('/api/claude-oauth')]);
  const v = document.getElementById('view');
  const base = location.origin;
  const pname = (id) => d.pages.find((p) => p.id === id)?.name || id;
  const WST = { ok: ['ok', 'Đã nhận'], pending: ['', 'Đang gửi'], failed: ['warn', 'Lỗi, sẽ gửi lại'], gave_up: ['err', 'Dừng gửi'] };
  const hookRow = (w) => `<tr><td data-l="Webhook"><b>${esc(w.name)}</b> ${w.active ? '' : '<span class="badge off">Tạm dừng</span>'}<div class="muted small ellipsis" style="max-width:340px">${esc(w.url)}</div><div class="muted small"><code>${esc(w.secret_prefix)}…</code></div></td>
      <td data-l="Sự kiện, Fanpage" class="small">${w.events.map((e) => esc(e)).join(', ')}<div class="muted">${w.page_ids ? w.page_ids.map((x) => esc(pname(x))).join(', ') : 'Mọi Fanpage'}</div></td>
      <td data-l="Tình trạng" class="small">${w.last_ok_at ? `Nhận tốt lần cuối ${fmtTime(w.last_ok_at)}` : 'Chưa gửi thành công'}${w.fail_streak ? `<div class="err-t">Lỗi ${w.fail_streak} lần liên tiếp: ${esc(w.last_error || '')}</div>` : ''}
        <div class="muted">24 giờ: ${w.day.ok || 0} đã nhận${w.day.failed ? `, ${w.day.failed} chờ gửi lại` : ''}${w.day.gave_up ? `, ${w.day.gave_up} dừng gửi` : ''}</div></td>
      <td><div class="row"><button class="btn ghost sm" data-whtest="${w.id}">Gửi thử</button><button class="btn ghost sm" data-whlog="${w.id}">Nhật ký</button>
        <button class="btn ghost sm" data-whact="${w.id}" data-on="${w.active ? 1 : 0}">${w.active ? 'Tạm dừng' : 'Bật lại'}</button><button class="btn ghost sm" data-whrot="${w.id}">Đổi khóa ký</button><button class="btn ghost sm danger" data-whdel="${w.id}">Xóa</button></div></td></tr>
      <tr hidden data-whbox="${w.id}"><td colspan="4"></td></tr>`;
  const coRow = (k) => `<tr><td data-l="Kết nối"><b>${esc(k.name)}</b><div class="muted small">${k.redirect_host ? esc(k.redirect_host) + ' · ' : ''}cho phép ${fmtTime(k.created_at)}</div></td>
      <td data-l="Quyền, Fanpage" class="small">${k.scope === 'write' ? 'Đọc, tạo bài chờ duyệt' : 'Chỉ đọc'}${k.inbox ? ' <span class="badge warn">Trả lời khách</span>' : ''}<div class="muted">${k.page_ids ? k.page_ids.map((x) => esc(pname(x))).join(', ') : 'Mọi Fanpage'}</div></td>
      <td data-l="Dùng lần cuối" class="small">${k.revoked_at ? `Đã ngắt ${fmtTime(k.revoked_at)}` : k.last_used_at ? fmtTime(k.last_used_at) : 'chưa dùng'}</td>
      <td>${k.revoked_at ? '' : `<button class="btn ghost sm danger" data-corev="${k.id}">Ngắt kết nối</button>`}</td></tr>`;
  const live = co.items.filter((k) => !k.revoked_at);
  const dead = co.items.filter((k) => k.revoked_at).slice(0, 10);
  v.innerHTML = `<section class="card" id="claude"><h2>Kết nối Claude bằng tài khoản Claude (OAuth)</h2>
      <p class="small">Cho Claude (claude.ai, Claude Desktop, Cowork, Claude Code) dùng FarmBase Social như một connector: Quý khách đăng nhập và tự chọn quyền, không cần dán mã API. Claude chỉ đọc dữ liệu hoặc tạo bài <b>chờ duyệt</b>; không đăng, không duyệt, không xóa.</p>
      <label class="check"><input type="checkbox" id="coon" ${co.enabled ? 'checked' : ''}> <span><b>Cho phép kết nối Claude</b> <span class="badge ${co.enabled ? 'ok' : 'off'}">${co.enabled ? 'Đang bật' : 'Đang tắt'}</span></span></label>
      <label class="check"><input type="checkbox" id="coloop" ${co.loopback ? 'checked' : ''} ${co.enabled ? '' : 'disabled'}> <span>Cho phép thêm Claude Code trên máy tính (địa chỉ localhost). <span class="muted">Chỉ bật khi Quý khách dùng Claude Code.</span></span></label>
      ${co.enabled ? `<div class="alert"><div class="small"><b>Địa chỉ connector</b> (dán vào Claude):</div><div class="row"><code id="courl">${esc(co.mcp_url)}</code><button class="btn ghost sm" id="cocopy">Sao chép</button></div></div>
      <ol class="small"><li>Trên claude.ai hoặc Claude Desktop: mở <b>claude.ai/customize/connectors</b> (Customize › Connectors), bấm <b>+ Add › Add custom connector</b>, dán địa chỉ trên, bấm Continue; Sign-in method chọn <b>OAuth</b>, nếu được hỏi chọn <b>Automatic registration (DCR)</b>; bấm Add rồi Connect. Gói Team, Enterprise: Owner thêm ở <b>claude.ai/admin-settings/connectors</b> (Add › Custom › Web).</li>
        <li>Claude mở trang FarmBase Social: đăng nhập bằng tài khoản Chủ hệ thống, chọn quyền, Fanpage, nhập lại mật khẩu, bấm Cho phép.</li>
        <li>Claude Code: <code>claude mcp add --transport http farmbase-social ${esc(co.mcp_url)}</code>, rồi gõ <code>/mcp</code> để đăng nhập.</li></ol>
      <p class="muted small">Tắt ô "Cho phép kết nối Claude" là mọi kết nối Claude ngừng ngay. Bật lại thì kết nối cũ chạy tiếp (nếu Claude báo lỗi, bấm Kết nối lại trong Claude); muốn hủy hẳn, bấm Ngắt kết nối.</p>` : '<p class="muted small">Đang tắt: Claude không kết nối được (Claude sẽ báo không truy cập được máy chủ MCP), các kết nối cũ (nếu có) tạm ngừng.</p>'}
      <h3>Kết nối đang có</h3>
      ${live.length ? `<div class="tscroll"><table class="cards"><thead><tr><th>Kết nối</th><th>Quyền, Fanpage</th><th>Dùng lần cuối</th><th></th></tr></thead><tbody>${live.map(coRow).join('')}</tbody></table></div>` : '<div class="muted small">Chưa có kết nối Claude nào.</div>'}
      ${dead.length ? `<details class="small"><summary>Kết nối đã ngắt gần đây (${dead.length})</summary><div class="tscroll"><table class="cards"><tbody>${dead.map(coRow).join('')}</tbody></table></div></details>` : ''}
    </section>
    <section class="card"><h2>Tạo mã API</h2>
      <p class="small">Mã API chỉ đọc dữ liệu, tải ảnh/clip vào Kho hoặc tạo bài ở trạng thái <b>nháp, chờ duyệt</b> (kể cả Reels, giờ hẹn). Mã không đăng bài, không duyệt bài và không xóa dữ liệu; mã chỉ đọc và trả lời tin nhắn khách khi Quý khách bật quyền tin nhắn. Mỗi mã chỉ hiện một lần; mất mã thì thu hồi và tạo mã mới.</p>
      <label for="akname">Tên mã (phần mềm hoặc đối tác dùng mã)</label><input id="akname" maxlength="80" placeholder="Ví dụ: n8n văn phòng, Claude Code của nhóm nội dung">
      <label for="akscope">Quyền</label><select id="akscope"><option value="api_read">Chỉ đọc: Fanpage, bài đăng, chủ đề, kho kiến thức</option><option value="api_write">Đọc, tải ảnh/clip vào Kho, tạo bài chờ duyệt (Reels, hẹn giờ), thêm tài liệu</option></select>
      <div class="small" style="margin-top:10px">Fanpage được dùng <span class="muted">(không chọn Trang nào = mọi Trang)</span></div>
      <div class="akpages">${d.pages.map((p) => `<label class="check"><input type="checkbox" value="${esc(p.id)}" data-akpage> ${esc(p.name)}</label>`).join('') || '<div class="muted small">Chưa có Fanpage.</div>'}</div>
      <label class="check"><input type="checkbox" id="akinbox"> Cho phép đọc hộp thư và <b>trả lời khách</b> (tin nhắn Messenger, bình luận) qua API: tin trả lời được gửi thật tới khách</label>
      <div class="actions"><button class="btn" id="aknew">Tạo mã API</button></div><div id="akout"></div></section>
    <section class="card"><h2>Mã API đang có</h2>
      ${d.items.length ? `<div class="tscroll"><table class="cards"><thead><tr><th>Tên</th><th>Quyền, Fanpage</th><th>Dùng lần cuối</th><th></th></tr></thead><tbody>${d.items.map((k) => `<tr><td data-l="Tên">${esc(k.name)}<div class="muted small"><code>${esc(k.prefix)}…</code> · ${esc(k.user_name || '')}</div></td>
        <td data-l="Quyền, Fanpage" class="small">${esc(d.scopes[k.scope] || k.scope)}${k.inbox ? ' <span class="badge ok">Đọc, trả lời tin nhắn</span>' : ''}<div class="muted">${k.page_ids ? k.page_ids.map((x) => esc(pname(x))).join(', ') : 'Mọi Fanpage'}</div></td>
        <td data-l="Dùng lần cuối" class="small">${k.revoked_at ? `Đã thu hồi ${fmtTime(k.revoked_at)}` : k.last_used_at ? fmtTime(k.last_used_at) : 'chưa dùng'}</td>
        <td>${k.revoked_at ? '' : `<div class="row"><button class="btn ghost sm" data-akinbox="${k.id}" data-on="${k.inbox ? 1 : 0}">${k.inbox ? 'Tắt quyền tin nhắn' : 'Bật quyền tin nhắn'}</button><button class="btn ghost sm danger" data-akrev="${k.id}">Thu hồi</button></div>`}</td></tr>`).join('')}</tbody></table></div>` : '<div class="muted small">Chưa có mã API nào.</div>'}</section>
    <section class="card" id="webhook"><h2>Webhook: báo ngay khi Fanpage có tin nhắn</h2>
      <p class="small">Khi khách nhắn tin hoặc bình luận, FarmBase Social gửi ngay một yêu cầu <code>POST</code> (JSON, có chữ ký) tới địa chỉ của phần mềm, đối tác (n8n, Make, CRM, chatbot...). Bên nhận tự xử lý rồi trả lời khách bằng mã API có quyền tin nhắn. Gửi lỗi thì tự gửi lại sau 1 phút, 5 phút, 30 phút, 2 giờ, 6 giờ; nhật ký giữ 30 ngày.</p>
      <label for="whname">Tên webhook</label><input id="whname" maxlength="80" placeholder="Ví dụ: Chatbot CSKH, n8n văn phòng">
      <label for="whurl">Địa chỉ nhận (https)</label><input id="whurl" type="url" maxlength="500" placeholder="https://phan-mem-doi-tac.vn/webhook/farmbase">
      <div class="small" style="margin-top:10px">Sự kiện</div>
      <div class="akpages">${Object.entries(wh.events).map(([k, label]) => `<label class="check"><input type="checkbox" value="${esc(k)}" data-whev ${k === 'message.received' ? 'checked' : ''}> <span><code>${esc(k)}</code> ${esc(label)}</span></label>`).join('')}</div>
      <div class="small" style="margin-top:10px">Fanpage <span class="muted">(không chọn Trang nào = mọi Trang)</span></div>
      <div class="akpages">${wh.pages.map((p) => `<label class="check"><input type="checkbox" value="${esc(p.id)}" data-whpage> ${esc(p.name)}</label>`).join('') || '<div class="muted small">Chưa có Fanpage.</div>'}</div>
      <div class="actions"><button class="btn" id="whnew">Thêm webhook</button></div><div id="whout"></div>
      ${wh.items.length ? `<div class="tscroll"><table class="cards"><thead><tr><th>Webhook</th><th>Sự kiện, Fanpage</th><th>Tình trạng</th><th></th></tr></thead><tbody>${wh.items.map(hookRow).join('')}</tbody></table></div>` : '<div class="muted small">Chưa có webhook nào.</div>'}
    </section>
    <section class="card"><h2>Hướng dẫn cho bên kết nối</h2>
      <div class="alert"><div class="small"><b>Link hướng dẫn gửi đối tác</b> (công khai, không cần đăng nhập, không chứa mã):</div><div class="row"><a href="/huong-dan-api.html" target="_blank" rel="noopener"><code id="docurl">${esc(base)}/huong-dan-api.html</code></a><button class="btn ghost sm" id="doccopy">Sao chép link</button></div></div>
      <p class="small">Gửi kèm mã: <code>Authorization: Bearer fbk_…</code>. Gửi mã cho đối tác qua kênh an toàn, không dán vào nhóm chat chung.</p>
      <h3>API (REST, JSON)</h3>
      <div class="tscroll"><table class="small"><thead><tr><th>Lệnh</th><th>Việc</th><th>Quyền</th></tr></thead><tbody>
        <tr><td><code>GET /api/v1/pages</code></td><td>Danh sách Fanpage</td><td>Đọc</td></tr>
        <tr><td><code>GET /api/v1/posts?page_id=&amp;status=&amp;limit=&amp;offset=</code></td><td>Danh sách bài</td><td>Đọc</td></tr>
        <tr><td><code>GET /api/v1/posts/{id}</code></td><td>Xem một bài</td><td>Đọc</td></tr>
        <tr><td><code>GET /api/v1/topics?page_id=</code></td><td>Chủ đề nội dung</td><td>Đọc</td></tr>
        <tr><td><code>GET /api/v1/knowledge?page_id=</code></td><td>Kho kiến thức</td><td>Đọc</td></tr>
        <tr><td><code>GET /api/v1/slots?page_id=&amp;days=&amp;n=</code></td><td>Gợi ý giờ đăng còn trống</td><td>Đọc</td></tr>
        <tr><td><code>GET /api/v1/media?page_id=&amp;kind=video</code></td><td>Ảnh, clip trong Kho của Trang</td><td>Đọc</td></tr>
        <tr><td><code>POST /api/v1/media?page_id=&amp;name=</code> (thân là file, Content-Type video/mp4…)</td><td>Tải ảnh (10 MB), clip (95 MB) vào Kho</td><td>Ghi</td></tr>
        <tr><td><code>POST /api/v1/media/import</code> {page_id, url, name}</td><td>Nhập ảnh, clip từ link https (clip 300 MB)</td><td>Ghi</td></tr>
        <tr><td><code>POST /api/v1/posts</code> {page_id, message, media_ids, as_reel, scheduled_at, action}</td><td>Tạo bài chờ duyệt (action=draft: nháp), kèm clip, Reels, giờ hẹn</td><td>Ghi</td></tr>
        <tr><td><code>POST /api/v1/posts/batch</code> {posts: [...]}</td><td>Tạo tối đa 20 bài một lần</td><td>Ghi</td></tr>
        <tr><td><code>PATCH /api/v1/posts/{id}</code></td><td>Sửa bài nháp, chờ duyệt do mã tạo</td><td>Ghi</td></tr>
        <tr><td><code>POST /api/v1/posts/{id}/submit</code></td><td>Gửi duyệt bài nháp</td><td>Ghi</td></tr>
        <tr><td><code>POST /api/v1/knowledge</code> {page_id, title, body, url}</td><td>Thêm tài liệu kiến thức</td><td>Ghi</td></tr>
        <tr><td><code>GET /api/v1/conversations?page_id=&amp;kind=message&amp;unread=1&amp;since=</code></td><td>Hộp thư: cuộc trò chuyện tin nhắn, bình luận</td><td>Tin nhắn</td></tr>
        <tr><td><code>GET /api/v1/conversations/{id}?after_id=</code></td><td>Tin nhắn của một cuộc trò chuyện (after_id: chỉ tin mới)</td><td>Tin nhắn</td></tr>
        <tr><td><code>POST /api/v1/conversations/{id}/reply</code> {text, mode, comment_id}</td><td>Trả lời khách: mode message (Messenger, trong 24 giờ), public (trả lời bình luận), private (nhắn riêng người bình luận)</td><td>Tin nhắn</td></tr>
      </tbody></table></div>
      <div class="pre small codeblk">curl ${esc(base)}/api/v1/pages -H "Authorization: Bearer fbk_…"</div>
      <div class="small">Đăng một clip Reels chờ duyệt, hẹn 19h30 (giờ Việt Nam):</div>
      <div class="pre small codeblk">curl -X POST "${esc(base)}/api/v1/media?page_id=ID_TRANG&amp;name=clip1.mp4" -H "Authorization: Bearer fbk_…" -H "Content-Type: video/mp4" --data-binary @clip1.mp4
curl -X POST ${esc(base)}/api/v1/posts -H "Authorization: Bearer fbk_…" -H "Content-Type: application/json" \
  -d '{"page_id":"ID_TRANG","message":"Chú thích clip","media_ids":[ID_FILE],"as_reel":true,"scheduled_at":"2026-12-12T19:30"}'</div>
      <h3>Webhook: dữ liệu gửi tới bên nhận</h3>
      <p class="small">Đầu yêu cầu: <code>X-FarmBase-Event</code> (tên sự kiện), <code>X-FarmBase-Event-Id</code> (trùng nhau nghĩa là gửi lại, bỏ qua được), <code>X-FarmBase-Signature: t=&lt;giây&gt;,v1=&lt;chữ ký&gt;</code>. Chữ ký là HMAC-SHA256 (hex) của chuỗi <code>t + "." + thân yêu cầu</code> bằng khóa ký <code>whsec_…</code>. Bên nhận trả mã 2xx trong 10 giây; việc lâu thì nhận trước, xử lý sau.</p>
      <div class="pre small codeblk">${esc(JSON.stringify({ id: 'evt_…', type: 'message.received', created_at: 1765650000, page_id: 'ID_TRANG', data: { page: { id: 'ID_TRANG', name: 'Tên Fanpage' }, conversation: { id: 123, kind: 'message', customer_id: 'PSID', customer_name: 'Tên khách', can_message: true, message_window_until: 1765736400 }, message: { id: 456, direction: 'in', channel: 'message', text: 'Cho em hỏi giá dịch vụ', attachments: [], created_at: 1765650000, source: 'customer' }, reply: { method: 'POST', url: `${base}/api/v1/conversations/123/reply`, modes: ['message'] } } }, null, 1))}</div>
      <div class="small">Kiểm tra chữ ký (Node.js):</div>
      <div class="pre small codeblk">const [t, v1] = req.headers['x-farmbase-signature'].split(',').map((x) =&gt; x.split('=')[1]);
const ok = crypto.createHmac('sha256', process.env.FARMBASE_WEBHOOK_SECRET).update(t + '.' + rawBody).digest('hex') === v1
  &amp;&amp; Math.abs(Date.now() / 1000 - Number(t)) &lt; 300;</div>
      <div class="small">Trả lời khách:</div>
      <div class="pre small codeblk">curl -X POST ${esc(base)}/api/v1/conversations/123/reply -H "Authorization: Bearer fbk_…" -H "Content-Type: application/json" \
  -d '{"text":"Dạ FarmBase xin gửi báo giá ạ"}'</div>
      <h3>MCP (cho Claude và tác tử AI)</h3>
      <p class="small">Địa chỉ máy chủ MCP (Streamable HTTP): <code>${esc(base)}/api/mcp</code>. Công cụ đọc: list_pages, list_posts, get_post, list_topics, list_knowledge, list_media, suggest_times. Công cụ ghi (cần mã quyền ghi): import_media, create_post, create_posts, update_post, submit_post, add_knowledge. Công cụ tin nhắn (cần mã bật quyền tin nhắn): list_conversations, get_conversation, reply_conversation.</p>
      <p class="small">Cowork trên Mac: tiện ích <a href="/cowork/farmbase-thiet-ke.mcpb" download>FarmBase Thiết kế và Đăng bài 1.2</a> có thêm các công cụ <code>fb_*</code> (tải clip từ thư mục trên máy, tạo bài Reels chờ duyệt, hẹn giờ). Cài lại tiện ích, dán mã API quyền ghi vào ô "Mã API đăng bài"; thêm skill <a href="/cowork/farmbase-dang-clip.zip" download>farmbase-dang-clip</a> để Cowork làm đúng quy trình.</p>
      <div class="small">Claude Code:</div><div class="pre small codeblk">claude mcp add --transport http farmbase-social ${esc(base)}/api/mcp --header "Authorization: Bearer fbk_…"</div>
      <div class="small">Claude Desktop (thêm vào claude_desktop_config.json):</div><div class="pre small codeblk">${esc(JSON.stringify({ mcpServers: { 'farmbase-social': { command: 'npx', args: ['-y', 'mcp-remote', `${base}/api/mcp`, '--header', 'Authorization: Bearer fbk_…'] } } }, null, 2))}</div>
      <p class="muted small">Mọi bài tạo qua API, MCP hiện ở Lịch đăng với trạng thái Chờ duyệt (hoặc Nháp nếu chọn); khi duyệt, Facebook tự đăng đúng giờ hẹn. Thao tác ghi được lưu trong Nhật ký.</p></section>`;
  v.querySelector('#coon').onchange = async (e) => {
    const on = e.target.checked;
    if (!on && live.length && !(await confirmBox('Tắt kết nối Claude?', `${live.length} kết nối Claude sẽ ngừng ngay. Bật lại thì kết nối cũ chạy tiếp.`, 'Tắt', true))) { e.target.checked = true; return; }
    try { await api('/api/claude-oauth', { method: 'PUT', body: { enabled: on } }); toast(on ? 'Đã bật kết nối Claude' : 'Đã tắt kết nối Claude'); viewApi(); } catch (err) { e.target.checked = !on; toast(err.message); }
  };
  v.querySelector('#coloop').onchange = async (e) => {
    try { await api('/api/claude-oauth', { method: 'PUT', body: { loopback: e.target.checked } }); toast(e.target.checked ? 'Đã cho phép Claude Code' : 'Đã tắt kết nối Claude Code mới'); } catch (err) { e.target.checked = !e.target.checked; toast(err.message); }
  };
  v.querySelector('#cocopy')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(co.mcp_url); toast('Đã sao chép địa chỉ connector'); } catch { toast('Vui lòng chép tay'); } });
  v.querySelectorAll('[data-corev]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Ngắt kết nối Claude này?', 'Claude sẽ không truy cập được nữa. Muốn dùng lại, Quý khách bấm Kết nối trong Claude và cho phép lại.', 'Ngắt kết nối', true))) return;
    try { await api(`/api/claude-oauth/${b.dataset.corev}/revoke`, { method: 'POST' }); toast('Đã ngắt kết nối'); viewApi(); } catch (e) { toast(e.message); }
  }));
  v.querySelector('#doccopy').onclick = async () => { try { await navigator.clipboard.writeText(`${base}/huong-dan-api.html`); toast('Đã sao chép link hướng dẫn'); } catch { toast('Vui lòng chép tay'); } };
  v.querySelector('#aknew').onclick = async () => {
    const page_ids = [...v.querySelectorAll('[data-akpage]:checked')].map((x) => x.value);
    try {
      const r = await api('/api/api-keys', { method: 'POST', body: { name: v.querySelector('#akname').value, scope: v.querySelector('#akscope').value, page_ids, inbox: v.querySelector('#akinbox').checked } });
      v.querySelector('#akout').innerHTML = `<div class="alert warn"><div class="small">Mã API "${esc(r.name)}" (chỉ hiện lần này):</div><code class="pre" id="akkey">${esc(r.key)}</code><div class="row"><button class="btn sm" id="akcopy">Sao chép mã</button><button class="btn ghost sm" id="akdone">Xong, tải lại danh sách</button></div></div>`;
      v.querySelector('#akcopy').onclick = async () => { try { await navigator.clipboard.writeText(r.key); toast('Đã sao chép mã'); } catch { toast('Vui lòng chép tay'); } };
      v.querySelector('#akdone').onclick = () => viewApi();
    } catch (e) { toast(e.message); }
  };
  v.querySelectorAll('[data-akrev]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Thu hồi mã API?', 'Phần mềm hoặc đối tác dùng mã này sẽ không truy cập được nữa.', 'Thu hồi', true))) return;
    try { await api(`/api/api-keys/${b.dataset.akrev}/revoke`, { method: 'POST' }); toast('Đã thu hồi mã'); viewApi(); } catch (e) { toast(e.message); }
  }));
  v.querySelectorAll('[data-akinbox]').forEach((b) => (b.onclick = async () => {
    const on = b.dataset.on !== '1';
    if (on && !(await confirmBox('Bật quyền tin nhắn cho mã này?', 'Phần mềm hoặc đối tác dùng mã sẽ đọc được hộp thư và gửi trả lời thật tới khách qua Fanpage.', 'Bật quyền'))) return;
    try { await api(`/api/api-keys/${b.dataset.akinbox}`, { method: 'PATCH', body: { inbox: on } }); toast(on ? 'Đã bật quyền tin nhắn' : 'Đã tắt quyền tin nhắn'); viewApi(); } catch (e) { toast(e.message); }
  }));
  // Webhook
  const showSecret = (title, secret) => {
    v.querySelector('#whout').innerHTML = `<div class="alert warn"><div class="small">${esc(title)} (chỉ hiện lần này, dán vào phần mềm nhận để kiểm tra chữ ký):</div><code class="pre" id="whkey">${esc(secret)}</code><div class="row"><button class="btn sm" id="whcopy">Sao chép khóa</button><button class="btn ghost sm" id="whdone">Xong, tải lại danh sách</button></div></div>`;
    v.querySelector('#whcopy').onclick = async () => { try { await navigator.clipboard.writeText(secret); toast('Đã sao chép khóa'); } catch { toast('Vui lòng chép tay'); } };
    v.querySelector('#whdone').onclick = () => viewApi();
    v.querySelector('#whout').scrollIntoView({ block: 'center' });
  };
  v.querySelector('#whnew').onclick = async () => {
    const events = [...v.querySelectorAll('[data-whev]:checked')].map((x) => x.value);
    const page_ids = [...v.querySelectorAll('[data-whpage]:checked')].map((x) => x.value);
    try {
      const r = await api('/api/webhooks', { method: 'POST', body: { name: v.querySelector('#whname').value, url: v.querySelector('#whurl').value, events, page_ids } });
      showSecret(`Khóa ký của webhook "${r.webhook.name}"`, r.secret);
    } catch (e) { toast(e.message); }
  };
  const resultText = (r) => (r.status === 'ok' ? `Bên nhận đã nhận (mã ${r.response_code})` : `${r.error || 'Lỗi'}${r.status === 'failed' ? ', sẽ tự gửi lại' : ''}`);
  v.querySelectorAll('[data-whtest]').forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    try { const r = await api(`/api/webhooks/${b.dataset.whtest}/test`, { method: 'POST' }); toast(resultText(r.delivery)); viewApi(); } catch (e) { toast(e.message); b.disabled = false; }
  }));
  v.querySelectorAll('[data-whact]').forEach((b) => (b.onclick = async () => {
    try { await api(`/api/webhooks/${b.dataset.whact}`, { method: 'PATCH', body: { active: b.dataset.on !== '1' } }); viewApi(); } catch (e) { toast(e.message); }
  }));
  v.querySelectorAll('[data-whrot]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Đổi khóa ký?', 'Khóa cũ hết hiệu lực ngay: bên nhận cần cập nhật khóa mới để kiểm tra chữ ký.', 'Đổi khóa'))) return;
    try { const r = await api(`/api/webhooks/${b.dataset.whrot}/rotate`, { method: 'POST' }); showSecret('Khóa ký mới', r.secret); } catch (e) { toast(e.message); }
  }));
  v.querySelectorAll('[data-whdel]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Xóa webhook?', 'Bên nhận sẽ không nhận được tin nhắn mới nữa; nhật ký gửi của webhook này cũng bị xóa.', 'Xóa', true))) return;
    try { await api(`/api/webhooks/${b.dataset.whdel}`, { method: 'DELETE' }); toast('Đã xóa webhook'); viewApi(); } catch (e) { toast(e.message); }
  }));
  const openLog = async (id) => {
    const box = v.querySelector(`[data-whbox="${id}"]`);
    const td = box.firstElementChild;
    box.hidden = false;
    td.innerHTML = '<div class="muted small">Đang tải…</div>';
    try {
      const r = await api(`/api/webhooks/${id}/deliveries`);
      td.innerHTML = r.deliveries.length ? `<div class="small"><b>50 lần gửi gần nhất</b></div>${r.deliveries.map((x) => `<div class="small" style="border-top:1px solid var(--line);padding:6px 0">
        <span class="badge ${WST[x.status]?.[0] || ''}">${WST[x.status]?.[1] || esc(x.status)}</span> <code>${esc(x.event)}</code> · ${fmtTime(x.created_at)} · ${x.attempts} lần gửi${x.response_code ? ` · mã ${x.response_code}` : ''}${x.duration_ms != null ? ` · ${x.duration_ms} ms` : ''}
        ${x.error ? `<div class="err-t">${esc(x.error)}${x.next_retry_at ? ` · gửi lại lúc ${fmtTime(x.next_retry_at)}` : ''}</div>` : ''}
        ${x.payload?.data?.message?.text ? `<div class="muted ellipsis">${esc(x.payload.data.conversation?.customer_name || '')}: ${esc(x.payload.data.message.text)}</div>` : ''}
        ${x.status !== 'ok' ? `<button class="btn ghost sm" data-whretry="${x.id}">Gửi lại ngay</button>` : ''}</div>`).join('')}` : '<div class="muted small">Chưa có lần gửi nào.</div>';
      td.querySelectorAll('[data-whretry]').forEach((b) => (b.onclick = async () => {
        b.disabled = true;
        try { const x = await api(`/api/webhooks/deliveries/${b.dataset.whretry}/retry`, { method: 'POST' }); toast(resultText(x.delivery)); openLog(id); } catch (e) { toast(e.message); b.disabled = false; }
      }));
    } catch (e) { td.innerHTML = `<div class="err-t small">${esc(e.message)}</div>`; }
  };
  v.querySelectorAll('[data-whlog]').forEach((b) => (b.onclick = () => {
    const box = v.querySelector(`[data-whbox="${b.dataset.whlog}"]`);
    if (!box.hidden) { box.hidden = true; return; }
    openLog(b.dataset.whlog);
  }));
}

// Một dòng giờ đăng gợi ý trên trang Trợ lý AI (đổi giờ, bỏ giờ)
const atimeRow = (t, can) => `<div class="atrow"><input type="time" value="${esc(t)}" aria-label="Giờ đăng" ${can ? '' : 'disabled'}>${can ? '<button type="button" class="btn ghost sm" data-atdel title="Bỏ giờ này">Bỏ</button>' : ''}</div>`;
async function viewAssistant() {
  // Sau mỗi thao tác (duyệt, góp ý, gắn hình...) trang tự làm mới tại chỗ: giữ vị trí cuộn và các mục đang mở.
  const v0 = document.getElementById('view');
  const keep = v0 && v0.dataset.view === 'tro-ly' && v0.dataset.page === String(topicState.page || '')
    ? { y: window.scrollY, open: [...v0.querySelectorAll('details[id][open]')].map((d) => d.id) }
    : null;
  if (!keep) layout('tro-ly', 'Trợ lý AI', 'Mỗi sáng 7h00: đọc tin, lập kế hoạch tuần, soạn bài cho ngày mai; Cowork thiết kế hình mỗi sáng cho Trang đã bật', '<div class="muted">Đang tải…</div>');
  const pick = await topicPagePick();
  document.querySelector('.top .row').innerHTML = pick.sel;
  pick.bind();
  const v = document.getElementById('view');
  if (!topicState.page) { v.innerHTML = '<div class="card">Chưa có Fanpage nào.</div>'; return; }
  const [a, lib0] = await Promise.all([api(`/api/assistant?page_id=${encodeURIComponent(topicState.page)}`), loadPromptLib()]);
  // Prompt bổ sung đã duyệt hiện cùng Thư viện prompt
  const lib = { ...lib0, prompts: { ...lib0.prompts } };
  for (const x of a.prompt_extra || []) lib.prompts[x.id] = { id: x.id, name: x.name, kind: x.kind, text: x.text, groupName: 'Prompt bổ sung', tool: 'Claude', dungcho: x.why };
  const cfg = a.cfg;
  const tname = (id) => { for (const d of a.drafts) if (d.topic_id === id) return d.ai_meta.topic_title; return ''; };
  const topicsHint = a.page.subs ? '' : `<div class="alert warn">Trang này chưa có chủ đề con. <a href="#/chu-de">Mở Chủ đề</a> để nạp bộ mẫu hoặc tạo chủ đề, trợ lý mới soạn bài được.</div>`;
  const usage = a.usage;
  const plansHtml = a.plans.map((p) => `<section class="card plan"><div class="row between"><h2 style="margin:0">Kế hoạch tuần ${esc(p.week_start)}</h2><span class="muted small">${p.provider ? esc(p.provider) + ' · ' : ''}cập nhật ${fmtTime(p.updated_at)}</span></div>
      ${p.focus ? `<p><b>Định hướng tuần:</b> ${esc(p.focus)}</p>` : ''}${p.note ? `<p class="muted small">Lưu ý: ${esc(p.note)}</p>` : ''}
      <div class="tscroll"><table class="cards ptable"><thead><tr><th>Ngày</th><th>Giờ</th><th>Chủ đề con</th><th>Góc bài</th><th>Định dạng, hình ảnh</th><th>Vì sao</th></tr></thead><tbody>
      ${(p.days || []).flatMap((d) => (d.posts.length ? d.posts : [{}]).map((x, i) => `<tr class="${d.date === a.tomorrow ? 'tmr' : ''}"><td data-l="Ngày">${i ? '' : `<b>${esc(d.weekday || '')}</b> ${esc(d.date.slice(8))}/${esc(d.date.slice(5, 7))}${d.date === a.tomorrow ? ' <span class="badge warn">Ngày mai</span>' : ''}`}</td>
        <td data-l="Giờ">${esc(x.time || '')}</td><td data-l="Chủ đề">${esc(x.topic_title || tname(x.topic_id) || (x.topic_id ? `#${x.topic_id}` : '–'))}</td><td data-l="Góc bài">${esc(x.angle || '')}</td>
        <td data-l="Định dạng">${esc(x.format || '')}${x.visual ? `<div class="muted small">${esc(x.visual)}</div>` : ''}${x.prompt_id ? promptChip(lib, x.prompt_id) : ''}</td><td data-l="Vì sao" class="small">${esc(x.why || '')}</td></tr>`)).join('')}
      </tbody></table></div>
      ${p.website?.length ? `<h3>Gợi ý bài website tuần này</h3>${p.website.map((w) => `<div class="tf"><b>${esc(w.title)}</b><div class="small pre">${esc(w.outline)}</div></div>`).join('')}` : ''}
      ${a.can_run ? `<details class="pfb"><summary>Góp ý để AI lập lại kế hoạch tuần</summary><textarea rows="3" data-pfb="${esc(p.week_start)}" placeholder="Ví dụ: thứ Năm có tập huấn tại Krông Pắc, thêm bài thư mời; giảm bài kiến thức, tăng bài hình ảnh thật"></textarea><button class="btn sm" data-pfbgo="${esc(p.week_start)}">Lập lại kế hoạch</button></details>` : ''}
    </section>`).join('') || `<div class="card muted">Chưa có kế hoạch tuần. ${a.can_run ? 'Bấm "Chạy ngay" để trợ lý lập kế hoạch và soạn bài cho ngày mai.' : ''}</div>`;
  const draftCard = (d) => {
    const m = d.ai_meta; const [lb, cls] = DSTATUS[d.status] || [d.status, 'off'];
    const chk = m.check || {};
    const tag = m.kind === 'share' ? '<span class="badge share">Chia sẻ tin báo</span> ' : m.option ? `<span class="badge opt">Phương án ${esc(m.option)}</span> ` : '';
    return `<article class="card adraft${m.kind === 'share' ? ' isshare' : ''}" id="ad-${d.id}"><div class="row between"><div><span class="aibadge">${icon('ai')}Trợ lý AI</span> ${tag}<span class="badge ${cls}">${lb}</span> <b>${esc(m.kind === 'share' ? m.share_title || 'Bài chia sẻ' : m.topic_title || 'Bài trợ lý')}</b> <span class="muted small">${m.angle ? `· ${esc(m.angle)}` : ''}${m.parent_title ? ` · ${esc(m.parent_title)}` : ''}</span></div>
        <span class="muted small">${d.scheduled_at ? `Hẹn ${fmtTime(d.scheduled_at)}` : ''}</span></div>
      <div class="adgrid"><div class="adbody" data-adbody="${d.id}"><div class="msg">${esc(d.message)}</div>${(d.media || []).length ? `<div class="admedia">${d.media.map((x) => `<div class="mth">${mediaThumb(x)}</div>`).join('')}</div>` : ''}</div>
      <div class="admeta">
        ${m.kind === 'share' && m.share_url ? `<div class="tf"><div class="muted small">Bài báo gốc${m.share_source ? ` (${esc(m.share_source)})` : ''}</div><a href="${esc(m.share_url)}" target="_blank" rel="noopener">${esc(m.share_title || m.share_url)}</a><div class="muted small">Đăng dạng chia sẻ liên kết: Facebook tự hiện ảnh, tiêu đề bài báo.</div></div>` : ''}
        ${m.reason ? `<div class="tf"><div class="muted small">${m.kind === 'share' ? 'Vì sao chọn tin này' : 'Vì sao nên đăng'}</div>${esc(m.reason)}</div>` : ''}
        <div class="tf"><div class="muted small">Tự kiểm tra (${esc(chk.by || '')})</div>${chk.ok ? '<span class="badge ok">Đạt</span>' : `<span class="badge warn">Cần xem lại</span>`}${chk.fixed ? ' <span class="muted small">AI đã tự sửa</span>' : ''}${(chk.ok ? [] : chk.remaining?.length ? chk.remaining : chk.issues || []).map((x) => `<div class="small">• ${esc(x)}</div>`).join('')}</div>
        ${m.visual ? `<div class="tf"><div class="muted small">Hình ảnh, video cần làm</div>${esc(m.visual)}${m.prompt_id ? `<div>Mẫu gốc: ${promptChip(lib, m.prompt_id)}</div>` : ''}</div>` : ''}
        ${m.media_prompt ? `<div class="tf"><div class="row between"><span class="muted small">Prompt sẵn để tạo hình (dán vào Claude)${chk.media_fixed ? ' · đã chỉnh cho khớp bài' : ''}</span><button type="button" class="btn ghost sm" data-cp="${d.id}">Sao chép</button></div><div class="pre small mprompt">${esc(m.media_prompt)}</div></div>` : ''}
        ${designHtml(d, a)}
        ${m.storyboard ? `<div class="tf"><div class="muted small">Storyboard</div><div class="pre small">${esc(m.storyboard)}</div></div>` : ''}${storyboardHtml(lib, m.storyboard_id)}
        ${m.website ? `<div class="tf"><div class="muted small">Gợi ý bài website</div><b>${esc(m.website.title)}</b><div class="small pre">${esc(m.website.outline || '')}</div></div>` : ''}
        ${m.ads ? `<div class="tf"><div class="muted small">Gợi ý quảng cáo</div><div class="small">${esc(m.ads)}</div></div>` : ''}
        ${(m.feedback || []).length ? `<div class="tf"><div class="muted small">Góp ý đã gửi</div>${m.feedback.map((f) => `<div class="small">• ${esc(f.text)}</div>`).join('')}</div>` : ''}
      </div></div>
      ${['draft', 'pending', 'rejected', 'failed'].includes(d.status) ? `<details class="pfb"><summary>Góp ý để AI viết lại</summary><textarea rows="2" data-rv="${d.id}" placeholder="Ví dụ: mở bài bằng câu hỏi, nhắc buổi tập huấn ngày 5/12, bớt biểu tượng"></textarea><button class="btn sm" data-rvgo="${d.id}">Viết lại</button></details>
      ${a.can_run ? `<div class="row dtime"><label for="dt-${d.id}" class="small">Ngày giờ đăng</label><input type="datetime-local" id="dt-${d.id}" data-dtime="${d.id}" value="${d.scheduled_at ? dtLocal(d.scheduled_at) : ''}" min="${dtLocal(Date.now() / 1000 + 660)}" max="${dtLocal(Date.now() / 1000 + 30 * 86400)}"><span class="muted small" data-dtnote="${d.id}">${d.scheduled_at && d.scheduled_at < Date.now() / 1000 ? 'Giờ gợi ý đã qua, chọn giờ mới trước khi duyệt' : ''}</span></div>` : ''}
      <div class="row">${a.can_run ? `<button class="btn sm" data-appr="${d.id}">${m.option ? `Chọn phương án ${esc(m.option)}, hẹn đăng` : 'Duyệt, hẹn đăng'} ${d.scheduled_at ? fmtTime(d.scheduled_at) : ''}</button>` : ''}<button class="btn ghost sm" data-iedit="${d.id}">Sửa nội dung, thêm ảnh, video</button><button class="btn ghost sm" data-cedit="${d.id}">Sửa trong Lịch đăng</button>${a.can_run && d.status === 'pending' ? `<button class="btn ghost sm danger" data-rej="${d.id}">Từ chối</button>` : ''}</div>` : ''}
    </article>`;
  };
  // Gom các phương án của cùng một chỗ đăng vào một khung để Quý khách so sánh và chọn 1.
  const groupDrafts = (list) => {
    const groups = [];
    const gIdx = {};
    for (const d of list) {
      const k = d.ai_meta.slot;
      if (k && gIdx[k] !== undefined) groups[gIdx[k]].push(d);
      else { if (k) gIdx[k] = groups.length; groups.push([d]); }
    }
    return groups;
  };
  const groupHtml = (g) => {
    if (g.length < 2) return draftCard(g[0]);
    g.sort((x, y) => String(x.ai_meta.option).localeCompare(String(y.ai_meta.option)));
    const open = g.filter((d) => ['pending', 'draft'].includes(d.status)).length;
    return `<section class="optgrp"><div class="optgrp-h">${icon('ai')}<b>${g.length} phương án cho bài ${g[0].scheduled_at ? fmtTime(g[0].scheduled_at) : ''}</b><span class="muted small">${open > 1 ? 'Chọn 1 phương án để duyệt, phương án còn lại tự chuyển sang Từ chối.' : 'Đã chọn xong.'}</span></div>${g.map(draftCard).join('')}</section>`;
  };
  // Bài mới: giờ đăng gợi ý từ đầu hôm nay (giờ Việt Nam) trở đi. Bài cũ hơn gom vào danh sách thu gọn.
  const dayStart = Math.floor((Date.now() / 1000 + 7 * 3600) / 86400) * 86400 - 7 * 3600;
  const isFresh = (d) => (d.scheduled_at || d.created_at || 0) >= dayStart;
  const freshGroups = groupDrafts(a.drafts.filter(isFresh));
  const oldGroups = groupDrafts(a.drafts.filter((d) => !isFresh(d)));
  const oldCount = oldGroups.reduce((n, g) => n + g.length, 0);
  const draftsHtml = (freshGroups.length ? freshGroups.map(groupHtml).join('') : '<div class="card muted">Không có bài trợ lý mới đang chờ duyệt. Bài đã duyệt, đã đăng, từ chối xem ở "Danh sách bài AI đã soạn" bên dưới.</div>')
    + (oldCount ? `<details class="card" id="aoldbox"><summary><b>Bài AI cũ chưa duyệt (${oldCount})</b> <span class="muted small">đã qua ngày đăng gợi ý; bấm để xem, sửa giờ hoặc từ chối</span></summary>${oldGroups.map(groupHtml).join('')}</details>` : '');
  const keysHtml = a.can_settings ? await coworkKeysHtml() : '';
  const coHint = a.ai_route?.daily === 'connector' ? `<div class="alert small">Trợ lý hằng ngày đang chạy bằng <b>Claude qua connector</b>: 7h00 hệ thống giao việc, bài soạn hiện ở đây sau khi Claude làm xong (lượt Cowork buổi sáng hoặc Quý khách nhắn Claude "Làm các việc AI FarmBase đang chờ")${a.ai_route.fallback ? '; 7h45 việc chưa xong tự chạy bằng khóa API' : ''}.${a.ai_route.open ? ` Đang có <b>${a.ai_route.open}</b> việc chờ Claude.` : ''} ${me.role === 'owner' ? '<a href="#/thiet-lap-ai">Thiết lập AI</a>' : ''}</div>` : '';
  v.innerHTML = `${topicsHint}${coHint}
    <div class="grid ascfg"><div class="card"><h2>Chạy tự động</h2>
      <label class="check"><input type="checkbox" id="aon" ${cfg.on ? 'checked' : ''} ${a.can_settings ? '' : 'disabled'}> Mỗi sáng 7h00 soạn bài cho ngày mai (chờ Quý khách duyệt, không tự đăng)</label>
      <div class="atimes"><div class="row between"><span class="lbl">Giờ đăng gợi ý <span class="muted small" id="atcount">· ${cfg.times.length} bài mỗi ngày</span></span>${a.can_settings ? '<button type="button" class="btn ghost sm" id="atadd">+ Thêm giờ</button>' : ''}</div>
        <div class="atlist" id="atlist">${cfg.times.map((t) => atimeRow(t, a.can_settings)).join('')}</div>
        <div class="muted small">Mỗi giờ đăng là 1 bài mỗi ngày (tối đa 4). Đổi giờ, thêm hoặc bỏ giờ rồi bấm Lưu cài đặt.</div></div>
      <div class="row"><label for="aopt" class="grow">Phương án cho mỗi bài</label><select id="aopt" class="sm" ${a.can_settings ? '' : 'disabled'}><option value="2" ${cfg.options !== 1 ? 'selected' : ''}>2 phương án để chọn</option><option value="1" ${cfg.options === 1 ? 'selected' : ''}>1 phương án</option></select></div>
      <label class="check"><input type="checkbox" id="ashare" ${cfg.share !== false ? 'checked' : ''} ${a.can_settings ? '' : 'disabled'}> Thêm 1 bài chia sẻ tin báo mỗi ngày (có nguồn, liên kết bài gốc)</label>
      <label class="check"><input type="checkbox" id="aweb" ${cfg.website ? 'checked' : ''} ${a.can_settings ? '' : 'disabled'}> Gợi ý thêm bài cho website</label>
      <label class="check"><input type="checkbox" id="adesign" ${cfg.design ? 'checked' : ''} ${a.can_settings ? '' : 'disabled'}> Cowork thiết kế hình cho bài trợ lý của Fanpage này (mỗi sáng)${cfg.design && cfg.design_since ? ` <span class="muted small">· nhận bài soạn từ ${fmtTime(cfg.design_since)}</span>` : ''}</label>
      ${a.can_run ? `<div class="row">${a.can_settings ? '<button class="btn sm" id="asave">Lưu cài đặt</button>' : ''}<button class="btn ghost sm" id="arun">Chạy ngay</button></div>` : ''}
      ${a.can_settings ? '' : '<div class="muted small">Thiết lập AI (chạy tự động, số bài, phương án, model, Thư viện prompt) do Chủ hệ thống quản lý. Quý khách vẫn chạy, góp ý, viết lại và duyệt bài được.</div>'}
      <div class="muted small">Lần chạy gần nhất: ${a.last_run ? fmtTime(a.last_run) : 'chưa chạy'}</div>${a.last_log.length ? `<details><summary class="small">Nhật ký lần chạy</summary>${a.last_log.map((l) => `<div class="small">• ${esc(l)}</div>`).join('')}</details>` : ''}</div>
    <div class="card"><h2>AI và chi phí tháng ${esc(usage.month.slice(5))}/${esc(usage.month.slice(0, 4))}</h2>
      <div>AI đang dùng: <b>${esc(a.provider || 'chưa cài')}</b></div>
      ${a.models ? modelBox(a) : `<div class="muted small">${me.role === 'owner' ? 'Để dùng Claude: thêm biến bí mật ANTHROPIC_API_KEY trong Cloudflare (Worker farmbase-social, Settings, Variables and Secrets). Chưa có thì hệ thống dùng Workers AI miễn phí.' : ''}</div>`}
      <div class="stat"><span class="n">${usage.usd ? `~${usage.usd.toLocaleString('vi-VN')} USD` : '0 USD'}</span> <span class="muted small">ước tính tháng này${usage.rows.length ? ` · ${usage.rows.reduce((x, r) => x + r.calls, 0)} lượt gọi` : ''}</span></div>
      <div id="ucost">${usageTables(usage, a.model_choices || [], 'month', a.models)}</div>
      <div class="muted small">Claude điều phối: Sonnet viết bài và prompt hình, Haiku tự kiểm tra; Workers AI miễn phí đọc tin báo hằng ngày. AI chỉ đọc bản tóm tắt chủ đề và kiến thức; phần hướng dẫn cố định được cache; mỗi Trang 1 lần lập kế hoạch mỗi tuần.</div></div></div>
    ${keysHtml}
    ${engagementHtml(a)}
    <h2 class="sec">Bài trợ lý soạn, chờ duyệt</h2>${draftsHtml}
    <details class="card" id="ahistbox"><summary><b>Danh sách bài AI đã soạn</b> <span class="muted small">(đã duyệt, hẹn giờ, đã đăng, từ chối)</span></summary><div id="ahist" class="muted">Đang tải…</div></details>
    ${promptsHtml(a)}
    <h2 class="sec">Kế hoạch tuần</h2>${plansHtml}`;
  bindPrompts(v, lib);
  const ubind = () => v.querySelector('#uper')?.addEventListener('change', (e) => { v.querySelector('#ucost').innerHTML = usageTables(usage, a.model_choices || [], e.target.value, a.models); ubind(); });
  ubind();
  bindDesign(v, viewAssistant);
  bindCoworkKeys(v, viewAssistant);
  v.dataset.view = 'tro-ly';
  v.dataset.page = String(topicState.page || '');
  if (keep) {
    for (const id of keep.open) { const d = document.getElementById(id); if (d && !d.open) d.open = true; }
    requestAnimationFrame(() => window.scrollTo(0, keep.y));
  }
  v.querySelector('#ahistbox')?.addEventListener('toggle', (e) => { if (e.target.open && !e.target.dataset.loaded) { e.target.dataset.loaded = '1'; loadAssistantHistory(v, a.page.id); } });
  const copy = async (txt) => { try { await navigator.clipboard.writeText(txt); toast('Đã sao chép prompt'); } catch { toast('Không sao chép được, vui lòng chép tay'); } };
  v.querySelectorAll('[data-cp]').forEach((b) => (b.onclick = () => copy(a.drafts.find((x) => String(x.id) === b.dataset.cp)?.ai_meta.media_prompt || '')));
  v.querySelectorAll('[data-cpx]').forEach((b) => (b.onclick = () => copy((a.prompt_extra || []).find((x) => x.id === b.dataset.cpx)?.text || '')));
  v.querySelector('#msave2')?.addEventListener('click', async () => {
    try { await api('/api/assistant/models', { method: 'PUT', body: { write: v.querySelector('#mw').value, fast: v.querySelector('#mf').value, cheap: v.querySelector('#mc').value } }); toast('Đã đổi model Claude'); viewAssistant(); } catch (e) { toast(e.message); }
  });
  v.querySelector('#engsug')?.addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Đang phân tích…';
    try { const r = await api('/api/assistant/run', { method: 'POST', body: { page_id: a.page.id, steps: ['suggest'] } }); toast(r.log?.slice(-1)[0] || 'Xong'); topicState.tab = 'de-xuat'; go('chu-de'); } catch (err) { toast(err.message); e.target.disabled = false; e.target.textContent = 'Phân tích và đề xuất cân chỉnh chủ đề'; }
  });
  const times = () => [...v.querySelectorAll('#atlist input[type=time]')].map((x) => x.value).filter(Boolean);
  const atSync = () => {
    const n = v.querySelectorAll('#atlist .atrow').length;
    const c = v.querySelector('#atcount'); if (c) c.textContent = `· ${n} bài mỗi ngày`;
    const add = v.querySelector('#atadd'); if (add) add.disabled = n >= 4;
    v.querySelectorAll('#atlist [data-atdel]').forEach((b) => { b.disabled = n <= 1; b.onclick = () => { b.closest('.atrow').remove(); atSync(); }; });
  };
  v.querySelector('#atadd')?.addEventListener('click', () => {
    const used = new Set(times());
    const next = ['07:30', '11:30', '16:30', '19:30', '21:00'].find((t) => !used.has(t)) || '12:00';
    v.querySelector('#atlist').insertAdjacentHTML('beforeend', atimeRow(next, true)); atSync();
  });
  atSync();
  v.querySelector('#asave')?.addEventListener('click', async () => {
    try { await api('/api/assistant/settings', { method: 'PUT', body: { page_id: a.page.id, on: v.querySelector('#aon').checked, times: times(), website: v.querySelector('#aweb').checked, design: v.querySelector('#adesign').checked, options: Number(v.querySelector('#aopt').value), share: v.querySelector('#ashare').checked } }); toast('Đã lưu cài đặt'); } catch (e) { toast(e.message); }
  });
  v.querySelector('#arun')?.addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Đang chạy, khoảng 1 phút…';
    try { const r = await api('/api/assistant/run', { method: 'POST', body: { page_id: a.page.id, steps: ['learn', 'plan', 'drafts'] } }); toast(r.log?.slice(-1)[0] || 'Xong'); viewAssistant(); } catch (err) { toast(err.message); e.target.disabled = false; e.target.textContent = 'Chạy ngay'; }
  });
  v.querySelectorAll('[data-pfbgo]').forEach((b) => (b.onclick = async () => {
    const fb = v.querySelector(`[data-pfb="${b.dataset.pfbgo}"]`).value.trim();
    if (!fb) { toast('Vui lòng nhập góp ý'); return; }
    b.disabled = true; b.textContent = 'Đang lập lại…';
    try { await api('/api/assistant/plan-feedback', { method: 'POST', body: { page_id: a.page.id, week_start: b.dataset.pfbgo, feedback: fb } }); toast('Đã lập lại kế hoạch tuần'); viewAssistant(); } catch (e) { toast(e.message); b.disabled = false; b.textContent = 'Lập lại kế hoạch'; }
  }));
  v.querySelectorAll('[data-rvgo]').forEach((b) => (b.onclick = async () => {
    const fb = v.querySelector(`[data-rv="${b.dataset.rvgo}"]`).value.trim();
    if (!fb) { toast('Vui lòng nhập góp ý'); return; }
    b.disabled = true; b.textContent = 'AI đang viết lại…';
    try { await api(`/api/assistant/revise/${b.dataset.rvgo}`, { method: 'POST', body: { feedback: fb } }); toast('Đã viết lại theo góp ý. Góp ý được lưu cho các bài sau.'); viewAssistant(); } catch (e) { toast(e.message); b.disabled = false; b.textContent = 'Viết lại'; }
  }));
  const byId = Object.fromEntries(a.drafts.map((d) => [d.id, d]));
  v.querySelectorAll('[data-dtime]').forEach((inp) => (inp.onchange = async () => {
    const d = byId[inp.dataset.dtime];
    const ts = inp.value ? Math.floor(new Date(inp.value).getTime() / 1000) : 0;
    if (!ts) return;
    inp.disabled = true;
    try {
      const r = await api(`/api/content/${d.id}/time`, { method: 'POST', body: { scheduled_at: ts } });
      d.scheduled_at = r.item.scheduled_at;
      toast(`Đã đổi giờ đăng: ${fmtTime(d.scheduled_at)}`);
      viewAssistant();
    } catch (e) { toast(e.message); inp.value = d.scheduled_at ? dtLocal(d.scheduled_at) : ''; inp.disabled = false; }
  }));
  v.querySelectorAll('[data-appr]').forEach((b) => (b.onclick = async () => {
    const d = byId[b.dataset.appr];
    const when = d.scheduled_at && d.scheduled_at > Date.now() / 1000 + 600 ? `hẹn đăng lúc ${fmtTime(d.scheduled_at)}` : 'đăng ngay';
    // Nêu rõ bài nào (dòng đầu), có hình chưa, Cowork còn đang làm hình không, để tránh duyệt nhầm bài.
    const first = String(d.message || '').split('\n').find((x) => x.trim()) || '';
    const job = d.design;
    const warn = [];
    if (job && ['moi', 'dang_lam'].includes(job.status)) warn.push(`Cowork đang ${job.request_type === 'revise' ? 'làm lại' : 'làm'} hình cho bài này; duyệt bây giờ sẽ hủy việc thiết kế`);
    if (!(d.media || []).length && d.ai_meta.kind !== 'share') warn.push('Bài chưa gắn ảnh, video: sẽ đăng chỉ có chữ');
    if (!(await confirmBox(d.ai_meta.option ? `Chọn phương án ${d.ai_meta.option}?` : 'Duyệt bài?', `"${first.slice(0, 90)}${first.length > 90 ? '…' : ''}"\n\nBài sẽ được gửi lên Fanpage "${a.page.name}" và ${when}.${d.ai_meta.option ? ' Phương án còn lại tự chuyển sang Từ chối.' : ''}${warn.length ? `\n\nLưu ý: ${warn.join('. ')}.` : ''}`, warn.length ? 'Vẫn duyệt' : 'Duyệt', !!warn.length))) return;
    b.disabled = true;
    try { const r = await api(`/api/content/${d.id}/approve`, { method: 'POST' }); toast(r.item.status === 'failed' ? `Facebook báo lỗi: ${r.item.last_error || ''}` : 'Đã duyệt và gửi lên Facebook'); viewAssistant(); } catch (e) { toast(e.message); b.disabled = false; }
  }));
  v.querySelectorAll('[data-rej]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Từ chối bài?', 'Bài chuyển sang Từ chối, có thể sửa lại sau.', 'Từ chối', true))) return;
    try { await api(`/api/content/${b.dataset.rej}/reject`, { method: 'POST', body: { reason: 'Từ chối ở Trợ lý AI' } }); viewAssistant(); } catch (e) { toast(e.message); }
  }));
  v.querySelectorAll('[data-cedit]').forEach((b) => (b.onclick = () => { Object.assign(calState, { status: '', page: a.page.id, view: 'list', focus: Number(b.dataset.cedit) }); go('lich-dang'); }));
  // Sửa trực tiếp trên thẻ: nội dung bài, ảnh và video (tải lên mới hoặc chọn từ Kho ảnh, video của Trang).
  v.querySelectorAll('[data-iedit]').forEach((b) => (b.onclick = () => {
    const d = a.drafts.find((x) => x.id === Number(b.dataset.iedit));
    const box = v.querySelector(`[data-adbody="${d.id}"]`);
    if (!d || !box || box.dataset.editing) return;
    box.dataset.editing = '1';
    let media = [...(d.media || [])];
    const draw = () => {
      box.querySelector('[data-ilist]').innerHTML = media.length ? media.map((x, i) => `<div class="mth">${mediaThumb(x)}<button type="button" class="mx" data-irm="${i}" title="Bỏ file này" aria-label="Bỏ file này">×</button></div>`).join('') : '<div class="muted small">Chưa có ảnh, video.</div>';
      box.querySelectorAll('[data-irm]').forEach((x) => (x.onclick = () => { media.splice(Number(x.dataset.irm), 1); draw(); }));
    };
    box.innerHTML = `<label class="small" for="im-${d.id}">Nội dung bài</label><textarea id="im-${d.id}" rows="14" data-imsg>${esc(d.message)}</textarea>
      <div class="small" style="margin-top:8px">Ảnh, video đăng kèm</div><div class="admedia" data-ilist></div>
      <div class="row"><label class="btn ghost sm">Tải ảnh, video lên<input type="file" accept="image/jpeg,image/png,image/webp,video/mp4" multiple hidden data-ifile></label><button type="button" class="btn ghost sm" data-ipick>Chọn từ Kho ảnh, video</button><span class="muted small" data-inote></span></div>
      ${d.ai_meta.kind === 'share' ? '<div class="muted small">Bài chia sẻ tin báo: có ảnh, video thì Facebook đăng dạng ảnh, video và liên kết bài báo nằm trong nội dung; không có thì đăng dạng chia sẻ liên kết.</div>' : ''}
      <div class="muted small">Nhiều ảnh đăng thành album; video chỉ đăng 1 file (ảnh sẽ không kèm theo).</div>
      <div class="row"><button type="button" class="btn sm" data-isave>Lưu thay đổi</button><button type="button" class="btn ghost sm" data-icancel>Hủy</button></div>`;
    draw();
    const note = box.querySelector('[data-inote]');
    box.querySelector('[data-ifile]').onchange = async (e) => {
      for (const file of [...e.target.files]) {
        note.textContent = `Đang tải ${file.name}…`;
        try { media.push((await uploadFile(file, { page_id: a.page.id, topic_id: d.topic_id || '' })).media); draw(); } catch (err) { toast(`${file.name}: ${err.message}`); }
      }
      note.textContent = ''; e.target.value = '';
    };
    box.querySelector('[data-ipick]').onclick = () => pickMedia(a.page.id, (items) => { for (const x of items) if (!media.some((m) => m.id === x.id)) media.push(x); draw(); });
    box.querySelector('[data-icancel]').onclick = () => viewAssistant();
    box.querySelector('[data-isave]').onclick = async (e) => {
      const message = box.querySelector('[data-imsg]').value.trim();
      if (!message && !media.length) { toast('Vui lòng nhập nội dung'); return; }
      e.target.disabled = true;
      try {
        await api(`/api/content/${d.id}`, { method: 'PATCH', body: { message, link: d.link || '', image_url: d.image_url || '', scheduled_at: d.scheduled_at || '', media_ids: media.map((x) => x.id) } });
        toast('Đã lưu bài'); viewAssistant();
      } catch (err) { toast(err.message); e.target.disabled = false; }
    };
  }));
}

// ---------- Kho ảnh, video theo Fanpage ----------
const mediaState = { kind: '', topic: '', source: '', q: '' };
const fmtSize = (b) => (b >= 1048576 ? `${(b / 1048576).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const MSRC = { upload: 'Tải lên', ai: 'AI tạo' };
const mediaThumb = (x) => (x.kind === 'video' ? `<video src="${esc(x.url)}" muted preload="metadata"></video><span class="tag">Video</span>` : `<img src="${esc(x.url)}" alt="${esc(x.name || '')}" loading="lazy">`);
async function subTopicsOf(pageId) {
  try { const d = await api(`/api/topics?page_id=${encodeURIComponent(pageId)}`); return d.topics.flatMap((t) => t.children.map((c) => ({ id: c.id, title: c.title, parent: t.title }))); } catch { return []; }
}
const topicOptions = (subs, sel) => `<option value="">Chưa gắn chủ đề</option>${subs.map((c) => `<option value="${c.id}" ${Number(sel) === c.id ? 'selected' : ''}>${esc(c.parent)} › ${esc(c.title)}</option>`).join('')}`;

// ---------- Ảnh, video thành prompt (image to prompt, video to prompt) ----------
// Trình duyệt thu nhỏ ảnh, cắt khung hình video bằng canvas rồi gửi ảnh JPEG nhỏ cho AI đọc hình.
const m2pState = { kind: 'image', frames: 6, imgs: [], duration: 0, name: '', res: null, engine: 'free', info: null };
function canvasJpeg(src, w0, h0, maxSide, q = 0.82) {
  const k = Math.min(1, maxSide / Math.max(w0, h0));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  let out = c.toDataURL('image/jpeg', q);
  while (out.length > 380000 && q > 0.4) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
  return out;
}
function m2pLoadImage(url) {
  return new Promise((ok, bad) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => bad(new Error('Không đọc được ảnh này')); im.src = url; });
}
async function m2pFrames(url, n) {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  await new Promise((ok, bad) => { v.onloadedmetadata = ok; v.onerror = () => bad(new Error('Trình duyệt không đọc được video này (nên dùng MP4)')); });
  const d = Number.isFinite(v.duration) ? v.duration : 0;
  if (!d || !v.videoWidth) throw new Error('Không đọc được thời lượng video');
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = Math.min(d - 0.05, (d * (i + 0.5)) / n);
    await new Promise((ok) => { v.onseeked = ok; v.currentTime = t; });
    out.push(canvasJpeg(v, v.videoWidth, v.videoHeight, 640, 0.75));
  }
  return { imgs: out, duration: Math.round(d) };
}
async function m2pRead(url, kind) {
  if (kind === 'video') { const r = await m2pFrames(url, m2pState.frames); m2pState.imgs = r.imgs; m2pState.duration = r.duration; }
  else { const im = await m2pLoadImage(url); m2pState.imgs = [canvasJpeg(im, im.naturalWidth, im.naturalHeight, 1024)]; m2pState.duration = 0; }
}
function m2pResultHtml(r) {
  const can = me.role === 'owner' || me.role === 'manager';
  const box = (k, label, val, rows = 6) => val ? `<div class="m2pf"><div class="row between"><label for="m2p-${k}">${label}</label><button class="btn ghost sm" data-m2pcopy="${k}">Sao chép</button></div><textarea id="m2p-${k}" rows="${rows}">${esc(val)}</textarea></div>` : '';
  return `<div class="card m2pres"><div class="row between"><h2 style="margin:0">${esc(r.title)}</h2><span class="muted small">${esc(r.provider || '')}${r.free ? ' · không tốn phí' : ''} · ${r.kind === 'video' ? `${r.frames} khung hình` : 'ảnh'}</span></div>
    ${r.summary ? `<p>${esc(r.summary)}</p>` : ''}
    ${r.issues?.length ? `<div class="alert warn">Cần xem lại: ${r.issues.map(esc).join('; ')}</div>` : ''}
    <div class="m2pmeta">${r.aspect ? `<span class="tag">Khổ ${esc(r.aspect)}</span>` : ''}${r.style ? `<span class="tag">${esc(r.style)}</span>` : ''}${(r.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
    ${box('vi', 'Prompt tiếng Việt (8 mục)', r.prompt_vi, 10)}
    ${box('en', 'Prompt tiếng Anh (dán vào Midjourney, Flux, Veo, Kling...)', r.prompt_en, 6)}
    ${box('neg', 'Cần tránh (negative prompt)', r.negative, 2)}
    ${r.kind === 'video' ? `${box('cam', 'Máy quay và nhịp dựng', [r.camera, r.pace].filter(Boolean).join('\n'), 3)}${box('story', 'Storyline', r.storyline, 4)}${box('board', 'Storyboard', r.storyboard, 8)}` : ''}
    ${r.similar?.length ? `<div class="muted small">Mẫu gần nhất trong <a href="/prompt/" target="_blank" rel="noopener">Thư viện prompt</a>: ${r.similar.map((x) => `${esc(x.id)} · ${esc(x.name)}`).join('; ')}</div>` : ''}
    <div class="row" style="margin-top:12px"><button class="btn ghost" id="m2pall">Sao chép tất cả</button>${can ? '<button class="btn" id="m2psave">Lưu vào Prompt bổ sung</button>' : ''}</div>
    ${can ? '<div class="muted small">Lưu vào Prompt bổ sung: prompt có mã bs-NN, hiện ở trang Trợ lý AI và được trợ lý dùng khi viết prompt hình cho bài sau.</div>' : ''}</div>`;
}
async function viewMediaPrompt(q) {
  layout('anh-thanh-prompt', 'Ảnh, video thành prompt', 'Tải ảnh hoặc video mẫu lên, AI đọc hình và viết prompt để tạo lại nội dung tương tự', '');
  const v = document.getElementById('view');
  if (q?.get('kind') === 'video' || q?.get('kind') === 'image') m2pState.kind = q.get('kind');
  if (!m2pState.info) { try { m2pState.info = await api('/api/prompt/from-media', { quiet: true }); } catch { m2pState.info = { free: true, claude: false }; } }
  if (!m2pState.info.claude) m2pState.engine = 'free';
  const draw = () => {
    const k = m2pState.kind;
    v.innerHTML = `<div class="card m2p"><div class="seg" role="tablist"><button class="${k === 'image' ? 'on' : ''}" data-m2pkind="image">Ảnh thành prompt</button><button class="${k === 'video' ? 'on' : ''}" data-m2pkind="video">Video thành prompt</button></div>
      <label class="m2pdrop" id="m2pdrop" for="m2pfile"><input id="m2pfile" type="file" accept="${k === 'video' ? 'video/mp4,video/quicktime,video/webm' : 'image/jpeg,image/png,image/webp,image/gif'}" hidden>
        <b>${k === 'video' ? 'Chọn hoặc kéo thả video (MP4)' : 'Chọn, kéo thả hoặc dán (Ctrl+V) ảnh'}</b><span class="muted small">${k === 'video' ? 'Hệ thống cắt khung hình đều theo thời gian ngay trên máy, không tải video lên máy chủ.' : 'Ảnh được thu nhỏ ngay trên máy trước khi gửi cho AI đọc, không lưu lên máy chủ.'} Có thể mở file từ <a href="#/kho-media">Kho ảnh, video</a> rồi bấm "Tạo prompt từ file này".</span></label>
      <div id="m2pprev" class="m2pprev">${m2pState.imgs.map((x) => `<img src="${x}" alt="">`).join('')}</div>
      ${m2pState.name ? `<div class="muted small">${esc(m2pState.name)}${m2pState.duration ? ` · ${m2pState.duration} giây` : ''}</div>` : ''}
      <div class="grid g3">${k === 'video' ? `<div><label for="m2pn">Số khung hình đọc</label><select id="m2pn">${[4, 6, 8].map((n) => `<option ${n === m2pState.frames ? 'selected' : ''}>${n}</option>`).join('')}</select></div>` : ''}
        <div><label for="m2peng">AI đọc hình</label><select id="m2peng"><option value="free">Miễn phí (Llama 4 Scout, Cloudflare)</option>${m2pState.info?.claude ? `<option value="claude" ${m2pState.engine === 'claude' ? 'selected' : ''}>Claude Haiku (tốn ít phí, chính xác hơn)</option>` : ''}</select></div>
        <div style="grid-column:span 2"><label for="m2pnote">Yêu cầu thêm (không bắt buộc)</label><input id="m2pnote" maxlength="500" placeholder="Ví dụ: đổi bối cảnh sang vườn cà phê, giữ bố cục và ánh sáng"></div></div>
      <div class="row"><button class="btn" id="m2pgo" ${m2pState.imgs.length ? '' : 'disabled'}>Tạo prompt</button><span class="muted small" id="m2pmsg"></span></div></div>
      <div id="m2pout">${m2pState.res && m2pState.res.kind === k ? m2pResultHtml(m2pState.res) : ''}</div>
      <details class="card m2pabout"><summary>Giải pháp và mã nguồn mở tham khảo</summary>
        <ul class="small"><li>Đọc hình: mặc định dùng Llama 4 Scout, mô hình mở chạy trên Workers AI của Cloudflare, miễn phí trong hạn mức hằng ngày. Chỉ dùng Claude (tốn phí) khi Quý khách chọn.</li>
        <li>Video thành prompt: cắt 4–8 khung hình đều theo thời gian rồi cho AI đọc theo thứ tự, cách làm của Qwen2.5-VL và LLaVA-Video.</li>
        <li>Ảnh thành prompt: mô tả theo chủ thể, bối cảnh, bố cục, ống kính, ánh sáng, phong cách, như CLIP Interrogator, Florence-2, JoyCaption.</li>
        <li>Muốn chạy hoàn toàn trên máy riêng: có thể cài JoyCaption hoặc Qwen2.5-VL qua Ollama, ComfyUI; hệ thống hiện chưa cần.</li></ul></details>`;
    v.querySelectorAll('[data-m2pkind]').forEach((b) => (b.onclick = () => { if (m2pState.kind === b.dataset.m2pkind) return; m2pState.kind = b.dataset.m2pkind; m2pState.imgs = []; m2pState.name = ''; m2pState.duration = 0; draw(); }));
    const msg = (t) => { const el = document.getElementById('m2pmsg'); if (el) el.textContent = t; };
    const take = async (url, name, kindOf) => {
      if (kindOf && kindOf !== m2pState.kind) { m2pState.kind = kindOf; }
      msg(m2pState.kind === 'video' ? 'Đang cắt khung hình…' : 'Đang đọc ảnh…');
      try { await m2pRead(url, m2pState.kind); m2pState.name = name; draw(); } catch (e) { toast(e.message); msg(''); }
    };
    const fileIn = document.getElementById('m2pfile');
    const onFile = (f) => { if (!f) return; const kindOf = f.type.startsWith('video/') ? 'video' : f.type.startsWith('image/') ? 'image' : ''; if (!kindOf) { toast('Chỉ nhận ảnh hoặc video'); return; } take(URL.createObjectURL(f), f.name, kindOf); };
    fileIn.onchange = () => onFile(fileIn.files[0]);
    const drop = document.getElementById('m2pdrop');
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); onFile(e.dataTransfer.files[0]); };
    document.onpaste = (e) => { if (location.hash.indexOf('#/anh-thanh-prompt') !== 0) { document.onpaste = null; return; } const f = [...(e.clipboardData?.files || [])][0]; if (f) onFile(f); };
    const eSel = document.getElementById('m2peng');
    eSel.onchange = () => { m2pState.engine = eSel.value; };
    const nSel = document.getElementById('m2pn');
    if (nSel) nSel.onchange = () => { m2pState.frames = Number(nSel.value) || 6; };
    document.getElementById('m2pgo').onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true; msg('AI đang đọc hình và viết prompt…');
      try {
        m2pState.res = await api('/api/prompt/from-media', { method: 'POST', body: { kind: m2pState.kind, images: m2pState.imgs, duration: m2pState.duration, note: document.getElementById('m2pnote').value, engine: m2pState.engine } });
        document.getElementById('m2pout').innerHTML = m2pResultHtml(m2pState.res); bindOut(); msg('');
        document.getElementById('m2pout').scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (er) { toast(er.message); msg(''); }
      b.disabled = false;
    };
    bindOut();
  };
  const bindOut = () => {
    const r = m2pState.res; if (!r) return;
    const cp = async (t) => { try { await navigator.clipboard.writeText(t); toast('Đã sao chép'); } catch { toast('Không sao chép được, vui lòng chép tay'); } };
    v.querySelectorAll('[data-m2pcopy]').forEach((b) => (b.onclick = () => cp(document.getElementById(`m2p-${b.dataset.m2pcopy}`).value)));
    const all = () => [['Prompt tiếng Việt', 'vi'], ['Prompt tiếng Anh', 'en'], ['Cần tránh', 'neg'], ['Máy quay và nhịp dựng', 'cam'], ['Storyline', 'story'], ['Storyboard', 'board']]
      .map(([l, k]) => { const el = document.getElementById(`m2p-${k}`); return el && el.value.trim() ? `${l}:\n${el.value.trim()}` : ''; }).filter(Boolean).join('\n\n');
    const ab = document.getElementById('m2pall'); if (ab) ab.onclick = () => cp(all());
    const sb = document.getElementById('m2psave');
    if (sb) sb.onclick = async () => {
      sb.disabled = true;
      try { const x = await api('/api/prompt/extra', { method: 'POST', body: { name: r.title, kind: r.kind, text: all(), keywords: (r.tags || []).join(', '), why: r.summary } }); toast(`Đã lưu vào Prompt bổ sung, mã ${x.id}`); sb.textContent = `Đã lưu (${x.id})`; } catch (e) { toast(e.message); sb.disabled = false; }
    };
  };
  draw();
  const src = q?.get('src');
  if (src && src.startsWith('/api/media/file/')) {
    const msgEl = document.getElementById('m2pmsg'); if (msgEl) msgEl.textContent = 'Đang đọc file từ kho…';
    try { await m2pRead(src, m2pState.kind); m2pState.name = 'File trong Kho ảnh, video'; draw(); } catch (e) { toast(e.message); }
  }
}

async function viewMedia(q) {
  layout('kho-media', 'Kho ảnh, video', 'Ảnh, video của từng Fanpage: tải lên hoặc do AI tạo, gắn chủ đề để dùng lại khi đăng bài', '<div class="muted">Đang tải…</div>');
  const pick = await topicPagePick();
  document.querySelector('.top .row').innerHTML = pick.sel;
  pick.bind();
  const v = document.getElementById('view');
  if (!topicState.page) { v.innerHTML = '<div class="card">Chưa có Fanpage nào.</div>'; return; }
  if (q?.get('topic')) mediaState.topic = q.get('topic');
  const qs = new URLSearchParams({ page_id: topicState.page });
  if (mediaState.kind) qs.set('kind', mediaState.kind);
  if (mediaState.topic) qs.set('topic_id', mediaState.topic);
  if (mediaState.source) qs.set('source', mediaState.source);
  if (mediaState.q) qs.set('q', mediaState.q);
  const [d, subs] = await Promise.all([api(`/api/media?${qs}`), subTopicsOf(topicState.page)]);
  if (!d.enabled) { v.innerHTML = '<div class="card">Chưa bật kho lưu ảnh, video (Cloudflare R2). Vui lòng liên hệ Chủ hệ thống.</div>'; return; }
  v.innerHTML = `<div class="card mup"><h2>Thêm vào kho</h2>
      <div class="grid g3"><div><label for="mtopic">Chủ đề con</label><select id="mtopic">${topicOptions(subs, mediaState.topic)}</select></div>
      <div><label for="msrc">Nguồn</label><select id="msrc"><option value="upload">Tải lên (ảnh chụp, thiết kế)</option><option value="ai">AI tạo (ghi prompt bên cạnh)</option></select></div>
      <div><label for="mnote">Ghi chú hoặc prompt đã dùng</label><input id="mnote" maxlength="1000" placeholder="Ví dụ: prompt fb-03, ảnh tem QR trên trái sầu riêng"></div></div>
      <div class="row"><label class="btn upl">Chọn ảnh, video<input id="mfiles" type="file" accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime" multiple hidden></label>
      <span class="muted small">Ảnh tối đa 10 MB, video MP4 tối đa 95 MB. Kho đang có ${fmtNum(d.total.n)} file, ${fmtSize(d.total.bytes || 0)}.</span></div><div id="mupmsg"></div></div>
    <div class="row mfilter"><select id="fk" class="sm" aria-label="Loại"><option value="">Ảnh và video</option><option value="image" ${mediaState.kind === 'image' ? 'selected' : ''}>Ảnh</option><option value="video" ${mediaState.kind === 'video' ? 'selected' : ''}>Video</option></select>
      <select id="ft" class="sm" aria-label="Chủ đề"><option value="">Mọi chủ đề</option>${subs.map((c) => `<option value="${c.id}" ${Number(mediaState.topic) === c.id ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select>
      <select id="fs" class="sm" aria-label="Nguồn"><option value="">Mọi nguồn</option><option value="upload" ${mediaState.source === 'upload' ? 'selected' : ''}>Tải lên</option><option value="ai" ${mediaState.source === 'ai' ? 'selected' : ''}>AI tạo</option></select>
      <input id="fq" class="sm" placeholder="Tìm theo tên, ghi chú" value="${esc(mediaState.q)}"></div>
    ${d.items.length ? `<div class="mgrid">${d.items.map((x) => `<button type="button" class="mcard" data-mid="${x.id}"><div class="mth">${mediaThumb(x)}</div>
      <div class="small mname">${esc(x.name || 'Không tên')}</div><div class="muted small">${esc(x.topic_title || 'Chưa gắn chủ đề')}</div>
      <div class="row small"><span class="badge ${x.source === 'ai' ? 'warn' : 'off'}">${MSRC[x.source] || x.source}</span>${x.used.length ? `<span class="badge ok">Dùng ở ${x.used.length} bài</span>` : ''}</div></button>`).join('')}</div>`
      : '<div class="card muted">Chưa có ảnh, video nào trong kho của Trang này.</div>'}`;
  const reload = () => viewMedia();
  v.querySelector('#fk').onchange = (e) => { mediaState.kind = e.target.value; reload(); };
  v.querySelector('#ft').onchange = (e) => { mediaState.topic = e.target.value; reload(); };
  v.querySelector('#fs').onchange = (e) => { mediaState.source = e.target.value; reload(); };
  v.querySelector('#fq').onchange = (e) => { mediaState.q = e.target.value.trim(); reload(); };
  v.querySelector('#mfiles').onchange = async (e) => {
    const files = [...e.target.files]; e.target.value = '';
    const msg = v.querySelector('#mupmsg');
    const opt = { page_id: topicState.page, topic_id: v.querySelector('#mtopic').value, source: v.querySelector('#msrc').value, note: v.querySelector('#mnote').value.trim() };
    for (const [i, file] of files.entries()) {
      msg.innerHTML = `<div class="muted small">Đang tải ${i + 1}/${files.length}: ${esc(file.name)}…</div>`;
      try { await uploadFile(file, opt); } catch (err) { msg.innerHTML = `<div class="alert err small">${esc(file.name)}: ${esc(err.message)}</div>`; return; }
    }
    toast(`Đã thêm ${files.length} file vào kho`); reload();
  };
  const byId = Object.fromEntries(d.items.map((x) => [x.id, x]));
  v.querySelectorAll('[data-mid]').forEach((b) => (b.onclick = () => openMediaItem(byId[b.dataset.mid], subs, d.can_delete, reload)));
}

function openMediaItem(x, subs, canDelete, done) {
  const full = `${location.origin}${x.url}`;
  modal(`<h2>${esc(x.name || 'Ảnh, video')}</h2>
    <div class="mprev">${x.kind === 'video' ? `<video src="${esc(x.url)}" controls preload="metadata"></video>` : `<img src="${esc(x.url)}" alt="">`}</div>
    <div class="muted small">${MSRC[x.source] || ''} · ${fmtSize(x.size)} · ${fmtTime(x.created_at)}${x.created_by_name ? ` · ${esc(x.created_by_name)}` : ''}</div>
    <label for="mn">Tên</label><input id="mn" maxlength="200" value="${esc(x.name || '')}">
    <label for="mt">Chủ đề con</label><select id="mt">${topicOptions(subs, x.topic_id)}</select>
    <label for="mo">Ghi chú hoặc prompt đã dùng</label><textarea id="mo" rows="3" maxlength="1000">${esc(x.note || '')}</textarea>
    ${x.used.length ? `<div class="tf"><div class="muted small">Đang dùng trong bài</div>${x.used.map((u) => `<div class="small">• ${esc((CSTATUS[u.status] || [u.status])[0])}: ${esc(u.line)}</div>`).join('')}</div>` : ''}
    <div class="row"><button type="button" class="btn ghost sm" id="mcopy">Sao chép đường dẫn</button><button type="button" class="btn ghost sm" id="mpost">Tạo bài với file này</button></div>
    <div id="mmsg2"></div>
    <div class="actions"><a class="btn ghost" href="#/anh-thanh-prompt?src=${encodeURIComponent(x.url)}&kind=${x.kind === 'video' ? 'video' : 'image'}" data-close>Tạo prompt từ file này</a>${canDelete ? `<button class="btn ghost danger" id="mdel" ${x.used.length ? 'disabled title="File đang dùng trong bài"' : ''}>Xóa khỏi kho</button>` : ''}<button class="btn ghost" data-close>Đóng</button><button class="btn" id="msave">Lưu</button></div>`,
  (m, close) => {
    m.querySelector('[data-close]').onclick = close;
    m.querySelector('#mcopy').onclick = async () => { try { await navigator.clipboard.writeText(full); toast('Đã sao chép đường dẫn'); } catch { m.querySelector('#mmsg2').innerHTML = `<div class="small">${esc(full)}</div>`; } };
    m.querySelector('#mpost').onclick = async () => {
      close();
      const { pages } = await api('/api/pages');
      openContentForm(pages.filter((p) => p.id === x.page_id), null, { can_create: true, can_approve: isMgr(), media_enabled: true }, { media: [x] });
    };
    m.querySelector('#msave').onclick = async () => {
      try { await api(`/api/media/${x.id}`, { method: 'PATCH', body: { name: m.querySelector('#mn').value.trim(), topic_id: m.querySelector('#mt').value || null, note: m.querySelector('#mo').value.trim() } }); toast('Đã lưu'); close(); done(); }
      catch (e) { m.querySelector('#mmsg2').innerHTML = `<div class="alert err small">${esc(e.message)}</div>`; }
    };
    m.querySelector('#mdel')?.addEventListener('click', async () => {
      close();
      if (!(await confirmBox('Xóa file khỏi kho?', `File "${x.name || ''}" sẽ bị xóa vĩnh viễn, không khôi phục được.`, 'Xóa', true))) return;
      try { await api(`/api/media/${x.id}`, { method: 'DELETE' }); toast('Đã xóa'); done(); } catch (e) { toast(e.message); }
    });
  });
}

// Chọn ảnh, video có sẵn trong kho của Trang để gắn vào bài.
async function pickMedia(pageId, onPick) {
  const d = await api(`/api/media?page_id=${encodeURIComponent(pageId)}`);
  const chosen = new Set();
  modal(`<h2>Chọn từ kho ảnh, video</h2>
    ${d.items.length ? `<div class="mgrid sm">${d.items.map((x) => `<button type="button" class="mcard" data-pk="${x.id}"><div class="mth">${mediaThumb(x)}</div><div class="small mname">${esc(x.name || '')}</div><div class="muted small">${esc(x.topic_title || '')}</div></button>`).join('')}</div>` : '<div class="muted">Kho của Trang này chưa có file nào. Mở mục Kho ảnh, video để thêm.</div>'}
    <div class="actions"><button class="btn ghost" data-close>Hủy</button><button class="btn" id="pkok">Gắn vào bài</button></div>`,
  (m, close) => {
    m.querySelector('[data-close]').onclick = close;
    m.querySelectorAll('[data-pk]').forEach((b) => (b.onclick = () => { const id = Number(b.dataset.pk); if (chosen.has(id)) chosen.delete(id); else chosen.add(id); b.classList.toggle('on', chosen.has(id)); }));
    m.querySelector('#pkok').onclick = () => { onPick(d.items.filter((x) => chosen.has(x.id))); close(); };
  });
}

// ---------- Kênh YouTube: kết nối kênh, soạn, duyệt, đăng video từ Kho ----------
const YT_CLS = { draft: 'off', pending: 'warn', rejected: 'err', uploading: 'warn', scheduled: '', published: 'ok', failed: 'err' };
const YT_PRIV = { public: 'Công khai', unlisted: 'Không công khai (ai có link mới xem)', private: 'Riêng tư' };
const ytState = { status: '', channel: '' };

async function viewYoutube(q) {
  const owner = me.role === 'owner';
  layout('youtube', 'Kênh YouTube', 'Kết nối kênh, soạn và duyệt video, đăng ngay hoặc hẹn giờ lên YouTube', '<div class="muted">Đang tải…</div>',
    `${owner ? '<a class="btn ghost" href="/api/yt/connect">Kết nối kênh YouTube</a>' : ''}<button class="btn" id="ytnew" disabled>Tạo video YouTube</button>`);
  let notice = '';
  if (q.get('ket-noi') !== null) notice = `<div class="alert ok">Đã kết nối kênh ${esc(q.get('ket-noi'))}. Chủ hệ thống gắn kênh với một Fanpage để giao cho nhân viên của Trang đó.</div>`;
  const ERR = {
    'chua-cau-hinh': 'Chưa cài đặt khóa Google trên Cloudflare (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET). Xem hướng dẫn trong docs/CAI-DAT.md.',
    huy: 'Quý khách đã hủy đăng nhập Google.', 'het-han': 'Phiên kết nối đã hết hạn, vui lòng bấm "Kết nối kênh YouTube" lại.',
    'thieu-quyen': 'Quý khách chưa đánh dấu quyền quản lý YouTube ở màn hình Google. Vui lòng kết nối lại và đánh dấu đủ quyền.',
    'khong-co-ma': 'Google không cấp quyền dùng lâu dài. Vui lòng kết nối lại.', 'chua-co-kenh': 'Tài khoản Google vừa chọn chưa có kênh YouTube. Vui lòng chọn đúng tài khoản hoặc kênh thương hiệu.',
    google: `Google báo lỗi: ${q.get('chi-tiet') || ''}`,
  };
  if (q.get('loi')) notice = `<div class="alert ${q.get('loi') === 'huy' ? 'warn' : 'err'}">${esc(ERR[q.get('loi')] || 'Kết nối không thành công')}</div>`;
  const [d, st, pages] = await Promise.all([api('/api/yt/channels'), owner ? api('/api/yt/status') : null, owner ? api('/api/pages').then((x) => x.pages) : []]);
  const setup = st && (!st.has_client_id || !st.has_secret || !st.has_token_key)
    ? `<div class="alert warn">Cần cài đặt trước khi kết nối: ${!st.has_client_id ? '<code>GOOGLE_CLIENT_ID</code> ' : ''}${!st.has_secret ? '<code>GOOGLE_CLIENT_SECRET</code> ' : ''}${!st.has_token_key ? '<code>TOKEN_KEY</code>' : ''}. Địa chỉ chuyển hướng cần khai báo trong Google Cloud: <code>${esc(st.redirect_uri)}</code></div>` : '';
  const chRow = (c) => {
    const [label, cls] = STATUS[c.status] || [c.status, 'off'];
    return `<div class="list-item">
      ${c.thumbnail_url ? `<img class="avatar" src="${esc(c.thumbnail_url)}" alt="" referrerpolicy="no-referrer">` : '<div class="avatar"></div>'}
      <div class="grow"><div class="ellipsis"><b>${esc(c.title)}</b> ${c.handle ? `<span class="muted small">${esc(c.handle)}</span> ` : ''}<span class="badge ${cls}">${label}</span>${c.pending_count ? ` <span class="badge warn">${c.pending_count} chờ duyệt</span>` : ''}</div>
        <div class="muted small">${fmtNum(c.subscriber_count)} người đăng ký · ${fmtNum(c.video_count)} video · ${fmtNum(c.view_count)} lượt xem</div>
        <div class="muted small">${owner ? `<label class="sr-only" for="ytp-${esc(c.id)}">Fanpage gắn với kênh</label><select class="ytpage" id="ytp-${esc(c.id)}" data-ytpage="${esc(c.id)}"><option value="">Chưa gắn Fanpage (chỉ Chủ hệ thống thấy)</option>${pages.map((p) => `<option value="${esc(p.id)}" ${p.id === c.page_id ? 'selected' : ''}>Giao theo Fanpage: ${esc(p.name)}</option>`).join('')}</select>` : c.page_name ? `Giao theo Fanpage ${esc(c.page_name)}` : ''}</div>
        <div class="muted small">Cập nhật: ${fmtTime(c.stats_at)}${c.last_error ? ` · <span class="err-text">${esc(c.last_error)}</span>` : ''}</div></div>
      <div class="row"><button class="btn ghost sm" data-ytrecent="${esc(c.id)}" data-name="${esc(c.title)}">Video trên kênh</button>${d.can_approve ? `<button class="btn ghost sm" data-ytref="${esc(c.id)}">Cập nhật số liệu</button>` : ''}
        ${owner ? `${c.status === 'error' ? '<a class="btn sm" href="/api/yt/connect">Kết nối lại</a>' : ''}<button class="btn danger sm" data-ytdisc="${esc(c.id)}" data-name="${esc(c.title)}">Ngắt</button>` : ''}</div></div>`;
  };
  const empty = owner ? 'Chưa có kênh nào. Bấm "Kết nối kênh YouTube", đăng nhập Google và chọn kênh (kể cả kênh thương hiệu) Quý khách quản lý.' : 'Chưa có kênh YouTube nào được giao cho Quý khách. Kênh được giao theo Fanpage, vui lòng liên hệ Chủ hệ thống.';
  document.getElementById('view').innerHTML = `${notice}${setup}<div class="card"><h2>Kênh đã kết nối</h2>${d.channels.map(chRow).join('') || `<p class="muted" style="margin:0">${empty}</p>`}</div>
    ${d.channels.length ? `<div class="card"><div class="row"><h2 class="grow" style="margin:0">Video đăng từ hệ thống</h2>
      ${d.channels.length > 1 ? `<label class="sr-only" for="ytch">Lọc theo kênh</label><select id="ytch"><option value="">Mọi kênh</option>${d.channels.map((c) => `<option value="${esc(c.id)}" ${ytState.channel === c.id ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select>` : ''}</div>
      <div class="chips" style="margin-top:10px" role="group" aria-label="Lọc theo trạng thái">${[['', 'Tất cả'], ['pending', 'Chờ duyệt'], ['draft', 'Nháp'], ['scheduled', 'Đã hẹn giờ'], ['published', 'Đã đăng'], ['failed', 'Lỗi'], ['rejected', 'Bị từ chối']].map(([k, l]) => `<button class="chip ${ytState.status === k ? 'on' : ''}" data-ytst="${k}">${l}</button>`).join('')}</div>
      <div id="ytlist" class="muted">Đang tải…</div></div>
      <p class="muted small">Video dọc 9:16, dài tối đa 3 phút YouTube tự xếp vào Shorts. Mỗi video tải lên tốn khoảng 100 đến 1.600 đơn vị trong hạn mức 10.000 đơn vị mỗi ngày của YouTube API.</p>` : ''}`;
  const btnNew = document.getElementById('ytnew');
  btnNew.disabled = !d.channels.some((c) => c.status === 'active');
  btnNew.onclick = () => openYtForm(d, null, () => loadYtList(d));
  document.querySelectorAll('[data-ytpage]').forEach((s) => (s.onchange = async () => {
    try { await api(`/api/yt/channels/${encodeURIComponent(s.dataset.ytpage)}`, { method: 'PATCH', body: { page_id: s.value || null } }); toast('Đã lưu Fanpage gắn với kênh'); } catch (e) { toast(e.message); }
  }));
  document.querySelectorAll('[data-ytref]').forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    try { const r = await api(`/api/yt/channels/${encodeURIComponent(b.dataset.ytref)}/refresh`, { method: 'POST' }); toast(`Đã cập nhật số liệu kênh và ${r.videos_updated} video`); viewYoutube(new URLSearchParams()); } catch (e) { toast(e.message); b.disabled = false; }
  }));
  document.querySelectorAll('[data-ytdisc]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Ngắt kết nối kênh YouTube?', `Hệ thống thu hồi quyền truy cập "${b.dataset.name}" và không đăng được video lên kênh này nữa. Video đã đăng vẫn ở trên YouTube. Có thể kết nối lại sau.`, 'Ngắt kết nối', true))) return;
    try { await api(`/api/yt/channels/${encodeURIComponent(b.dataset.ytdisc)}/disconnect`, { method: 'POST' }); toast('Đã ngắt kết nối'); viewYoutube(new URLSearchParams()); } catch (e) { toast(e.message); }
  }));
  document.querySelectorAll('[data-ytrecent]').forEach((b) => (b.onclick = () => openYtRecent(b.dataset.ytrecent, b.dataset.name)));
  document.querySelectorAll('[data-ytst]').forEach((b) => (b.onclick = () => { ytState.status = b.dataset.ytst; document.querySelectorAll('[data-ytst]').forEach((x) => x.classList.toggle('on', x === b)); loadYtList(d); }));
  const sel = document.getElementById('ytch');
  if (sel) sel.onchange = () => { ytState.channel = sel.value; loadYtList(d); };
  if (d.channels.length) loadYtList(d);
}

async function loadYtList(d) {
  const box = document.getElementById('ytlist');
  if (!box) return;
  const qs = new URLSearchParams();
  if (ytState.status) qs.set('status', ytState.status);
  if (ytState.channel) qs.set('channel_id', ytState.channel);
  let items;
  try { ({ items } = await api(`/api/yt/videos?${qs}`)); } catch (e) { if (!e.stale) box.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; return; }
  const t = Date.now() / 1000;
  const mine = (v) => d.can_approve || v.created_by === me.id;
  const editable = (v) => ['draft', 'pending', 'rejected', 'failed'].includes(v.status) && mine(v);
  box.className = '';
  box.innerHTML = items.length ? items.map((v) => `<div class="list-item ytv">
      <div class="ytth">${v.thumb ? `<img src="${esc(v.thumb.url)}" alt="" loading="lazy">` : v.media ? `<video src="${esc(v.media.url)}" muted preload="metadata"></video>` : icon('play')}</div>
      <div class="grow"><div><b>${esc(v.title || '(chưa có tiêu đề)')}</b> <span class="badge ${YT_CLS[v.status] || ''}">${esc(d.statuses[v.status] || v.status)}</span>${v.privacy !== 'public' ? ` <span class="badge off">${esc(YT_PRIV[v.privacy].split(' (')[0])}</span>` : ''}${v.ai_label ? ' <span class="badge off">Nhãn AI</span>' : ''}</div>
        <div class="muted small">${esc(v.channel_title)} · ${v.status === 'scheduled' ? `Công khai lúc ${fmtTime(v.scheduled_at)}` : v.published_at ? `Đăng ${fmtTime(v.published_at)}` : v.scheduled_at ? `Hẹn ${fmtTime(v.scheduled_at)}` : 'Đăng ngay khi duyệt'} · ${esc(v.created_by_name || '')}${v.approved_by_name ? ` · duyệt: ${esc(v.approved_by_name)}` : ''}</div>
        ${v.views !== null && v.views !== undefined ? `<div class="muted small">${fmtNum(v.views)} lượt xem · ${fmtNum(v.likes)} thích · ${fmtNum(v.comments)} bình luận</div>` : ''}
        ${v.last_error && v.status === 'failed' ? `<div class="alert err small">${esc(v.last_error)}</div>` : ''}${v.reject_reason && v.status === 'rejected' ? `<div class="alert warn small">Lý do: ${esc(v.reject_reason)}</div>` : ''}${v.warning ? `<div class="alert warn small">${esc(v.warning)}</div>` : ''}</div>
      <div class="row">${v.url ? `<a class="btn ghost sm" href="${esc(v.url)}" target="_blank" rel="noopener">Xem trên YouTube</a>` : ''}
        ${editable(v) ? `<button class="btn ghost sm" data-yted="${v.id}">Sửa</button>` : ''}
        ${mine(v) && ['draft', 'rejected', 'failed'].includes(v.status) && !d.can_approve ? `<button class="btn sm" data-ytsub="${v.id}">Gửi duyệt</button>` : ''}
        ${d.can_approve && ['draft', 'pending', 'rejected', 'failed'].includes(v.status) ? `<button class="btn sm" data-ytok="${v.id}">Duyệt và đăng</button>` : ''}
        ${d.can_approve && v.status === 'pending' ? `<button class="btn ghost sm" data-ytrej="${v.id}">Từ chối</button>` : ''}
        ${d.can_approve && v.status === 'scheduled' && v.scheduled_at > t + 60 ? `<button class="btn ghost sm" data-ytcan="${v.id}">Hủy hẹn giờ</button>` : ''}
        ${editable(v) ? `<button class="btn ghost danger sm" data-ytdel="${v.id}">Xóa</button>` : ''}</div></div>`).join('')
    : '<p class="muted" style="margin:0">Chưa có video nào ở mục này. Bấm "Tạo video YouTube" để soạn video đầu tiên.</p>';
  const byId = Object.fromEntries(items.map((v) => [v.id, v]));
  const reload = () => loadYtList(d);
  const act = (sel, fn) => box.querySelectorAll(`[${sel}]`).forEach((b) => (b.onclick = async () => { b.disabled = true; try { await fn(byId[b.getAttribute(sel)], b); } catch (e) { toast(e.message); } b.disabled = false; }));
  act('data-yted', (v) => openYtForm(d, v, reload));
  act('data-ytsub', async (v) => { await api(`/api/yt/videos/${v.id}/submit`, { method: 'POST' }); toast('Đã gửi duyệt'); reload(); });
  act('data-ytok', (v) => openYtApprove(d, v, reload));
  act('data-ytrej', async (v) => {
    modal(`<h2>Từ chối video</h2><label for="ytrr">Lý do (người soạn sẽ thấy)</label><textarea id="ytrr" rows="3" maxlength="500"></textarea><div class="actions"><button class="btn ghost" data-x>Hủy</button><button class="btn danger" data-ok>Từ chối</button></div>`, (m, close) => {
      m.querySelector('[data-x]').onclick = close;
      m.querySelector('[data-ok]').onclick = async () => { try { await api(`/api/yt/videos/${v.id}/reject`, { method: 'POST', body: { reason: m.querySelector('#ytrr').value } }); toast('Đã từ chối'); close(); reload(); } catch (e) { toast(e.message); } };
    });
  });
  act('data-ytcan', async (v) => {
    if (!(await confirmBox('Hủy hẹn giờ?', `Bản riêng tư đã tải lên kênh "${v.channel_title}" sẽ bị xóa khỏi YouTube, video quay về nháp để sửa và duyệt lại.`, 'Hủy hẹn giờ', true))) return;
    await api(`/api/yt/videos/${v.id}/cancel`, { method: 'POST' }); toast('Đã hủy hẹn giờ'); reload();
  });
  act('data-ytdel', async (v) => {
    if (!(await confirmBox('Xóa video khỏi danh sách?', 'Chỉ xóa bản soạn trong hệ thống, file video trong Kho vẫn giữ nguyên.', 'Xóa', true))) return;
    await api(`/api/yt/videos/${v.id}`, { method: 'DELETE' }); toast('Đã xóa'); reload();
  });
}

function openYtApprove(d, v, done) {
  const t = Date.now() / 1000;
  const keep = v.scheduled_at && v.scheduled_at > t + 900;
  modal(`<h2>Duyệt và đăng lên YouTube</h2>
    <p class="muted small" style="margin-top:0">Kênh <b>${esc(v.channel_title)}</b> · ${esc(v.title)}</p>
    <label for="ytaw">Giờ công khai</label><input id="ytaw" type="datetime-local" value="${keep ? toLocalInput(v.scheduled_at) : ''}" ${v.privacy !== 'public' ? 'disabled' : ''}>
    <div class="muted small">${v.privacy !== 'public' ? `Video ở chế độ ${esc(YT_PRIV[v.privacy])}: tải lên ngay, không hẹn giờ.` : 'Để trống: công khai ngay. Hẹn giờ: cách hiện tại ít nhất 15 phút, YouTube tự công khai đúng giờ.'}</div>
    <div class="alert warn small">Đây là thao tác đăng thật lên kênh YouTube. Video ${esc(v.media?.name || '')} ${v.media?.size ? `(${fmtMB(v.media.size)})` : ''} được tải lên ngay, có thể mất vài phút. Vui lòng không đóng trang.</div>
    <div id="ytamsg"></div>
    <div class="actions"><button class="btn ghost" data-x>Hủy</button><button class="btn" data-ok>Tải lên YouTube</button></div>`, (m, close) => {
    m.querySelector('[data-x]').onclick = close;
    const ok = m.querySelector('[data-ok]');
    ok.onclick = async () => {
      const w = m.querySelector('#ytaw').value;
      ok.disabled = true; ok.textContent = 'Đang tải lên YouTube…';
      try {
        const r = await api(`/api/yt/videos/${v.id}/approve`, { method: 'POST', body: { scheduled_at: w ? Math.floor(new Date(w).getTime() / 1000) : null } });
        if (r.item.status === 'failed') { m.querySelector('#ytamsg').innerHTML = `<div class="alert err">${esc(r.item.last_error || 'Đăng lỗi')}</div>`; ok.disabled = false; ok.textContent = 'Thử lại'; done(); return; }
        toast(r.item.status === 'scheduled' ? `Đã tải lên, YouTube sẽ công khai lúc ${fmtTime(r.item.scheduled_at)}` : 'Đã đăng lên YouTube');
        close(); done();
      } catch (e) { m.querySelector('#ytamsg').innerHTML = `<div class="alert err">${esc(e.message)}</div>`; ok.disabled = false; ok.textContent = 'Tải lên YouTube'; }
    };
  });
}

async function openYtRecent(id, name) {
  modal(`<h2>Video trên kênh</h2><p class="muted small" style="margin-top:0">${esc(name)} · 20 video mới nhất, gồm cả video đăng thẳng trên YouTube</p><div id="ytrbox" class="muted">Đang tải…</div><div class="actions"><button class="btn ghost" data-x>Đóng</button></div>`, async (m, close) => {
    m.querySelector('[data-x]').onclick = close;
    const box = m.querySelector('#ytrbox');
    try {
      const { items } = await api(`/api/yt/channels/${encodeURIComponent(id)}/recent`);
      box.className = '';
      box.innerHTML = items.length ? items.map((v) => `<a class="list-item ytv" href="${esc(v.url)}" target="_blank" rel="noopener"><div class="ytth">${v.thumbnail ? `<img src="${esc(v.thumbnail)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : icon('play')}</div>
        <div class="grow"><b>${esc(v.title)}</b><div class="muted small">${v.published_at ? esc(new Date(v.published_at).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })) : ''}${v.privacy && v.privacy !== 'public' ? ` · ${esc((YT_PRIV[v.privacy] || v.privacy).split(' (')[0])}` : ''}${v.publish_at ? ` · hẹn ${esc(new Date(v.publish_at).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }))}` : ''}</div>
        <div class="muted small">${fmtNum(v.views)} lượt xem · ${fmtNum(v.likes)} thích · ${fmtNum(v.comments)} bình luận</div></div></a>`).join('') : '<p class="muted">Kênh chưa có video.</p>';
    } catch (e) { box.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; }
  });
}

// Chọn một file trong Kho (video, hoặc ảnh bìa) của Fanpage gắn với kênh; kênh chưa gắn Fanpage thì lấy file chưa gắn Trang.
async function pickYtMedia(pageId, kind, onPick) {
  const d = await api(`/api/media?page_id=${encodeURIComponent(pageId || '')}&kind=${kind}`);
  const items = kind === 'image' ? d.items.filter((x) => ['image/jpeg', 'image/png'].includes(x.mime) && x.size <= 2 * 1048576) : d.items;
  modal(`<h2>${kind === 'video' ? 'Chọn video trong Kho' : 'Chọn ảnh bìa'}</h2>
    ${kind === 'image' ? '<p class="muted small" style="margin-top:0">Ảnh JPG hoặc PNG, tối đa 2 MB, nên khổ 16:9 (1280 x 720).</p>' : ''}
    ${items.length ? `<div class="mgrid sm">${items.map((x) => `<button type="button" class="mcard" data-pk="${x.id}"><div class="mth">${mediaThumb(x)}</div><div class="small mname">${esc(x.name || '')}</div><div class="muted small">${fmtMB(x.size)}</div></button>`).join('')}</div>`
      : `<div class="muted">Kho chưa có ${kind === 'video' ? 'video' : 'ảnh phù hợp'}${pageId ? ' của Fanpage gắn với kênh' : ' chưa gắn Fanpage'}. Mở mục <a href="#/kho-media">Kho ảnh, video</a> để tải lên.</div>`}
    <div class="actions"><button class="btn ghost" data-close>Hủy</button></div>`,
  (m, close) => {
    m.querySelector('[data-close]').onclick = close;
    m.querySelectorAll('[data-pk]').forEach((b) => (b.onclick = () => { onPick(items.find((x) => x.id === Number(b.dataset.pk))); close(); }));
  });
}

function openYtForm(d, v, done) {
  const editing = !!v;
  const chans = d.channels.filter((c) => c.status === 'active' || c.id === v?.channel_id);
  const sel = { media: v?.media || null, thumb: v?.thumb || null };
  const chOf = (id) => d.channels.find((c) => c.id === id);
  modal(`<h2>${editing ? 'Sửa video YouTube' : 'Tạo video YouTube'}</h2>
    <form id="ytf" novalidate>
      <label for="ytc">Kênh</label>${editing ? `<div class="muted">${esc(v.channel_title)}</div>` : `<select id="ytc">${chans.map((c) => `<option value="${esc(c.id)}" ${c.id === ytState.channel ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select>`}
      <label>Video</label><div class="row"><div class="grow small" id="ytmv"></div><button type="button" class="btn ghost sm" id="ytmp">Chọn video trong Kho</button></div>
      <label for="ytt">Tiêu đề</label><input id="ytt" maxlength="100" value="${esc(v?.title || '')}" placeholder="Ví dụ: Mã số vùng trồng sầu riêng là gì? Giải thích trong 1 phút">
      <div class="muted small" id="yttc"></div>
      <label for="ytd">Mô tả</label><textarea id="ytd" rows="6" placeholder="Nội dung chính, liên hệ, liên kết farmbase.vn…">${esc(v?.description || '')}</textarea>
      <div class="muted small" id="ytdc"></div>
      <label for="ytg">Thẻ (cách nhau bằng dấu phẩy)</label><input id="ytg" value="${esc((v?.tags || []).join(', '))}" placeholder="sầu riêng, mã số vùng trồng, FarmBase">
      <div class="grid2"><div><label for="ytcat">Danh mục</label><select id="ytcat">${Object.entries(d.categories).map(([k, l]) => `<option value="${k}" ${String(v?.category_id || '22') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
        <div><label for="ytpv">Chế độ hiển thị</label><select id="ytpv">${Object.entries(YT_PRIV).map(([k, l]) => `<option value="${k}" ${(v?.privacy || 'public') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div></div>
      <label for="ytw">Giờ công khai (không bắt buộc)</label><input id="ytw" type="datetime-local" value="${toLocalInput(v?.scheduled_at)}">
      <div class="muted small">Để trống: công khai ngay khi duyệt. Hẹn giờ chỉ dùng với chế độ Công khai, cách hiện tại ít nhất 15 phút.</div>
      <label>Ảnh bìa (không bắt buộc)</label><div class="row"><div class="grow small" id="ytmt"></div><button type="button" class="btn ghost sm" id="yttp">Chọn ảnh bìa</button></div>
      <fieldset class="clipset"><legend>Khán giả (YouTube bắt buộc khai báo)</legend>
        <label class="check"><input type="radio" name="ytk" value="0" ${!v?.made_for_kids ? 'checked' : ''}> Không, video không dành cho trẻ em</label>
        <label class="check"><input type="radio" name="ytk" value="1" ${v?.made_for_kids ? 'checked' : ''}> Có, video dành cho trẻ em (tắt bình luận, quảng cáo cá nhân hóa)</label></fieldset>
      <label class="check"><input type="checkbox" id="ytai" ${v?.ai_label ? 'checked' : ''}> Gắn nhãn nội dung AI: video có người, cảnh, sự việc trông như thật nhưng do AI tạo hoặc chỉnh sửa</label>
      <div id="ytmsg"></div>
      <div class="actions"><button type="button" class="btn ghost" data-x>Hủy</button>
        ${editing && v.status === 'pending' ? '<button type="button" class="btn" data-a="save">Lưu</button>' : `<button type="button" class="btn ghost" data-a="draft">Lưu nháp</button><button type="button" class="btn" data-a="submit">${d.can_approve ? 'Lưu và chờ duyệt' : 'Gửi duyệt'}</button>`}</div>
    </form>`, (m, close) => {
    m.querySelector('[data-x]').onclick = close;
    const chId = () => (editing ? v.channel_id : m.querySelector('#ytc').value);
    const drawMedia = () => {
      m.querySelector('#ytmv').innerHTML = sel.media ? `${esc(sel.media.name || 'Video')} <span class="muted">${fmtMB(sel.media.size)}</span>` : '<span class="muted">Chưa chọn video</span>';
      m.querySelector('#ytmt').innerHTML = sel.thumb ? `<img class="ytthumb" src="${esc(sel.thumb.url)}" alt="Ảnh bìa"> <button type="button" class="btn ghost sm" id="ytrm">Bỏ ảnh bìa</button>` : '<span class="muted">YouTube tự chọn một khung hình</span>';
      const rm = m.querySelector('#ytrm');
      if (rm) rm.onclick = () => { sel.thumb = null; drawMedia(); };
    };
    drawMedia();
    const pick = (kind) => pickYtMedia(chOf(chId())?.page_id, kind, (x) => { if (kind === 'video') sel.media = x; else sel.thumb = x; drawMedia(); }).catch((e) => toast(e.message));
    m.querySelector('#ytmp').onclick = () => pick('video');
    m.querySelector('#yttp').onclick = () => pick('image');
    const ytc = m.querySelector('#ytc');
    if (ytc) ytc.onchange = () => { sel.media = null; sel.thumb = null; drawMedia(); };
    const cnt = () => {
      m.querySelector('#yttc').textContent = `${[...m.querySelector('#ytt').value].length}/100 ký tự`;
      const b = new TextEncoder().encode(m.querySelector('#ytd').value).length;
      const el = m.querySelector('#ytdc'); el.textContent = `${b.toLocaleString('vi-VN')}/5.000 byte (chữ có dấu tính 2 đến 3 byte)`; el.classList.toggle('err-text', b > 5000);
    };
    m.querySelector('#ytt').oninput = cnt; m.querySelector('#ytd').oninput = cnt; cnt();
    m.querySelectorAll('[data-a]').forEach((b) => (b.onclick = async () => {
      const w = m.querySelector('#ytw').value;
      const body = {
        title: m.querySelector('#ytt').value, description: m.querySelector('#ytd').value, tags: m.querySelector('#ytg').value,
        category_id: m.querySelector('#ytcat').value, privacy: m.querySelector('#ytpv').value,
        scheduled_at: w ? Math.floor(new Date(w).getTime() / 1000) : null, made_for_kids: m.querySelector('[name="ytk"]:checked').value === '1',
        ai_label: m.querySelector('#ytai').checked, media_id: sel.media?.id || null, thumb_media_id: sel.thumb?.id || null,
      };
      const msg = m.querySelector('#ytmsg');
      if (b.dataset.a !== 'draft' && !body.media_id) { msg.innerHTML = '<div class="alert err">Vui lòng chọn video trong Kho</div>'; return; }
      if (b.dataset.a !== 'draft' && !body.title.trim()) { msg.innerHTML = '<div class="alert err">Vui lòng nhập tiêu đề</div>'; m.querySelector('#ytt').focus(); return; }
      b.disabled = true;
      try {
        let r;
        if (editing) {
          r = await api(`/api/yt/videos/${v.id}`, { method: 'PATCH', body });
          if (b.dataset.a === 'submit') r = await api(`/api/yt/videos/${v.id}/submit`, { method: 'POST' });
        } else r = await api('/api/yt/videos', { method: 'POST', body: { ...body, channel_id: chId(), action: b.dataset.a === 'submit' ? 'submit' : 'draft' } });
        toast(r.item.status === 'pending' ? 'Đã lưu, video đang chờ duyệt' : 'Đã lưu nháp');
        close(); done();
      } catch (e) { msg.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; b.disabled = false; }
    }));
  });
}

// ---------- Yêu cầu thiết kế cho Cowork (theo ngày, mỗi nhân sự tối đa N lần) ----------
const DREQ_CLS = { moi: 'warn', dang_lam: 'warn', da_giao: '', huy: 'off' };
const fmtMB = (b) => (!b ? '' : b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(b < 10485760 ? 1 : 0)} MB`);
// Lượt Cowork kế tiếp (giờ Việt Nam).
function nextPickup(times) {
  const vn = new Date(Date.now() + 7 * 3600e3);
  const hm = vn.getUTCHours() * 60 + vn.getUTCMinutes();
  for (const t of times) { const [h, m] = t.split(':').map(Number); if (h * 60 + m > hm) return `${t.replace(':', 'h')} hôm nay`; }
  return `${times[0].replace(':', 'h')} ngày mai`;
}
let dreqMine = true;
async function viewDesignRequests() {
  layout('yeu-cau-thiet-ke', 'Yêu cầu thiết kế', 'Gửi prompt cho Cowork làm hình, video. Cowork nhận việc lúc 11h30 và 14h30 mỗi ngày.', '<div class="muted">Đang tải…</div>');
  const d = await api(`/api/design-requests${dreqMine ? '?mine=1' : ''}`);
  const q = d.quota;
  const quota = !q.on
    ? '<div class="alert warn">Tài khoản của Quý khách chưa được bật gửi yêu cầu thiết kế. Vui lòng liên hệ Chủ hệ thống (Nhân viên › Sửa).</div>'
    : `<div class="dq"><div><b>Hôm nay còn ${q.left}/${q.limit} lần gửi</b><div class="muted small">Mỗi lần gửi mới hoặc yêu cầu sửa tính 1 lần. Lượt Cowork kế tiếp: ${nextPickup(q.times)}.</div></div></div>`;
  const form = q.on && q.left > 0 ? `<div class="card"><h2>Gửi yêu cầu mới</h2>
    <form id="dqf" novalidate>
      <div class="grid2">
        <div><label for="dq-page">Fanpage (tùy chọn)</label><select id="dq-page"><option value="">Không gắn Fanpage</option>${d.pages.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>
          <div class="muted small">Có chọn Fanpage thì hình, video Cowork làm xong vào luôn Kho ảnh, video của Trang.</div></div>
        <div><label>Loại</label><div class="seg" id="dq-kind"><button type="button" class="on" data-k="image">Hình ảnh</button><button type="button" data-k="video">Video</button></div>
          <label for="dq-want">Số phương án</label><select id="dq-want">${[1, 2, 3, 4].map((n) => `<option value="${n}" ${n === 2 ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      </div>
      <label for="dq-prompt">Prompt, yêu cầu làm hình, video</label>
      <textarea id="dq-prompt" rows="7" maxlength="6000" placeholder="Ví dụ: Ảnh 4:5 vườn sầu riêng buổi sáng, tiêu đề &quot;Ghi nhật ký mỗi ngày&quot;, dùng ảnh trong file zip tài nguyên, làm theo bố cục của mẫu."></textarea>
      <div class="grid2">
        <div><label for="dq-res">File zip tài nguyên (tùy chọn)</label><input type="file" id="dq-res" accept=".zip,application/zip"><div class="muted small">Ảnh, video, logo dùng để làm. Tối đa 90 MB.</div></div>
        <div><label for="dq-smp">File zip mẫu muốn làm tương tự (tùy chọn)</label><input type="file" id="dq-smp" accept=".zip,application/zip"><div class="muted small">Hình, video mẫu để Cowork làm theo. Tối đa 90 MB.</div></div>
      </div>
      <div id="dqmsg"></div>
      <div class="actions"><button class="btn" id="dqsend">Gửi cho Cowork</button></div>
    </form></div>` : '';
  const item = (x) => `<div class="card dreq" id="yc-${x.id}">
    <div class="row"><b>${esc(x.code)}</b><span class="badge ${DREQ_CLS[x.status] || ''}">${esc(x.status_label)}</span><span class="badge off">${x.kind === 'video' ? 'Video' : 'Hình ảnh'} · ${x.want} phương án</span>${x.round > 1 ? `<span class="badge off">Vòng ${x.round}</span>` : ''}<span class="grow"></span><span class="muted small">${esc(x.user.name)} · gửi ${fmtTime(x.sent_at)}</span></div>
    ${x.page ? `<div class="muted small">Fanpage: ${esc(x.page.name)}</div>` : ''}
    <div class="dprompt">${esc(x.prompt)}</div>
    ${x.request_note ? `<div class="small"><b>Góp ý sửa:</b> ${esc(x.request_note)}</div>` : ''}
    ${x.resource || x.sample ? `<div class="row small">${x.resource ? `<a href="/api/design-requests/${x.id}/zip/resource">Tài nguyên: ${esc(x.resource.name)} (${fmtMB(x.resource.size)})</a>` : ''}${x.sample ? `<a href="/api/design-requests/${x.id}/zip/sample">Mẫu: ${esc(x.sample.name)} (${fmtMB(x.sample.size)})</a>` : ''}</div>` : ''}
    ${x.worker_note ? `<div class="alert ${x.status === 'huy' ? 'warn' : 'ok'} small">${esc(x.worker_note)}</div>` : ''}
    ${x.files.length ? `<div class="mgrid sm">${x.files.map((f) => `<a class="mcard" href="${esc(f.url)}" target="_blank" rel="noopener"><div class="mth">${mediaThumb(f)}</div><div class="small mname">Vòng ${f.round} · ${esc(f.label)}</div>${f.note ? `<div class="muted small">${esc(f.note)}</div>` : ''}</a>`).join('')}</div>` : ''}
    <div class="row">${x.status === 'moi' ? `<button class="btn ghost sm" data-dqcancel="${x.id}">Hủy yêu cầu</button>` : ''}${(x.status === 'da_giao' || x.status === 'huy') && x.sent_at && q.on && q.left > 0 && (x.user.id === me.id || d.can_all) ? `<button class="btn ghost sm" data-dqrev="${x.id}">Yêu cầu sửa, làm thêm</button>` : ''}</div>
  </div>`;
  document.getElementById('view').innerHTML = `<div class="card">${quota}</div>${form}
    <div class="row" style="margin:6px 0 10px"><h2 style="margin:0">Yêu cầu đã gửi</h2><span class="grow"></span>${d.can_all ? `<div class="seg"><button type="button" data-mine="1" class="${dreqMine ? 'on' : ''}">Của tôi</button><button type="button" data-mine="0" class="${dreqMine ? '' : 'on'}">Tất cả</button></div>` : ''}</div>
    ${d.items.length ? d.items.map(item).join('') : '<div class="card muted">Chưa có yêu cầu nào.</div>'}`;

  document.querySelectorAll('[data-mine]').forEach((b) => (b.onclick = () => { dreqMine = b.dataset.mine === '1'; viewDesignRequests(); }));
  let kind = 'image';
  document.querySelectorAll('#dq-kind [data-k]').forEach((b) => (b.onclick = () => {
    kind = b.dataset.k; document.querySelectorAll('#dq-kind [data-k]').forEach((x) => x.classList.toggle('on', x === b));
    const w = document.getElementById('dq-want'); if (w) w.value = kind === 'video' ? '1' : '2';
  }));
  const f = document.getElementById('dqf');
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    const msg = document.getElementById('dqmsg'); const btn = document.getElementById('dqsend');
    const say = (t, cls = 'muted') => (msg.innerHTML = `<div class="${cls === 'err' ? 'alert err' : 'muted small'}">${esc(t)}</div>`);
    const prompt = document.getElementById('dq-prompt').value.trim();
    if (prompt.length < 10) return say('Vui lòng ghi prompt, yêu cầu ít nhất 10 ký tự', 'err');
    const zips = [['resource', document.getElementById('dq-res').files[0]], ['sample', document.getElementById('dq-smp').files[0]]].filter((z) => z[1]);
    for (const [, z] of zips) {
      if (!/\.zip$/i.test(z.name)) return say(`"${z.name}" không phải file .zip`, 'err');
      if (z.size > 90 * 1048576) return say(`"${z.name}" quá 90 MB`, 'err');
    }
    btn.disabled = true;
    try {
      say('Đang tạo yêu cầu…');
      const r = await api('/api/design-requests', { method: 'POST', body: { page_id: document.getElementById('dq-page').value || null, kind, want: Number(document.getElementById('dq-want').value), prompt } });
      for (const [type, z] of zips) {
        say(`Đang tải ${z.name} (${fmtMB(z.size)})…`);
        const res = await fetch(`/api/design-requests/${r.id}/zip?type=${type}&name=${encodeURIComponent(z.name)}`, { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/zip' }, body: z });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) { await api(`/api/design-requests/${r.id}/cancel`, { method: 'POST' }).catch(() => {}); throw new Error(j.error || 'Tải file zip lỗi, vui lòng thử lại'); }
      }
      await api(`/api/design-requests/${r.id}/send`, { method: 'POST' });
      toast(`Đã gửi ${r.code}. Cowork nhận việc lúc ${nextPickup(q.times)}.`);
      viewDesignRequests();
    } catch (err) { say(err.message, 'err'); btn.disabled = false; }
  };
  document.querySelectorAll('[data-dqcancel]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Hủy yêu cầu?', 'Cowork sẽ không làm yêu cầu này. Lần đã gửi hôm nay không được hoàn lại.', 'Hủy yêu cầu', true))) return;
    try { await api(`/api/design-requests/${b.dataset.dqcancel}/cancel`, { method: 'POST' }); toast('Đã hủy'); viewDesignRequests(); } catch (e) { toast(e.message); }
  }));
  document.querySelectorAll('[data-dqrev]').forEach((b) => (b.onclick = () => modal(`<h2>Yêu cầu sửa, làm thêm</h2>
    <label for="rv-note">Cần sửa gì, làm thêm gì</label><textarea id="rv-note" rows="5" maxlength="2000"></textarea>
    <label for="rv-want">Số phương án</label><select id="rv-want">${[1, 2, 3, 4].map((n) => `<option>${n}</option>`).join('')}</select>
    <div class="muted small">Tính 1 lần gửi trong ngày. Hôm nay còn ${q.left} lần.</div><div id="rvmsg"></div>
    <div class="actions"><button class="btn ghost" data-close>Hủy</button><button class="btn" id="rvok">Gửi cho Cowork</button></div>`,
  (m, close) => {
    m.querySelector('[data-close]').onclick = close;
    m.querySelector('#rvok').onclick = async () => {
      try { await api(`/api/design-requests/${b.dataset.dqrev}/revise`, { method: 'POST', body: { note: m.querySelector('#rv-note').value, want: Number(m.querySelector('#rv-want').value) } }); close(); toast('Đã gửi yêu cầu sửa'); viewDesignRequests(); }
      catch (e) { m.querySelector('#rvmsg').innerHTML = `<div class="alert err">${esc(e.message)}</div>`; }
    };
  })));
}

// ---------- Cho phép Claude kết nối (OAuth, Chủ hệ thống) ----------
async function oauthCall(path, body) {
  const res = await fetch(path, { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}
async function viewClaudeConsent(q) {
  const params = Object.fromEntries(q);
  const shell = (inner) => { $app.innerHTML = `<div class="auth"><div class="card consent"><div class="brand"><img src="/icons/icon.svg" alt="" width="36" height="36">FarmBase Social</div>${inner}</div></div>`; };
  const fail = (msg, redirect) => {
    shell(`<h2>Không kết nối được Claude</h2><div class="alert err">${esc(msg)}</div>
      <div class="actions">${redirect ? '<button class="btn" id="cback">Quay lại Claude</button>' : ''}<a class="btn ghost" href="#/tong-quan">Về trang chính</a></div>`);
    if (redirect) document.getElementById('cback').onclick = () => { location.href = redirect; };
  };
  if (me.role !== 'owner') return fail('Chỉ Chủ hệ thống được cho phép Claude kết nối. Vui lòng đăng nhập bằng tài khoản Chủ hệ thống.');
  shell('<div class="muted">Đang kiểm tra yêu cầu…</div>');
  const pv = await oauthCall(`/api/oauth/request?${q.toString()}`);
  if (!pv.ok) return fail(pv.data.error || 'Yêu cầu không hợp lệ', pv.data.redirect);
  const d = pv.data;
  shell(`<h2 style="margin-top:4px">Cho phép Claude truy cập FarmBase Social?</h2>
    <p class="small">Ứng dụng <b>${esc(d.client.name)}</b> <span class="muted">(tên do ứng dụng tự khai)</span> xin quyền thay Quý khách làm việc với FarmBase Social. Sau khi cho phép, trình duyệt quay về <b>${esc(d.redirect_host)}</b>.</p>
    ${d.loopback ? '<div class="alert warn small"><b>Kết nối Claude Code trên máy tính (localhost).</b> Mọi chương trình trên máy đó đều có thể nhận quyền này. Chỉ cho phép trên máy của Quý khách.</div>' : ''}
    <div class="alert warn small">Chỉ bấm <b>Cho phép</b> nếu chính Quý khách vừa bấm Kết nối trong Claude. Nếu ai đó gửi link này cho Quý khách, hãy bấm Từ chối.</div>
    <form id="cf" novalidate>
      <div class="small"><b>Quyền</b></div>
      <label class="check"><input type="radio" name="scope" value="read" checked> <span>Chỉ đọc: Fanpage, bài, chủ đề, kho kiến thức, Kho ảnh/clip</span></label>
      <label class="check"><input type="radio" name="scope" value="write"> <span>Đọc, tải ảnh/clip vào Kho, tạo bài <b>chờ duyệt</b>, thêm tài liệu</span></label>
      <div class="small" style="margin-top:10px"><b>Fanpage</b> <span class="muted">(không chọn Trang nào = mọi Trang)</span></div>
      <div class="akpages">${d.pages.map((p) => `<label class="check"><input type="checkbox" value="${esc(p.id)}" data-cpage> ${esc(p.name)}</label>`).join('') || '<div class="muted small">Chưa có Fanpage.</div>'}</div>
      <label class="check"><input type="checkbox" id="cinbox"> <span>Đọc hộp thư và <b>trả lời khách thật</b> (Messenger, bình luận)</span></label>
      <p class="muted small">Claude không đăng bài, không duyệt bài, không xóa dữ liệu. Quý khách ngắt kết nối bất cứ lúc nào ở trang Kết nối API, MCP.</p>
      <label for="cpw">Nhập lại mật khẩu FarmBase Social để xác nhận</label><input id="cpw" type="password" autocomplete="current-password" required>
      <div id="cmsg"></div>
      <div class="actions"><button type="button" class="btn ghost" id="cno">Từ chối</button><button class="btn" id="cok">Cho phép</button></div>
    </form>`);
  const f = document.getElementById('cf');
  const msg = (t, cls = 'err') => { document.getElementById('cmsg').innerHTML = t ? `<div class="alert ${cls}">${esc(t)}</div>` : ''; };
  f.cpw.focus();
  document.getElementById('cno').onclick = async () => {
    const r = await oauthCall('/api/oauth/deny', { params });
    if (r.data.redirect) location.href = r.data.redirect; else msg(r.data.error || 'Không gửi được, vui lòng thử lại');
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (!f.cpw.value) return msg('Vui lòng nhập mật khẩu');
    const btn = document.getElementById('cok');
    btn.disabled = true;
    const r = await oauthCall('/api/oauth/approve', { params, password: f.cpw.value, scope: f.querySelector('[name=scope]:checked').value, page_ids: [...f.querySelectorAll('[data-cpage]:checked')].map((x) => x.value), inbox: f.querySelector('#cinbox').checked });
    if (r.ok && r.data.redirect) { msg('Đã cho phép. Đang quay lại Claude…', 'ok'); location.href = r.data.redirect; return; }
    if (r.data.redirect) return fail(r.data.error || 'Yêu cầu không hợp lệ', r.data.redirect);
    btn.disabled = false; f.cpw.value = ''; msg(r.data.error || 'Có lỗi xảy ra, vui lòng thử lại');
  };
}

async function render() {
  const seq = ++navSeq;
  const { path, q } = parseHash();
  if (!me) {
    try { me = (await api('/api/auth/me', { quiet: true })).user || null; } catch (e) { if (e.stale) return; me = null; }
  }
  if (path === 'ket-noi-claude') { try { sessionStorage.setItem('fbs_after_login', location.hash); } catch {} }
  if (!me) { if (path !== 'dang-nhap') { location.hash = '#/dang-nhap'; return; } return viewLogin(); }
  if (me.must_change_password) { if (path !== 'doi-mat-khau') { location.hash = '#/doi-mat-khau'; return; } return viewForceChange(); }
  // Sau khi đăng nhập: quay lại màn hình cấp quyền Claude đang dở (chỉ nhận đúng trang này).
  let back = null;
  try { back = sessionStorage.getItem('fbs_after_login'); } catch {}
  if (back) {
    try { sessionStorage.removeItem('fbs_after_login'); } catch {}
    if (path !== 'ket-noi-claude' && /^#\/ket-noi-claude\?/.test(back)) { location.hash = back; return; }
  }
  try {
    switch (path) {
      case 'ket-noi-claude': return await viewClaudeConsent(q);
      case 'hop-thu': return await viewInbox(q);
      case 'fanpage': return await viewPages(q);
      case 'bai-dang': return await viewPosts(q);
      case 'bao-cao': return await viewReport();
      case 'bao-cao-video': return me.role === 'agent' ? go('tong-quan') : q.get('id') ? await viewVideoDetail(q.get('id')) : await viewVideoReport();
      case 'youtube': return me.role !== 'agent' ? await viewYoutube(q) : go('tong-quan');
      case 'video-tham-khao': return me.role !== 'agent' ? await viewVideos() : go('tong-quan');
      case 'doi-thu': return me.role !== 'agent' ? await viewCompetitors() : go('tong-quan');
      case 'kenh-ve-tinh': return me.role === 'agent' ? go('tong-quan') : q.get('id') ? await viewSatChannel(q.get('id')) : await viewSatellite();
      case 'nhom-khach': return me.role !== 'agent' ? await viewAudiences() : go('tong-quan');
      case 'lich-ve-tinh': return me.role !== 'agent' ? await viewSatCalendar() : go('tong-quan');
      case 'nguon-noi-dung': return await viewSources();
      case 'chu-de': return me.role !== 'agent' ? await viewTopics(q) : go('tong-quan');
      case 'tro-ly': return me.role !== 'agent' ? await viewAssistant() : go('tong-quan');
      case 'kho-media': return me.role !== 'agent' ? await viewMedia(q) : go('tong-quan');
      case 'yeu-cau-thiet-ke': return await viewDesignRequests();
      case 'anh-thanh-prompt': return me.role !== 'agent' ? await viewMediaPrompt(q) : go('tong-quan');
      case 'quang-cao': return me.role === 'owner' || me.role === 'manager' ? await viewAds(q) : go('tong-quan');
      case 'lich-dang': return await viewCalendar(q);
      case 'quy-dinh': return await viewRules();
      case 'nhan-vien': return me.role === 'owner' ? await viewUsers() : go('tong-quan');
      case 'nhat-ky': return me.role === 'owner' ? await viewAudit() : go('tong-quan');
      case 'ket-noi-api': return me.role === 'owner' ? await viewApi() : go('tong-quan');
      case 'thiet-lap-ai': return me.role === 'owner' ? await viewAiSettings() : go('tong-quan');
      case 'tai-khoan': return viewAccount();
      case 'dang-nhap': case 'doi-mat-khau': return go('tong-quan');
      default: return await viewHome();
    }
  } catch (e) {
    if (e.stale || seq !== navSeq) return;
    const v = document.getElementById('view');
    if (v) v.innerHTML = `<div class="alert err">${esc(e.message)}</div>`;
  }
}

window.addEventListener('hashchange', render);
render();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
