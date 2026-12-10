// Kênh vệ tinh: quản lý các kênh nội dung riêng (ví dụ kênh hoạt hình "Cô Pham & Chú Bây") để tạo lượt xem tự nhiên,
// sau này chạy quảng cáo và dẫn người xem về trang bán dịch vụ.
// Mỗi kênh: tài khoản trên các nền tảng, trụ nội dung và lịch tuần, danh sách video (ý tưởng → đã đăng), số liệu từng bài,
// liên kết rút gọn /r/<mã> tự gắn UTM và đếm lượt bấm theo ngày. Số liệu lượt xem do nhân sự nhập (YouTube, TikTok
// không cho đọc số liệu kênh khác qua API miễn phí); lượt bấm liên kết hệ thống tự đếm.
import { HttpError, json, readJson, now } from '../lib/http.js';
import { requireRole } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { safeUrl } from './sources.js';

export const PLATFORMS = { facebook: 'Facebook', youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', zalo: 'Zalo', khac: 'Khác' };
export const CH_STATUS = { chuan_bi: 'Chuẩn bị', dang_chay: 'Đang chạy', tam_dung: 'Tạm dừng' };
export const ITEM_STATUS = { y_tuong: 'Ý tưởng', kich_ban: 'Có kịch bản', dang_lam: 'Đang dựng', cho_dang: 'Chờ đăng', da_dang: 'Đã đăng', bo: 'Bỏ' };
const MAX_CHANNELS = 30;
const SERIES_RATIO = 1.5; // quy tắc 1,5 lần: vượt trung bình kênh 1,5 lần thì làm thành series
const MIN_VIEWS = 200;    // dưới mức này số liệu chưa đủ để so

const staffOnly = (user) => { if (user.role === 'agent') throw new HttpError(403, 'Tài khoản Chăm sóc khách hàng không dùng mục này', 'forbidden'); };
const clean = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const text = (v, n) => String(v ?? '').trim().slice(0, n);
const int = (v) => { const n = Math.round(Number(String(v ?? '').replace(/[.,\s]/g, ''))); return Number.isFinite(n) && n > 0 ? Math.min(n, 2e9) : 0; };
const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

// Ngày theo giờ Việt Nam (UTC+7), dạng YYYY-MM-DD.
export const vnDay = (t = now()) => new Date((t + 7 * 3600) * 1000).toISOString().slice(0, 10);

export function slugify(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase().replace(/&/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'kenh';
}

// Trang đích mặc định: biến SAT_LANDING_URL, không có thì trang chủ của chính hệ thống.
export function defaultLanding(env, request) {
  return env.SAT_LANDING_URL || `${new URL(request.url).origin}/`;
}

// Đường dẫn đích kèm UTM (giữ UTM có sẵn trong link đích nếu nhân sự đã tự đặt).
export function withUtm(target, { channelSlug, platform, itemId }) {
  const u = new URL(target);
  const set = (k, v) => { if (v && !u.searchParams.has(k)) u.searchParams.set(k, v); };
  set('utm_source', 've-tinh');
  set('utm_medium', platform || 'social');
  set('utm_campaign', channelSlug);
  set('utm_content', itemId ? `video-${itemId}` : '');
  return u.toString();
}

// Trình đọc link tự động (xem trước link khi dán vào Facebook, Zalo...) không tính là lượt bấm.
const BOT_RE = /bot|crawl|spider|facebookexternalhit|facebookcatalog|meta-externalagent|zalo.*preview|slurp|preview|headless|curl|wget|python|okhttp|go-http/i;
export const isBot = (ua) => !ua || BOT_RE.test(ua);

function urlOrNull(v, env, msg = 'Đường dẫn không hợp lệ') {
  if (!clean(v, 500)) return null;
  try { return safeUrl(v, env).toString(); } catch { throw new HttpError(400, msg, 'bad_url'); }
}

async function loadChannel(env, id) {
  const c = await env.DB.prepare('SELECT * FROM social_sat_channels WHERE id = ?').bind(Number(id)).first();
  if (!c) throw new HttpError(404, 'Không tìm thấy kênh', 'not_found');
  return c;
}
async function loadItem(env, id) {
  const i = await env.DB.prepare('SELECT * FROM social_sat_items WHERE id = ?').bind(Number(id)).first();
  if (!i) throw new HttpError(404, 'Không tìm thấy video', 'not_found');
  return i;
}

function shapeChannel(c) {
  return { id: c.id, name: c.name, slug: c.slug, description: c.description, pillars: parse(c.pillars, []), schedule: parse(c.schedule, {}),
    landing_url: c.landing_url, status: c.status, note: c.note, created_at: c.created_at, updated_at: c.updated_at };
}

// Tổng hợp số liệu: theo bài, theo video, theo trụ; đánh dấu video vượt trung bình kênh 1,5 lần.
export function summarize(items, posts, links = [], clicks = [], t = now()) {
  const byItem = {};
  for (const p of posts) {
    const s = (byItem[p.item_id] ||= { views: 0, likes: 0, comments: 0, shares: 0, saves: 0, follows: 0, posts: 0 });
    for (const k of ['views', 'likes', 'comments', 'shares', 'saves', 'follows']) s[k] += p[k] || 0;
    s.posts++;
  }
  const per1k = (s) => (s.views >= MIN_VIEWS ? ((s.comments + s.shares) * 1000) / s.views : null);
  const scored = items.map((i) => ({ id: i.id, s: byItem[i.id] })).filter((x) => x.s && per1k(x.s) !== null);
  const avg = scored.length ? scored.reduce((n, x) => n + per1k(x.s), 0) / scored.length : null;
  const itemStats = {};
  for (const i of items) {
    const s = byItem[i.id] || { views: 0, likes: 0, comments: 0, shares: 0, saves: 0, follows: 0, posts: 0 };
    const e = per1k(s);
    itemStats[i.id] = { ...s, eng_per_1k: e === null ? null : Math.round(e * 10) / 10, series: e !== null && avg !== null && scored.length >= 3 && e >= avg * SERIES_RATIO };
  }
  const pillars = {};
  for (const i of items) {
    const s = itemStats[i.id];
    if (!s.posts) continue;
    const k = i.pillar || 0;
    const p = (pillars[k] ||= { pillar: k, videos: 0, views: 0, comments: 0, shares: 0, saves: 0, follows: 0 });
    p.videos++; p.views += s.views; p.comments += s.comments; p.shares += s.shares; p.saves += s.saves; p.follows += s.follows;
  }
  const pillarRows = Object.values(pillars).map((p) => ({ ...p, avg_views: Math.round(p.views / p.videos), eng_per_1k: p.views >= MIN_VIEWS ? Math.round(((p.comments + p.shares) * 10000) / p.views) / 10 : null }))
    .sort((a, b) => a.pillar - b.pillar);
  const d7 = vnDay(t - 6 * 86400); const d30 = vnDay(t - 29 * 86400);
  let c7 = 0; let c30 = 0; const daily = {};
  for (const c of clicks) {
    if (c.day >= d30) { c30 += c.n; daily[c.day] = (daily[c.day] || 0) + c.n; }
    if (c.day >= d7) c7 += c.n;
  }
  const tot = Object.values(byItem).reduce((a, s) => ({ views: a.views + s.views, comments: a.comments + s.comments, shares: a.shares + s.shares, follows: a.follows + s.follows }), { views: 0, comments: 0, shares: 0, follows: 0 });
  const counts = {};
  for (const i of items) counts[i.status] = (counts[i.status] || 0) + 1;
  return {
    itemStats, pillars: pillarRows, daily,
    totals: { ...tot, videos: items.length, posted: counts.da_dang || 0, counts, clicks_all: links.reduce((n, l) => n + l.clicks, 0), clicks_7: c7, clicks_30: c30, eng_avg_per_1k: avg === null ? null : Math.round(avg * 10) / 10 },
  };
}

async function channelData(env, ids) {
  if (!ids.length) return { accounts: [], items: [], posts: [], links: [], clicks: [] };
  const q = ids.map(() => '?').join(',');
  const since = vnDay(now() - 40 * 86400);
  const [a, i, p, l, c] = await env.DB.batch([
    env.DB.prepare(`SELECT a.*, p.name AS page_name, p.followers_count AS page_followers, p.stats_at AS page_stats_at FROM social_sat_accounts a LEFT JOIN social_pages p ON p.id = a.page_id WHERE a.channel_id IN (${q}) ORDER BY a.id`).bind(...ids),
    env.DB.prepare(`SELECT * FROM social_sat_items WHERE channel_id IN (${q}) ORDER BY COALESCE(plan_date, '9999'), id`).bind(...ids),
    env.DB.prepare(`SELECT p.* FROM social_sat_posts p JOIN social_sat_items i ON i.id = p.item_id WHERE i.channel_id IN (${q}) ORDER BY p.posted_at`).bind(...ids),
    env.DB.prepare(`SELECT * FROM social_sat_links WHERE channel_id IN (${q}) ORDER BY id DESC`).bind(...ids),
    env.DB.prepare(`SELECT k.link_id, k.day, k.n, l.channel_id FROM social_sat_clicks k JOIN social_sat_links l ON l.id = k.link_id WHERE l.channel_id IN (${q}) AND k.day >= ?`).bind(...ids, since),
  ]);
  return { accounts: a.results, items: i.results, posts: p.results, links: l.results, clicks: c.results };
}

const shortUrl = (request, code) => `${new URL(request.url).origin}/r/${code}`;
const shapeLink = (request, l) => ({ id: l.id, code: l.code, short_url: shortUrl(request, l.code), channel_id: l.channel_id, item_id: l.item_id, platform: l.platform, label: l.label, target_url: l.target_url, clicks: l.clicks, last_click_at: l.last_click_at, created_at: l.created_at });

// GET /api/satellite: danh sách kênh kèm số liệu tổng.
export async function listChannels(request, env, user) {
  staffOnly(user);
  const { results } = await env.DB.prepare("SELECT * FROM social_sat_channels ORDER BY CASE status WHEN 'dang_chay' THEN 0 WHEN 'chuan_bi' THEN 1 ELSE 2 END, name").all();
  const d = await channelData(env, results.map((c) => c.id));
  const today = vnDay(); const week = vnDay(now() + 6 * 86400);
  const channels = results.map((c) => {
    const own = (k) => d[k].filter((x) => x.channel_id === c.id);
    const items = own('items');
    const ids = new Set(items.map((i) => i.id));
    const sum = summarize(items, d.posts.filter((p) => ids.has(p.item_id)), own('links'), own('clicks'));
    return { ...shapeChannel(c), accounts: own('accounts'), totals: sum.totals,
      upcoming: items.filter((i) => i.plan_date && i.plan_date >= today && i.plan_date <= week && i.status !== 'da_dang' && i.status !== 'bo').map((i) => ({ id: i.id, code: i.code, title: i.title, plan_date: i.plan_date, status: i.status })) };
  });
  return json({ channels, can_edit: user.role === 'owner' || user.role === 'manager', platforms: PLATFORMS, statuses: CH_STATUS, item_statuses: ITEM_STATUS, default_landing: defaultLanding(env, request) });
}

// GET /api/satellite/channels/:id: chi tiết một kênh.
export async function getChannel(request, env, user, id) {
  staffOnly(user);
  const c = await loadChannel(env, id);
  const d = await channelData(env, [c.id]);
  const sum = summarize(d.items, d.posts, d.links, d.clicks);
  const postsBy = {};
  for (const p of d.posts) (postsBy[p.item_id] ||= []).push(p);
  const items = d.items.map((i) => ({ ...i, posts: postsBy[i.id] || [], stats: sum.itemStats[i.id] }));
  const pages = (await env.DB.prepare("SELECT id, name FROM social_pages WHERE status != 'disconnected' ORDER BY name").all().catch(() => ({ results: [] }))).results;
  return json({ channel: shapeChannel(c), accounts: d.accounts, items, links: d.links.map((l) => shapeLink(request, l)), pillars: sum.pillars, daily: sum.daily, totals: sum.totals,
    pages, can_edit: user.role === 'owner' || user.role === 'manager', platforms: PLATFORMS, statuses: CH_STATUS, item_statuses: ITEM_STATUS, default_landing: defaultLanding(env, request) });
}

function readChannel(body, env) {
  const name = clean(body.name, 120);
  if (name.length < 2) throw new HttpError(400, 'Vui lòng nhập tên kênh', 'bad_name');
  const pillars = (Array.isArray(body.pillars) ? body.pillars : String(body.pillars ?? '').split('\n')).map((p) => clean(p, 120)).filter(Boolean).slice(0, 12);
  const schedule = {};
  if (body.schedule && typeof body.schedule === 'object') for (let d = 1; d <= 7; d++) { const v = clean(body.schedule[d], 160); if (v) schedule[d] = v; }
  const status = CH_STATUS[body.status] ? body.status : 'chuan_bi';
  return { name, description: text(body.description, 2000) || null, pillars: JSON.stringify(pillars), schedule: JSON.stringify(schedule),
    landing_url: urlOrNull(body.landing_url, env, 'Trang đích không hợp lệ'), status, note: text(body.note, 2000) || null };
}

async function uniqueSlug(env, base, exceptId = 0) {
  let slug = base; let n = 2;
  while (await env.DB.prepare('SELECT 1 FROM social_sat_channels WHERE slug = ? AND id != ?').bind(slug, exceptId).first()) slug = `${base}-${n++}`;
  return slug;
}

// POST /api/satellite/channels
export async function createChannel(request, env, user) {
  requireRole(user, 'owner', 'manager');
  const c = readChannel(await readJson(request), env);
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM social_sat_channels').first();
  if (n.n >= MAX_CHANNELS) throw new HttpError(400, `Tối đa ${MAX_CHANNELS} kênh`, 'too_many');
  const t = now();
  const slug = await uniqueSlug(env, slugify(c.name));
  const row = await env.DB.prepare('INSERT INTO social_sat_channels (name, slug, description, pillars, schedule, landing_url, status, note, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING id')
    .bind(c.name, slug, c.description, c.pillars, c.schedule, c.landing_url, c.status, c.note, user.id, t, t).first();
  await audit(env, request, user.id, 'sat_channel_added', c.name, { id: row.id });
  return json({ id: row.id, slug }, 201);
}

// PATCH /api/satellite/channels/:id
export async function updateChannel(request, env, user, id) {
  requireRole(user, 'owner', 'manager');
  const old = await loadChannel(env, id);
  const c = readChannel(await readJson(request), env);
  await env.DB.prepare('UPDATE social_sat_channels SET name = ?, description = ?, pillars = ?, schedule = ?, landing_url = ?, status = ?, note = ?, updated_at = ? WHERE id = ?')
    .bind(c.name, c.description, c.pillars, c.schedule, c.landing_url, c.status, c.note, now(), old.id).run();
  await audit(env, request, user.id, 'sat_channel_updated', c.name, { id: old.id, status: c.status });
  return json({ ok: true });
}

// DELETE /api/satellite/channels/:id: chỉ Chủ hệ thống; xóa kèm tài khoản, video, số liệu, liên kết.
export async function deleteChannel(request, env, user, id) {
  requireRole(user, 'owner');
  const c = await loadChannel(env, id);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM social_sat_clicks WHERE link_id IN (SELECT id FROM social_sat_links WHERE channel_id = ?)').bind(c.id),
    env.DB.prepare('DELETE FROM social_sat_links WHERE channel_id = ?').bind(c.id),
    env.DB.prepare('DELETE FROM social_sat_posts WHERE item_id IN (SELECT id FROM social_sat_items WHERE channel_id = ?)').bind(c.id),
    env.DB.prepare('DELETE FROM social_sat_items WHERE channel_id = ?').bind(c.id),
    env.DB.prepare('DELETE FROM social_sat_accounts WHERE channel_id = ?').bind(c.id),
    env.DB.prepare('DELETE FROM social_sat_channels WHERE id = ?').bind(c.id),
  ]);
  await audit(env, request, user.id, 'sat_channel_removed', c.name, { id: c.id });
  return json({ ok: true });
}

function readAccount(body, env) {
  const platform = PLATFORMS[body.platform] ? body.platform : null;
  if (!platform) throw new HttpError(400, 'Vui lòng chọn nền tảng', 'bad_platform');
  const pageId = clean(body.page_id, 30) || null;
  if (pageId && !/^\d{1,25}$/.test(pageId)) throw new HttpError(400, 'Fanpage không hợp lệ', 'bad_page');
  return { platform, name: clean(body.name, 120) || null, url: urlOrNull(body.url, env, 'Link tài khoản không hợp lệ'), page_id: platform === 'facebook' ? pageId : null,
    followers: body.followers === '' || body.followers === undefined || body.followers === null ? null : int(body.followers) };
}

async function checkPage(env, pageId) {
  if (pageId && !(await env.DB.prepare('SELECT 1 FROM social_pages WHERE id = ?').bind(pageId).first())) throw new HttpError(400, 'Fanpage chưa kết nối với hệ thống', 'bad_page');
}

// POST /api/satellite/channels/:id/accounts
export async function addAccount(request, env, user, id) {
  requireRole(user, 'owner', 'manager');
  const c = await loadChannel(env, id);
  const a = readAccount(await readJson(request), env);
  await checkPage(env, a.page_id);
  const t = now();
  const row = await env.DB.prepare('INSERT INTO social_sat_accounts (channel_id, platform, name, url, page_id, followers, followers_at, created_at) VALUES (?,?,?,?,?,?,?,?) RETURNING id')
    .bind(c.id, a.platform, a.name, a.url, a.page_id, a.followers, a.followers === null ? null : t, t).first();
  await audit(env, request, user.id, 'sat_account_added', c.name, { id: row.id, platform: a.platform });
  return json({ id: row.id }, 201);
}

// PATCH /api/satellite/accounts/:id: Biên tập viên được cập nhật số người theo dõi.
export async function updateAccount(request, env, user, id) {
  staffOnly(user);
  const old = await env.DB.prepare('SELECT * FROM social_sat_accounts WHERE id = ?').bind(Number(id)).first();
  if (!old) throw new HttpError(404, 'Không tìm thấy tài khoản', 'not_found');
  const body = await readJson(request);
  const mgr = user.role === 'owner' || user.role === 'manager';
  const a = mgr ? readAccount({ platform: old.platform, ...body }, env) : { ...old, followers: int(body.followers) };
  if (mgr) await checkPage(env, a.page_id);
  const t = now();
  await env.DB.prepare('UPDATE social_sat_accounts SET platform = ?, name = ?, url = ?, page_id = ?, followers = ?, followers_at = ? WHERE id = ?')
    .bind(a.platform, a.name, a.url, a.page_id, a.followers, a.followers === old.followers ? old.followers_at : t, old.id).run();
  await audit(env, request, user.id, 'sat_account_updated', String(old.channel_id), { id: old.id, followers: a.followers });
  return json({ ok: true });
}

// DELETE /api/satellite/accounts/:id
export async function deleteAccount(request, env, user, id) {
  requireRole(user, 'owner', 'manager');
  const old = await env.DB.prepare('SELECT * FROM social_sat_accounts WHERE id = ?').bind(Number(id)).first();
  if (!old) throw new HttpError(404, 'Không tìm thấy tài khoản', 'not_found');
  await env.DB.batch([
    env.DB.prepare('UPDATE social_sat_posts SET account_id = NULL WHERE account_id = ?').bind(old.id),
    env.DB.prepare('DELETE FROM social_sat_accounts WHERE id = ?').bind(old.id),
  ]);
  await audit(env, request, user.id, 'sat_account_removed', String(old.channel_id), { id: old.id, platform: old.platform });
  return json({ ok: true });
}

function readItem(body) {
  const title = clean(body.title, 200);
  if (title.length < 2) throw new HttpError(400, 'Vui lòng nhập tên video', 'bad_title');
  const plan = clean(body.plan_date, 10);
  if (plan && !/^\d{4}-\d{2}-\d{2}$/.test(plan)) throw new HttpError(400, 'Ngày dự kiến không hợp lệ', 'bad_date');
  const pillar = Number(body.pillar) || null;
  return { code: clean(body.code, 20) || null, title, pillar: pillar && pillar > 0 && pillar <= 12 ? pillar : null, style: clean(body.style, 120) || null, hook: clean(body.hook, 300) || null,
    status: ITEM_STATUS[body.status] ? body.status : 'y_tuong', plan_date: plan || null, script: text(body.script, 20000) || null, media_note: text(body.media_note, 1000) || null };
}

// POST /api/satellite/channels/:id/items
export async function addItem(request, env, user, id) {
  staffOnly(user);
  const c = await loadChannel(env, id);
  const i = readItem(await readJson(request));
  const t = now();
  const row = await env.DB.prepare('INSERT INTO social_sat_items (channel_id, code, title, pillar, style, hook, status, plan_date, script, media_note, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id')
    .bind(c.id, i.code, i.title, i.pillar, i.style, i.hook, i.status, i.plan_date, i.script, i.media_note, user.id, t, t).first();
  await audit(env, request, user.id, 'sat_item_added', i.title, { id: row.id, channel: c.id });
  return json({ id: row.id }, 201);
}

// PATCH /api/satellite/items/:id
export async function updateItem(request, env, user, id) {
  staffOnly(user);
  const old = await loadItem(env, id);
  const i = readItem(await readJson(request));
  await env.DB.prepare('UPDATE social_sat_items SET code = ?, title = ?, pillar = ?, style = ?, hook = ?, status = ?, plan_date = ?, script = ?, media_note = ?, updated_at = ? WHERE id = ?')
    .bind(i.code, i.title, i.pillar, i.style, i.hook, i.status, i.plan_date, i.script, i.media_note, now(), old.id).run();
  await audit(env, request, user.id, 'sat_item_updated', i.title, { id: old.id, status: i.status });
  return json({ ok: true });
}

// DELETE /api/satellite/items/:id: Chủ hệ thống, Quản lý.
export async function deleteItem(request, env, user, id) {
  requireRole(user, 'owner', 'manager');
  const old = await loadItem(env, id);
  await env.DB.batch([
    env.DB.prepare('UPDATE social_sat_links SET item_id = NULL WHERE item_id = ?').bind(old.id),
    env.DB.prepare('DELETE FROM social_sat_posts WHERE item_id = ?').bind(old.id),
    env.DB.prepare('DELETE FROM social_sat_items WHERE id = ?').bind(old.id),
  ]);
  await audit(env, request, user.id, 'sat_item_removed', old.title, { id: old.id });
  return json({ ok: true });
}

async function readPost(body, env, item) {
  let accountId = Number(body.account_id) || null;
  let platform = PLATFORMS[body.platform] ? body.platform : null;
  if (accountId) {
    const a = await env.DB.prepare('SELECT * FROM social_sat_accounts WHERE id = ? AND channel_id = ?').bind(accountId, item.channel_id).first();
    if (!a) throw new HttpError(400, 'Tài khoản không thuộc kênh này', 'bad_account');
    platform = a.platform;
  }
  if (!platform) throw new HttpError(400, 'Vui lòng chọn tài khoản hoặc nền tảng', 'bad_platform');
  const day = clean(body.posted_date, 10);
  if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new HttpError(400, 'Ngày đăng không hợp lệ', 'bad_date');
  return { account_id: accountId, platform, url: urlOrNull(body.url, env, 'Link bài đăng không hợp lệ'), posted_at: day ? Math.floor(Date.parse(`${day}T12:00:00+07:00`) / 1000) : now(),
    views: int(body.views), likes: int(body.likes), comments: int(body.comments), shares: int(body.shares), saves: int(body.saves), follows: int(body.follows) };
}

// POST /api/satellite/items/:id/posts: ghi nhận video đã đăng trên một nền tảng, video chuyển sang "Đã đăng".
export async function addPost(request, env, user, id) {
  staffOnly(user);
  const item = await loadItem(env, id);
  const p = await readPost(await readJson(request), env, item);
  const t = now();
  const [row] = await env.DB.batch([
    env.DB.prepare('INSERT INTO social_sat_posts (item_id, account_id, platform, url, posted_at, views, likes, comments, shares, saves, follows, metrics_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id')
      .bind(item.id, p.account_id, p.platform, p.url, p.posted_at, p.views, p.likes, p.comments, p.shares, p.saves, p.follows, t, t),
    env.DB.prepare("UPDATE social_sat_items SET status = 'da_dang', plan_date = COALESCE(plan_date, ?), updated_at = ? WHERE id = ?").bind(vnDay(p.posted_at), t, item.id),
  ]);
  await audit(env, request, user.id, 'sat_post_added', item.title, { id: row.results[0].id, platform: p.platform });
  return json({ id: row.results[0].id }, 201);
}

// PATCH /api/satellite/posts/:id: cập nhật số liệu.
export async function updatePost(request, env, user, id) {
  staffOnly(user);
  const old = await env.DB.prepare('SELECT * FROM social_sat_posts WHERE id = ?').bind(Number(id)).first();
  if (!old) throw new HttpError(404, 'Không tìm thấy bài đăng', 'not_found');
  const item = await loadItem(env, old.item_id);
  const { account_id, platform, url, views, likes, comments, shares, saves, follows } = old;
  const p = await readPost({ account_id, platform, url, views, likes, comments, shares, saves, follows, posted_date: vnDay(old.posted_at || now()), ...(await readJson(request)) }, env, item);
  await env.DB.prepare('UPDATE social_sat_posts SET account_id = ?, platform = ?, url = ?, posted_at = ?, views = ?, likes = ?, comments = ?, shares = ?, saves = ?, follows = ?, metrics_at = ? WHERE id = ?')
    .bind(p.account_id, p.platform, p.url, p.posted_at, p.views, p.likes, p.comments, p.shares, p.saves, p.follows, now(), old.id).run();
  await audit(env, request, user.id, 'sat_post_updated', item.title, { id: old.id, views: p.views });
  return json({ ok: true });
}

// DELETE /api/satellite/posts/:id
export async function deletePost(request, env, user, id) {
  requireRole(user, 'owner', 'manager');
  const old = await env.DB.prepare('SELECT * FROM social_sat_posts WHERE id = ?').bind(Number(id)).first();
  if (!old) throw new HttpError(404, 'Không tìm thấy bài đăng', 'not_found');
  await env.DB.prepare('DELETE FROM social_sat_posts WHERE id = ?').bind(old.id).run();
  await audit(env, request, user.id, 'sat_post_removed', String(old.item_id), { id: old.id });
  return json({ ok: true });
}

const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
function newCode(n = 6) {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return [...b].map((x) => CODE_CHARS[x % CODE_CHARS.length]).join('');
}

// POST /api/satellite/channels/:id/links: tạo liên kết rút gọn /r/<mã> đếm lượt bấm.
export async function addLink(request, env, user, id) {
  staffOnly(user);
  const c = await loadChannel(env, id);
  const body = await readJson(request);
  const target = urlOrNull(body.target_url, env, 'Trang đích không hợp lệ') || c.landing_url || defaultLanding(env, request);
  let itemId = Number(body.item_id) || null;
  if (itemId && !(await env.DB.prepare('SELECT 1 FROM social_sat_items WHERE id = ? AND channel_id = ?').bind(itemId, c.id).first())) itemId = null;
  const platform = PLATFORMS[body.platform] ? body.platform : null;
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM social_sat_links WHERE channel_id = ?').bind(c.id).first();
  if (n.n >= 300) throw new HttpError(400, 'Mỗi kênh tối đa 300 liên kết', 'too_many');
  let row = null;
  for (let k = 0; k < 5 && !row; k++) {
    row = await env.DB.prepare('INSERT INTO social_sat_links (code, channel_id, item_id, platform, label, target_url, created_by, created_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(code) DO NOTHING RETURNING *')
      .bind(newCode(), c.id, itemId, platform, clean(body.label, 120) || null, target, user.id, now()).first();
  }
  if (!row) throw new HttpError(500, 'Không tạo được mã, vui lòng thử lại', 'code_failed');
  await audit(env, request, user.id, 'sat_link_added', c.name, { id: row.id, code: row.code });
  return json({ link: shapeLink(request, row) }, 201);
}

// DELETE /api/satellite/links/:id
export async function deleteLink(request, env, user, id) {
  requireRole(user, 'owner', 'manager');
  const l = await env.DB.prepare('SELECT * FROM social_sat_links WHERE id = ?').bind(Number(id)).first();
  if (!l) throw new HttpError(404, 'Không tìm thấy liên kết', 'not_found');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM social_sat_clicks WHERE link_id = ?').bind(l.id),
    env.DB.prepare('DELETE FROM social_sat_links WHERE id = ?').bind(l.id),
  ]);
  await audit(env, request, user.id, 'sat_link_removed', l.code, { id: l.id });
  return json({ ok: true });
}

// GET /r/:code (công khai): chuyển tới trang đích kèm UTM, đếm lượt bấm theo ngày (bỏ qua trình đọc link tự động).
export async function redirect(request, env, code) {
  if (!/^[a-z0-9]{4,12}$/.test(code || '')) return new Response('Liên kết không tồn tại', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  const l = await env.DB.prepare('SELECT l.*, c.slug FROM social_sat_links l JOIN social_sat_channels c ON c.id = l.channel_id WHERE l.code = ?').bind(code).first();
  if (!l) return new Response('Liên kết không tồn tại', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  if (request.method === 'GET' && !isBot(request.headers.get('user-agent'))) {
    const t = now();
    await env.DB.batch([
      env.DB.prepare('UPDATE social_sat_links SET clicks = clicks + 1, last_click_at = ? WHERE id = ?').bind(t, l.id),
      env.DB.prepare('INSERT INTO social_sat_clicks (link_id, day, n) VALUES (?, ?, 1) ON CONFLICT(link_id, day) DO UPDATE SET n = n + 1').bind(l.id, vnDay(t)),
    ]);
  }
  return new Response(null, { status: 302, headers: { location: withUtm(l.target_url, { channelSlug: l.slug, platform: l.platform, itemId: l.item_id }), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer-when-downgrade' } });
}

// Kênh mẫu "Cô Pham & Chú Bây" theo bản thuyết minh 8 trụ nội dung và kịch bản V10–V15 (chỉ tạo khi chưa có).
export const COPHAM = {
  name: 'Cô Pham & Chú Bây',
  description: 'Kênh hoạt hình kể chuyện vườn cho bà con: Cô Pham (kỹ sư trẻ) và Chú Bây (nông dân lâu năm). Tạo lượt xem tự nhiên, giữ chân người xem, sau đó chạy quảng cáo và dẫn về trang dịch vụ FarmBase. Mỗi video xuất 16:9 (YouTube, Facebook) và 9:16 (Reels, TikTok, Shorts).',
  pillars: ['Hiểu cây, thương cây (dinh dưỡng, đất, nước, thời tiết)', 'Côn trùng, dịch hại, sâu bệnh', 'Đời sống vui bên vườn', 'Cha mẹ, con cái và chuyện kế nghiệp',
    'Công nghệ trong vườn: góc nhìn người già, người trẻ', 'Người lớn kể chuyện quê hương, vùng nguyên liệu', 'Cô Pham Chú Bây phiêu du ký', 'Hook có cá tính và cảm xúc (chạy qua mọi video)'],
  schedule: { 1: 'Trụ 1 · Hiểu cây: kiến thức hữu ích, dễ lưu', 2: 'Trụ 2 · Sâu bệnh: bám mùa vụ, thời tiết', 3: 'Trụ 3 · Đời sống: nhẹ nhàng giữa tuần', 4: 'Trụ 5 · Công nghệ: một việc nhỏ dễ làm',
    5: 'Trụ 4 · Gia đình, kế nghiệp: đăng tối', 6: 'Trụ 6–7 · Quê hương, Phiêu du ký: tập series', 7: 'Hỏi đáp từ bình luận' },
  items: [
    { code: 'V10', title: 'Cây nhà tui biết nói!', pillar: 1, style: 'Hoạt hình phẳng nhân hóa', hook: 'Cây nhà tui biết nói đó, bà con tin không?' },
    { code: 'V11', title: 'Liên minh bí mật trong vườn: kiến và rệp sáp', pillar: 2, style: 'Phim tài liệu thiên nhiên' },
    { code: 'V12', title: '5 giờ sáng ở vườn Chú Bây', pillar: 3, style: 'Lo-fi đời thường' },
    { code: 'V13', title: 'Vườn này... để lại cho ai?', pillar: 4, style: 'Màu nước vẽ tay' },
    { code: 'V14', title: 'Ông đấu với cháu: kinh nghiệm hay cảm biến?', pillar: 5, style: 'Gameshow, Đúng hay sai' },
    { code: 'V15', title: 'Phiêu du ký, tập 1: Xứ cà phê', pillar: 7, style: 'Bản đồ phiêu lưu' },
  ],
};

// POST /api/satellite/seed: tạo kênh mẫu Cô Pham & Chú Bây (trạng thái Chuẩn bị, 6 video có kịch bản).
export async function seedCoPham(request, env, user) {
  requireRole(user, 'owner', 'manager');
  if (await env.DB.prepare('SELECT 1 FROM social_sat_channels WHERE slug = ?').bind(slugify(COPHAM.name)).first()) throw new HttpError(409, 'Kênh Cô Pham & Chú Bây đã có', 'exists');
  const t = now();
  const ch = await env.DB.prepare('INSERT INTO social_sat_channels (name, slug, description, pillars, schedule, landing_url, status, note, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING id')
    .bind(COPHAM.name, slugify(COPHAM.name), COPHAM.description, JSON.stringify(COPHAM.pillars), JSON.stringify(COPHAM.schedule), null, 'chuan_bi',
      'Kịch bản V10–V15, ảnh đại diện, ảnh bìa nằm trong thư mục dự án KenhCoPhamChuBay. Không nêu số hộ, diện tích của FarmBase trong video. Liên hệ: hotline 0944 374 068.', user.id, t, t).first();
  await env.DB.batch(COPHAM.items.map((i) => env.DB.prepare("INSERT INTO social_sat_items (channel_id, code, title, pillar, style, hook, status, media_note, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,'kich_ban',?,?,?,?)")
    .bind(ch.id, i.code, i.title, i.pillar, i.style, i.hook || null, `KenhCoPhamChuBay/${i.code}_…_kich-ban.md`, user.id, t, t)));
  await audit(env, request, user.id, 'sat_channel_added', COPHAM.name, { id: ch.id, seed: true });
  return json({ id: ch.id }, 201);
}

// GET /api/satellite/items?from=YYYY-MM-DD&days=28: lịch video của mọi kênh (kèm video chưa có ngày, chưa đăng).
export async function listItems(request, env, user) {
  staffOnly(user);
  const q = new URL(request.url).searchParams;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(q.get('from') || '') ? q.get('from') : vnDay(now() - 7 * 86400);
  const days = Math.min(Math.max(Number(q.get('days')) || 35, 1), 120);
  const to = new Date(Date.parse(`${from}T00:00:00Z`) + (days - 1) * 86400e3).toISOString().slice(0, 10);
  const { results } = await env.DB.prepare(`SELECT i.id, i.channel_id, i.code, i.title, i.pillar, i.style, i.status, i.plan_date, c.name AS channel_name,
      (SELECT COALESCE(SUM(views), 0) FROM social_sat_posts p WHERE p.item_id = i.id) AS views
    FROM social_sat_items i JOIN social_sat_channels c ON c.id = i.channel_id
    WHERE (i.plan_date BETWEEN ? AND ?) OR (i.plan_date IS NULL AND i.status NOT IN ('da_dang','bo'))
    ORDER BY COALESCE(i.plan_date, '9999'), c.name, i.id LIMIT 500`).bind(from, to).all();
  return json({ from, to, today: vnDay(), items: results, item_statuses: ITEM_STATUS });
}
