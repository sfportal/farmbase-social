// Kênh YouTube: kết nối bằng đăng nhập Google (OAuth 2.0, quyền quản lý YouTube), quản lý kênh và đăng video từ Kho.
// Luồng đăng giống bài Fanpage: soạn (nháp) → gửi duyệt → Chủ hệ thống hoặc Quản lý duyệt thì hệ thống mới tải video lên.
// Hẹn giờ dùng lịch của chính YouTube (video riêng tư kèm publishAt, YouTube tự công khai đúng giờ), không cần chạy nền.
// Phân quyền: kênh gắn với một Fanpage; ai được giao Fanpage đó thì thấy kênh. Kênh chưa gắn Fanpage: chỉ Chủ hệ thống.
import { encryptSecret, decryptSecret, randomToken } from '../lib/crypto.js';
import { HttpError, json, readJson, now, chunks } from '../lib/http.js';
import { requireRole, allowedPageIds } from '../lib/auth.js';
import { audit } from '../lib/audit.js';

const SCOPE = 'https://www.googleapis.com/auth/youtube'; // tải video, sửa, xóa video của kênh, đọc số liệu
const ytBase = (env) => env.YOUTUBE_API_BASE || 'https://www.googleapis.com';
const tokenUrl = (env) => `${env.GOOGLE_OAUTH_BASE || 'https://oauth2.googleapis.com'}/token`;
const revokeUrl = (env) => `${env.GOOGLE_OAUTH_BASE || 'https://oauth2.googleapis.com'}/revoke`;
const authUrl = (env) => env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const redirectUri = (request) => `${new URL(request.url).origin}/api/yt/callback`;
const configured = (env) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.TOKEN_KEY);

export const MIN_SCHEDULE = 15 * 60;   // hẹn giờ cách hiện tại ít nhất 15 phút (đủ thời gian YouTube xử lý video)
export const MAX_SCHEDULE = 180 * 86400;
const MAX_TITLE = 100;                 // giới hạn của YouTube
const MAX_DESC_BYTES = 5000;
const MAX_TAGS_CHARS = 500;
const MAX_THUMB = 2 * 1024 * 1024;     // ảnh bìa YouTube tối đa 2 MB
const STALE_UPLOAD = 30 * 60;          // đang tải quá 30 phút (Worker bị ngắt giữa chừng) thì cho duyệt lại
const EDITABLE = ['draft', 'pending', 'rejected', 'failed'];
const PRIVACY = ['public', 'unlisted', 'private'];
// Danh mục YouTube hay dùng (id theo YouTube, khu vực VN).
export const CATEGORIES = { 22: 'Con người và blog', 27: 'Giáo dục', 28: 'Khoa học và công nghệ', 26: 'Hướng dẫn và phong cách', 25: 'Tin tức và chính trị', 24: 'Giải trí', 19: 'Du lịch và sự kiện', 29: 'Phi lợi nhuận và hoạt động xã hội' };
export const STATUSES = { draft: 'Nháp', pending: 'Chờ duyệt', rejected: 'Bị từ chối', uploading: 'Đang tải lên', scheduled: 'Đã hẹn giờ', published: 'Đã đăng', failed: 'Lỗi' };

const isManager = (u) => u.role === 'owner' || u.role === 'manager';
const noAgent = (u) => { if (u.role === 'agent') throw new HttpError(403, 'Tài khoản Chăm sóc khách hàng không dùng mục YouTube', 'forbidden'); };
const jsonArr = (s) => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
const bytes = (s) => new TextEncoder().encode(s).length;
const snippet = (s) => String(s || '').slice(0, 80);

// ---------- Kiểm tra dữ liệu (xuất ra để kiểm thử đơn vị) ----------
// YouTube không nhận dấu < > trong tiêu đề, mô tả.
export function cleanTitle(v) {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (/[<>]/.test(s)) throw new HttpError(400, 'Tiêu đề không được có dấu < hoặc >', 'bad_title');
  if ([...s].length > MAX_TITLE) throw new HttpError(400, `Tiêu đề tối đa ${MAX_TITLE} ký tự`, 'bad_title');
  return s;
}
export function cleanDescription(v) {
  const s = String(v ?? '').replace(/\r\n/g, '\n').trim();
  if (/[<>]/.test(s)) throw new HttpError(400, 'Mô tả không được có dấu < hoặc >', 'bad_desc');
  if (bytes(s) > MAX_DESC_BYTES) throw new HttpError(400, 'Mô tả quá dài (YouTube nhận tối đa 5.000 byte, khoảng 2.500 chữ có dấu)', 'bad_desc');
  return s;
}
// Thẻ: nhận mảng hoặc chuỗi cách nhau bằng dấu phẩy; bỏ dấu #, trùng lặp. YouTube tính thẻ có dấu cách thêm 2 ký tự (dấu ngoặc kép).
export function cleanTags(v) {
  const raw = Array.isArray(v) ? v : String(v ?? '').split(',');
  const seen = new Set();
  const out = [];
  for (const x of raw) {
    const t = String(x ?? '').replace(/^#+/, '').replace(/[<>,]/g, '').replace(/\s+/g, ' ').trim();
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  const total = out.reduce((n, t) => n + [...t].length + (t.includes(' ') ? 2 : 0), 0) + Math.max(0, out.length - 1);
  if (total > MAX_TAGS_CHARS) throw new HttpError(400, `Thẻ tổng cộng tối đa ${MAX_TAGS_CHARS} ký tự`, 'bad_tags');
  return out;
}
export function cleanSchedule(v, t) {
  if (v === undefined || v === null || v === '') return null;
  const s = Math.floor(Number(v));
  if (!Number.isFinite(s)) throw new HttpError(400, 'Giờ đăng không hợp lệ', 'bad_time');
  if (s < t + MIN_SCHEDULE) throw new HttpError(400, 'Giờ hẹn phải cách hiện tại ít nhất 15 phút', 'bad_time');
  if (s > t + MAX_SCHEDULE) throw new HttpError(400, 'Chỉ hẹn giờ trong vòng 180 ngày tới', 'bad_time');
  return s;
}

// Thân yêu cầu gửi YouTube (videos.insert). Hẹn giờ: YouTube bắt buộc để riêng tư kèm publishAt, tới giờ tự công khai.
export function videoResource(row, t) {
  const scheduled = row.scheduled_at && row.scheduled_at > t + 60;
  const status = {
    privacyStatus: scheduled ? 'private' : row.privacy,
    selfDeclaredMadeForKids: !!row.made_for_kids,
    containsSyntheticMedia: !!row.ai_label,
    embeddable: true,
  };
  if (scheduled) status.publishAt = new Date(row.scheduled_at * 1000).toISOString();
  return {
    snippet: { title: row.title, description: row.description || '', tags: jsonArr(row.tags), categoryId: String(row.category_id || '22'), defaultLanguage: 'vi', defaultAudioLanguage: 'vi' },
    status,
  };
}

// ---------- Gọi Google ----------
async function googleError(res, data) {
  const e = data?.error;
  const reason = e?.errors?.[0]?.reason || (typeof e === 'string' ? e : '') || '';
  const msg = e?.message || data?.error_description || `YouTube trả lỗi ${res.status}`;
  if (reason === 'quotaExceeded') return new HttpError(429, 'Đã dùng hết hạn mức YouTube API hôm nay (tính lại lúc 14h00 giờ Việt Nam). Vui lòng thử lại sau', 'yt_quota');
  if (reason === 'uploadLimitExceeded') return new HttpError(429, 'Kênh đã tải lên quá số video YouTube cho phép trong ngày. Vui lòng thử lại ngày mai', 'yt_limit');
  if (reason === 'invalid_grant') return new HttpError(401, 'Quyền truy cập kênh YouTube đã hết hạn hoặc bị thu hồi. Vui lòng kết nối lại kênh', 'yt_reauth');
  if (reason === 'forbidden' && /thumbnail/i.test(msg)) return new HttpError(403, 'Kênh chưa được phép đặt ảnh bìa riêng (cần xác minh số điện thoại trên YouTube)', 'yt_thumb');
  const err = new HttpError(502, `YouTube báo lỗi: ${msg}`, 'youtube');
  err.reason = reason;
  return err;
}

async function gfetch(env, url, init = {}) {
  const res = await fetch(url, init);
  if (res.status === 204) return { res, data: {} };
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw await googleError(res, data);
  return { res, data };
}

async function exchange(env, params) {
  const { data } = await gfetch(env, tokenUrl(env), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...params }),
  });
  return data;
}

// Mã truy cập 1 giờ lấy từ mã làm mới đã lưu. Google báo mã bị thu hồi thì đánh dấu kênh lỗi để Chủ hệ thống kết nối lại.
async function accessToken(env, ch) {
  if (!ch.refresh_token_enc) throw new HttpError(409, 'Kênh chưa kết nối hoặc đã ngắt. Vui lòng kết nối lại kênh', 'yt_reauth');
  if (!configured(env)) throw new HttpError(503, 'Chưa cài đặt GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET trên Cloudflare', 'yt_config');
  try {
    const d = await exchange(env, { grant_type: 'refresh_token', refresh_token: await decryptSecret(ch.refresh_token_enc, env.TOKEN_KEY) });
    return d.access_token;
  } catch (e) {
    if (e.code === 'yt_reauth') await env.DB.prepare("UPDATE social_yt_channels SET status = 'error', last_error = ?, updated_at = ? WHERE id = ?").bind(e.message, now(), ch.id).run();
    throw e;
  }
}

const api = (env, token, path, params = {}, init = {}) => {
  const qs = new URLSearchParams(params).toString();
  return gfetch(env, `${ytBase(env)}/youtube/v3/${path}${qs ? `?${qs}` : ''}`, { ...init, headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(init.headers || {}) } }).then((x) => x.data);
};

// ---------- Kênh ----------
const CH_FIELDS = 'c.id, c.title, c.handle, c.thumbnail_url, c.page_id, c.status, c.subscriber_count, c.video_count, c.view_count, c.stats_at, c.last_error, c.connected_at';

// Kênh người dùng được làm việc (không gồm kênh đã ngắt).
async function channelIds(env, user) {
  if (user.role === 'owner') {
    const { results } = await env.DB.prepare("SELECT id FROM social_yt_channels WHERE status != 'disconnected'").all();
    return results.map((r) => r.id);
  }
  const pages = await allowedPageIds(env, user);
  if (!pages.length) return [];
  const out = [];
  for (const part of chunks(pages)) {
    const { results } = await env.DB.prepare(`SELECT id FROM social_yt_channels WHERE status != 'disconnected' AND page_id IN (${part.map(() => '?').join(',')})`).bind(...part).all();
    out.push(...results.map((r) => r.id));
  }
  return out;
}

async function loadChannel(env, user, id) {
  if (!(await channelIds(env, user)).includes(String(id))) throw new HttpError(404, 'Không tìm thấy kênh YouTube', 'not_found');
  return env.DB.prepare('SELECT * FROM social_yt_channels WHERE id = ?').bind(String(id)).first();
}

// GET /api/yt/status (Chủ hệ thống): đã cài đặt chưa, địa chỉ chuyển hướng cần khai báo trong Google Cloud.
export async function ytStatus(request, env, user) {
  requireRole(user, 'owner');
  return json({ has_client_id: !!env.GOOGLE_CLIENT_ID, has_secret: !!env.GOOGLE_CLIENT_SECRET, has_token_key: !!env.TOKEN_KEY, redirect_uri: redirectUri(request), scope: SCOPE });
}

// GET /api/yt/connect: chuyển sang màn hình đăng nhập Google (chọn tài khoản, kênh thương hiệu nếu có).
export async function ytConnect(request, env, user) {
  requireRole(user, 'owner');
  const origin = new URL(request.url).origin;
  if (!configured(env)) return Response.redirect(`${origin}/#/youtube?loi=chua-cau-hinh`, 302);
  const state = `yt.${randomToken(24)}`;
  const t = now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM social_oauth_states WHERE created_at < ?').bind(t - 900),
    env.DB.prepare('INSERT INTO social_oauth_states (state, user_id, created_at) VALUES (?,?,?)').bind(state, user.id, t),
  ]);
  const url = new URL(authUrl(env));
  url.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  url.searchParams.set('redirect_uri', redirectUri(request));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', SCOPE);
  url.searchParams.set('access_type', 'offline'); // cần mã làm mới để đăng video sau này
  url.searchParams.set('prompt', 'select_account consent'); // luôn hỏi chọn tài khoản, kênh và luôn trả mã làm mới
  url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('state', state);
  return Response.redirect(url.toString(), 302);
}

// GET /api/yt/callback: Google trả mã cấp quyền; đổi lấy mã làm mới, đọc kênh của tài khoản vừa chọn rồi lưu.
export async function ytCallback(request, env, user) {
  const origin = new URL(request.url).origin;
  const back = (q) => Response.redirect(`${origin}/#/youtube?${q}`, 302);
  requireRole(user, 'owner');
  const params = new URL(request.url).searchParams;
  const state = params.get('state') || '';
  if (!state.startsWith('yt.')) return back('loi=het-han');
  const row = await env.DB.prepare('SELECT * FROM social_oauth_states WHERE state = ?').bind(state).first();
  await env.DB.prepare('DELETE FROM social_oauth_states WHERE state = ?').bind(state).run();
  if (params.get('error')) return back('loi=huy');
  if (!row || row.user_id !== user.id || row.created_at < now() - 900) return back('loi=het-han');
  try {
    const tok = await exchange(env, { grant_type: 'authorization_code', code: params.get('code') || '', redirect_uri: redirectUri(request) });
    if (!String(tok.scope || SCOPE).split(' ').includes(SCOPE)) return back('loi=thieu-quyen');
    if (!tok.refresh_token) return back('loi=khong-co-ma');
    const d = await api(env, tok.access_token, 'channels', { part: 'snippet,statistics,contentDetails', mine: 'true' });
    const chs = d.items || [];
    if (!chs.length) return back('loi=chua-co-kenh');
    const enc = await encryptSecret(tok.refresh_token, env.TOKEN_KEY);
    const t = now();
    await env.DB.batch(chs.map((c) => env.DB.prepare(
      `INSERT INTO social_yt_channels (id, title, handle, thumbnail_url, refresh_token_enc, uploads_playlist, status, subscriber_count, video_count, view_count, stats_at, last_error, connected_by, connected_at, updated_at)
       VALUES (?,?,?,?,?,?, 'active', ?,?,?,?, NULL, ?,?,?)
       ON CONFLICT(id) DO UPDATE SET title = excluded.title, handle = excluded.handle, thumbnail_url = excluded.thumbnail_url, refresh_token_enc = excluded.refresh_token_enc,
         uploads_playlist = excluded.uploads_playlist, status = 'active', subscriber_count = excluded.subscriber_count, video_count = excluded.video_count,
         view_count = excluded.view_count, stats_at = excluded.stats_at, last_error = NULL, connected_by = excluded.connected_by, updated_at = excluded.updated_at`
    ).bind(c.id, c.snippet?.title || c.id, c.snippet?.customUrl || null, c.snippet?.thumbnails?.default?.url || null, enc, c.contentDetails?.relatedPlaylists?.uploads || null,
      numOr(c.statistics?.subscriberCount), numOr(c.statistics?.videoCount), numOr(c.statistics?.viewCount), t, user.id, t, t)));
    await audit(env, request, user.id, 'yt_channel_connected', chs.map((c) => c.snippet?.title).join(', '), { ids: chs.map((c) => c.id) });
    return back(`ket-noi=${encodeURIComponent(chs[0].snippet?.title || '')}`);
  } catch (e) {
    await audit(env, request, user.id, 'yt_connect_failed', null, { message: e.message });
    return back(`loi=google&chi-tiet=${encodeURIComponent(String(e.message).slice(0, 200))}`);
  }
}
const numOr = (v) => (v === undefined || v === null || v === '' ? null : Number(v));

// GET /api/yt/channels
export async function listChannels(request, env, user) {
  noAgent(user);
  const ids = await channelIds(env, user);
  const channels = [];
  for (const part of chunks(ids)) {
    const { results } = await env.DB.prepare(
      `SELECT ${CH_FIELDS}, p.name AS page_name,
         (SELECT COUNT(*) FROM social_yt_videos v WHERE v.channel_id = c.id AND v.status = 'pending') AS pending_count
       FROM social_yt_channels c LEFT JOIN social_pages p ON p.id = c.page_id WHERE c.id IN (${part.map(() => '?').join(',')})`
    ).bind(...part).all();
    channels.push(...results);
  }
  channels.sort((a, b) => a.title.localeCompare(b.title, 'vi'));
  return json({ channels, categories: CATEGORIES, statuses: STATUSES, configured: configured(env), can_connect: user.role === 'owner', can_approve: isManager(user) });
}

// PATCH /api/yt/channels/:id { page_id } : gắn kênh với Fanpage (Chủ hệ thống) để giao cho nhân viên của Trang đó.
export async function updateChannel(request, env, user, id) {
  requireRole(user, 'owner');
  const ch = await loadChannel(env, user, id);
  const body = await readJson(request);
  let pid = body.page_id ? String(body.page_id) : null;
  if (pid && !(await allowedPageIds(env, user)).includes(pid)) throw new HttpError(400, 'Fanpage không hợp lệ', 'bad_page');
  await env.DB.prepare('UPDATE social_yt_channels SET page_id = ?, updated_at = ? WHERE id = ?').bind(pid, now(), ch.id).run();
  await audit(env, request, user.id, 'yt_channel_updated', ch.title, { id: ch.id, page_id: pid });
  return json({ ok: true });
}

// POST /api/yt/channels/:id/refresh : số liệu kênh và số liệu các video đã đăng từ hệ thống (mỗi lượt 1 đến vài đơn vị hạn mức).
export async function refreshChannel(request, env, user, id) {
  requireRole(user, 'owner', 'manager');
  const ch = await loadChannel(env, user, id);
  const t = now();
  let token;
  try {
    token = await accessToken(env, ch);
    const d = await api(env, token, 'channels', { part: 'snippet,statistics,contentDetails', id: ch.id });
    const c = d.items?.[0];
    if (!c) throw new HttpError(404, 'YouTube không còn kênh này', 'yt_gone');
    await env.DB.prepare("UPDATE social_yt_channels SET title = ?, handle = ?, thumbnail_url = ?, uploads_playlist = ?, subscriber_count = ?, video_count = ?, view_count = ?, stats_at = ?, status = 'active', last_error = NULL, updated_at = ? WHERE id = ?")
      .bind(c.snippet?.title || ch.title, c.snippet?.customUrl || ch.handle, c.snippet?.thumbnails?.default?.url || ch.thumbnail_url, c.contentDetails?.relatedPlaylists?.uploads || ch.uploads_playlist,
        numOr(c.statistics?.subscriberCount), numOr(c.statistics?.videoCount), numOr(c.statistics?.viewCount), t, t, ch.id).run();
  } catch (e) {
    if (e.code !== 'yt_quota') await env.DB.prepare("UPDATE social_yt_channels SET status = 'error', last_error = ?, updated_at = ? WHERE id = ?").bind(String(e.message).slice(0, 500), t, ch.id).run();
    throw e;
  }
  const updated = await refreshVideoStats(env, ch.id, token);
  return json({ ok: true, videos_updated: updated });
}

// Đọc lượt xem, thích, bình luận và trạng thái công khai của video đã lên YouTube (50 video mỗi lượt gọi, 1 đơn vị).
async function refreshVideoStats(env, channelId, token) {
  const { results } = await env.DB.prepare("SELECT id, yt_video_id, status, scheduled_at FROM social_yt_videos WHERE channel_id = ? AND yt_video_id IS NOT NULL AND status IN ('scheduled','published') ORDER BY id DESC LIMIT 200").bind(channelId).all();
  const t = now();
  let n = 0;
  for (const part of chunks(results, 50)) {
    const d = await api(env, token, 'videos', { part: 'statistics,status', id: part.map((r) => r.yt_video_id).join(',') });
    const byId = Object.fromEntries((d.items || []).map((v) => [v.id, v]));
    const stmts = [];
    for (const r of part) {
      const v = byId[r.yt_video_id];
      if (!v) continue; // video đã bị xóa trên YouTube: giữ nguyên dòng, không đoán
      const live = v.status?.privacyStatus === 'public' || v.status?.privacyStatus === 'unlisted';
      const st = r.status === 'scheduled' && live ? 'published' : r.status;
      stmts.push(env.DB.prepare('UPDATE social_yt_videos SET views = ?, likes = ?, comments = ?, stats_at = ?, status = ?, published_at = COALESCE(published_at, CASE WHEN ? = \'published\' THEN ? END) WHERE id = ?')
        .bind(numOr(v.statistics?.viewCount), numOr(v.statistics?.likeCount), numOr(v.statistics?.commentCount), t, st, st, r.scheduled_at || t, r.id));
      n++;
    }
    if (stmts.length) await env.DB.batch(stmts);
  }
  return n;
}

// GET /api/yt/channels/:id/recent : 20 video mới nhất trên kênh (kể cả video đăng thẳng trên YouTube), 2 đơn vị hạn mức.
export async function recentVideos(request, env, user, id) {
  noAgent(user);
  const ch = await loadChannel(env, user, id);
  if (!ch.uploads_playlist) return json({ items: [] });
  const token = await accessToken(env, ch);
  const pl = await api(env, token, 'playlistItems', { part: 'contentDetails', playlistId: ch.uploads_playlist, maxResults: '20' });
  const ids = (pl.items || []).map((i) => i.contentDetails?.videoId).filter(Boolean);
  if (!ids.length) return json({ items: [] });
  const d = await api(env, token, 'videos', { part: 'snippet,statistics,status,contentDetails', id: ids.join(',') });
  const items = (d.items || []).map((v) => ({
    id: v.id, title: v.snippet?.title || '', published_at: v.snippet?.publishedAt || null, thumbnail: v.snippet?.thumbnails?.medium?.url || v.snippet?.thumbnails?.default?.url || null,
    privacy: v.status?.privacyStatus || null, publish_at: v.status?.publishAt || null, duration: v.contentDetails?.duration || null,
    views: numOr(v.statistics?.viewCount), likes: numOr(v.statistics?.likeCount), comments: numOr(v.statistics?.commentCount), url: `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`,
  }));
  return json({ items });
}

// POST /api/yt/channels/:id/disconnect : thu hồi quyền ở Google (nếu được), xóa mã đã lưu. Video đã đăng vẫn ở trên YouTube.
export async function disconnectChannel(request, env, user, id) {
  requireRole(user, 'owner');
  const ch = await loadChannel(env, user, id);
  if (ch.refresh_token_enc && env.TOKEN_KEY) {
    try {
      const rt = await decryptSecret(ch.refresh_token_enc, env.TOKEN_KEY);
      await fetch(revokeUrl(env), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: rt }) });
    } catch (e) { console.error('yt revoke', e?.message); }
  }
  await env.DB.prepare("UPDATE social_yt_channels SET status = 'disconnected', refresh_token_enc = NULL, updated_at = ? WHERE id = ?").bind(now(), ch.id).run();
  await audit(env, request, user.id, 'yt_channel_disconnected', ch.title, { id: ch.id });
  return json({ ok: true });
}

// ---------- Video đăng từ hệ thống ----------
const V_SELECT = `SELECT v.*, c.title AS channel_title, c.page_id AS channel_page_id, m.name AS media_name, m.size AS media_size, m.r2_key AS media_key, m.mime AS media_mime,
    tm.r2_key AS thumb_key, cu.name AS created_by_name, cu.email AS created_by_email, au.name AS approved_by_name
  FROM social_yt_videos v JOIN social_yt_channels c ON c.id = v.channel_id
  LEFT JOIN social_media m ON m.id = v.media_id LEFT JOIN social_media tm ON tm.id = v.thumb_media_id
  LEFT JOIN social_users cu ON cu.id = v.created_by LEFT JOIN social_users au ON au.id = v.approved_by`;

function shapeVideo(r, t) {
  // Hẹn giờ đã qua giờ: YouTube tự công khai (số liệu chính xác cập nhật khi bấm "Cập nhật số liệu").
  const live = r.status === 'scheduled' && r.scheduled_at && r.scheduled_at <= t;
  return {
    id: r.id, channel_id: r.channel_id, channel_title: r.channel_title, title: r.title, description: r.description, tags: jsonArr(r.tags),
    category_id: r.category_id, privacy: r.privacy, made_for_kids: !!r.made_for_kids, ai_label: !!r.ai_label, scheduled_at: r.scheduled_at,
    status: live ? 'published' : r.status, yt_video_id: r.yt_video_id, url: r.yt_video_id ? `https://www.youtube.com/watch?v=${encodeURIComponent(r.yt_video_id)}` : null,
    media: r.media_id && r.media_key ? { id: r.media_id, name: r.media_name, size: r.media_size, url: `/api/media/file/${r.media_key}` } : null,
    thumb: r.thumb_media_id && r.thumb_key ? { id: r.thumb_media_id, url: `/api/media/file/${r.thumb_key}` } : null,
    reject_reason: r.reject_reason, last_error: r.last_error, warning: r.warning, views: r.views, likes: r.likes, comments: r.comments, stats_at: r.stats_at,
    published_at: live ? r.scheduled_at : r.published_at, created_by: r.created_by, created_by_name: r.created_by_name || r.created_by_email, approved_by_name: r.approved_by_name,
    created_at: r.created_at, updated_at: r.updated_at,
  };
}

async function loadVideo(env, user, id) {
  noAgent(user);
  const row = await env.DB.prepare(`${V_SELECT} WHERE v.id = ?`).bind(Math.floor(Number(id)) || 0).first();
  if (!row || !(await channelIds(env, user)).includes(row.channel_id)) throw new HttpError(404, 'Không tìm thấy video', 'not_found');
  return row;
}
const canEdit = (user, row) => isManager(user) || row.created_by === user.id;

// File trong Kho: phải là video (ảnh bìa: ảnh JPG, PNG ≤ 2 MB), thuộc Fanpage người dùng được giao; file chưa gắn Trang chỉ Chủ hệ thống, Quản lý dùng.
async function checkMedia(env, user, id, kind) {
  const mid = Math.floor(Number(id)) || 0;
  if (!mid) return null;
  const m = await env.DB.prepare('SELECT id, kind, mime, size, page_id FROM social_media WHERE id = ?').bind(mid).first();
  const label = kind === 'video' ? 'Video' : 'Ảnh bìa';
  if (!m) throw new HttpError(400, `${label} không còn trong Kho, vui lòng chọn lại`, 'bad_media');
  if (m.page_id ? !(await allowedPageIds(env, user)).includes(m.page_id) : !isManager(user)) throw new HttpError(400, `${label} không thuộc Fanpage Quý khách được giao`, 'bad_media');
  if (m.kind !== kind) throw new HttpError(400, kind === 'video' ? 'Vui lòng chọn một video (MP4, MOV)' : 'Ảnh bìa phải là ảnh', 'bad_media');
  if (kind === 'image' && (!['image/jpeg', 'image/png'].includes(m.mime) || m.size > MAX_THUMB)) throw new HttpError(400, 'Ảnh bìa YouTube phải là JPG hoặc PNG, tối đa 2 MB', 'bad_media');
  return m.id;
}

// Đọc các trường gửi lên; base là dòng cũ khi sửa (trường không gửi giữ nguyên).
async function fields(env, user, body, base, t) {
  const has = (k) => body[k] !== undefined;
  const f = {
    title: has('title') ? cleanTitle(body.title) : base?.title ?? '',
    description: has('description') ? cleanDescription(body.description) : base?.description ?? '',
    tags: has('tags') ? JSON.stringify(cleanTags(body.tags)) : base?.tags ?? '[]',
    category_id: has('category_id') ? String(body.category_id) : base?.category_id ?? '22',
    privacy: has('privacy') ? String(body.privacy) : base?.privacy ?? 'public',
    made_for_kids: has('made_for_kids') ? (body.made_for_kids ? 1 : 0) : base?.made_for_kids ?? 0,
    ai_label: has('ai_label') ? (body.ai_label ? 1 : 0) : base?.ai_label ?? 0,
    scheduled_at: has('scheduled_at') ? cleanSchedule(body.scheduled_at, t) : base?.scheduled_at ?? null,
    media_id: has('media_id') ? await checkMedia(env, user, body.media_id, 'video') : base?.media_id ?? null,
    thumb_media_id: has('thumb_media_id') ? await checkMedia(env, user, body.thumb_media_id, 'image') : base?.thumb_media_id ?? null,
  };
  if (!CATEGORIES[f.category_id]) throw new HttpError(400, 'Danh mục không hợp lệ', 'bad_category');
  if (!PRIVACY.includes(f.privacy)) throw new HttpError(400, 'Chế độ hiển thị không hợp lệ', 'bad_privacy');
  // Hẹn giờ thì tới giờ video công khai: không kết hợp với "Không công khai", "Riêng tư".
  if (f.scheduled_at && f.privacy !== 'public') throw new HttpError(400, 'Video hẹn giờ sẽ công khai đúng giờ hẹn. Vui lòng chọn chế độ "Công khai" hoặc bỏ giờ hẹn', 'bad_privacy');
  return f;
}
function requireReady(f) {
  if (!f.title) throw new HttpError(400, 'Vui lòng nhập tiêu đề video', 'no_title');
  if (!f.media_id) throw new HttpError(400, 'Vui lòng chọn video trong Kho', 'no_media');
}

// GET /api/yt/videos?channel_id=&status=
export async function listVideos(request, env, user) {
  noAgent(user);
  const q = new URL(request.url).searchParams;
  let ids = await channelIds(env, user);
  if (q.get('channel_id')) ids = ids.filter((x) => x === q.get('channel_id'));
  if (!ids.length) return json({ items: [] });
  const st = q.get('status');
  const t = now();
  const items = [];
  for (const part of chunks(ids, 80)) {
    const args = [...part];
    let where = `v.channel_id IN (${part.map(() => '?').join(',')})`;
    if (STATUSES[st]) { where += ' AND v.status = ?'; args.push(st); }
    const { results } = await env.DB.prepare(`${V_SELECT} WHERE ${where} ORDER BY COALESCE(v.scheduled_at, v.published_at, v.created_at) DESC LIMIT 200`).bind(...args).all();
    items.push(...results.map((r) => shapeVideo(r, t)));
  }
  return json({ items });
}

// POST /api/yt/videos { channel_id, media_id, title, ..., action: 'draft'|'submit' }
export async function createVideo(request, env, user) {
  noAgent(user);
  const body = await readJson(request);
  const ch = await loadChannel(env, user, body.channel_id);
  const t = now();
  const f = await fields(env, user, body, null, t);
  const submit = body.action === 'submit';
  if (submit) requireReady(f);
  const r = await env.DB.prepare(
    `INSERT INTO social_yt_videos (channel_id, media_id, thumb_media_id, title, description, tags, category_id, privacy, made_for_kids, ai_label, scheduled_at, status, created_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`
  ).bind(ch.id, f.media_id, f.thumb_media_id, f.title, f.description, f.tags, f.category_id, f.privacy, f.made_for_kids, f.ai_label, f.scheduled_at, submit ? 'pending' : 'draft', user.id, t, t).first();
  await audit(env, request, user.id, submit ? 'yt_video_submitted' : 'yt_video_created', snippet(f.title), { id: r.id, channel: ch.title });
  return json({ item: shapeVideo(await loadVideo(env, user, r.id), t) }, 201);
}

// PATCH /api/yt/videos/:id : sửa video chưa lên YouTube. Nhân viên Biên tập chỉ sửa video của mình.
export async function updateVideo(request, env, user, id) {
  const row = await loadVideo(env, user, id);
  if (!canEdit(user, row)) throw new HttpError(403, 'Quý khách chỉ sửa được video của mình', 'forbidden');
  if (!EDITABLE.includes(row.status)) throw new HttpError(409, 'Video đã lên YouTube, không sửa ở đây được', 'locked');
  const body = await readJson(request);
  const t = now();
  const f = await fields(env, user, body, row, t);
  // Biên tập sửa video bị từ chối, lỗi: quay về nháp; video đang chờ duyệt giữ chờ duyệt.
  const status = row.status === 'pending' ? 'pending' : 'draft';
  if (status === 'pending') requireReady(f);
  await env.DB.prepare(
    'UPDATE social_yt_videos SET media_id = ?, thumb_media_id = ?, title = ?, description = ?, tags = ?, category_id = ?, privacy = ?, made_for_kids = ?, ai_label = ?, scheduled_at = ?, status = ?, updated_at = ? WHERE id = ?'
  ).bind(f.media_id, f.thumb_media_id, f.title, f.description, f.tags, f.category_id, f.privacy, f.made_for_kids, f.ai_label, f.scheduled_at, status, t, row.id).run();
  await audit(env, request, user.id, 'yt_video_updated', snippet(f.title), { id: row.id });
  return json({ item: shapeVideo(await loadVideo(env, user, row.id), t) });
}

// POST /api/yt/videos/:id/submit
export async function submitVideo(request, env, user, id) {
  const row = await loadVideo(env, user, id);
  if (!canEdit(user, row)) throw new HttpError(403, 'Quý khách chỉ gửi duyệt được video của mình', 'forbidden');
  if (!['draft', 'rejected', 'failed'].includes(row.status)) throw new HttpError(409, 'Video không ở trạng thái gửi duyệt được', 'bad_status');
  requireReady(row);
  if (row.scheduled_at && row.scheduled_at < now() + MIN_SCHEDULE) throw new HttpError(400, 'Giờ hẹn đã qua hoặc quá gần, vui lòng chọn lại', 'bad_time');
  await env.DB.prepare("UPDATE social_yt_videos SET status = 'pending', reject_reason = NULL, updated_at = ? WHERE id = ?").bind(now(), row.id).run();
  await audit(env, request, user.id, 'yt_video_submitted', snippet(row.title), { id: row.id });
  return json({ item: shapeVideo(await loadVideo(env, user, row.id), now()) });
}

// POST /api/yt/videos/:id/reject { reason }
export async function rejectVideo(request, env, user, id) {
  requireRole(user, 'owner', 'manager');
  const row = await loadVideo(env, user, id);
  if (row.status !== 'pending') throw new HttpError(409, 'Chỉ từ chối được video đang chờ duyệt', 'bad_status');
  const body = await readJson(request);
  const reason = String(body.reason || '').trim().slice(0, 500);
  await env.DB.prepare("UPDATE social_yt_videos SET status = 'rejected', reject_reason = ?, updated_at = ? WHERE id = ?").bind(reason || null, now(), row.id).run();
  await audit(env, request, user.id, 'yt_video_rejected', snippet(row.title), { id: row.id, reason });
  return json({ item: shapeVideo(await loadVideo(env, user, row.id), now()) });
}

// POST /api/yt/videos/:id/approve { scheduled_at? } : duyệt và tải video lên YouTube (đăng ngay hoặc hẹn giờ).
// Chặn bấm hai lần: chỉ một yêu cầu chuyển được sang "Đang tải lên".
export async function approveVideo(request, env, user, id) {
  requireRole(user, 'owner', 'manager');
  const row = await loadVideo(env, user, id);
  const text = await request.text();
  let body = {};
  if (text.trim()) { try { body = JSON.parse(text) || {}; } catch { throw new HttpError(400, 'Dữ liệu gửi lên không hợp lệ', 'bad_json'); } }
  const t = now();
  let scheduledAt = row.scheduled_at;
  if (body.scheduled_at !== undefined) scheduledAt = cleanSchedule(body.scheduled_at, t);
  else if (scheduledAt && scheduledAt < t + MIN_SCHEDULE) throw new HttpError(400, 'Giờ hẹn đã qua hoặc quá gần. Vui lòng chọn giờ mới hoặc đăng ngay', 'bad_time');
  if (scheduledAt && row.privacy !== 'public') throw new HttpError(400, 'Video hẹn giờ phải ở chế độ Công khai', 'bad_privacy');
  requireReady(row);
  const claim = await env.DB.prepare(
    `UPDATE social_yt_videos SET status = 'uploading', scheduled_at = ?, approved_by = ?, last_error = NULL, warning = NULL, updated_at = ?
     WHERE id = ? AND (status IN ('draft','pending','rejected','failed') OR (status = 'uploading' AND updated_at < ?))`
  ).bind(scheduledAt, user.id, t, row.id, t - STALE_UPLOAD).run();
  if (!claim.meta?.changes) throw new HttpError(409, 'Video đang được tải lên hoặc đã đăng', 'bad_status');
  const ch = await env.DB.prepare('SELECT * FROM social_yt_channels WHERE id = ?').bind(row.channel_id).first();
  try {
    const token = await accessToken(env, ch);
    const ytId = await uploadToYoutube(env, token, { ...row, scheduled_at: scheduledAt }, t);
    let warning = null;
    if (row.thumb_key) {
      try { await setThumbnail(env, token, ytId, row.thumb_key); } catch (e) { warning = `Chưa đặt được ảnh bìa: ${e.message}`; }
    }
    const scheduled = !!(scheduledAt && scheduledAt > t + 60);
    await env.DB.prepare('UPDATE social_yt_videos SET status = ?, yt_video_id = ?, published_at = ?, warning = ?, reject_reason = NULL, updated_at = ? WHERE id = ?')
      .bind(scheduled ? 'scheduled' : 'published', ytId, scheduled ? null : now(), warning, now(), row.id).run();
    await audit(env, request, user.id, scheduled ? 'yt_video_scheduled' : 'yt_video_published', snippet(row.title), { id: row.id, channel: row.channel_title, yt_video_id: ytId });
  } catch (e) {
    await env.DB.prepare("UPDATE social_yt_videos SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?").bind(String(e.message).slice(0, 500), now(), row.id).run();
    await audit(env, request, user.id, 'yt_video_failed', snippet(row.title), { id: row.id, message: e.message });
  }
  return json({ item: shapeVideo(await loadVideo(env, user, row.id), now()) });
}

// Tải lên kiểu resumable: mở phiên kèm thông tin video, rồi gửi thẳng file từ R2 sang YouTube (không qua bộ nhớ Worker).
async function uploadToYoutube(env, token, row, t) {
  if (!env.MEDIA) throw new HttpError(503, 'Chưa bật kho lưu ảnh, video', 'no_storage');
  if (!row.media_key) throw new HttpError(400, 'Video không còn trong Kho', 'no_media');
  const obj = await env.MEDIA.get(row.media_key);
  if (!obj) throw new HttpError(400, 'Không đọc được file video trong Kho', 'no_media');
  const mime = row.media_mime || 'video/mp4';
  const { res } = await gfetch(env, `${ytBase(env)}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status&notifySubscribers=true`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-length': String(obj.size), 'x-upload-content-type': mime },
    body: JSON.stringify(videoResource(row, t)),
  });
  const session = res.headers.get('location');
  if (!session) throw new HttpError(502, 'YouTube không mở được phiên tải lên', 'youtube');
  const { data } = await gfetch(env, session, { method: 'PUT', headers: { 'content-type': mime, 'content-length': String(obj.size) }, body: sizedBody(obj) });
  if (!data.id) throw new HttpError(502, 'YouTube không trả mã video sau khi tải lên', 'youtube');
  return data.id;
}

// Luồng có độ dài biết trước để Worker gửi kèm Content-Length (YouTube cần).
function sizedBody(obj) {
  if (typeof FixedLengthStream !== 'function') return obj.body;
  const { readable, writable } = new FixedLengthStream(obj.size);
  obj.body.pipeTo(writable).catch((e) => console.error('yt stream', e?.message));
  return readable;
}

async function setThumbnail(env, token, ytId, key) {
  const obj = await env.MEDIA.get(key);
  if (!obj) throw new HttpError(400, 'Ảnh bìa không còn trong Kho', 'no_media');
  await gfetch(env, `${ytBase(env)}/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(ytId)}&uploadType=media`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': obj.httpMetadata?.contentType || 'image/jpeg', 'content-length': String(obj.size) }, body: sizedBody(obj),
  });
}

// POST /api/yt/videos/:id/cancel : hủy video hẹn giờ chưa tới giờ (xóa bản riêng tư trên YouTube), video quay về nháp.
export async function cancelVideo(request, env, user, id) {
  requireRole(user, 'owner', 'manager');
  const row = await loadVideo(env, user, id);
  const t = now();
  if (row.status !== 'scheduled' || !row.scheduled_at || row.scheduled_at <= t + 60) throw new HttpError(409, 'Chỉ hủy được video đang hẹn giờ chưa tới giờ công khai', 'bad_status');
  const ch = await env.DB.prepare('SELECT * FROM social_yt_channels WHERE id = ?').bind(row.channel_id).first();
  if (row.yt_video_id) {
    const token = await accessToken(env, ch);
    try { await api(env, token, 'videos', { id: row.yt_video_id }, { method: 'DELETE' }); } catch (e) { if (!/not.?found/i.test(e.reason || e.message)) throw e; }
  }
  await env.DB.prepare("UPDATE social_yt_videos SET status = 'draft', yt_video_id = NULL, approved_by = NULL, warning = NULL, updated_at = ? WHERE id = ?").bind(t, row.id).run();
  await audit(env, request, user.id, 'yt_video_cancelled', snippet(row.title), { id: row.id, yt_video_id: row.yt_video_id });
  return json({ item: shapeVideo(await loadVideo(env, user, row.id), t) });
}

// DELETE /api/yt/videos/:id : xóa video chưa lên YouTube khỏi hệ thống (file trong Kho giữ nguyên).
export async function deleteVideo(request, env, user, id) {
  const row = await loadVideo(env, user, id);
  if (!canEdit(user, row)) throw new HttpError(403, 'Quý khách chỉ xóa được video của mình', 'forbidden');
  if (!EDITABLE.includes(row.status)) throw new HttpError(409, 'Video đã lên YouTube, không xóa ở đây được', 'locked');
  await env.DB.prepare('DELETE FROM social_yt_videos WHERE id = ?').bind(row.id).run();
  await audit(env, request, user.id, 'yt_video_deleted', snippet(row.title), { id: row.id });
  return json({ ok: true });
}
