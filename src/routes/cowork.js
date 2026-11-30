// Cowork thiết kế hình cho bài trợ lý AI.
//  - Claude Desktop (chế độ Cowork) trên máy Mac gọi nhóm API /api/cowork/* bằng mã kết nối (Bearer), không dùng cookie.
//  - Việc thiết kế tự sinh cho bài trợ lý chưa duyệt, chưa có hình, của Trang đã bật Cowork (bật từ ngày nào thì làm bài từ ngày đó).
//  - Cowork nhận việc, tải file kết quả lên Kho ảnh, video (nguồn "AI"), báo đã giao. Nhân sự chọn hình gắn vào bài,
//    hoặc yêu cầu sửa, thêm phương án: việc quay lại hàng chờ cho lượt Cowork kế tiếp. Không bao giờ tự đăng bài.
import { HttpError, json, readJson, now } from '../lib/http.js';
import { allowedPageIds, requireRole } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { parseJson } from '../lib/ai.js';
import { getRules } from './writing.js';
import { getSetting, pageCfg, libraryPhotos } from './assistant.js';
import { mediaEnabled, mediaUrl, shapeMedia } from './media.js';

const CLAIM_SECONDS = 2 * 3600; // giữ việc 2 giờ, quá hạn tự trả về hàng chờ
const MAX_FILES_ROUND = 12;
const OPEN_CONTENT = ['pending', 'draft', 'failed'];
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4' };
const LIMIT = { image: 10 * 1024 * 1024, video: 95 * 1024 * 1024 };
const cut = (s, n) => { const t = String(s || '').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const ids = (raw) => { try { const a = JSON.parse(raw || '[]'); return Array.isArray(a) ? a.map(Number).filter(Boolean) : []; } catch { return []; } };
export const STATUS_LABELS = { moi: 'Chờ Cowork', dang_lam: 'Cowork đang làm', da_giao: 'Đã có hình, chờ chọn', huy: 'Đã hủy' };

// ---------- Mã kết nối (Bearer) ----------
// Trả về tài khoản gắn với mã, kèm id mã; mã sai, đã thu hồi hoặc tài khoản bị khóa thì báo 401.
export async function machineUser(env, request) {
  const h = request.headers.get('authorization') || '';
  const m = h.match(/^Bearer\s+(fbc_[A-Za-z0-9_-]{20,})$/);
  if (!m) throw new HttpError(401, 'Thiếu mã kết nối Cowork', 'no_key');
  const row = await env.DB.prepare(
    `SELECT k.id AS key_id, k.name AS key_name, k.last_used_at, u.id, u.email, u.name, u.role, u.status
     FROM social_api_keys k JOIN social_users u ON u.id = k.user_id WHERE k.key_hash = ? AND k.revoked_at IS NULL AND k.scope = 'design'`
  ).bind(await sha256(m[1])).first();
  if (!row || row.status !== 'active') throw new HttpError(401, 'Mã kết nối Cowork không hợp lệ hoặc đã bị thu hồi', 'bad_key');
  const t = now();
  if (!row.last_used_at || t - row.last_used_at > 300) await env.DB.prepare('UPDATE social_api_keys SET last_used_at = ? WHERE id = ?').bind(t, row.key_id).run().catch(() => {});
  return { ...row, machine: true };
}

// GET /api/cowork-keys (Chủ hệ thống)
export async function listKeys(request, env, user) {
  requireRole(user, 'owner');
  const { results } = await env.DB.prepare(
    'SELECT k.id, k.name, k.prefix, k.created_at, k.last_used_at, k.revoked_at, u.name AS user_name, u.email AS user_email FROM social_api_keys k JOIN social_users u ON u.id = k.user_id WHERE k.scope = \'design\' ORDER BY k.id DESC LIMIT 50'
  ).all();
  return json({ items: results });
}

// POST /api/cowork-keys { name }: tạo mã, chỉ hiện mã gốc một lần
export async function createKey(request, env, user) {
  requireRole(user, 'owner');
  const b = await readJson(request);
  const name = String(b.name || '').trim().slice(0, 80) || 'Cowork trên máy Mac';
  const active = await env.DB.prepare('SELECT COUNT(*) AS n FROM social_api_keys WHERE revoked_at IS NULL AND scope = \'design\'').first();
  if (active.n >= 5) throw new HttpError(400, 'Tối đa 5 mã đang dùng, vui lòng thu hồi bớt mã cũ', 'too_many');
  const key = `fbc_${randomToken(24)}`;
  const t = now();
  const row = await env.DB.prepare('INSERT INTO social_api_keys (name, key_hash, prefix, user_id, created_at) VALUES (?,?,?,?,?) RETURNING id')
    .bind(name, await sha256(key), key.slice(0, 10), user.id, t).first();
  await audit(env, request, user.id, 'cowork_key_created', name, { id: row.id });
  return json({ id: row.id, key, name }, 201);
}

// POST /api/cowork-keys/:id/revoke
export async function revokeKey(request, env, user, id) {
  requireRole(user, 'owner');
  const r = await env.DB.prepare('UPDATE social_api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL AND scope = \'design\' RETURNING name').bind(now(), Number(id)).first();
  if (!r) throw new HttpError(404, 'Không tìm thấy mã hoặc mã đã thu hồi', 'not_found');
  await audit(env, request, user.id, 'cowork_key_revoked', r.name, { id: Number(id) });
  return json({ ok: true });
}

// ---------- Sinh và dọn việc thiết kế ----------
async function designPages(env, user) {
  const allowed = await allowedPageIds(env, user);
  const settings = await getSetting(env, 'assistant', { pages: {} });
  return allowed.map((id) => ({ id, cfg: pageCfg(settings, id, true) })).filter((p) => p.cfg.design);
}

// Tạo việc cho bài trợ lý chưa duyệt, chưa có hình, có prompt hình; hủy việc của bài đã duyệt, đã từ chối hoặc đã xóa.
export async function syncJobs(env, pages) {
  const t = now();
  const stmts = [];
  for (const p of pages) {
    const { results } = await env.DB.prepare(
      `SELECT c.id, c.ai_meta FROM social_content c LEFT JOIN social_design_jobs j ON j.content_id = c.id
       WHERE c.page_id = ? AND j.id IS NULL AND c.status IN ('pending','draft') AND c.created_at >= ?
         AND c.ai_meta IS NOT NULL AND json_extract(c.ai_meta, '$.manual') IS NULL AND COALESCE(json_extract(c.ai_meta, '$.kind'), '') != 'share'
         AND COALESCE(json_extract(c.ai_meta, '$.media_prompt'), '') != '' AND (c.media_ids IS NULL OR c.media_ids = '' OR c.media_ids = '[]')
       ORDER BY c.id LIMIT 30`
    ).bind(p.id, p.cfg.design_since || t).all();
    for (const c of results) {
      const m = parseJson(c.ai_meta) || {};
      const kind = m.media_kind === 'video' || (m.storyboard && m.media_kind !== 'image') ? 'video' : 'image';
      stmts.push(env.DB.prepare("INSERT OR IGNORE INTO social_design_jobs (content_id, page_id, kind, status, created_at, updated_at) VALUES (?, ?, ?, 'moi', ?, ?)").bind(c.id, p.id, kind, t, t));
    }
  }
  // Bài không còn chờ duyệt (đã chọn phương án khác, đã đăng, đã xóa): dừng việc chưa giao.
  stmts.push(env.DB.prepare(
    `UPDATE social_design_jobs SET status = 'huy', worker_note = COALESCE(worker_note, 'Bài không còn chờ duyệt'), updated_at = ?
     WHERE status IN ('moi','dang_lam') AND (SELECT status FROM social_content c WHERE c.id = social_design_jobs.content_id) IS NOT 'pending'
       AND (SELECT status FROM social_content c WHERE c.id = social_design_jobs.content_id) IS NOT 'draft'`
  ).bind(t));
  // Giữ việc quá hạn: trả về hàng chờ.
  stmts.push(env.DB.prepare("UPDATE social_design_jobs SET status = 'moi', claim_key = NULL, claim_until = NULL, updated_at = ? WHERE status = 'dang_lam' AND claim_until < ?").bind(t, t));
  await env.DB.batch(stmts);
}

async function loadJob(env, user, id) {
  const job = await env.DB.prepare(
    'SELECT j.*, c.message, c.status AS content_status, c.ai_meta, c.media_ids, c.scheduled_at, c.topic_id, p.name AS page_name FROM social_design_jobs j JOIN social_content c ON c.id = j.content_id JOIN social_pages p ON p.id = j.page_id WHERE j.id = ?'
  ).bind(Number(id)).first();
  if (!job || !(await allowedPageIds(env, user)).includes(job.page_id)) throw new HttpError(404, 'Không tìm thấy việc thiết kế', 'not_found');
  return job;
}

async function jobFiles(env, request, jobIds) {
  if (!jobIds.length) return {};
  const marks = jobIds.map(() => '?').join(',');
  const { results } = await env.DB.prepare(
    `SELECT f.id, f.job_id, f.round, f.label, f.note, f.media_id, m.r2_key, m.kind, m.mime, m.size, m.name FROM social_design_files f JOIN social_media m ON m.id = f.media_id WHERE f.job_id IN (${marks}) ORDER BY f.round, f.id`
  ).bind(...jobIds).all();
  const out = {};
  for (const f of results) (out[f.job_id] ||= []).push({ id: f.id, round: f.round, label: f.label || '', note: f.note || '', media_id: f.media_id, kind: f.kind, name: f.name, url: `/api/media/file/${f.r2_key}`, full_url: mediaUrl(request, f.r2_key) });
  return out;
}

const sizeFor = (kind) => (kind === 'video' ? ['1080x1920 (9:16, Reels)'] : ['1080x1350 (4:5, bài Facebook)']);

function shapeJob(j, files = []) {
  const m = parseJson(j.ai_meta) || {};
  return {
    id: j.id, code: `TK-${String(j.id).padStart(4, '0')}`, status: j.status, status_label: STATUS_LABELS[j.status], kind: j.kind, round: j.round,
    request_type: j.request_type, request_note: j.request_note || '', want: j.want, worker_note: j.worker_note || '',
    page: { id: j.page_id, name: j.page_name }, content_id: j.content_id, content_status: j.content_status, scheduled_at: j.scheduled_at,
    option: m.option || '', topic_title: m.topic_title || '', visual: m.visual || '',
    attached_media_ids: ids(j.media_ids), files, updated_at: j.updated_at, delivered_at: j.delivered_at,
  };
}

// ---------- API cho Cowork (mã kết nối) ----------
// GET /api/cowork/jobs: việc đang chờ (mới, cần sửa, thêm phương án) của các Trang đã bật Cowork
export async function coworkJobs(request, env, user) {
  const pages = await designPages(env, user);
  if (!pages.length) return json({ items: [], note: 'Chưa có Fanpage nào bật Cowork thiết kế (Trợ lý AI, mục Chạy tự động).' });
  await syncJobs(env, pages);
  const marks = pages.map(() => '?').join(',');
  const { results } = await env.DB.prepare(
    `SELECT j.*, c.message, c.status AS content_status, c.ai_meta, c.media_ids, c.scheduled_at, p.name AS page_name FROM social_design_jobs j JOIN social_content c ON c.id = j.content_id JOIN social_pages p ON p.id = j.page_id
     WHERE j.page_id IN (${marks}) AND j.status = 'moi' ORDER BY COALESCE(c.scheduled_at, j.created_at) LIMIT 20`
  ).bind(...pages.map((p) => p.id)).all();
  return json({ items: results.map((j) => ({ ...shapeJob(j), excerpt: cut(String(j.message || '').replace(/\s+/g, ' '), 140) })) });
}

// GET /api/cowork/jobs/:id: đủ thông tin để thiết kế
export async function coworkJob(request, env, user, id) {
  const j = await loadJob(env, user, id);
  const m = parseJson(j.ai_meta) || {};
  const files = (await jobFiles(env, request, [j.id]))[j.id] || [];
  const st = await getRules(env);
  const photos = await libraryPhotos(env, j.page_id, 40);
  const { results: pm } = photos.length ? await env.DB.prepare(`SELECT id, r2_key FROM social_media WHERE id IN (${photos.map(() => '?').join(',')})`).bind(...photos.map((x) => x.id)).all() : { results: [] };
  const keyOf = Object.fromEntries(pm.map((x) => [x.id, x.r2_key]));
  return json({
    job: shapeJob(j, files),
    sizes: sizeFor(j.kind),
    post: { message: j.message, hook: m.hook || '', angle: m.angle || '', topic: m.topic_title || '', visual: m.visual || '', media_prompt: m.media_prompt || '', storyboard: m.storyboard || '', prompt_id: m.prompt_id || '' },
    library_photos: photos.map((x) => ({ id: x.id, name: x.name || '', note: x.note || '', url: keyOf[x.id] ? mediaUrl(request, keyOf[x.id]) : '' })),
    brand: {
      name: 'FarmBase', origin: 'Giải pháp FarmBase do BVI và Salefronts đồng phát triển',
      colors: { primary: '#084C46', green: '#2E9E5B', accent: '#F2B705' },
      contact: st.contact || '',
      style: 'Ảnh chụp thật (vườn, nông sản, bà con, điện thoại quét QR, màn hình FarmBase). Không vector, không 3D, không hoạt hình. Chữ tiếng Việt có dấu, đúng chính tả, khớp bài.',
      must_not: ['Không viết FarmBase hay BVI "cấp mã"', 'Không nêu số hộ, diện tích (ha), số vùng trồng đã triển khai', 'Không dùng tên DurianBase', 'Không CCCD, sổ đỏ, số điện thoại, ảnh mặt người nhận diện được của nông hộ', 'Không chi phí tài trợ Chiến dịch 10.000 ha'],
      post_rules: cut(st.value, 2500),
    },
  });
}

// POST /api/cowork/jobs/:id/claim
export async function coworkClaim(request, env, user, id) {
  const j = await loadJob(env, user, id);
  const t = now();
  if (!OPEN_CONTENT.includes(j.content_status)) throw new HttpError(409, 'Bài không còn chờ duyệt, bỏ qua việc này', 'closed');
  const r = await env.DB.prepare(
    "UPDATE social_design_jobs SET status = 'dang_lam', claim_key = ?, claim_until = ?, updated_at = ? WHERE id = ? AND (status = 'moi' OR (status = 'dang_lam' AND (claim_until < ? OR claim_key = ?))) RETURNING id"
  ).bind(user.key_id, t + CLAIM_SECONDS, t, j.id, t, user.key_id).first();
  if (!r) throw new HttpError(409, 'Việc này đã có người nhận hoặc đã giao', 'taken');
  await audit(env, request, user.id, 'cowork_claimed', `TK-${j.id}`, { key: user.key_name });
  return json({ ok: true, claim_until: t + CLAIM_SECONDS });
}

function mustHold(j, user) {
  if (j.status !== 'dang_lam' || j.claim_key !== user.key_id) throw new HttpError(409, 'Vui lòng nhận việc (claim) trước khi tải file hoặc giao', 'not_claimed');
}

// POST /api/cowork/jobs/:id/files?label=A&name=&note=  (thân yêu cầu là chính file)
export async function coworkUpload(request, env, user, id) {
  if (!mediaEnabled(env)) throw new HttpError(503, 'Chưa bật kho lưu ảnh, video', 'no_storage');
  const j = await loadJob(env, user, id);
  mustHold(j, user);
  const mime = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!TYPES[mime]) throw new HttpError(400, 'Chỉ nhận ảnh JPG, PNG, WEBP hoặc video MP4', 'bad_type');
  const kind = mime.startsWith('video/') ? 'video' : 'image';
  const size = Number(request.headers.get('content-length'));
  if (!size) throw new HttpError(400, 'File rỗng', 'empty');
  if (size > LIMIT[kind]) throw new HttpError(413, kind === 'image' ? 'Ảnh tối đa 10 MB' : 'Video tối đa 95 MB', 'too_big');
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM social_design_files WHERE job_id = ? AND round = ?').bind(j.id, j.round).first();
  if (n.n >= MAX_FILES_ROUND) throw new HttpError(400, `Mỗi vòng tối đa ${MAX_FILES_ROUND} file`, 'too_many');
  const q = new URL(request.url).searchParams;
  const label = String(q.get('label') || '').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 20) || String.fromCharCode(65 + n.n);
  const note = String(q.get('note') || '').slice(0, 1000);
  const name = String(q.get('name') || '').slice(0, 200) || `TK-${j.id}-v${j.round}-${label}.${TYPES[mime]}`;
  const b = crypto.getRandomValues(new Uint8Array(16));
  const key = `${[...b].map((x) => x.toString(16).padStart(2, '0')).join('')}.${TYPES[mime]}`;
  await env.MEDIA.put(key, request.body, { httpMetadata: { contentType: mime, cacheControl: 'public, max-age=31536000, immutable' } });
  const t = now();
  const media = await env.DB.prepare(
    "INSERT INTO social_media (r2_key, kind, mime, size, name, page_id, topic_id, source, note, created_by, created_at) VALUES (?,?,?,?,?,?,?,'ai',?,?,?) RETURNING *"
  ).bind(key, kind, mime, size, name, j.page_id, j.topic_id || null, `Cowork TK-${j.id} vòng ${j.round} phương án ${label}${note ? `: ${note}` : ''}`.slice(0, 1000), user.id, t).first();
  const f = await env.DB.prepare('INSERT INTO social_design_files (job_id, round, media_id, label, note, created_at) VALUES (?,?,?,?,?,?) RETURNING id')
    .bind(j.id, j.round, media.id, label, note, t).first();
  await audit(env, request, user.id, 'cowork_uploaded', `TK-${j.id} ${label}`, { media: media.id, size });
  return json({ file_id: f.id, media: shapeMedia(media), url: mediaUrl(request, key) }, 201);
}

// POST /api/cowork/jobs/:id/submit { note }
export async function coworkSubmit(request, env, user, id) {
  const j = await loadJob(env, user, id);
  mustHold(j, user);
  const b = await readJson(request);
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM social_design_files WHERE job_id = ? AND round = ?').bind(j.id, j.round).first();
  if (!n.n) throw new HttpError(400, 'Chưa tải file nào cho vòng này', 'no_files');
  const t = now();
  await env.DB.prepare("UPDATE social_design_jobs SET status = 'da_giao', worker_note = ?, claim_key = NULL, claim_until = NULL, delivered_at = ?, updated_at = ? WHERE id = ?")
    .bind(String(b.note || '').slice(0, 2000) || null, t, t, j.id).run();
  await audit(env, request, user.id, 'cowork_delivered', `TK-${j.id}`, { files: n.n, round: j.round });
  return json({ ok: true, files: n.n });
}

// POST /api/cowork/jobs/:id/release { reason }: trả việc (không làm được, thiếu ảnh...)
export async function coworkRelease(request, env, user, id) {
  const j = await loadJob(env, user, id);
  mustHold(j, user);
  const b = await readJson(request);
  const reason = String(b.reason || '').trim().slice(0, 1000);
  if (reason.length < 3) throw new HttpError(400, 'Vui lòng ghi lý do', 'empty');
  const t = now();
  // Trả việc kèm lý do: chuyển "Đã hủy" để không lặp lại mỗi lượt; nhân sự xem lý do và gửi lại nếu cần.
  await env.DB.prepare("UPDATE social_design_jobs SET status = 'huy', worker_note = ?, claim_key = NULL, claim_until = NULL, updated_at = ? WHERE id = ?").bind(`Cowork trả việc: ${reason}`, t, j.id).run();
  await audit(env, request, user.id, 'cowork_released', `TK-${j.id}`, { reason });
  return json({ ok: true });
}

// ---------- API cho nhân sự (đăng nhập) ----------
export async function jobsForContents(env, request, contentIds) {
  if (!contentIds.length) return {};
  const marks = contentIds.map(() => '?').join(',');
  const { results } = await env.DB.prepare(
    `SELECT j.*, c.message, c.status AS content_status, c.ai_meta, c.media_ids, c.scheduled_at, p.name AS page_name FROM social_design_jobs j JOIN social_content c ON c.id = j.content_id JOIN social_pages p ON p.id = j.page_id WHERE j.content_id IN (${marks})`
  ).bind(...contentIds).all();
  const files = await jobFiles(env, request, results.map((j) => j.id));
  return Object.fromEntries(results.map((j) => [j.content_id, shapeJob(j, files[j.id] || [])]));
}

async function staffJob(env, user, id) {
  if (user.role === 'agent') throw new HttpError(403, 'Không có quyền', 'forbidden');
  return loadJob(env, user, id);
}

// POST /api/design/request { content_id }: gửi một bài cho Cowork thiết kế (kể cả bài soạn trước ngày bật)
export async function requestDesign(request, env, user) {
  if (user.role === 'agent') throw new HttpError(403, 'Không có quyền', 'forbidden');
  const b = await readJson(request);
  const c = await env.DB.prepare('SELECT id, page_id, status, ai_meta FROM social_content WHERE id = ?').bind(Math.floor(Number(b.content_id))).first();
  if (!c || !(await allowedPageIds(env, user)).includes(c.page_id)) throw new HttpError(404, 'Không tìm thấy bài', 'not_found');
  if (!['pending', 'draft'].includes(c.status)) throw new HttpError(409, 'Chỉ gửi thiết kế cho bài chưa duyệt', 'bad_status');
  const settings = await getSetting(env, 'assistant', { pages: {} });
  if (!pageCfg(settings, c.page_id, true).design) throw new HttpError(400, 'Fanpage này chưa bật Cowork thiết kế', 'design_off');
  const m = parseJson(c.ai_meta) || {};
  const note = String(b.note || '').trim().slice(0, 1000) || null;
  const t = now();
  const kind = m.media_kind === 'video' ? 'video' : 'image';
  const ex = await env.DB.prepare('SELECT id, status, round FROM social_design_jobs WHERE content_id = ?').bind(c.id).first();
  if (ex && ex.status !== 'huy') throw new HttpError(409, 'Bài này đã có việc thiết kế', 'exists');
  if (ex) await env.DB.prepare("UPDATE social_design_jobs SET status = 'moi', round = round + 1, request_type = 'revise', request_note = ?, worker_note = NULL, requested_by = ?, updated_at = ? WHERE id = ?").bind(note, user.id, t, ex.id).run();
  else await env.DB.prepare("INSERT INTO social_design_jobs (content_id, page_id, kind, status, request_note, requested_by, created_at, updated_at) VALUES (?, ?, ?, 'moi', ?, ?, ?, ?)").bind(c.id, c.page_id, kind, note, user.id, t, t).run();
  await audit(env, request, user.id, 'design_requested', `Bài #${c.id}`, { note });
  return json({ ok: true }, 201);
}

// POST /api/design/:id/feedback { type: revise|more, note, want }: yêu cầu sửa hoặc thêm phương án, việc quay lại cho Cowork
export async function designFeedback(request, env, user, id) {
  const j = await staffJob(env, user, id);
  if (!OPEN_CONTENT.includes(j.content_status)) throw new HttpError(409, 'Bài đã duyệt hoặc đã đăng', 'bad_status');
  if (j.status === 'dang_lam') throw new HttpError(409, 'Cowork đang làm việc này, vui lòng chờ giao xong', 'busy');
  const b = await readJson(request);
  const type = b.type === 'more' ? 'more' : 'revise';
  const note = String(b.note || '').trim().slice(0, 1000);
  if (type === 'revise' && note.length < 3) throw new HttpError(400, 'Vui lòng ghi cần sửa gì', 'empty');
  const want = Math.min(4, Math.max(1, Math.floor(Number(b.want) || (type === 'more' ? 2 : 1))));
  const t = now();
  await env.DB.prepare("UPDATE social_design_jobs SET status = 'moi', round = round + 1, request_type = ?, request_note = ?, want = ?, worker_note = NULL, requested_by = ?, updated_at = ? WHERE id = ?")
    .bind(type, note || null, want, user.id, t, j.id).run();
  await audit(env, request, user.id, type === 'more' ? 'design_more' : 'design_revise', `TK-${j.id}`, { note, want });
  return json({ ok: true });
}

// POST /api/design/:id/use { file_ids: [] }: gắn hình đã chọn vào bài (thay hình cũ của bài)
export async function designUse(request, env, user, id) {
  const j = await staffJob(env, user, id);
  if (!OPEN_CONTENT.includes(j.content_status)) throw new HttpError(409, 'Bài đã duyệt hoặc đã đăng', 'bad_status');
  const b = await readJson(request);
  const want = [...new Set((Array.isArray(b.file_ids) ? b.file_ids : []).map(Number).filter(Boolean))];
  if (!want.length) throw new HttpError(400, 'Vui lòng chọn hình', 'empty');
  const { results } = await env.DB.prepare(`SELECT f.id, f.media_id, m.kind FROM social_design_files f JOIN social_media m ON m.id = f.media_id WHERE f.job_id = ? AND f.id IN (${want.map(() => '?').join(',')})`).bind(j.id, ...want).all();
  if (results.length !== want.length) throw new HttpError(400, 'Có hình không thuộc việc này', 'bad_file');
  const videos = results.filter((r) => r.kind === 'video').length;
  if (videos > 1 || (videos && results.length > 1)) throw new HttpError(400, 'Mỗi bài chỉ một video, và không kèm ảnh khác', 'bad_media');
  if (results.length > 10) throw new HttpError(400, 'Mỗi bài tối đa 10 ảnh', 'bad_media');
  const mediaIds = want.map((fid) => results.find((r) => r.id === fid).media_id);
  await env.DB.prepare('UPDATE social_content SET media_ids = ?, image_url = NULL, updated_at = ? WHERE id = ?').bind(JSON.stringify(mediaIds), now(), j.content_id).run();
  await audit(env, request, user.id, 'design_used', `TK-${j.id}`, { media: mediaIds, content: j.content_id });
  return json({ ok: true, media_ids: mediaIds });
}

// POST /api/design/:id/cancel
export async function designCancel(request, env, user, id) {
  const j = await staffJob(env, user, id);
  requireRole(user, 'owner', 'manager', 'editor');
  await env.DB.prepare("UPDATE social_design_jobs SET status = 'huy', claim_key = NULL, claim_until = NULL, worker_note = COALESCE(worker_note, 'Nhân sự hủy'), updated_at = ? WHERE id = ?").bind(now(), j.id).run();
  await audit(env, request, user.id, 'design_cancelled', `TK-${j.id}`);
  return json({ ok: true });
}

