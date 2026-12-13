// Webhook đi cho bên thứ ba: khi Fanpage có tin nhắn, bình luận mới (hoặc Trang gửi tin), FarmBase Social gửi ngay
// một yêu cầu POST JSON có chữ ký tới địa chỉ của bên thứ ba. Bên đó tự xử lý rồi trả lời khách qua API mở
// (POST /api/v1/conversations/{id}/reply, mã API bật quyền tin nhắn).
//  - Chỉ Chủ hệ thống tạo, sửa, xóa webhook (trang "Kết nối API, MCP").
//  - Chữ ký: X-FarmBase-Signature: t=<giây Unix>,v1=<HMAC-SHA256 hex của "<t>.<thân yêu cầu>" bằng khóa ký whsec_...>.
//  - Gửi chạy nền (không làm chậm Facebook), lỗi thì gửi lại theo nấc 1 phút, 5 phút, 30 phút, 2 giờ, 6 giờ; nhật ký giữ 30 ngày.
import { HttpError, json, readJson, now, later } from '../lib/http.js';
import { requireRole } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { encryptSecret, decryptSecret, randomToken } from '../lib/crypto.js';

export const EVENTS = {
  'message.received': 'Khách nhắn tin Messenger cho Trang',
  'comment.received': 'Khách bình luận bài của Trang',
  'message.sent': 'Trang gửi tin, trả lời bình luận (nhân viên, trả lời tự động, API hoặc trên Facebook)',
};
const MAX_HOOKS = 10;
const TIMEOUT_MS = 10000;
const BACKOFF = [60, 300, 1800, 7200, 21600]; // sau lần thử thứ 1..5; quá 6 lần thì dừng
const KEEP_DAYS = 30;
const DAY = 86400;
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };

export async function sign(secret, t, body) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(`${t}.${body}`)));
}

// Địa chỉ nhận: https công khai, không chứa tài khoản, không trỏ vào máy nội bộ.
export function checkUrl(raw, env) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { throw new HttpError(400, 'Địa chỉ webhook không hợp lệ', 'bad_url'); }
  const h = u.hostname.toLowerCase();
  const local = env?.WEBHOOK_ALLOW_LOCAL === '1' && h === 'localhost'; // chỉ dùng khi chạy thử trên máy
  if (!local) {
    if (u.protocol !== 'https:') throw new HttpError(400, 'Địa chỉ webhook phải bắt đầu bằng https://', 'bad_url');
    if (u.username || u.password) throw new HttpError(400, 'Không ghi tài khoản, mật khẩu trong địa chỉ webhook', 'bad_url');
    if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || /^\[|^\d+\.\d+\.\d+\.\d+$/.test(h) || !h.includes('.')) {
      throw new HttpError(400, 'Địa chỉ webhook phải là tên miền công khai (không dùng localhost, địa chỉ IP)', 'bad_url');
    }
  }
  const s = u.toString();
  if (s.length > 500) throw new HttpError(400, 'Địa chỉ webhook quá dài', 'bad_url');
  return s;
}

const shape = (w) => ({
  id: w.id, name: w.name, url: w.url, secret_prefix: w.secret_prefix, events: parse(w.events, []), page_ids: w.page_ids ? parse(w.page_ids, null) : null,
  active: !!w.active, created_at: w.created_at, updated_at: w.updated_at, last_ok_at: w.last_ok_at, last_error: w.last_error, last_error_at: w.last_error_at, fail_streak: w.fail_streak,
});

async function readBody(env, b, old) {
  const out = {};
  if (b.name !== undefined || !old) {
    out.name = String(b.name || '').trim().slice(0, 80);
    if (!out.name) throw new HttpError(400, 'Vui lòng đặt tên webhook (ví dụ: tên phần mềm hoặc đối tác nhận tin)', 'no_name');
  }
  if (b.url !== undefined || !old) out.url = checkUrl(b.url, env);
  if (b.events !== undefined || !old) {
    const ev = [...new Set((Array.isArray(b.events) ? b.events : ['message.received']).map(String))].filter((e) => EVENTS[e]);
    if (!ev.length) throw new HttpError(400, 'Vui lòng chọn ít nhất một sự kiện', 'no_event');
    out.events = JSON.stringify(ev);
  }
  if (b.page_ids !== undefined || !old) {
    const all = (await env.DB.prepare("SELECT id FROM social_pages WHERE status != 'disconnected'").all()).results.map((r) => r.id);
    const pages = [...new Set((Array.isArray(b.page_ids) ? b.page_ids : []).map(String))];
    if (pages.some((p) => !all.includes(p))) throw new HttpError(400, 'Có Fanpage không hợp lệ', 'bad_page');
    out.page_ids = pages.length ? JSON.stringify(pages) : null;
  }
  if (b.active !== undefined) out.active = b.active ? 1 : 0;
  return out;
}

async function loadHook(env, id) {
  const w = await env.DB.prepare('SELECT * FROM social_webhooks WHERE id = ?').bind(Math.floor(Number(id)) || 0).first();
  if (!w) throw new HttpError(404, 'Không tìm thấy webhook', 'not_found');
  return w;
}

// GET /api/webhooks (Chủ hệ thống)
export async function listWebhooks(request, env, user) {
  requireRole(user, 'owner');
  const { results } = await env.DB.prepare('SELECT * FROM social_webhooks ORDER BY id DESC').all();
  const since = now() - DAY;
  const stats = (await env.DB.prepare(`SELECT webhook_id, status, COUNT(*) AS n FROM social_webhook_deliveries WHERE created_at >= ? GROUP BY webhook_id, status`).bind(since).all()).results;
  const items = results.map((w) => ({ ...shape(w), day: Object.fromEntries(stats.filter((s) => s.webhook_id === w.id).map((s) => [s.status, s.n])) }));
  const { results: pages } = await env.DB.prepare("SELECT id, name FROM social_pages WHERE status != 'disconnected' ORDER BY name").all();
  return json({ items, pages, events: EVENTS });
}
// POST /api/webhooks { name, url, events[], page_ids[] }: khóa ký chỉ hiện một lần
export async function createWebhook(request, env, user) {
  requireRole(user, 'owner');
  const v = await readBody(env, await readJson(request), null);
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM social_webhooks').first();
  if (n.n >= MAX_HOOKS) throw new HttpError(400, `Tối đa ${MAX_HOOKS} webhook, vui lòng xóa bớt webhook cũ`, 'too_many');
  const secret = `whsec_${randomToken(24)}`;
  const t = now();
  const row = await env.DB.prepare('INSERT INTO social_webhooks (name, url, secret_enc, secret_prefix, events, page_ids, active, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,1,?,?,?) RETURNING *')
    .bind(v.name, v.url, await encryptSecret(secret, env.TOKEN_KEY), secret.slice(0, 10), v.events, v.page_ids, user.id, t, t).first();
  await audit(env, request, user.id, 'webhook_created', v.name, { id: row.id, url: v.url, events: parse(v.events, []), pages: parse(v.page_ids, null) || 'all' });
  return json({ webhook: shape(row), secret }, 201);
}

// PATCH /api/webhooks/:id { name?, url?, events?, page_ids?, active? }
export async function updateWebhook(request, env, user, id) {
  requireRole(user, 'owner');
  const w = await loadHook(env, id);
  const v = await readBody(env, await readJson(request), w);
  const keys = Object.keys(v);
  if (!keys.length) return json({ webhook: shape(w) });
  if (v.active === 1) v.fail_streak = 0;
  const cols = Object.keys(v);
  const row = await env.DB.prepare(`UPDATE social_webhooks SET ${cols.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ? RETURNING *`)
    .bind(...cols.map((k) => v[k]), now(), w.id).first();
  await audit(env, request, user.id, 'webhook_updated', row.name, { id: w.id, fields: keys });
  return json({ webhook: shape(row) });
}

// POST /api/webhooks/:id/rotate: tạo khóa ký mới (khóa cũ hết hiệu lực ngay), chỉ hiện một lần
export async function rotateWebhook(request, env, user, id) {
  requireRole(user, 'owner');
  const w = await loadHook(env, id);
  const secret = `whsec_${randomToken(24)}`;
  await env.DB.prepare('UPDATE social_webhooks SET secret_enc = ?, secret_prefix = ?, updated_at = ? WHERE id = ?').bind(await encryptSecret(secret, env.TOKEN_KEY), secret.slice(0, 10), now(), w.id).run();
  await audit(env, request, user.id, 'webhook_rotated', w.name, { id: w.id });
  return json({ secret });
}

// DELETE /api/webhooks/:id (xóa cả nhật ký gửi của webhook)
export async function deleteWebhook(request, env, user, id) {
  requireRole(user, 'owner');
  const w = await loadHook(env, id);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM social_webhook_deliveries WHERE webhook_id = ?').bind(w.id),
    env.DB.prepare('DELETE FROM social_webhooks WHERE id = ?').bind(w.id),
  ]);
  await audit(env, request, user.id, 'webhook_deleted', w.name, { id: w.id, url: w.url });
  return json({ ok: true });
}

// GET /api/webhooks/:id/deliveries?status=
export async function listDeliveries(request, env, user, id) {
  requireRole(user, 'owner');
  const w = await loadHook(env, id);
  const st = new URL(request.url).searchParams.get('status');
  const ok = ['pending', 'ok', 'failed', 'gave_up'].includes(st);
  const { results } = await env.DB.prepare(
    `SELECT id, event, event_id, page_id, status, attempts, response_code, response_body, error, duration_ms, next_retry_at, created_at, updated_at, payload
     FROM social_webhook_deliveries WHERE webhook_id = ? ${ok ? 'AND status = ?' : ''} ORDER BY id DESC LIMIT 50`
  ).bind(w.id, ...(ok ? [st] : [])).all();
  return json({ webhook: shape(w), deliveries: results.map((d) => ({ ...d, payload: parse(d.payload, null) })) });
}

// POST /api/webhooks/:id/test: gửi ngay sự kiện "ping" và trả kết quả
export async function testWebhook(request, env, user, id) {
  requireRole(user, 'owner');
  const w = await loadHook(env, id);
  const origin = new URL(request.url).origin;
  const evt = { id: `evt_${randomToken(12)}`, type: 'ping', created_at: now(), data: { message: 'Thử webhook từ FarmBase Social', webhook: { id: w.id, name: w.name }, api_base: `${origin}/api/v1` } };
  const d = await insertDelivery(env, w, evt, null);
  const r = await attempt(env, d.id, { final: true });
  await audit(env, request, user.id, 'webhook_tested', w.name, { id: w.id, ok: r.status === 'ok', code: r.response_code });
  return json({ delivery: r });
}

// POST /api/webhooks/deliveries/:id/retry: gửi lại một lần ngay
export async function retryDelivery(request, env, user, id) {
  requireRole(user, 'owner');
  const d = await env.DB.prepare('SELECT d.id, w.name FROM social_webhook_deliveries d JOIN social_webhooks w ON w.id = d.webhook_id WHERE d.id = ?').bind(Math.floor(Number(id)) || 0).first();
  if (!d) throw new HttpError(404, 'Không tìm thấy lần gửi', 'not_found');
  const r = await attempt(env, d.id, { manual: true });
  await audit(env, request, user.id, 'webhook_retried', d.name, { delivery: d.id, ok: r.status === 'ok' });
  return json({ delivery: r });
}

// ---------- Gửi ----------
async function insertDelivery(env, w, evt, pageId) {
  const t = now();
  return env.DB.prepare('INSERT INTO social_webhook_deliveries (webhook_id, event, event_id, page_id, payload, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?) RETURNING id')
    .bind(w.id, evt.type, evt.id, pageId || null, JSON.stringify(evt), 'pending', t, t).first();
}

// Gửi một lần; cập nhật trạng thái, hẹn gửi lại khi lỗi. final: không hẹn gửi lại (gửi thử).
async function attempt(env, deliveryId, { final = false, manual = false } = {}) {
  const d = await env.DB.prepare('SELECT d.*, w.url, w.secret_enc, w.active FROM social_webhook_deliveries d JOIN social_webhooks w ON w.id = d.webhook_id WHERE d.id = ?').bind(deliveryId).first();
  if (!d) return null;
  const t = now();
  const started = Date.now();
  let code = null, body = null, error = null;
  try {
    const secret = await decryptSecret(d.secret_enc, env.TOKEN_KEY);
    const sig = await sign(secret, t, d.payload);
    const res = await fetch(d.url, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), body: d.payload,
      headers: { 'content-type': 'application/json', 'user-agent': 'FarmBase-Social-Webhook/1.0', 'x-farmbase-event': d.event, 'x-farmbase-delivery': String(d.id), 'x-farmbase-event-id': d.event_id, 'x-farmbase-signature': `t=${t},v1=${sig}` },
    });
    code = res.status;
    body = (await res.text().catch(() => '')).slice(0, 300);
    if (code < 200 || code >= 300) error = `Máy chủ nhận trả mã ${code}`;
  } catch (e) {
    error = e?.name === 'TimeoutError' ? `Quá ${TIMEOUT_MS / 1000} giây không phản hồi` : `Không kết nối được: ${String(e?.message || e).slice(0, 200)}`;
  }
  const attempts = d.attempts + 1;
  const ok = !error;
  // Gửi lại bằng tay một lần đã dừng mà vẫn lỗi: giữ trạng thái dừng, không hẹn lại.
  const status = ok ? 'ok' : final || attempts > BACKOFF.length || (manual && d.status === 'gave_up') ? 'gave_up' : 'failed';
  const next = status === 'failed' ? t + BACKOFF[Math.min(attempts, BACKOFF.length) - 1] : null;
  await env.DB.prepare('UPDATE social_webhook_deliveries SET status = ?, attempts = ?, response_code = ?, response_body = ?, error = ?, duration_ms = ?, next_retry_at = ?, updated_at = ? WHERE id = ?')
    .bind(status, attempts, code, body, error, Date.now() - started, next, now(), d.id).run();
  if (ok) await env.DB.prepare('UPDATE social_webhooks SET last_ok_at = ?, fail_streak = 0 WHERE id = ?').bind(now(), d.webhook_id).run();
  else await env.DB.prepare('UPDATE social_webhooks SET last_error = ?, last_error_at = ?, fail_streak = fail_streak + 1 WHERE id = ?').bind(error, now(), d.webhook_id).run();
  return { id: d.id, event: d.event, status, attempts, response_code: code, response_body: body, error, next_retry_at: next };
}

// Gửi lại các lần gửi lỗi đã tới hạn (gọi sau mỗi lượt sự kiện mới và theo lịch Cron), mỗi lượt tối đa 20.
export async function retryDue(env) {
  const { results } = await env.DB.prepare(
    "SELECT d.id FROM social_webhook_deliveries d JOIN social_webhooks w ON w.id = d.webhook_id WHERE d.status = 'failed' AND d.next_retry_at <= ? AND w.active = 1 ORDER BY d.next_retry_at LIMIT 20"
  ).bind(now()).all();
  for (const r of results) await attempt(env, r.id);
  // Dọn nhật ký gửi quá 30 ngày.
  await env.DB.prepare('DELETE FROM social_webhook_deliveries WHERE created_at < ?').bind(now() - KEEP_DAYS * DAY).run();
  return results.length;
}

// Ghi các sự kiện cho mọi webhook phù hợp rồi gửi chạy nền (Facebook nhận trả lời ngay, không chờ bên thứ ba).
// events: [{ type, page_id, data }]
export async function emit(env, request, events) {
  if (!events?.length) return;
  const { results: hooks } = await env.DB.prepare('SELECT * FROM social_webhooks WHERE active = 1').all();
  if (!hooks.length) return;
  const ids = [];
  for (const e of events) {
    const evt = { id: `evt_${randomToken(12)}`, type: e.type, created_at: now(), page_id: e.page_id, data: e.data };
    for (const w of hooks) {
      if (!parse(w.events, []).includes(e.type)) continue;
      const pages = w.page_ids ? parse(w.page_ids, []) : null;
      if (pages && !pages.includes(e.page_id)) continue;
      ids.push((await insertDelivery(env, w, evt, e.page_id)).id);
    }
  }
  if (!ids.length) return;
  await later(request, (async () => {
    // Gửi lần lượt để giữ đúng thứ tự tin nhắn.
    const first = [];
    for (const id of ids) first.push(await attempt(env, id));
    // Lỗi tạm thời: thử lại một lần sau 3 giây trước khi hẹn lịch gửi lại.
    const again = first.filter((r) => r && r.status === 'failed');
    if (again.length) {
      await new Promise((ok) => setTimeout(ok, 3000));
      for (const r of again) {
        await env.DB.prepare('UPDATE social_webhook_deliveries SET next_retry_at = ? WHERE id = ?').bind(now(), r.id).run();
      }
    }
    await retryDue(env);
  })());
}
