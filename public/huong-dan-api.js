// Trang công khai "Hướng dẫn API và MCP" cho đối tác: đổi địa chỉ gốc theo máy chủ đang mở, nút sao chép ví dụ, điền email hỗ trợ.
(() => {
  const PROD = 'https://farmbase-social.sfportal.workers.dev';
  const base = location.origin;
  if (base !== PROD && /^https?:$/.test(location.protocol)) {
    document.querySelectorAll('pre code, code[data-base]').forEach((el) => { el.textContent = el.textContent.split(PROD).join(base); });
  }
  document.querySelectorAll('pre').forEach((pre) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'copy';
    b.textContent = 'Sao chép';
    b.onclick = async () => {
      try { await navigator.clipboard.writeText(pre.querySelector('code').textContent); b.textContent = 'Đã chép'; }
      catch { b.textContent = 'Chép tay giúp'; }
      setTimeout(() => { b.textContent = 'Sao chép'; }, 1500);
    };
    pre.appendChild(b);
  });
  // Email hỗ trợ lấy từ máy chủ (repo công khai nên không ghi email trong mã nguồn).
  fetch('/api/huong-dan/lien-he').then((r) => (r.ok ? r.json() : {})).then((d) => {
    if (!d.email) return;
    const a = document.querySelector('[data-email]');
    a.textContent = d.email;
    a.href = `mailto:${d.email}`;
    document.querySelector('[data-email-row]').hidden = false;
  }).catch(() => {});
})();
