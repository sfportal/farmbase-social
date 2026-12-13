// Tiện ích trả JSON, đọc cookie, lỗi có mã.

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code || 'error';
  }
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export function getCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

export async function readJson(request) {
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object') throw new Error();
    return body;
  } catch {
    throw new HttpError(400, 'Dữ liệu gửi lên không hợp lệ', 'bad_json');
  }
}

export function clientIp(request) {
  return request.headers.get('cf-connecting-ip') || '';
}

export const now = () => Math.floor(Date.now() / 1000);

// D1 chỉ nhận tối đa 100 tham số (?) mỗi câu lệnh: danh sách id dài phải chia thành từng phần.
export function chunks(list, size = 90) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export function isEmail(s) {
  return typeof s === 'string' && s.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

export function checkPasswordStrength(pw) {
  if (typeof pw !== 'string' || pw.length < 10) return 'Mật khẩu cần ít nhất 10 ký tự';
  if (pw.length > 200) return 'Mật khẩu quá dài';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Mật khẩu cần có cả chữ và số';
  return null;
}

// Ngữ cảnh chạy của từng yêu cầu (ctx.waitUntil): việc chạy nền sau khi đã trả lời, ví dụ gửi webhook cho bên thứ ba.
export const ctxOf = new WeakMap();
export async function later(request, promise) {
  const ctx = request && ctxOf.get(request);
  const p = Promise.resolve(promise).catch((e) => console.error('later', e?.message));
  if (ctx) ctx.waitUntil(p);
  else await p;
}
