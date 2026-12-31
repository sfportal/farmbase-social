// Tự gọi Claude khi có việc AI giao qua connector: gửi yêu cầu "chạy" tới tác vụ định kỳ (routine) Claude Code của
// Chủ hệ thống (POST /v1/claude_code/routines/{trig_...}/fire). Phiên Claude mở ra dùng connector FarmBase Social làm
// các việc đang chờ (list_ai_jobs, get_ai_job, submit_ai_job). Mã gọi (sk-ant-oat01-...) chỉ chạy được đúng routine đó,
// Chủ hệ thống tự dán trên trang Thiết lập AI, lưu mã hóa AES-GCM bằng TOKEN_KEY, không bao giờ trả về giao diện.
// Không gửi dữ liệu khách, bài viết hay đề bài trong lời gọi: chỉ số việc đang chờ.
import { AsyncLocalStorage } from 'node:async_hooks';
import { HttpError, now } from './http.js';
import { encryptSecret, decryptSecret } from './crypto.js';

export const KEY = 'ai_wake';
const LOCK = 'ai_wake_lock';
export const GAP = 180; // tối đa 1 lần gọi mỗi 3 phút (giới hạn của Anthropic: 30 lần mỗi giờ cho mỗi routine)
const API_VERSION = '2026-10-21';
export const ROUTINE_RE = /trig_[A-Za-z0-9]{8,64}/;

// Ngữ cảnh chạy nền của yêu cầu hoặc lượt Cron (ctx.waitUntil), để gọi Claude không làm chậm câu trả lời.
export const bgCtx = new AsyncLocalStorage();

export async function wakeCfg(env) {
  let v = {};
  try {
    const row = await env.DB.prepare('SELECT value FROM social_settings WHERE key = ?').bind(KEY).first();
    v = JSON.parse(row?.value || '{}') || {};
  } catch { v = {}; }
  return { enabled: !!v.enabled, routine_id: v.routine_id || '', token: v.token || '', hint: v.hint || '', last_at: v.last_at || null, last_ok: v.last_ok ?? null,
    last_error: v.last_error || null, last_session: v.last_session || null, count_day: v.count_day || '', count: v.count || 0 };
}
async function saveCfg(env, cfg) {
  await env.DB.prepare('INSERT INTO social_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .bind(KEY, JSON.stringify(cfg), now()).run();
}
export const publicCfg = (c) => ({ enabled: c.enabled, routine_id: c.routine_id, has_token: !!c.token, hint: c.hint, last_at: c.last_at, last_ok: c.last_ok,
  last_error: c.last_error, last_session: c.last_session, today: c.count_day === vnDay() ? c.count : 0 });
const vnDay = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);

// Lưu thiết lập: { enabled, routine (trig_... hoặc cả địa chỉ), token (để trống thì giữ mã cũ), clear_token }.
export async function updateWake(env, b) {
  const c = await wakeCfg(env);
  if (b.routine !== undefined) {
    const m = String(b.routine || '').match(ROUTINE_RE);
    if (b.routine && !m) throw new HttpError(400, 'Mã tác vụ không đúng: dán địa chỉ hoặc mã bắt đầu bằng trig_ trong hộp API trigger của Claude', 'bad_routine');
    c.routine_id = m ? m[0] : '';
  }
  if (b.clear_token) { c.token = ''; c.hint = ''; }
  if (b.token) {
    const t = String(b.token).trim();
    if (!/^sk-ant-oat01-[A-Za-z0-9_-]{20,300}$/.test(t)) throw new HttpError(400, 'Mã gọi không đúng định dạng (bắt đầu bằng sk-ant-oat01-)', 'bad_token');
    if (!env.TOKEN_KEY) throw new HttpError(503, 'Chưa cài TOKEN_KEY', 'no_key');
    c.token = await encryptSecret(t, env.TOKEN_KEY);
    c.hint = t.slice(-4);
  }
  if (typeof b.enabled === 'boolean') c.enabled = b.enabled;
  if (c.enabled && (!c.routine_id || !c.token)) throw new HttpError(400, 'Cần mã tác vụ và mã gọi trước khi bật', 'wake_incomplete');
  await saveCfg(env, c);
  return c;
}

// Gọi Claude nếu đang bật, còn việc chưa ai nhận và đã quá GAP giây từ lần gọi trước. force: nút Gửi thử (vẫn giữ GAP 20 giây).
export async function wakeClaude(env, { reason = 'new', force = false } = {}) {
  const c = await wakeCfg(env);
  if (!c.routine_id || !c.token || (!c.enabled && !force)) return { skipped: 'off' };
  const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM social_ai_jobs WHERE status = 'moi'").first();
  if (!force && !open.n) return { skipped: 'empty' };
  // Khóa chống gọi dồn: chỉ một yêu cầu giành được lượt gọi trong mỗi khoảng GAP.
  const t = now();
  const gap = force ? 20 : GAP;
  const got = await env.DB.prepare(`INSERT INTO social_settings (key, value, updated_at) VALUES (?, '1', ?)
    ON CONFLICT(key) DO UPDATE SET updated_at = excluded.updated_at WHERE social_settings.updated_at <= ?`).bind(LOCK, t, t - gap).run();
  if (!got.meta?.changes) return { skipped: 'recent' };
  let token;
  try { token = await decryptSecret(c.token, env.TOKEN_KEY); } catch { return record(env, { ok: false, error: 'Không giải mã được mã gọi, vui lòng dán lại' }); }
  const base = env.AI_WAKE_BASE || 'https://api.anthropic.com'; // chạy thử trên máy trỏ về máy chủ giả
  const text = force && reason === 'test'
    ? 'Gửi thử từ FarmBase Social. Kiểm tra connector FarmBase Social: gọi list_ai_jobs; có việc thì làm các việc AI FarmBase đang chờ, không có thì dừng.'
    : `FarmBase Social: có ${open.n} việc AI đang chờ. Làm các việc AI FarmBase đang chờ (list_ai_jobs, get_ai_job, submit_ai_job), gọi lại list_ai_jobs đến khi hết việc.`;
  try {
    const res = await fetch(`${base}/v1/claude_code/routines/${c.routine_id}/fire`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'anthropic-version': API_VERSION, 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(10000),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = res.status === 401 || res.status === 403 ? 'Mã gọi sai hoặc đã bị thu hồi, vui lòng tạo mã mới trong Claude'
        : res.status === 404 ? 'Không tìm thấy tác vụ trong Claude (mã tác vụ sai hoặc đã xóa)'
          : res.status === 429 ? 'Claude báo gọi quá nhiều lần, sẽ thử lại sau' : `Claude trả lỗi ${res.status}`;
      return record(env, { ok: false, error: msg });
    }
    return record(env, { ok: true, session: /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+$/.test(d.claude_code_session_url || '') ? d.claude_code_session_url : null });
  } catch (e) {
    return record(env, { ok: false, error: e?.name === 'TimeoutError' ? 'Claude không phản hồi trong 10 giây' : 'Không gọi được Claude' });
  }
}
async function record(env, r) {
  const c = await wakeCfg(env);
  const day = vnDay();
  Object.assign(c, { last_at: now(), last_ok: r.ok, last_error: r.ok ? null : r.error, last_session: r.ok ? r.session : c.last_session,
    count_day: day, count: (c.count_day === day ? c.count : 0) + (r.ok ? 1 : 0) });
  await saveCfg(env, c);
  return r;
}

// Gọi nền (không chờ): trong yêu cầu hoặc lượt Cron dùng ctx.waitUntil; ngoài ngữ cảnh đó thì bỏ qua (Cron sau sẽ gọi).
export function wakeSoon(env, opts) {
  const ctx = bgCtx.getStore();
  if (!ctx?.waitUntil || !env.DB) return;
  ctx.waitUntil(wakeClaude(env, opts).catch((e) => console.error('ai wake', e?.message)));
}
