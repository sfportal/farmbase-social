// Nhóm khách xem clip (#/nhom-khach): số liệu Reels theo nhóm khách và theo tỉnh, danh sách mã clip để tạo tệp người xem
// trong Trình quản lý quảng cáo, và mã địa điểm Facebook của từng tỉnh. Chỉ đọc Facebook, không ghi gì lên đó.
import { decryptSecret } from '../lib/crypto.js';
import { HttpError, json, readJson, now, chunks } from '../lib/http.js';
import { requireRole, allowedPageIds } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { AUDIENCES, PROVINCES, clipFields, communityWarnings, jsonOr } from '../lib/audience.js';
import { getPageStyles } from './writing.js';
import { graph } from './facebook.js';

const DAYS = [30, 90, 365];      // Meta giữ tệp người xem video tối đa 365 ngày
const FRESH = 6 * 3600;          // số liệu cũ hơn 6 giờ thì đọc lại
const BATCH = 20;                // mỗi lượt tối đa 20 clip x 2 lệnh gọi, dưới giới hạn 50 lệnh gọi ngoài của gói miễn phí
const MAX_CLIPS = 500;
const staffOnly = (user) => { if (user.role === 'agent') throw new HttpError(403, 'Tài khoản Chăm sóc khách hàng không dùng mục này', 'forbidden'); };
const marks = (a) => a.map(() => '?').join(',');

// ---------- Mã địa điểm Facebook của từng tỉnh ----------
const PLACES_KEY = 'place_ids';
export async function getPlaces(env) {
  const r = await env.DB.prepare('SELECT value FROM social_settings WHERE key = ?').bind(PLACES_KEY).first();
  return jsonOr(r?.value, {});
}
// Lấy mã địa điểm từ mã số hoặc liên kết trang địa điểm trên Facebook.
export function placeId(v) {
  const s = String(v || '').trim();
  if (/^\d{5,25}$/.test(s)) return s;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (!/(^|\.)facebook\.com$/.test(u.hostname)) return null;
  const q = u.searchParams.get('id');
  if (/^\d{5,25}$/.test(q || '')) return q;
  const m = u.pathname.match(/(?:^|[/-])(\d{5,25})\/?$/);
  return m ? m[1] : null;
}

// GET /api/clip-options: danh mục cho khung Soạn bài
export async function clipOptions(request, env) {
  return json({ audiences: AUDIENCES, provinces: PROVINCES, places: await getPlaces(env) });
}

// PUT /api/places { province, value }: value trống thì bỏ mã
export async function savePlace(request, env, user) {
  requireRole(user, 'owner', 'manager');
  const body = await readJson(request);
  if (!PROVINCES.includes(body.province)) throw new HttpError(400, 'Tỉnh, thành không hợp lệ', 'bad_province');
  const places = await getPlaces(env);
  if (String(body.value || '').trim()) {
    const id = placeId(body.value);
    if (!id) throw new HttpError(400, 'Không đọc được mã địa điểm. Dán liên kết trang địa điểm trên Facebook có dãy số ở cuối, hoặc dán riêng dãy số đó', 'bad_place');
    places[body.province] = id;
  } else delete places[body.province];
  await env.DB.prepare('INSERT INTO social_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at')
    .bind(PLACES_KEY, JSON.stringify(places), user.id, now()).run();
  await audit(env, request, user.id, 'place_updated', body.province);
  return json({ places });
}

// POST /api/content/check { texts: { pageId: nội dung } }: cảnh báo cho Trang cộng đồng khi đang soạn
export async function checkTexts(request, env, user) {
  staffOnly(user);
  const body = await readJson(request);
  const allowed = await allowedPageIds(env, user);
  const texts = body.texts && typeof body.texts === 'object' ? body.texts : {};
  const ids = Object.keys(texts).filter((p) => allowed.includes(p)).slice(0, 20);
  const styles = await getPageStyles(env, ids);
  return json({ warnings: Object.fromEntries(ids.filter((p) => styles[p]?.community).map((p) => [p, communityWarnings(String(texts[p]).slice(0, 5000))])) });
}

// PATCH /api/content/:id/clip { audience?, provinces? }: gắn nhãn nội bộ, dùng được cả với clip đã đăng
export async function tagClip(request, env, user, id) {
  staffOnly(user);
  const row = await env.DB.prepare('SELECT id, page_id, created_by, audience, provinces, ai_label FROM social_content WHERE id = ?').bind(Number(id)).first();
  if (!row || !(await allowedPageIds(env, user)).includes(row.page_id)) throw new HttpError(404, 'Không tìm thấy bài', 'not_found');
  if (!['owner', 'manager'].includes(user.role) && row.created_by !== user.id) throw new HttpError(403, 'Quý khách chỉ sửa được bài của mình', 'forbidden');
  const body = await readJson(request);
  const x = clipFields({ audience: body.audience, provinces: body.provinces }, row);
  await env.DB.prepare('UPDATE social_content SET audience = ?, provinces = ? WHERE id = ?').bind(x.audience, x.provinces, row.id).run();
  await audit(env, request, user.id, 'clip_tagged', x.audience ? AUDIENCES[x.audience] : '(bỏ nhóm)', { id: row.id });
  return json({ audience: x.audience, provinces: jsonOr(x.provinces, []) });
}

// ---------- Báo cáo theo nhóm khách ----------
async function scope(request, env, user) {
  staffOnly(user);
  const q = new URL(request.url).searchParams;
  const days = Number(q.get('days') || 90);
  if (!DAYS.includes(days)) throw new HttpError(400, 'Khoảng thời gian không hợp lệ', 'bad_days');
  const allowed = await allowedPageIds(env, user);
  const pages = [];
  const styles = {};
  for (const part of chunks(allowed)) {
    Object.assign(styles, await getPageStyles(env, part));
    pages.push(...(await env.DB.prepare(`SELECT id, name FROM social_pages WHERE id IN (${marks(part)}) ORDER BY name`).bind(...part).all()).results);
  }
  const list = pages.map((p) => ({ ...p, community: !!styles[p.id]?.community }));
  const pick = q.get('page_id') || '';
  if (pick && !allowed.includes(pick)) throw new HttpError(404, 'Không tìm thấy Fanpage', 'not_found');
  // Không chọn Trang: gộp mọi Trang cộng đồng (tối đa 80 vì D1 giới hạn số tham số).
  const ids = pick ? [pick] : list.filter((p) => p.community).map((p) => p.id).slice(0, 80);
  return { days, pages: list, ids };
}

async function publishedClips(env, ids, days, t) {
  if (!ids.length) return [];
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.page_id, p.name AS page_name, c.message, c.fb_post_id, c.audience, c.provinces, c.created_by, COALESCE(c.published_at, c.scheduled_at) AS at,
       s.views, s.avg_ms, s.shares, s.follows, s.error, s.fetched_at
     FROM social_content c JOIN social_pages p ON p.id = c.page_id LEFT JOIN social_clip_stats s ON s.content_id = c.id
     WHERE c.page_id IN (${marks(ids)}) AND c.as_reel = 1 AND c.fb_post_id IS NOT NULL
       AND (c.status = 'published' OR (c.status = 'scheduled' AND c.scheduled_at <= ?)) AND COALESCE(c.published_at, c.scheduled_at) >= ?
     ORDER BY at DESC LIMIT ${MAX_CLIPS}`
  ).bind(...ids, t, t - days * 86400).all();
  return results;
}

// Cộng số liệu các clip; thời gian xem trung bình tính theo trọng số lượt xem. Chỉ số chưa clip nào có thì để null.
export function sumClips(clips) {
  const sum = (k) => { const v = clips.map((c) => c[k]).filter((x) => typeof x === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
  const timed = clips.filter((c) => typeof c.avg_ms === 'number' && c.views > 0);
  const w = timed.reduce((a, c) => a + c.views, 0);
  return { clips: clips.length, views: sum('views'), shares: sum('shares'), follows: sum('follows'), avg_ms: w ? Math.round(timed.reduce((a, c) => a + c.avg_ms * c.views, 0) / w) : null };
}

const isStale = (c, t) => !c.fetched_at || c.fetched_at < t - FRESH;

// GET /api/audiences?page_id=&days=90
export async function audienceReport(request, env, user) {
  const s = await scope(request, env, user);
  const t = now();
  const mgr = ['owner', 'manager'].includes(user.role);
  const clips = (await publishedClips(env, s.ids, s.days, t)).map((c) => ({ ...c, message: String(c.message || '').slice(0, 160), provinces: jsonOr(c.provinces, []), can_tag: mgr || c.created_by === user.id, created_by: undefined }));
  const groups = [...Object.keys(AUDIENCES), null].map((k) => ({ key: k, label: k ? AUDIENCES[k] : 'Chưa chọn nhóm', ...sumClips(clips.filter((c) => (c.audience || null) === k)) }));
  const provinces = PROVINCES.map((p) => ({ name: p, ...sumClips(clips.filter((c) => c.provinces.includes(p))) })).filter((p) => p.clips).sort((a, b) => (b.views || 0) - (a.views || 0));
  return json({ days: s.days, pages: s.pages, audiences: AUDIENCES, groups, provinces, clips, stale: clips.filter((c) => isStale(c, t)).length, truncated: clips.length >= MAX_CLIPS });
}

const REEL_METRICS = ['blue_reels_play_count', 'post_video_avg_time_watched', 'post_video_social_actions', 'post_video_followers'];
export function readReelMetrics(d) {
  const by = Object.fromEntries((d?.data || []).map((m) => [m.name, m.values?.[0]?.value]));
  const num = (v) => (typeof v === 'number' ? Math.round(v) : null);
  // Lượt chia sẻ chỉ lấy khi Facebook tách riêng từng loại; nếu trả một số gộp (bình luận + chia sẻ) thì để trống.
  const act = by.post_video_social_actions;
  const shareKey = act && typeof act === 'object' ? Object.keys(act).find((k) => /^shares?$/i.test(k)) : null;
  return {
    views: num(by.blue_reels_play_count), avg_ms: num(by.post_video_avg_time_watched), follows: num(by.post_video_followers),
    shares: shareKey ? num(act[shareKey]) : act && typeof act === 'object' ? 0 : null,
  };
}

// POST /api/audiences/refresh?page_id=&days= : đọc lại số liệu tối đa 20 clip cũ nhất
export async function refreshStats(request, env, user) {
  const s = await scope(request, env, user);
  const t = now();
  const stale = (await publishedClips(env, s.ids, s.days, t)).filter((c) => isStale(c, t)).sort((a, b) => (a.fetched_at || 0) - (b.fetched_at || 0));
  const todo = stale.slice(0, BATCH);
  if (!todo.length) return json({ done: 0, left: 0 });
  const pageIds = [...new Set(todo.map((c) => c.page_id))];
  const { results } = await env.DB.prepare(`SELECT id, access_token_enc, status FROM social_pages WHERE id IN (${marks(pageIds)})`).bind(...pageIds).all();
  const tokens = {};
  for (const p of results) if (p.access_token_enc && p.status !== 'disconnected') tokens[p.id] = await decryptSecret(p.access_token_enc, env.TOKEN_KEY);
  const read = async (c) => {
    const token = tokens[c.page_id];
    if (!token) return { error: 'Fanpage chưa kết nối' };
    const get = (metric) => graph(env, `${c.fb_post_id}/video_insights`, { access_token: token, metric });
    try { return readReelMetrics(await get(REEL_METRICS.join(','))); } catch {
      // Một chỉ số bị Facebook bỏ thì cả lượt lỗi: thử lại riêng lượt xem.
      try { return readReelMetrics(await get(REEL_METRICS[0])); } catch (e) { return { error: String(e.message).slice(0, 200) }; }
    }
  };
  const got = await Promise.all(todo.map(read));
  await env.DB.batch(todo.map((c, i) => {
    const g = got[i];
    // Lỗi tạm thời: giữ số liệu cũ, chỉ ghi lỗi và giờ đọc.
    if (g.error) return env.DB.prepare('INSERT INTO social_clip_stats (content_id, error, fetched_at) VALUES (?, ?, ?) ON CONFLICT(content_id) DO UPDATE SET error = excluded.error, fetched_at = excluded.fetched_at').bind(c.id, g.error, t);
    return env.DB.prepare(`INSERT INTO social_clip_stats (content_id, views, avg_ms, shares, follows, error, fetched_at) VALUES (?, ?, ?, ?, ?, NULL, ?)
      ON CONFLICT(content_id) DO UPDATE SET views = excluded.views, avg_ms = excluded.avg_ms, shares = excluded.shares, follows = excluded.follows, error = NULL, fetched_at = excluded.fetched_at`)
      .bind(c.id, g.views, g.avg_ms, g.shares, g.follows, t);
  }));
  return json({ done: todo.length, left: stale.length - todo.length });
}
