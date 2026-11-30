// API mở và máy chủ MCP cho hệ thống bên ngoài (phần mềm khác, Claude Code, Claude Desktop, n8n, Make...).
//  - Gọi bằng mã API (Bearer fbk_...), Chủ hệ thống tạo trên trang "Kết nối API, MCP"; chỉ lưu SHA-256 của mã.
//  - Hai quyền: 'api_read' (chỉ đọc) và 'api_write' (đọc, tạo bài chờ duyệt, thêm tài liệu vào kho kiến thức).
//  - Mã có thể giới hạn theo Fanpage (lưu ở social_settings 'api_key:<id>'); không giới hạn thì theo quyền người tạo mã.
//  - Mã API không bao giờ đăng bài, duyệt bài, gửi tin nhắn hay xóa dữ liệu: bài tạo qua API luôn ở trạng thái chờ duyệt.
//  - Mã API chỉ mở các đường dẫn /api/v1/* và /api/mcp; cookie đăng nhập không mở được nhóm này.
import { HttpError, json, readJson, now } from '../lib/http.js';
import { allowedPageIds, requireRole } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { parseJson } from '../lib/ai.js';
import { loadTopics } from './topics.js';
import * as content from './content.js';
import * as topics from './topics.js';

export const API_SCOPES = { api_read: 'Chỉ đọc', api_write: 'Đọc và tạo bài chờ duyệt' };
const MAX_KEYS = 10;
const cut = (s, n) => { const t = String(s || '').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };

// ---------- Mã API ----------
async function keyPages(env, keyId) {
  const row = await env.DB.prepare('SELECT value FROM social_settings WHERE key = ?').bind(`api_key:${keyId}`).first();
  const v = parseJson(row?.value || '') || {};
  return Array.isArray(v.pages) && v.pages.length ? v.pages.map(String) : null;
}

// Trả về "tài khoản API": quyền Biên tập viên (không duyệt, không đăng), chỉ thấy Fanpage của mã.
export async function apiUser(env, request, level = 'read') {
  const h = request.headers.get('authorization') || '';
  const m = h.match(/^Bearer\s+(fbk_[A-Za-z0-9_-]{20,})$/);
  if (!m) throw new HttpError(401, 'Thiếu mã API (Authorization: Bearer fbk_...)', 'no_key');
  const row = await env.DB.prepare(
    `SELECT k.id AS key_id, k.name AS key_name, k.scope, k.last_used_at, u.id, u.email, u.name, u.role, u.status
     FROM social_api_keys k JOIN social_users u ON u.id = k.user_id WHERE k.key_hash = ? AND k.revoked_at IS NULL AND k.scope IN ('api_read','api_write')`
  ).bind(await sha256(m[1])).first();
  if (!row || row.status !== 'active') throw new HttpError(401, 'Mã API không hợp lệ hoặc đã bị thu hồi', 'bad_key');
  if (level === 'write' && row.scope !== 'api_write') throw new HttpError(403, 'Mã API này chỉ có quyền đọc', 'read_only');
  const t = now();
  if (!row.last_used_at || t - row.last_used_at > 300) await env.DB.prepare('UPDATE social_api_keys SET last_used_at = ? WHERE id = ?').bind(t, row.key_id).run().catch(() => {});
  const own = await allowedPageIds(env, row);
  const lim = await keyPages(env, row.key_id);
  return {
    id: row.id, email: row.email, name: row.name, status: row.status, role: row.role === 'agent' ? 'agent' : 'editor',
    api_key: { id: row.key_id, name: row.key_name, scope: row.scope },
    api_pages: lim ? own.filter((p) => lim.includes(p)) : own,
  };
}

// GET /api/api-keys (Chủ hệ thống)
export async function listApiKeys(request, env, user) {
  requireRole(user, 'owner');
  const { results } = await env.DB.prepare(
    "SELECT k.id, k.name, k.prefix, k.scope, k.created_at, k.last_used_at, k.revoked_at, u.name AS user_name FROM social_api_keys k JOIN social_users u ON u.id = k.user_id WHERE k.scope IN ('api_read','api_write') ORDER BY k.id DESC LIMIT 50"
  ).all();
  for (const r of results) r.page_ids = await keyPages(env, r.id);
  const { results: pages } = await env.DB.prepare("SELECT id, name FROM social_pages WHERE status != 'disconnected' ORDER BY name").all();
  return json({ items: results, pages, scopes: API_SCOPES });
}

// POST /api/api-keys { name, scope: api_read|api_write, page_ids[] }: chỉ hiện mã gốc một lần
export async function createApiKey(request, env, user) {
  requireRole(user, 'owner');
  const b = await readJson(request);
  const name = String(b.name || '').trim().slice(0, 80);
  if (!name) throw new HttpError(400, 'Vui lòng đặt tên cho mã (ví dụ: tên phần mềm hoặc đối tác dùng mã)', 'no_name');
  const scope = b.scope === 'api_write' ? 'api_write' : 'api_read';
  const all = await allowedPageIds(env, user);
  const pages = [...new Set((Array.isArray(b.page_ids) ? b.page_ids : []).map(String))];
  if (pages.some((p) => !all.includes(p))) throw new HttpError(400, 'Có Fanpage không hợp lệ', 'bad_page');
  const active = await env.DB.prepare("SELECT COUNT(*) AS n FROM social_api_keys WHERE revoked_at IS NULL AND scope IN ('api_read','api_write')").first();
  if (active.n >= MAX_KEYS) throw new HttpError(400, `Tối đa ${MAX_KEYS} mã API đang dùng, vui lòng thu hồi bớt mã cũ`, 'too_many');
  const key = `fbk_${randomToken(24)}`;
  const t = now();
  const row = await env.DB.prepare('INSERT INTO social_api_keys (name, key_hash, prefix, scope, user_id, created_at) VALUES (?,?,?,?,?,?) RETURNING id')
    .bind(name, await sha256(key), key.slice(0, 10), scope, user.id, t).first();
  if (pages.length) {
    await env.DB.prepare('INSERT INTO social_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
      .bind(`api_key:${row.id}`, JSON.stringify({ pages }), t).run();
  }
  await audit(env, request, user.id, 'api_key_created', name, { id: row.id, scope, pages: pages.length ? pages : 'all' });
  return json({ id: row.id, key, name, scope }, 201);
}

// POST /api/api-keys/:id/revoke
export async function revokeApiKey(request, env, user, id) {
  requireRole(user, 'owner');
  const r = await env.DB.prepare("UPDATE social_api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL AND scope IN ('api_read','api_write') RETURNING name").bind(now(), Number(id)).first();
  if (!r) throw new HttpError(404, 'Không tìm thấy mã hoặc mã đã thu hồi', 'not_found');
  await audit(env, request, user.id, 'api_key_revoked', r.name, { id: Number(id) });
  return json({ ok: true });
}

// ---------- Nghiệp vụ dùng chung cho REST và MCP ----------
const POST_FIELDS = 'c.id, c.page_id, p.name AS page_name, c.message, c.link, c.status, c.scheduled_at, c.published_at, c.fb_post_id, c.reject_reason, c.created_at, c.updated_at';
const STATUSES = ['draft', 'pending', 'scheduled', 'published', 'rejected', 'failed', 'cancelled'];
const marks = (a) => a.map(() => '?').join(',');
function pageOf(user, pid) {
  const id = String(pid || '');
  if (!id || !user.api_pages.includes(id)) throw new HttpError(404, 'Không tìm thấy Fanpage hoặc mã API không được dùng Fanpage này', 'not_found');
  return id;
}
// Gọi lại API nội bộ với dữ liệu đã kiểm tra (dùng chung kiểm tra quyền, quy tắc và nhật ký sẵn có).
const inner = (request, body) => new Request(request.url, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': request.headers.get('user-agent') || 'api', 'cf-connecting-ip': request.headers.get('cf-connecting-ip') || '' }, body: JSON.stringify(body) });

const OPS = {
  async list_pages(env, user) {
    if (!user.api_pages.length) return { pages: [] };
    const { results } = await env.DB.prepare(`SELECT id, name, picture_url, status FROM social_pages WHERE id IN (${marks(user.api_pages)}) ORDER BY name`).bind(...user.api_pages).all();
    return { pages: results };
  },
  async list_posts(env, user, a) {
    const pages = a.page_id ? [pageOf(user, a.page_id)] : user.api_pages;
    if (!pages.length) return { posts: [] };
    const limit = Math.min(100, Math.max(1, Math.floor(Number(a.limit) || 20)));
    const offset = Math.max(0, Math.floor(Number(a.offset) || 0));
    const st = STATUSES.includes(a.status) ? a.status : null;
    const { results } = await env.DB.prepare(
      `SELECT ${POST_FIELDS} FROM social_content c JOIN social_pages p ON p.id = c.page_id WHERE c.page_id IN (${marks(pages)}) ${st ? 'AND c.status = ?' : ''}
       ORDER BY COALESCE(c.scheduled_at, c.published_at, c.created_at) DESC LIMIT ? OFFSET ?`
    ).bind(...pages, ...(st ? [st] : []), limit, offset).all();
    return { posts: results, limit, offset };
  },
  async get_post(env, user, a) {
    const row = await env.DB.prepare(`SELECT ${POST_FIELDS} FROM social_content c JOIN social_pages p ON p.id = c.page_id WHERE c.id = ?`).bind(Number(a.id) || 0).first();
    if (!row || !user.api_pages.includes(row.page_id)) throw new HttpError(404, 'Không tìm thấy bài', 'not_found');
    return { post: row };
  },
  async list_topics(env, user, a) {
    const pid = pageOf(user, a.page_id);
    const list = await loadTopics(env, pid);
    return { topics: list };
  },
  async list_knowledge(env, user, a) {
    const pid = pageOf(user, a.page_id);
    const { results } = await env.DB.prepare('SELECT id, page_id, kind, title, digest, url, created_at FROM social_knowledge WHERE page_id = ? OR page_id IS NULL ORDER BY created_at DESC LIMIT 50').bind(pid).all();
    return { knowledge: results };
  },
  // Tạo bài chờ duyệt (không bao giờ đăng ngay); nhân sự duyệt trên Lịch đăng.
  async create_post(env, user, a, request) {
    const ids = [...new Set((Array.isArray(a.page_ids) ? a.page_ids : [a.page_id]).filter(Boolean).map(String))];
    if (!ids.length) throw new HttpError(400, 'Thiếu page_id', 'no_page');
    ids.forEach((p) => pageOf(user, p));
    const message = String(a.message || '').trim();
    if (message.length < 10) throw new HttpError(400, 'Nội dung bài ít nhất 10 ký tự', 'empty');
    const body = { page_ids: ids, message, link: a.link || '', action: 'submit' };
    if (a.scheduled_at) body.scheduled_at = a.scheduled_at;
    const res = await content.createContent(inner(request, body), env, user);
    const d = await res.json();
    await audit(env, request, user.id, 'api_post_created', cut(message, 80), { key: user.api_key.name, ids: (d.items || []).map((x) => x.id) });
    return { posts: (d.items || []).map((x) => ({ id: x.id, page_id: x.page_id, status: x.status, scheduled_at: x.scheduled_at })), note: 'Bài ở trạng thái chờ duyệt; nhân sự duyệt trên FarmBase Social trước khi đăng.' };
  },
  async add_knowledge(env, user, a, request) {
    pageOf(user, a.page_id);
    const res = await topics.createKnowledge(inner(request, { page_id: String(a.page_id), title: a.title, body: a.body, url: a.url }), env, user);
    const d = await res.json();
    await audit(env, request, user.id, 'api_knowledge_added', cut(a.title, 80), { key: user.api_key.name, id: d.id });
    return { id: d.id, digest: d.digest };
  },
};
const WRITE_OPS = new Set(['create_post', 'add_knowledge']);

// ---------- REST /api/v1/* ----------
const q = (request) => Object.fromEntries(new URL(request.url).searchParams);
const run = async (name, request, env, user, a) => json(await OPS[name](env, user, a, request));
export const v1Pages = (request, env, user) => run('list_pages', request, env, user, {});
export const v1Posts = (request, env, user) => run('list_posts', request, env, user, q(request));
export const v1Post = (request, env, user, id) => run('get_post', request, env, user, { id });
export const v1Topics = (request, env, user) => run('list_topics', request, env, user, q(request));
export const v1Knowledge = (request, env, user) => run('list_knowledge', request, env, user, q(request));
export async function v1CreatePost(request, env, user) { const r = await OPS.create_post(env, user, await readJson(request), request); return json(r, 201); }
export async function v1AddKnowledge(request, env, user) { const r = await OPS.add_knowledge(env, user, await readJson(request), request); return json(r, 201); }

// ---------- MCP (Streamable HTTP, không giữ phiên) ----------
const S = (props, req = []) => ({ type: 'object', properties: props, required: req });
const PAGE = { type: 'string', description: 'id Fanpage (lấy từ list_pages)' };
export const MCP_TOOLS = [
  { name: 'list_pages', description: 'Danh sách Fanpage mã API được dùng.', inputSchema: S({}), annotations: { readOnlyHint: true } },
  { name: 'list_posts', description: 'Danh sách bài (nháp, chờ duyệt, hẹn giờ, đã đăng...) của một hoặc mọi Fanpage, mới nhất trước.', inputSchema: S({ page_id: PAGE, status: { type: 'string', enum: STATUSES }, limit: { type: 'integer', minimum: 1, maximum: 100 }, offset: { type: 'integer', minimum: 0 } }), annotations: { readOnlyHint: true } },
  { name: 'get_post', description: 'Xem một bài theo id.', inputSchema: S({ id: { type: 'integer' } }, ['id']), annotations: { readOnlyHint: true } },
  { name: 'list_topics', description: 'Chủ đề nội dung (chủ đề cha, chủ đề con, hook, thông điệp, CTA) của Fanpage.', inputSchema: S({ page_id: PAGE }, ['page_id']), annotations: { readOnlyHint: true } },
  { name: 'list_knowledge', description: 'Kho kiến thức (tài liệu, tin báo đã tóm tắt) của Fanpage.', inputSchema: S({ page_id: PAGE }, ['page_id']), annotations: { readOnlyHint: true } },
  { name: 'create_post', description: 'Tạo bài mới ở trạng thái CHỜ DUYỆT (không đăng ngay). Nhân sự duyệt trên FarmBase Social. Cần mã quyền "Đọc và tạo bài chờ duyệt".', inputSchema: S({ page_id: PAGE, message: { type: 'string', description: 'Nội dung bài' }, link: { type: 'string' }, scheduled_at: { type: 'integer', description: 'Giờ muốn đăng (Unix giây), tùy chọn' } }, ['page_id', 'message']), annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: 'add_knowledge', description: 'Thêm tài liệu vào kho kiến thức của Fanpage để trợ lý AI dùng khi viết bài. Cần mã quyền ghi.', inputSchema: S({ page_id: PAGE, title: { type: 'string' }, body: { type: 'string', description: 'Nội dung, ít nhất 20 ký tự' }, url: { type: 'string' } }, ['page_id', 'title', 'body']), annotations: { readOnlyHint: false, destructiveHint: false } },
];
const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

async function rpc(msg, request, env, user) {
  const { id, method, params = {} } = msg || {};
  const ok = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
  if (!msg || msg.jsonrpc !== '2.0' || typeof method !== 'string') return fail(-32600, 'Invalid Request');
  if (id === undefined) return null; // thông báo (notifications/*): không trả lời
  switch (method) {
    case 'initialize':
      return ok({
        protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'farmbase-social', title: 'FarmBase Social', version: '1.0.0' },
        instructions: 'Truy cập FarmBase Social: Fanpage, bài đăng, chủ đề, kho kiến thức. Bài tạo qua đây luôn ở trạng thái chờ duyệt; không đăng, không gửi tin nhắn, không xóa.',
      });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: user.api_key.scope === 'api_write' ? MCP_TOOLS : MCP_TOOLS.filter((t) => !WRITE_OPS.has(t.name)) });
    case 'tools/call': {
      const name = params.name;
      if (!OPS[name]) return fail(-32602, `Không có công cụ ${name}`);
      try {
        if (WRITE_OPS.has(name) && user.api_key.scope !== 'api_write') throw new HttpError(403, 'Mã API này chỉ có quyền đọc', 'read_only');
        const r = await OPS[name](env, user, params.arguments || {}, request);
        return ok({ content: [{ type: 'text', text: JSON.stringify(r, null, 1) }], structuredContent: r });
      } catch (e) {
        if (!(e instanceof HttpError)) console.error('mcp', name, e?.message);
        return ok({ isError: true, content: [{ type: 'text', text: e instanceof HttpError ? e.message : 'Lỗi hệ thống, vui lòng thử lại' }] });
      }
    }
    default: return fail(-32601, `Không hỗ trợ ${method}`);
  }
}

// POST /api/mcp
export async function mcp(request, env, user) {
  let body;
  try { body = await request.json(); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
  const list = Array.isArray(body) ? body : [body];
  const out = (await Promise.all(list.map((m) => rpc(m, request, env, user)))).filter(Boolean);
  if (!out.length) return new Response(null, { status: 202 });
  return json(Array.isArray(body) ? out : out[0]);
}

// GET /api/mcp: máy chủ không mở luồng SSE riêng.
export const mcpGet = () => new Response(JSON.stringify({ error: 'Dùng POST (MCP Streamable HTTP)' }), { status: 405, headers: { allow: 'POST', 'content-type': 'application/json' } });
