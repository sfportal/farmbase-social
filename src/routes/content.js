// Lịch nội dung: soạn bài, gửi duyệt, duyệt rồi đăng ngay hoặc hẹn giờ bằng lịch của chính Facebook
// (Facebook tự đăng đúng giờ, nên hệ thống không cần chạy nền, vừa gói Cloudflare miễn phí).
import { decryptSecret } from '../lib/crypto.js';
import { HttpError, json, readJson, now } from '../lib/http.js';
import { requireRole, allowedPageIds } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { graphBase, graph } from './facebook.js';
import { AUDIENCES, aiLabelOn, clipFields, communityWarnings, jsonOr } from '../lib/audience.js';
import { getPlaces } from './audience.js';
import { mediaEnabled, mediaUrl, shapeMedia, loadMediaList, cleanMediaIds } from './media.js';

const MIN_SCHEDULE = 10 * 60;        // Facebook chỉ nhận hẹn giờ cách hiện tại ít nhất 10 phút
const MAX_SCHEDULE = 30 * 86400;     // giới hạn 30 ngày cho an toàn
const MAX_MESSAGE = 5000;
const EDITABLE = ['draft', 'pending', 'rejected', 'failed'];
const isManager = (u) => u.role === 'owner' || u.role === 'manager';

function cleanUrl(v, label) {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v).trim();
  let u;
  try { u = new URL(s); } catch { throw new HttpError(400, `${label} không hợp lệ`, 'bad_url'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new HttpError(400, `${label} phải bắt đầu bằng https://`, 'bad_url');
  if (s.length > 1000) throw new HttpError(400, `${label} quá dài`, 'bad_url');
  return s;
}

function cleanFields(body, t, hasMedia = false) {
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (message.length > MAX_MESSAGE) throw new HttpError(400, `Nội dung tối đa ${MAX_MESSAGE} ký tự`, 'too_long');
  const link = cleanUrl(body.link, 'Liên kết');
  const image_url = cleanUrl(body.image_url, 'Địa chỉ ảnh');
  if (!message && !image_url && !link && !hasMedia) throw new HttpError(400, 'Vui lòng nhập nội dung, liên kết hoặc ảnh', 'empty');
  let scheduled_at = null;
  if (body.scheduled_at !== undefined && body.scheduled_at !== null && body.scheduled_at !== '') {
    scheduled_at = Math.floor(Number(body.scheduled_at));
    if (!Number.isFinite(scheduled_at)) throw new HttpError(400, 'Thời gian đăng không hợp lệ', 'bad_time');
    if (scheduled_at > t + MAX_SCHEDULE) throw new HttpError(400, 'Chỉ hẹn giờ trong vòng 30 ngày tới', 'bad_time');
  }
  return { message, link, image_url, scheduled_at };
}

const SELECT = `SELECT c.*, (SELECT value FROM social_settings WHERE key = 'page_style:' || c.page_id) AS page_style, p.name AS page_name, p.picture_url AS page_picture,
    cu.name AS created_by_name, cu.email AS created_by_email, au.name AS approved_by_name
  FROM social_content c JOIN social_pages p ON p.id = c.page_id
  LEFT JOIN social_users cu ON cu.id = c.created_by LEFT JOIN social_users au ON au.id = c.approved_by`;

function shape(row, t) {
  // Bài hẹn giờ trên Facebook: quá giờ hẹn thì Facebook đã tự đăng.
  const live = row.status === 'scheduled' && row.scheduled_at && row.scheduled_at <= t;
  const style = jsonOr(row.page_style, {});
  return {
    id: row.id, page_id: row.page_id, page_name: row.page_name, page_picture: row.page_picture,
    message: row.message, link: row.link, image_url: row.image_url, scheduled_at: row.scheduled_at,
    media: row._media || [],
    status: live ? 'published' : row.status, published_at: live ? row.scheduled_at : row.published_at,
    fb_post_id: row.fb_post_id, reject_reason: row.reject_reason, last_error: row.last_error,
    created_by: row.created_by, created_by_name: row.created_by_name || row.created_by_email,
    approved_by_name: row.approved_by_name, created_at: row.created_at, updated_at: row.updated_at,
    ai_label: aiLabelOn(row, style), audience: row.audience || null, audience_label: AUDIENCES[row.audience] || null, provinces: jsonOr(row.provinces, []),
    community: !!style.community, warnings: style.community ? communityWarnings(`${row.message} ${row.link || ''}`) : [],
    as_reel: !!row.as_reel, topic_id: row.topic_id || null, ai: row.ai_meta ? (() => { try { return JSON.parse(row.ai_meta); } catch { return null; } })() : null,
  };
}

// Cờ "đăng dạng Reels": không gửi thì giữ như cũ.
const reelFlag = (body, row) => (body.as_reel === undefined ? (row.as_reel ? 1 : 0) : body.as_reel ? 1 : 0);

const parseIds = (s) => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };

// Gắn danh sách ảnh, video vào mỗi bài (một truy vấn cho cả danh sách).
export async function attachMedia(env, rows) {
  const all = [...new Set(rows.flatMap((r) => parseIds(r.media_ids)))];
  if (!all.length) return rows;
  const byId = Object.fromEntries((await loadMediaList(env, all)).map((m) => [m.id, shapeMedia(m)]));
  for (const r of rows) r._media = parseIds(r.media_ids).map((id) => byId[id]).filter(Boolean);
  return rows;
}

async function loadItem(env, user, id) {
  const row = await env.DB.prepare(`${SELECT} WHERE c.id = ?`).bind(Number(id)).first();
  const ids = await allowedPageIds(env, user);
  if (!row || !ids.includes(row.page_id)) throw new HttpError(404, 'Không tìm thấy bài', 'not_found');
  await attachMedia(env, [row]);
  return row;
}

// Trang cộng đồng: clip phải chọn nhóm khách trước khi gửi duyệt, đăng. Bài tạo qua mã API được bổ sung ở bước duyệt.
const hasVideo = (row) => (row._media || []).some((m) => m.kind === 'video');
function needAudience(row) {
  if (row.audience || !hasVideo(row) || !jsonOr(row.page_style, {}).community) return;
  throw new HttpError(400, `Trang "${row.page_name}" là Trang cộng đồng: vui lòng chọn "Clip này dành cho ai" trước`, 'need_audience');
}

function canEdit(user, row) {
  if (user.role === 'agent') return false;
  if (isManager(user)) return true;
  return row.created_by === user.id;
}

// GET /api/content?status=&page_id=
export async function listContent(request, env, user) {
  const ids = await allowedPageIds(env, user);
  if (!ids.length) return json({ items: [], counts: {}, media_enabled: mediaEnabled(env) });
  const q = new URL(request.url).searchParams;
  const t = now();
  const marks = ids.map(() => '?').join(',');
  const { results } = await env.DB.prepare(
    `${SELECT} WHERE c.page_id IN (${marks}) ORDER BY COALESCE(c.scheduled_at, c.published_at, c.created_at) DESC LIMIT 300`
  ).bind(...ids).all();
  await attachMedia(env, results);
  let items = results.map((r) => shape(r, t));
  const counts = {};
  for (const i of items) counts[i.status] = (counts[i.status] || 0) + 1;
  if (q.get('page_id')) items = items.filter((i) => i.page_id === q.get('page_id'));
  if (q.get('status')) items = items.filter((i) => i.status === q.get('status'));
  return json({ items, counts, can_create: user.role !== 'agent', can_approve: isManager(user), media_enabled: mediaEnabled(env) });
}

// ---------- Hành trình bài đăng (timeline story) ----------
// 3 mốc cho từng bài: (1) nhân viên hoặc trợ lý AI soạn bài, (2) duyệt và lên lịch trên FarmBase Social,
// (3) Facebook đăng thật (created_time đọc từ Graph API, lưu ở social_settings "fbt:<id bài>" vì không đổi nữa).
const STORY_ACTIONS = ['post_created', 'post_submitted', 'post_updated', 'post_time_changed', 'post_rejected', 'post_scheduled', 'post_published',
  'post_publish_failed', 'post_rescheduled', 'post_cancelled', 'ai_revised', 'api_post_created'];
const FB_LOOKUP_MAX = 25;          // tối đa 25 bài hỏi Facebook mỗi lượt (giới hạn 50 lệnh gọi ngoài của gói miễn phí)
const FB_MISS_RETRY = 6 * 3600;    // bài chưa thấy trên Facebook: 6 giờ sau mới hỏi lại

async function fbPostTimes(env, rows, t) {
  const want = rows.filter((r) => r.fb_post_id && (r.status === 'published' || (r.status === 'scheduled' && r.scheduled_at && r.scheduled_at <= t)));
  const out = {};
  if (!want.length) return out;
  const keys = want.map((r) => `fbt:${r.id}`);
  const { results } = await env.DB.prepare(`SELECT key, value FROM social_settings WHERE key IN (${keys.map(() => '?').join(',')})`).bind(...keys).all();
  for (const x of results) { try { out[Number(x.key.slice(4))] = JSON.parse(x.value); } catch { /* bỏ qua */ } }
  const todo = want.filter((r) => !out[r.id]?.t && !(out[r.id]?.miss && out[r.id].checked > t - FB_MISS_RETRY)).slice(0, FB_LOOKUP_MAX);
  const byPage = {};
  for (const r of todo) (byPage[r.page_id] ||= []).push(r);
  const save = async (id, v) => {
    out[id] = v;
    await env.DB.prepare('INSERT INTO social_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
      .bind(`fbt:${id}`, JSON.stringify(v), t).run();
  };
  const toTs = (s) => (s ? Math.floor(Date.parse(String(s).replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) / 1000) || null : null);
  for (const [pageId, list] of Object.entries(byPage)) {
    let token;
    try { token = await pageToken(env, pageId); } catch { continue; }
    const one = async (r) => {
      try {
        const d = await graph(env, r.fb_post_id, { fields: 'created_time', access_token: token });
        const ts = toTs(d.created_time);
        await save(r.id, ts ? { t: ts } : { miss: 1, checked: t });
      } catch { await save(r.id, { miss: 1, checked: t }); }
    };
    try {
      // Hỏi gộp nhiều bài một lần; có bài đã bị xóa trên Facebook thì cả lượt báo lỗi, khi đó hỏi từng bài.
      const d = await graph(env, '', { ids: list.map((r) => r.fb_post_id).join(','), fields: 'created_time', access_token: token });
      for (const r of list) {
        const ts = toTs(d[r.fb_post_id]?.created_time);
        await save(r.id, ts ? { t: ts } : { miss: 1, checked: t });
      }
    } catch { for (const r of list) await one(r); }
  }
  return out;
}

// GET /api/content/timeline?ids=1,2,3 : hành trình của tối đa 60 bài (chỉ bài thuộc Fanpage được giao).
export async function contentTimeline(request, env, user) {
  const allowed = await allowedPageIds(env, user);
  const q = new URL(request.url).searchParams;
  const want = [...new Set(String(q.get('ids') || '').split(',').map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 60);
  if (!want.length || !allowed.length) return json({ items: [] });
  const { results } = await env.DB.prepare(`${SELECT} WHERE c.id IN (${want.map(() => '?').join(',')})`).bind(...want).all();
  const rows = results.filter((r) => allowed.includes(r.page_id));
  if (!rows.length) return json({ items: [] });
  const ids = rows.map((r) => r.id);
  const since = Math.min(...rows.map((r) => r.created_at)) - 120;
  const marks = ids.map(() => '?').join(',');
  const { results: logs } = await env.DB.prepare(
    `SELECT a.action, a.detail, a.created_at, a.user_id, COALESCE(u.name, u.email) AS user_name FROM social_audit_log a LEFT JOIN social_users u ON u.id = a.user_id
     WHERE a.created_at >= ? AND a.action IN (${STORY_ACTIONS.map(() => '?').join(',')})
       AND (json_extract(a.detail, '$.id') IN (${marks}) OR EXISTS (SELECT 1 FROM json_each(a.detail, '$.ids') WHERE json_each.value IN (${marks})))
     ORDER BY a.created_at, a.id LIMIT 2000`
  ).bind(since, ...STORY_ACTIONS, ...ids, ...ids).all();
  const byPost = {};
  for (const l of logs) {
    let d = {};
    try { d = JSON.parse(l.detail || '{}') || {}; } catch { d = {}; }
    const targets = Array.isArray(d.ids) ? d.ids.map(Number) : [Number(d.id)];
    for (const id of targets) if (ids.includes(id)) {
      (byPost[id] ||= []).push({ action: l.action, at: l.created_at, by: l.user_name || null, ...(d.to !== undefined ? { to: d.to } : {}), ...(d.reason ? { reason: String(d.reason).slice(0, 200) } : {}), ...(d.message ? { error: String(d.message).slice(0, 200) } : {}), ...(d.key ? { key: String(d.key).slice(0, 80) } : {}) });
    }
  }
  const t = now();
  const fbt = await fbPostTimes(env, rows, t);
  const items = rows.map((r) => {
    const s = shape(r, t);
    const ev = byPost[r.id] || [];
    const ai = s.ai && !s.ai.manual && !r.created_by;
    const api = ev.find((e) => e.action === 'api_post_created');
    const created = { at: r.created_at, by: ai ? 'Trợ lý AI' : (s.created_by_name || null), source: ai ? 'ai' : api ? 'api' : 'staff', key: api?.key || null,
      topic: s.ai?.topic_title || null, submitted_at: ev.find((e) => e.action === 'post_submitted')?.at || null };
    // Mốc duyệt: lần duyệt gần nhất (đăng ngay, hẹn giờ hoặc đăng lỗi) còn hiệu lực.
    // Nhật ký đã xếp theo thứ tự; hủy lịch sau lần duyệt cuối thì bài quay về nháp, mốc duyệt không còn.
    const lastIdx = (acts) => ev.map((e) => acts.includes(e.action)).lastIndexOf(true);
    const okI = lastIdx(['post_scheduled', 'post_published', 'post_publish_failed', 'post_rescheduled']);
    const okEv = okI >= 0 ? ev[okI] : null;
    const cancelledAfter = lastIdx(['post_cancelled']) > okI;
    let approved = null;
    if (okEv && !(cancelledAfter && !['scheduled', 'published'].includes(s.status))) {
      approved = { at: okEv.at, by: okEv.by || s.approved_by_name || null, mode: okEv.action === 'post_published' ? 'now' : okEv.action === 'post_publish_failed' ? 'failed' : 'scheduled', scheduled_at: r.scheduled_at || null, error: okEv.error || null };
    } else if (['scheduled', 'published'].includes(s.status) || r.approved_by) {
      approved = { at: null, by: s.approved_by_name || null, mode: s.status === 'failed' ? 'failed' : r.scheduled_at ? 'scheduled' : 'now', scheduled_at: r.scheduled_at || null };
    }
    let facebook = null;
    const f = fbt[r.id];
    if (s.status === 'published') facebook = f?.t ? { at: f.t, confirmed: true } : { at: s.published_at || null, confirmed: false, missing: !!f?.miss };
    else if (s.status === 'scheduled') facebook = { at: r.scheduled_at, upcoming: true };
    return {
      id: r.id, page_id: r.page_id, page_name: r.page_name, status: s.status, message: (r.message || '').slice(0, 300), fb_post_id: r.fb_post_id || null,
      steps: { created, approved, facebook }, events: ev,
    };
  });
  return json({ items });
}

// Prompt hình ảnh, video tạo từ khung Soạn bài (lưu trong ai_meta, cờ manual để không lẫn với bài trợ lý AI).
export function cleanAiMedia(x) {
  if (!x || typeof x !== 'object' || typeof x.media_prompt !== 'string' || !x.media_prompt.trim()) return null;
  const s = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  return { manual: 1, media_kind: x.media_kind === 'video' ? 'video' : 'image', prompt_id: /^[a-z]{2}-\d{2}$/.test(x.prompt_id || '') ? x.prompt_id : '', prompt_name: s(x.prompt_name, 200), visual: s(x.visual, 600), media_prompt: s(x.media_prompt, 4000), storyline: s(x.storyline, 1500), storyboard: s(x.storyboard, 2500) };
}

// POST /api/content  { page_ids[], message, link, image_url, scheduled_at, action: draft|submit|publish }
export async function createContent(request, env, user) {
  if (user.role === 'agent') throw new HttpError(403, 'Tài khoản Chăm sóc khách hàng không soạn bài được', 'forbidden');
  const body = await readJson(request);
  const t = now();
  const mediaIds = await cleanMediaIds(env, body.media_ids);
  // messages: nội dung riêng cho từng Trang (footer, lời kêu gọi, hashtag khác nhau); thiếu Trang nào thì dùng message chung.
  const perPage = body.messages && typeof body.messages === 'object' ? body.messages : {};
  for (const v of Object.values(perPage)) if (typeof v === 'string' && v.trim().length > MAX_MESSAGE) throw new HttpError(400, `Nội dung tối đa ${MAX_MESSAGE} ký tự`, 'too_long');
  const firstVariant = Object.values(perPage).find((v) => typeof v === 'string' && v.trim());
  const f = cleanFields({ ...body, message: (typeof body.message === 'string' && body.message.trim()) ? body.message : firstVariant || '' }, t, !!mediaIds);
  const msgFor = (pageId) => (typeof perPage[pageId] === 'string' && perPage[pageId].trim() ? perPage[pageId].trim() : f.message);
  const action = ['draft', 'submit', 'publish'].includes(body.action) ? body.action : 'draft';
  if (action === 'publish' && !isManager(user)) throw new HttpError(403, 'Chỉ Quản lý hoặc Chủ hệ thống được đăng bài', 'forbidden');
  const allowed = await allowedPageIds(env, user);
  const pageIds = [...new Set(Array.isArray(body.page_ids) ? body.page_ids.map(String) : [])];
  if (!pageIds.length) throw new HttpError(400, 'Vui lòng chọn ít nhất một Fanpage', 'no_page');
  if (pageIds.length > 20) throw new HttpError(400, 'Mỗi lần tối đa 20 Fanpage', 'too_many');
  if (pageIds.some((p) => !allowed.includes(p))) throw new HttpError(400, 'Có Fanpage không được giao cho Quý khách', 'bad_page');

  const clip = clipFields(body);
  if (action !== 'draft' && !user.api_key && mediaIds && !clip.audience) {
    const rows = [];
    for (const p of pageIds) rows.push({ page_id: p, media_ids: mediaIds, ...(await env.DB.prepare("SELECT p.name AS page_name, s.value AS page_style FROM social_pages p LEFT JOIN social_settings s ON s.key = 'page_style:' || p.id WHERE p.id = ?").bind(p).first()) });
    (await attachMedia(env, rows)).forEach(needAudience);
  }
  const status = action === 'submit' ? 'pending' : 'draft';
  const am = cleanAiMedia(body.ai_media);
  const aiMeta = am ? JSON.stringify(am) : null;
  const created = [];
  for (const pageId of pageIds) {
    const r = await env.DB.prepare(
      `INSERT INTO social_content (page_id, message, link, image_url, media_ids, scheduled_at, status, created_by, created_at, updated_at, ai_meta, as_reel, ai_label, audience, provinces)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`
    ).bind(pageId, msgFor(pageId), f.link, f.image_url, mediaIds, f.scheduled_at, status, user.id, t, t, aiMeta, body.as_reel ? 1 : 0, clip.ai_label, clip.audience, clip.provinces).first();
    created.push(r.id);
  }
  await audit(env, request, user.id, action === 'submit' ? 'post_submitted' : 'post_created', snippet(f.message), { ids: created, pages: pageIds });

  const items = [];
  for (const id of created) {
    if (action === 'publish') items.push(await publishItem(env, request, user, await loadItem(env, user, id)));
    else items.push(shape(await loadItem(env, user, id), t));
  }
  return json({ items }, 201);
}

// Gộp prompt hình ảnh, video mới vào ai_meta sẵn có (bài trợ lý giữ nguyên các trường khác).
async function saveAiMedia(env, row, x) {
  const am = cleanAiMedia(x);
  if (!am) return;
  let old = {};
  try { old = JSON.parse(row.ai_meta || 'null') || {}; } catch { old = {}; }
  const meta = old.slot || old.kind || old.date ? { ...old, ...am, manual: undefined } : { ...old, ...am };
  await env.DB.prepare('UPDATE social_content SET ai_meta = ? WHERE id = ?').bind(JSON.stringify(meta), row.id).run();
}

// PATCH /api/content/:id
export async function updateContent(request, env, user, id) {
  const row = await loadItem(env, user, id);
  if (!canEdit(user, row)) throw new HttpError(403, 'Quý khách chỉ sửa được bài của mình', 'forbidden');
  if (row.status === 'scheduled') return updateScheduled(request, env, user, row);
  if (!EDITABLE.includes(row.status)) throw new HttpError(409, 'Bài đã đăng hoặc đã hẹn giờ, không sửa được. Hủy lịch trước nếu cần sửa', 'locked');
  const body = await readJson(request);
  const t = now();
  const mediaIds = body.media_ids === undefined ? row.media_ids : await cleanMediaIds(env, body.media_ids);
  const f = cleanFields(body, t, !!mediaIds);
  // Biên tập viên sửa bài đang chờ duyệt hoặc bị từ chối: quay về nháp để gửi duyệt lại.
  const status = isManager(user) ? row.status : 'draft';
  const clip = clipFields(body, row);
  await env.DB.prepare(
    'UPDATE social_content SET message = ?, link = ?, image_url = ?, media_ids = ?, scheduled_at = ?, status = ?, as_reel = ?, ai_label = ?, audience = ?, provinces = ?, reject_reason = NULL, updated_at = ? WHERE id = ?'
  ).bind(f.message, f.link, f.image_url, mediaIds, f.scheduled_at, status, reelFlag(body, row), clip.ai_label, clip.audience, clip.provinces, t, row.id).run();
  await saveAiMedia(env, row, body.ai_media);
  await audit(env, request, user.id, 'post_updated', snippet(f.message), { id: row.id });
  return json({ item: shape(await loadItem(env, user, row.id), t) });
}

// Sửa bài đã hẹn giờ trên Facebook (chưa tới giờ đăng): tạo lịch mới với nội dung mới trước, rồi gỡ lịch cũ,
// để không bao giờ mất bài khỏi lịch. Chỉ Chủ hệ thống, Quản lý (người được duyệt đăng).
async function updateScheduled(request, env, user, row) {
  if (!isManager(user)) throw new HttpError(403, 'Chỉ Chủ hệ thống hoặc Quản lý sửa được bài đã hẹn giờ', 'forbidden');
  const t = now();
  if (!row.scheduled_at || row.scheduled_at <= t) throw new HttpError(409, 'Bài đã tới giờ đăng, không sửa được nữa', 'locked');
  const body = await readJson(request);
  const mediaIds = body.media_ids === undefined ? row.media_ids : await cleanMediaIds(env, body.media_ids);
  const f = cleanFields(body, t, !!mediaIds);
  if (!f.scheduled_at || f.scheduled_at < t + MIN_SCHEDULE) {
    throw new HttpError(400, 'Bài hẹn giờ cần giờ đăng cách hiện tại ít nhất 10 phút. Muốn đăng ngay, bấm Hủy lịch rồi Duyệt và đăng.', 'bad_time');
  }
  const next = { ...row, message: f.message, link: f.link, image_url: f.image_url, media_ids: mediaIds, scheduled_at: f.scheduled_at, as_reel: reelFlag(body, row), ...clipFields(body, row) };
  await attachMedia(env, [next]);
  needAudience(next);
  const token = await pageToken(env, row.page_id);
  const data = await sendToFacebook(env, request, next, token, true);
  const newId = data.post_id || data.id;
  if (row.fb_post_id) {
    try { await fbCall(env, 'DELETE', row.fb_post_id, { access_token: token }); } catch (e) {
      try { await fbCall(env, 'DELETE', newId, { access_token: token }); } catch { /* bỏ qua */ }
      throw new HttpError(502, `Không gỡ được lịch cũ trên Facebook nên giữ nguyên bài cũ: ${e.message}`, 'facebook');
    }
  }
  await env.DB.prepare(
    'UPDATE social_content SET message = ?, link = ?, image_url = ?, media_ids = ?, scheduled_at = ?, as_reel = ?, ai_label = ?, audience = ?, provinces = ?, fb_post_id = ?, last_error = NULL, updated_at = ? WHERE id = ?'
  ).bind(f.message, f.link, f.image_url, mediaIds, f.scheduled_at, next.as_reel, next.ai_label, next.audience, next.provinces, newId, t, row.id).run();
  await saveAiMedia(env, row, body.ai_media);
  await audit(env, request, user.id, 'post_rescheduled', snippet(f.message), { id: row.id, page: row.page_name, fb_post_id: newId, old_fb_post_id: row.fb_post_id });
  return json({ item: shape(await loadItem(env, user, row.id), t) });
}

// POST /api/content/:id/submit
// POST /api/content/:id/time { scheduled_at }: chỉ đổi giờ đăng của bài chưa đăng (nháp, chờ duyệt, bị từ chối, lỗi).
// Dùng ở trang Trợ lý AI để sửa nhanh ngày đăng mà không mở khung soạn bài.
export async function updateContentTime(request, env, user, id) {
  const row = await loadItem(env, user, id);
  if (!canEdit(user, row)) throw new HttpError(403, 'Quý khách chỉ sửa được bài của mình', 'forbidden');
  if (!EDITABLE.includes(row.status)) throw new HttpError(409, 'Bài đã đăng hoặc đã hẹn giờ. Muốn đổi giờ, mở Lịch đăng để sửa', 'locked');
  const body = await readJson(request);
  const t = now();
  const v = Math.floor(Number(body.scheduled_at));
  if (!Number.isFinite(v) || v <= 0) throw new HttpError(400, 'Thời gian đăng không hợp lệ', 'bad_time');
  if (v < t + MIN_SCHEDULE) throw new HttpError(400, 'Giờ đăng cần cách hiện tại ít nhất 10 phút', 'bad_time');
  if (v > t + MAX_SCHEDULE) throw new HttpError(400, 'Chỉ hẹn giờ trong vòng 30 ngày tới', 'bad_time');
  await env.DB.prepare('UPDATE social_content SET scheduled_at = ?, updated_at = ? WHERE id = ?').bind(v, t, row.id).run();
  await audit(env, request, user.id, 'post_time_changed', snippet(row.message), { id: row.id, from: row.scheduled_at || null, to: v });
  return json({ item: shape(await loadItem(env, user, row.id), t) });
}

export async function submitContent(request, env, user, id) {
  const row = await loadItem(env, user, id);
  if (!canEdit(user, row)) throw new HttpError(403, 'Quý khách chỉ gửi duyệt được bài của mình', 'forbidden');
  if (!['draft', 'rejected'].includes(row.status)) throw new HttpError(409, 'Bài này không ở trạng thái nháp', 'bad_status');
  if (!user.api_key) needAudience(row);
  await env.DB.prepare("UPDATE social_content SET status = 'pending', reject_reason = NULL, updated_at = ? WHERE id = ?").bind(now(), row.id).run();
  await audit(env, request, user.id, 'post_submitted', snippet(row.message), { id: row.id });
  return json({ item: shape(await loadItem(env, user, row.id), now()) });
}

// POST /api/content/:id/reject { reason }
export async function rejectContent(request, env, user, id) {
  requireRole(user, 'owner', 'manager');
  const row = await loadItem(env, user, id);
  if (row.status !== 'pending') throw new HttpError(409, 'Chỉ từ chối được bài đang chờ duyệt', 'bad_status');
  const body = await readJson(request);
  const reason = String(body.reason || '').trim().slice(0, 500);
  await env.DB.prepare("UPDATE social_content SET status = 'rejected', reject_reason = ?, updated_at = ? WHERE id = ?").bind(reason || null, now(), row.id).run();
  await audit(env, request, user.id, 'post_rejected', snippet(row.message), { id: row.id, reason });
  return json({ item: shape(await loadItem(env, user, row.id), now()) });
}

// POST /api/content/:id/approve { page_ids?, scheduled_at? } : duyệt và đăng (ngay hoặc hẹn giờ trên Facebook).
// Người duyệt có thể chọn lại Fanpage (một hoặc nhiều) và giờ đăng ngay ở bước này.
export async function approveContent(request, env, user, id) {
  requireRole(user, 'owner', 'manager');
  const row = await loadItem(env, user, id);
  if (!['pending', 'draft', 'rejected', 'failed'].includes(row.status)) throw new HttpError(409, 'Bài đã đăng hoặc đã hẹn giờ', 'bad_status');
  const text = await request.text();
  let body = {};
  if (text.trim()) {
    try { body = JSON.parse(text); } catch { throw new HttpError(400, 'Dữ liệu gửi lên không hợp lệ', 'bad_json'); }
    if (!body || typeof body !== 'object') throw new HttpError(400, 'Dữ liệu gửi lên không hợp lệ', 'bad_json');
  }
  const t = now();
  let pageIds = [row.page_id];
  if (body.page_ids !== undefined) {
    const allowed = await allowedPageIds(env, user);
    pageIds = [...new Set(Array.isArray(body.page_ids) ? body.page_ids.map(String) : [])];
    if (!pageIds.length) throw new HttpError(400, 'Vui lòng chọn ít nhất một Fanpage', 'no_page');
    if (pageIds.length > 20) throw new HttpError(400, 'Mỗi lần tối đa 20 Fanpage', 'too_many');
    if (pageIds.some((p) => !allowed.includes(p))) throw new HttpError(400, 'Có Fanpage không được giao cho Quý khách', 'bad_page');
  }
  let scheduledAt = row.scheduled_at;
  if (body.scheduled_at !== undefined) {
    scheduledAt = cleanFields({ message: row.message, link: row.link, image_url: row.image_url, scheduled_at: body.scheduled_at }, t, true).scheduled_at;
  }
  const clip = clipFields({ audience: body.audience }, row);
  for (const p of pageIds) {
    const pg = await env.DB.prepare("SELECT p.name AS page_name, s.value AS page_style FROM social_pages p LEFT JOIN social_settings s ON s.key = 'page_style:' || p.id WHERE p.id = ?").bind(p).first();
    needAudience({ ...row, ...clip, ...pg });
  }
  // Trang đầu tiên dùng chính bài này; mỗi Trang thêm tạo một bản sao rồi đăng cùng lúc.
  const [first, ...extra] = pageIds;
  await env.DB.prepare('UPDATE social_content SET page_id = ?, scheduled_at = ?, audience = ?, updated_at = ? WHERE id = ?').bind(first, scheduledAt, clip.audience, t, row.id).run();
  const ids = [row.id];
  for (const pageId of extra) {
    const r = await env.DB.prepare(
      `INSERT INTO social_content (page_id, message, link, image_url, media_ids, scheduled_at, status, created_by, created_at, updated_at, as_reel, ai_label, audience, provinces)
       VALUES (?,?,?,?,?,?,'pending',?,?,?,?,?,?,?) RETURNING id`
    ).bind(pageId, row.message, row.link, row.image_url, row.media_ids, scheduledAt, row.created_by, t, t, row.as_reel ? 1 : 0, clip.ai_label, clip.audience, clip.provinces).first();
    ids.push(r.id);
  }
  const items = [];
  for (const cid of ids) items.push(await publishItem(env, request, user, await loadItem(env, user, cid)));
  // Trợ lý soạn 2 phương án cho một chỗ đăng: duyệt một phương án thì phương án còn lại tự chuyển sang "Từ chối".
  let slot = null;
  try { slot = JSON.parse(row.ai_meta || 'null')?.slot || null; } catch { slot = null; }
  if (slot && items[0]?.status !== 'failed') {
    await env.DB.prepare("UPDATE social_content SET status = 'rejected', reject_reason = 'Đã chọn phương án khác', updated_at = ? WHERE page_id = ? AND id != ? AND status IN ('pending', 'draft') AND json_extract(ai_meta, '$.slot') = ?")
      .bind(now(), row.page_id, row.id, slot).run();
  }
  return json({ item: items[0], items });
}

// POST /api/content/:id/cancel : hủy lịch đã hẹn trên Facebook, bài quay về nháp
export async function cancelContent(request, env, user, id) {
  requireRole(user, 'owner', 'manager');
  const row = await loadItem(env, user, id);
  const t = now();
  if (row.status !== 'scheduled' || (row.scheduled_at && row.scheduled_at <= t)) throw new HttpError(409, 'Chỉ hủy được bài đang hẹn giờ chưa tới giờ đăng', 'bad_status');
  if (row.fb_post_id) {
    const token = await pageToken(env, row.page_id);
    await fbCall(env, 'DELETE', row.fb_post_id, { access_token: token });
  }
  await env.DB.prepare("UPDATE social_content SET status = 'draft', fb_post_id = NULL, approved_by = NULL, updated_at = ? WHERE id = ?").bind(t, row.id).run();
  await audit(env, request, user.id, 'post_cancelled', snippet(row.message), { id: row.id });
  return json({ item: shape(await loadItem(env, user, row.id), t) });
}

// DELETE /api/content/:id : xóa bài chưa lên Facebook (nháp, chờ duyệt, bị từ chối, lỗi)
export async function deleteContent(request, env, user, id) {
  const row = await loadItem(env, user, id);
  if (!canEdit(user, row)) throw new HttpError(403, 'Quý khách chỉ xóa được bài của mình', 'forbidden');
  if (!EDITABLE.includes(row.status)) throw new HttpError(409, 'Bài đã lên Facebook, không xóa ở đây được', 'locked');
  await env.DB.prepare('DELETE FROM social_content WHERE id = ?').bind(row.id).run();
  await audit(env, request, user.id, 'post_deleted', snippet(row.message), { id: row.id });
  return json({ ok: true });
}

// ---------- Gọi Facebook ----------
const snippet = (s) => (s || '').replace(/\s+/g, ' ').slice(0, 80) || '(ảnh/liên kết)';

async function pageToken(env, pageId) {
  const page = await env.DB.prepare('SELECT access_token_enc, status FROM social_pages WHERE id = ?').bind(pageId).first();
  if (!page?.access_token_enc || page.status === 'disconnected') throw new HttpError(409, 'Fanpage chưa kết nối, vui lòng kết nối lại', 'no_token');
  return decryptSecret(page.access_token_enc, env.TOKEN_KEY);
}

async function fbCall(env, method, path, params, base = graphBase(env)) {
  const url = `${base}/${path}`;
  const body = new URLSearchParams(params);
  const res = method === 'DELETE' ? await fetch(`${url}?${body}`, { method }) : await fetch(url, { method, body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const err = new HttpError(502, data.error?.message || `Facebook trả lỗi ${res.status}`, 'facebook');
    err.fb = data.error;
    throw err;
  }
  return data;
}

// Gửi bài lên Facebook theo loại: chữ/liên kết, 1 ảnh, nhiều ảnh, hoặc video. Hẹn giờ thì Facebook tự đăng.
async function sendToFacebook(env, request, row, token, scheduled) {
  const sched = scheduled ? { published: 'false', scheduled_publish_time: String(row.scheduled_at) } : {};
  const caption = [row.message, row.link].filter(Boolean).join('\n\n');
  const media = await loadMediaList(env, parseIds(row.media_ids));
  const images = media.filter((m) => m.kind === 'image').map((m) => mediaUrl(request, m.r2_key));
  const video = media.find((m) => m.kind === 'video');
  if (!images.length && row.image_url) images.push(row.image_url);

  if (video) {
    if (!mediaEnabled(env)) throw new HttpError(503, 'Chưa bật kho lưu ảnh, video', 'no_storage');
    if (row.as_reel) return sendReel(env, row, token, mediaUrl(request, video.r2_key), caption, scheduled);
    const params = { access_token: token, file_url: mediaUrl(request, video.r2_key), ...sched };
    if (caption) params.description = caption;
    const d = await fbCall(env, 'POST', `${row.page_id}/videos`, params, videoBase(env));
    return { id: d.id }; // id video: dùng để xem và hủy lịch (DELETE /{video_id})
  }
  if (images.length === 1) {
    const params = { access_token: token, url: images[0], ...sched };
    if (caption) params.caption = caption;
    return fbCall(env, 'POST', `${row.page_id}/photos`, params);
  }
  if (images.length > 1) {
    // Nhiều ảnh: tải từng ảnh lên ở chế độ chưa đăng, rồi tạo một bài gắn tất cả ảnh.
    const params = { access_token: token, ...sched };
    for (let i = 0; i < images.length; i++) {
      const p = await fbCall(env, 'POST', `${row.page_id}/photos`, { access_token: token, url: images[i], published: 'false', ...(scheduled ? { temporary: 'true' } : {}) });
      params[`attached_media[${i}]`] = JSON.stringify({ media_fbid: p.id });
    }
    if (caption) params.message = caption;
    return fbCall(env, 'POST', `${row.page_id}/feed`, params);
  }
  const params = { access_token: token, ...sched };
  if (row.message) params.message = row.message;
  if (row.link) params.link = row.link;
  return fbCall(env, 'POST', `${row.page_id}/feed`, params);
}

// Reels (API Reels Publishing của Trang): mở phiên tải, Facebook tự lấy file theo file_url qua máy chủ rupload,
// rồi kết thúc với trạng thái PUBLISHED hoặc SCHEDULED. Trả id video (dùng để hủy lịch như video thường).
const ruploadBase = (env) => `${env.FB_GRAPH_BASE || 'https://rupload.facebook.com'}/video-upload/${env.FB_API_VERSION || 'v27.0'}`;
async function sendReel(env, row, token, fileUrl, caption, scheduled) {
  const start = await fbCall(env, 'POST', `${row.page_id}/video_reels`, { access_token: token, upload_phase: 'start' });
  const res = await fetch(`${ruploadBase(env)}/${start.video_id}`, { method: 'POST', headers: { authorization: `OAuth ${token}`, file_url: fileUrl } });
  const up = await res.json().catch(() => ({}));
  if (!res.ok || up.error || up.success === false) throw new HttpError(502, `Facebook không nhận được video Reels: ${up.error?.message || up.debug_info?.message || res.status}`, 'facebook');
  const params = { access_token: token, video_id: start.video_id, upload_phase: 'finish', video_state: scheduled ? 'SCHEDULED' : 'PUBLISHED' };
  if (scheduled) params.scheduled_publish_time = String(row.scheduled_at);
  if (caption) params.description = caption;
  if (aiLabelOn(row, jsonOr(row.page_style, {}))) params.is_ai_generated = 'true';
  const place = (await getPlaces(env))[jsonOr(row.provinces, [])[0]];
  if (place) params.place = place;
  try { await fbCall(env, 'POST', `${row.page_id}/video_reels`, params); } catch (e) {
    // Mã địa điểm không dùng được thì vẫn đăng clip, chỉ bỏ vị trí; lỗi khác giữ nguyên.
    if (!place || e.fb?.code !== 100 || !/place/i.test(e.message)) throw e;
    delete params.place;
    await fbCall(env, 'POST', `${row.page_id}/video_reels`, params);
  }
  return { id: start.video_id };
}

// Video tải lên qua máy chủ riêng graph-video của Facebook.
const videoBase = (env) => (env.FB_GRAPH_BASE ? graphBase(env) : graphBase(env).replace('://graph.facebook.com', '://graph-video.facebook.com'));

async function publishItem(env, request, user, row) {
  const t = now();
  const scheduled = row.scheduled_at && row.scheduled_at > t + MIN_SCHEDULE;
  if (row.scheduled_at && row.scheduled_at > t + MAX_SCHEDULE) throw new HttpError(400, 'Chỉ hẹn giờ trong vòng 30 ngày tới', 'bad_time');
  try {
    const token = await pageToken(env, row.page_id);
    const data = await sendToFacebook(env, request, row, token, scheduled);
    const fbId = data.post_id || data.id;
    await env.DB.prepare(
      'UPDATE social_content SET status = ?, fb_post_id = ?, published_at = ?, approved_by = ?, last_error = NULL, reject_reason = NULL, updated_at = ? WHERE id = ?'
    ).bind(scheduled ? 'scheduled' : 'published', fbId, scheduled ? null : t, user.id, t, row.id).run();
    await audit(env, request, user.id, scheduled ? 'post_scheduled' : 'post_published', snippet(row.message), { id: row.id, page: row.page_name, fb_post_id: fbId });
  } catch (e) {
    await env.DB.prepare("UPDATE social_content SET status = 'failed', last_error = ?, approved_by = ?, updated_at = ? WHERE id = ?")
      .bind(String(e.message).slice(0, 500), user.id, t, row.id).run();
    await audit(env, request, user.id, 'post_publish_failed', snippet(row.message), { id: row.id, page: row.page_name, message: e.message });
  }
  return shape(await loadItem(env, user, row.id), now());
}

// ---------- Bài đã chia sẻ theo liên kết; gợi ý giờ đăng còn trống ----------
const URL_RE = /https?:\/\/[^\s"'<>)]+/g;
export const normUrl = (u) => String(u || '').trim().replace(/[.,;!?]+$/, '').replace(/#.*$/, '').replace(/\/+$/, '').replace(/^http:/, 'https:').toLowerCase();

// GET /api/content/shared: liên kết đã có bài (chia sẻ hoặc viết lại có "Nguồn:") ở Fanpage nào, 90 ngày gần nhất.
export async function sharedLinks(request, env, user) {
  const ids = await allowedPageIds(env, user);
  if (!ids.length) return json({ items: {} });
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.page_id, p.name AS page_name, c.status, c.link, c.message, c.scheduled_at, c.published_at, c.created_at FROM social_content c JOIN social_pages p ON p.id = c.page_id
     WHERE c.page_id IN (${ids.map(() => '?').join(',')}) AND c.created_at >= ? AND c.status NOT IN ('rejected','cancelled') AND (c.link IS NOT NULL OR c.message LIKE '%http%') ORDER BY c.created_at DESC LIMIT 600`
  ).bind(...ids, now() - 90 * 86400).all();
  const items = {};
  for (const r of results) {
    const urls = new Set([r.link, ...(String(r.message || '').match(URL_RE) || [])].filter(Boolean).map(normUrl));
    for (const u of urls) {
      if (!u || /farmbase\.vn\/?$/.test(u)) continue;
      (items[u] ||= []).push({ id: r.id, page_id: r.page_id, page_name: r.page_name, status: r.status, at: r.published_at || r.scheduled_at || r.created_at });
    }
  }
  return json({ items });
}

// GET /api/content/free-slots?page_ids=a,b&days=5&n=3: giờ đăng còn trống (chưa có bài trong ±90 phút) trong vài ngày tới,
// theo giờ đăng gợi ý của từng Trang (trang Trợ lý AI) và các khung giờ phổ biến.
export async function freeSlots(request, env, user) {
  const q = new URL(request.url).searchParams;
  const allowed = await allowedPageIds(env, user);
  const pages = (q.get('page_ids') || '').split(',').filter((p) => allowed.includes(p)).slice(0, 20);
  if (!pages.length) return json({ slots: [] });
  const days = Math.min(14, Math.max(1, Math.floor(Number(q.get('days')) || 5)));
  const n = Math.min(10, Math.max(1, Math.floor(Number(q.get('n')) || 3)));
  const { getSetting, pageCfg } = await import('./assistant.js');
  const settings = await getSetting(env, 'assistant', { pages: {} });
  const pref = [...new Set(pages.flatMap((p) => pageCfg(settings, p, true).times))];
  const times = [...new Set([...pref, '07:30', '11:30', '16:30', '19:30', '21:00'])];
  const t = now();
  const VN = 7 * 3600;
  const end = t + (days + 1) * 86400;
  const { results } = await env.DB.prepare(
    `SELECT COALESCE(scheduled_at, published_at) AS at FROM social_content WHERE page_id IN (${pages.map(() => '?').join(',')})
     AND status IN ('draft','pending','scheduled','published') AND COALESCE(scheduled_at, published_at) BETWEEN ? AND ?`
  ).bind(...pages, t - 86400, end).all();
  const busy = results.map((r) => r.at).filter(Boolean);
  const day0 = Math.floor((t + VN) / 86400) * 86400 - VN; // 0h hôm nay giờ Việt Nam
  const slots = [];
  for (let d = 0; d <= days && slots.length < n * 4; d++) {
    for (const hm of times) {
      const [h, m] = hm.split(':').map(Number);
      const at = day0 + d * 86400 + h * 3600 + m * 60;
      if (at < t + 30 * 60 || at > t + days * 86400) continue;
      if (busy.some((b) => Math.abs(b - at) < 90 * 60)) continue;
      slots.push({ at, preferred: pref.includes(hm) });
    }
  }
  // Ưu tiên giờ gợi ý của Trang, rồi sớm nhất; mỗi ngày tối đa 1 gợi ý để rải đều.
  slots.sort((a, b) => (b.preferred - a.preferred) || a.at - b.at);
  const out = []; const usedDay = new Set();
  for (const s of slots) { const k = Math.floor((s.at + VN) / 86400); if (usedDay.has(k)) continue; usedDay.add(k); out.push(s); if (out.length >= n) break; }
  for (const s of slots) { if (out.length >= n) break; if (!out.includes(s)) out.push(s); }
  out.sort((a, b) => a.at - b.at);
  return json({ slots: out });
}
