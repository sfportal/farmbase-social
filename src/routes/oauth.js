// Kết nối Claude qua OAuth 2.1 cho máy chủ MCP /api/mcp (claude.ai, Claude Desktop, Cowork, Claude Code: "Thêm connector tùy chỉnh").
//  - Chủ hệ thống bật, tắt trên trang "Kết nối API, MCP" (setting 'claude_oauth', mặc định TẮT). Tắt là mọi kết nối Claude ngừng ngay,
//    trang khám phá (/.well-known/*), đăng ký ứng dụng và cấp mã đều trả lỗi.
//  - Chỉ Chủ hệ thống cấp quyền, phải nhập lại mật khẩu; chọn quyền (đọc / đọc và tạo bài chờ duyệt), Fanpage và quyền tin nhắn.
//  - Chỉ nhận địa chỉ trả về của Claude: https://claude.ai/api/mcp/auth_callback (claude.com tương tự);
//    Claude Code (http://localhost:<cổng>/callback) chỉ khi Chủ hệ thống bật thêm ô "Cho phép Claude Code".
//  - PKCE S256 bắt buộc; mã cấp quyền dùng 1 lần trong 5 phút; mã truy cập 1 giờ; mã làm mới 30 ngày, đổi mới mỗi lần,
//    dùng lại mã làm mới cũ (dấu hiệu bị lộ) thì thu hồi cả kết nối. Chỉ lưu SHA-256 của mọi mã.
//  - Kết nối mang quyền như mã API (không đăng, không duyệt, không xóa); xem openapi.js.
import { HttpError, json, readJson, now, clientIp } from '../lib/http.js';
import { allowedPageIds, requireRole, MAX_FAILED, LOCK_SECONDS } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { randomToken, sha256, verifyPassword } from '../lib/crypto.js';
import { parseJson } from '../lib/ai.js';

const SETTING = 'claude_oauth';
const CODE_TTL = 300;
const ACCESS_TTL = 3600;
const REFRESH_TTL = 30 * 86400;
const MAX_GRANTS = 10;
const MAX_CLIENTS = 200;
const MAX_PER_HOUR = 30;
const HOSTED = ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'];
export const OAUTH_SCOPES = ['read', 'write', 'inbox'];

// ---------- Cài đặt ----------
export async function oauthCfg(env) {
  const row = await env.DB.prepare('SELECT value FROM social_settings WHERE key = ?').bind(SETTING).first();
  const v = parseJson(row?.value || '') || {};
  return { enabled: v.enabled === true, loopback: v.loopback === true };
}
async function saveCfg(env, v) {
  await env.DB.prepare('INSERT INTO social_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .bind(SETTING, JSON.stringify(v), now()).run();
}
const origin = (request) => new URL(request.url).origin;
export const mcpUrl = (request) => `${origin(request)}/api/mcp`;

// Địa chỉ trả về được phép: đúng địa chỉ của Claude, hoặc localhost/127.0.0.1 cổng bất kỳ, đường dẫn /callback (Claude Code).
function redirectKind(uri) {
  if (HOSTED.includes(uri)) return 'hosted';
  let u;
  try { u = new URL(uri); } catch { return null; }
  if (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname) && u.pathname === '/callback' && !u.search && !u.hash && !u.username && !u.password) return 'loopback';
  return null;
}
// So khớp địa chỉ đã đăng ký; loopback bỏ qua cổng (RFC 8252 mục 7.3).
function redirectMatches(registered, uri) {
  if (registered.includes(uri)) return true;
  if (redirectKind(uri) !== 'loopback') return false;
  const u = new URL(uri);
  return registered.some((r) => { try { const x = new URL(r); return redirectKind(r) === 'loopback' && x.hostname === u.hostname && x.pathname === u.pathname; } catch { return false; } });
}

// ---------- Khám phá (RFC 9728, RFC 8414) ----------
async function needOn(env) {
  if (!(await oauthCfg(env)).enabled) throw new HttpError(404, 'Kết nối Claude đang tắt', 'oauth_off');
}
export async function wellKnown(request, env, path) {
  const cfg = await oauthCfg(env);
  if (!cfg.enabled) return null;
  const o = origin(request);
  if (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/api/mcp') {
    return json({ resource: mcpUrl(request), authorization_servers: [o], scopes_supported: OAUTH_SCOPES, bearer_methods_supported: ['header'], resource_name: 'FarmBase Social' }, 200, { 'cache-control': 'max-age=300' });
  }
  if (path === '/.well-known/oauth-authorization-server' || path === '/.well-known/oauth-authorization-server/api/mcp') {
    return json({
      issuer: o,
      authorization_endpoint: `${o}/api/oauth/authorize`,
      token_endpoint: `${o}/api/oauth/token`,
      registration_endpoint: `${o}/api/oauth/register`,
      revocation_endpoint: `${o}/api/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      scopes_supported: OAUTH_SCOPES,
      // RFC 9207 (MCP 2026-07-28): mọi lần quay về Claude đều kèm iss = issuer ở trên.
      authorization_response_iss_parameter_supported: true,
    }, 200, { 'cache-control': 'max-age=300' });
  }
  return null;
}

// ---------- Lỗi chuẩn OAuth ----------
const oerr = (error, description, status = 400) => json({ error, error_description: description }, status, { pragma: 'no-cache' });

// POST /api/oauth/register (RFC 7591): Claude tự đăng ký, là ứng dụng công khai (không có khóa bí mật).
export async function register(request, env) {
  if (!(await oauthCfg(env)).enabled) return oerr('access_denied', 'Kết nối Claude đang tắt', 403);
  let b;
  try { b = await request.json(); } catch { return oerr('invalid_client_metadata', 'Dữ liệu không hợp lệ'); }
  const uris = Array.isArray(b?.redirect_uris) ? [...new Set(b.redirect_uris.map(String))] : [];
  if (!uris.length || uris.length > 5) return oerr('invalid_redirect_uri', 'Cần 1 đến 5 redirect_uris');
  if (uris.some((u) => !redirectKind(u))) return oerr('invalid_redirect_uri', 'Chỉ nhận địa chỉ trả về của Claude (claude.ai, Claude Code)');
  const method = b.token_endpoint_auth_method || 'none';
  if (method !== 'none') return oerr('invalid_client_metadata', 'Chỉ hỗ trợ token_endpoint_auth_method none (ứng dụng công khai, PKCE)');
  const t = now();
  // Chặn đăng ký dồn dập (D1 dùng chung với farmbase.vn, gói miễn phí giới hạn lượt ghi mỗi ngày): tối đa 30 ứng dụng mới mỗi giờ.
  const hour = await env.DB.prepare('SELECT COUNT(*) AS n FROM social_oauth_clients WHERE created_at > ?').bind(t - 3600).first();
  if (hour.n >= MAX_PER_HOUR) return oerr('temporarily_unavailable', 'Đăng ký quá nhiều trong 1 giờ, vui lòng thử lại sau', 429);
  // Dọn ứng dụng đăng ký quá 1 ngày mà chưa được cấp quyền (Claude đăng ký mới mỗi lần kết nối).
  await env.DB.prepare(`DELETE FROM social_oauth_clients WHERE created_at < ? AND last_used_at IS NULL AND id NOT IN (SELECT client_id FROM social_oauth_codes)`).bind(t - 86400).run();
  let n = await env.DB.prepare('SELECT COUNT(*) AS n FROM social_oauth_clients').first();
  if (n.n >= MAX_CLIENTS) {
    // Bị đăng ký dồn dập: bỏ ứng dụng chưa từng được cấp quyền, đăng ký quá 10 phút, để Claude thật vẫn đăng ký được.
    await env.DB.prepare('DELETE FROM social_oauth_clients WHERE created_at < ? AND last_used_at IS NULL AND id NOT IN (SELECT client_id FROM social_oauth_codes)').bind(t - 600).run();
    n = await env.DB.prepare('SELECT COUNT(*) AS n FROM social_oauth_clients').first();
    if (n.n >= MAX_CLIENTS) return oerr('temporarily_unavailable', 'Quá nhiều ứng dụng đăng ký, vui lòng thử lại sau', 429);
  }
  const id = `fbc_${randomToken(18)}`;
  const name = String(b.client_name || 'Claude').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 80) || 'Claude';
  await env.DB.prepare('INSERT INTO social_oauth_clients (id, name, redirect_uris, created_at) VALUES (?,?,?,?)').bind(id, name, JSON.stringify(uris), t).run();
  return json({ client_id: id, client_id_issued_at: t, client_name: name, redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }, 201, { pragma: 'no-cache' });
}

// GET /api/oauth/authorize: chuyển sang màn hình cấp quyền trong ứng dụng (cần đăng nhập Chủ hệ thống, kiểm tra lại ở máy chủ).
export async function authorize(request) {
  const u = new URL(request.url);
  return new Response(null, { status: 302, headers: { location: `${u.origin}/#/ket-noi-claude?${u.searchParams.toString()}`, 'cache-control': 'no-store' } });
}

// Kiểm tra yêu cầu cấp quyền (dùng cho màn hình xem trước, cho phép, từ chối).
const PARAMS = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource'];
async function checkRequest(env, request, raw) {
  const p = Object.fromEntries(PARAMS.map((k) => [k, raw?.[k] === undefined || raw?.[k] === null ? '' : String(raw[k])]));
  const cfg = await oauthCfg(env);
  if (!cfg.enabled) throw new HttpError(403, 'Kết nối Claude đang tắt. Bật ở mục "Kết nối Claude" trên trang Kết nối API, MCP rồi thử lại từ Claude.', 'oauth_off');
  const client = p.client_id ? await env.DB.prepare('SELECT * FROM social_oauth_clients WHERE id = ?').bind(p.client_id).first() : null;
  if (!client) throw new HttpError(400, 'Ứng dụng không hợp lệ hoặc đã hết hạn. Vui lòng bấm Kết nối lại trong Claude.', 'bad_client');
  const registered = parseJson(client.redirect_uris) || [];
  const kind = redirectKind(p.redirect_uri);
  if (!kind || !redirectMatches(registered, p.redirect_uri)) throw new HttpError(400, 'Địa chỉ trả về không hợp lệ', 'bad_redirect');
  if (kind === 'loopback' && !cfg.loopback) throw new HttpError(403, 'Kết nối từ Claude Code (localhost) đang tắt. Bật ô "Cho phép Claude Code" trên trang Kết nối API, MCP nếu đúng là Quý khách đang kết nối.', 'loopback_off');
  // Từ đây lỗi được báo về Claude qua địa chỉ trả về.
  const back = (error, desc) => Object.assign(new HttpError(400, desc, error), { redirect: withQuery(p.redirect_uri, { error, error_description: desc, state: p.state || undefined, iss: origin(request) }) });
  if (p.response_type !== 'code') throw back('unsupported_response_type', 'Chỉ hỗ trợ response_type=code');
  if (p.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(p.code_challenge)) throw back('invalid_request', 'Bắt buộc PKCE S256');
  if (p.resource && p.resource.replace(/\/+$/, '') !== mcpUrl(request)) throw back('invalid_target', 'resource không đúng máy chủ MCP này');
  if (p.state.length > 1000) throw back('invalid_request', 'state quá dài');
  const asked = p.scope.split(/\s+/).filter(Boolean);
  return { p, client, kind, asked };
}
function withQuery(uri, q) {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') u.searchParams.set(k, v);
  return u.toString();
}

// GET /api/oauth/request?...: thông tin cho màn hình cấp quyền (Chủ hệ thống).
export async function preview(request, env, user) {
  requireRole(user, 'owner');
  const raw = Object.fromEntries(new URL(request.url).searchParams);
  let r;
  try { r = await checkRequest(env, request, raw); } catch (e) { if (e.redirect) return json({ error: e.message, code: e.code, redirect: e.redirect }, 400); throw e; }
  const ids = await allowedPageIds(env, user);
  const { results: pages } = ids.length ? await env.DB.prepare(`SELECT id, name FROM social_pages WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY name`).bind(...ids).all() : { results: [] };
  return json({
    client: { name: r.client.name, registered_at: r.client.created_at },
    redirect_host: new URL(r.p.redirect_uri).host, loopback: r.kind === 'loopback',
    asked: r.asked, pages, mcp_url: mcpUrl(request),
  });
}

// Nhập lại mật khẩu khi cấp quyền: sai thì tính vào số lần sai như khi đăng nhập.
async function confirmPassword(env, request, user, password) {
  const row = await env.DB.prepare('SELECT id, email, password_hash, failed_attempts, locked_until FROM social_users WHERE id = ?').bind(user.id).first();
  const t = now();
  if (row.locked_until > t) throw new HttpError(429, 'Tài khoản tạm khóa do nhập sai nhiều lần, vui lòng thử lại sau', 'locked');
  if (await verifyPassword(String(password || ''), row.password_hash)) {
    if (row.failed_attempts) await env.DB.prepare('UPDATE social_users SET failed_attempts = 0 WHERE id = ?').bind(row.id).run();
    return;
  }
  const fails = row.failed_attempts + 1;
  if (fails >= MAX_FAILED) {
    await env.DB.prepare('UPDATE social_users SET failed_attempts = 0, locked_until = ?, updated_at = ? WHERE id = ?').bind(t + LOCK_SECONDS, t, row.id).run();
    await audit(env, request, row.id, 'account_locked', row.email, { via: 'claude_oauth' });
    throw new HttpError(429, `Tài khoản tạm khóa ${LOCK_SECONDS / 60} phút do nhập sai ${MAX_FAILED} lần`, 'locked');
  }
  await env.DB.prepare('UPDATE social_users SET failed_attempts = ? WHERE id = ?').bind(fails, row.id).run();
  await audit(env, request, row.id, 'login_failed', row.email, { reason: 'bad_password', via: 'claude_oauth' });
  throw new HttpError(400, `Mật khẩu không đúng (còn ${MAX_FAILED - fails} lần thử)`, 'bad_password');
}

// POST /api/oauth/approve { params, password, scope: read|write, page_ids[], inbox }: Chủ hệ thống cho phép, trả địa chỉ quay về Claude.
export async function approve(request, env, user) {
  requireRole(user, 'owner');
  const b = await readJson(request);
  let r;
  try { r = await checkRequest(env, request, b.params); } catch (e) { if (e.redirect) return json({ error: e.message, code: e.code, redirect: e.redirect }, 400); throw e; }
  await confirmPassword(env, request, user, b.password);
  const all = await allowedPageIds(env, user);
  const pages = [...new Set((Array.isArray(b.page_ids) ? b.page_ids : []).map(String))];
  if (pages.some((x) => !all.includes(x))) throw new HttpError(400, 'Có Fanpage không hợp lệ', 'bad_page');
  const active = await env.DB.prepare("SELECT COUNT(*) AS n FROM social_api_keys WHERE revoked_at IS NULL AND scope IN ('oauth_read','oauth_write')").first();
  if (active.n >= MAX_GRANTS) throw new HttpError(400, `Tối đa ${MAX_GRANTS} kết nối Claude, vui lòng ngắt bớt kết nối cũ`, 'too_many');
  const scope = b.scope === 'write' ? 'oauth_write' : 'oauth_read';
  const inbox = b.inbox === true;
  const t = now();
  const name = `${r.client.name}${r.kind === 'loopback' && !/claude code/i.test(r.client.name) ? ' (Claude Code)' : ''}`.slice(0, 80);
  const grant = await env.DB.prepare('INSERT INTO social_api_keys (name, key_hash, prefix, scope, user_id, created_at) VALUES (?,?,?,?,?,?) RETURNING id')
    .bind(name, `oauth:${await sha256(randomToken(32))}`, 'claude', scope, user.id, t).first();
  if (pages.length || inbox) {
    await env.DB.prepare('INSERT INTO social_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
      .bind(`api_key:${grant.id}`, JSON.stringify({ ...(pages.length ? { pages } : {}), ...(inbox ? { inbox: true } : {}) }), t).run();
  }
  await env.DB.prepare(`INSERT INTO social_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .bind(`oauth_grant:${grant.id}`, JSON.stringify({ client_id: r.client.id, redirect_host: new URL(r.p.redirect_uri).host, ip: clientIp(request) }), t).run();
  const code = randomToken(32);
  await env.DB.prepare('INSERT INTO social_oauth_codes (code_hash, client_id, grant_id, redirect_uri, code_challenge, expires_at) VALUES (?,?,?,?,?,?)')
    .bind(await sha256(code), r.client.id, grant.id, r.p.redirect_uri, r.p.code_challenge, t + CODE_TTL).run();
  await env.DB.prepare('UPDATE social_oauth_clients SET last_used_at = ? WHERE id = ?').bind(t, r.client.id).run();
  await audit(env, request, user.id, 'claude_connected', name, { id: grant.id, scope: b.scope === 'write' ? 'write' : 'read', pages: pages.length ? pages : 'all', inbox, redirect: new URL(r.p.redirect_uri).host });
  return json({ redirect: withQuery(r.p.redirect_uri, { code, state: r.p.state || undefined, iss: origin(request) }) });
}

// POST /api/oauth/deny { params }: từ chối, quay về Claude với access_denied.
export async function deny(request, env, user) {
  requireRole(user, 'owner');
  const b = await readJson(request);
  let r;
  try { r = await checkRequest(env, request, b.params); } catch (e) { if (e.redirect) return json({ redirect: e.redirect }); throw e; }
  return json({ redirect: withQuery(r.p.redirect_uri, { error: 'access_denied', error_description: 'Chủ hệ thống đã từ chối', state: r.p.state || undefined, iss: origin(request) }) });
}

// ---------- Mã truy cập ----------
async function readBody(request) {
  const type = (request.headers.get('content-type') || '').toLowerCase();
  try {
    if (type.includes('application/json')) return (await request.json()) || {};
    return Object.fromEntries(new URLSearchParams(await request.text()));
  } catch { return {}; }
}
async function grantRow(env, id) {
  return env.DB.prepare("SELECT k.id, k.name, k.scope, k.revoked_at, u.id AS user_id, u.role, u.status FROM social_api_keys k JOIN social_users u ON u.id = k.user_id WHERE k.id = ? AND k.scope IN ('oauth_read','oauth_write')").bind(id).first();
}
const grantOk = (g) => g && !g.revoked_at && g.status === 'active' && g.role === 'owner';
async function revokeGrant(env, request, grantId, reason) {
  const t = now();
  const g = await env.DB.prepare("UPDATE social_api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL AND scope IN ('oauth_read','oauth_write') RETURNING name, user_id").bind(t, grantId).first();
  await env.DB.prepare('DELETE FROM social_oauth_tokens WHERE grant_id = ?').bind(grantId).run();
  if (g) await audit(env, request, g.user_id, 'claude_disconnected', g.name, { id: grantId, reason });
}
async function issue(env, grantId, clientId, scope) {
  const t = now();
  const access = `fbo_${randomToken(32)}`;
  const refresh = `fbr_${randomToken(32)}`;
  await env.DB.batch([
    env.DB.prepare('INSERT INTO social_oauth_tokens (token_hash, grant_id, client_id, kind, created_at, expires_at) VALUES (?,?,?,?,?,?)').bind(await sha256(access), grantId, clientId, 'access', t, t + ACCESS_TTL),
    env.DB.prepare('INSERT INTO social_oauth_tokens (token_hash, grant_id, client_id, kind, created_at, expires_at) VALUES (?,?,?,?,?,?)').bind(await sha256(refresh), grantId, clientId, 'refresh', t, t + REFRESH_TTL),
    // Dọn mã đã hết hạn quá 1 ngày, mã cấp quyền cũ.
    env.DB.prepare('DELETE FROM social_oauth_tokens WHERE expires_at < ?').bind(t - 86400),
    env.DB.prepare('DELETE FROM social_oauth_codes WHERE expires_at < ?').bind(t - 86400),
  ]);
  return json({ access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope }, 200, { pragma: 'no-cache' });
}
const scopeText = async (env, g) => {
  const row = await env.DB.prepare('SELECT value FROM social_settings WHERE key = ?').bind(`api_key:${g.id}`).first();
  const o = parseJson(row?.value || '') || {};
  return ['read', ...(g.scope === 'oauth_write' ? ['write'] : []), ...(o.inbox ? ['inbox'] : [])].join(' ');
};

// POST /api/oauth/token: đổi mã cấp quyền (PKCE) hoặc mã làm mới lấy mã truy cập.
export async function token(request, env) {
  // Đang tắt tạm: trả 503 thay cho invalid_grant, để Claude không coi là bị thu hồi và bỏ kết nối; bật lại là dùng tiếp.
  if (!(await oauthCfg(env)).enabled) return oerr('temporarily_unavailable', 'Kết nối Claude đang tạm tắt', 503);
  const b = await readBody(request);
  const clientId = String(b.client_id || '');
  const t = now();
  if (b.grant_type === 'authorization_code') {
    const code = String(b.code || '');
    const verifier = String(b.code_verifier || '');
    if (!code || !clientId || !b.redirect_uri) return oerr('invalid_request', 'Thiếu code, client_id hoặc redirect_uri');
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return oerr('invalid_grant', 'code_verifier không hợp lệ');
    const hash = await sha256(code);
    const row = await env.DB.prepare('SELECT * FROM social_oauth_codes WHERE code_hash = ?').bind(hash).first();
    if (!row) return oerr('invalid_grant', 'Mã cấp quyền không hợp lệ');
    if (row.used_at) { await revokeGrant(env, request, row.grant_id, 'code_reused'); return oerr('invalid_grant', 'Mã cấp quyền đã dùng'); }
    if (row.expires_at < t) return oerr('invalid_grant', 'Mã cấp quyền đã hết hạn');
    if (row.client_id !== clientId || row.redirect_uri !== String(b.redirect_uri)) return oerr('invalid_grant', 'Mã cấp quyền không khớp ứng dụng');
    if (await sha256(verifier) !== row.code_challenge) return oerr('invalid_grant', 'PKCE không khớp');
    const used = await env.DB.prepare('UPDATE social_oauth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL').bind(t, hash).run();
    if (!used.meta?.changes) return oerr('invalid_grant', 'Mã cấp quyền đã dùng');
    const g = await grantRow(env, row.grant_id);
    if (!grantOk(g)) return oerr('invalid_grant', 'Kết nối đã bị ngắt');
    return issue(env, g.id, clientId, await scopeText(env, g));
  }
  if (b.grant_type === 'refresh_token') {
    const rt = String(b.refresh_token || '');
    if (!rt.startsWith('fbr_')) return oerr('invalid_grant', 'Mã làm mới không hợp lệ');
    const hash = await sha256(rt);
    const row = await env.DB.prepare("SELECT * FROM social_oauth_tokens WHERE token_hash = ? AND kind = 'refresh'").bind(hash).first();
    if (!row) return oerr('invalid_grant', 'Mã làm mới không hợp lệ');
    if (clientId && row.client_id !== clientId) return oerr('invalid_grant', 'Mã làm mới không khớp ứng dụng');
    if (row.used_at) {
      // Dùng lại trong 10 giây: thường là 2 yêu cầu làm mới chạy song song của chính Claude, không ngắt kết nối.
      if (t - row.used_at <= 10) return oerr('invalid_grant', 'Mã làm mới vừa được đổi');
      await revokeGrant(env, request, row.grant_id, 'refresh_reused');
      return oerr('invalid_grant', 'Mã làm mới đã dùng, kết nối đã bị ngắt để an toàn');
    }
    if (row.expires_at < t) return oerr('invalid_grant', 'Mã làm mới đã hết hạn');
    const used = await env.DB.prepare('UPDATE social_oauth_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL').bind(t, hash).run();
    if (!used.meta?.changes) return oerr('invalid_grant', 'Mã làm mới đã dùng');
    const g = await grantRow(env, row.grant_id);
    if (!grantOk(g)) return oerr('invalid_grant', 'Kết nối đã bị ngắt');
    // Mã truy cập cũ của kết nối hết hiệu lực khi làm mới.
    await env.DB.prepare("DELETE FROM social_oauth_tokens WHERE grant_id = ? AND kind = 'access'").bind(g.id).run();
    return issue(env, g.id, row.client_id, await scopeText(env, g));
  }
  return oerr('unsupported_grant_type', 'Chỉ hỗ trợ authorization_code, refresh_token');
}

// POST /api/oauth/revoke (RFC 7009): Claude ngắt kết nối; luôn trả 200.
export async function revoke(request, env) {
  const b = await readBody(request);
  const tk = String(b.token || '');
  if (/^fb[or]_/.test(tk)) {
    const row = await env.DB.prepare('SELECT grant_id FROM social_oauth_tokens WHERE token_hash = ?').bind(await sha256(tk)).first();
    if (row) await revokeGrant(env, request, row.grant_id, 'client_revoked');
  }
  return new Response(null, { status: 200, headers: { 'cache-control': 'no-store' } });
}

// Xác thực mã truy cập Claude cho /api/mcp, /api/v1/*: trả dòng kết nối (như mã API) hoặc lỗi 401.
// Ngắt mọi kết nối Claude của một tài khoản (đăng xuất mọi thiết bị, đổi mật khẩu). Trả số kết nối đã ngắt.
export async function revokeUserGrants(env, userId) {
  const { results } = await env.DB.prepare("UPDATE social_api_keys SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND scope IN ('oauth_read','oauth_write') RETURNING id").bind(now(), userId).all();
  if (results.length) await env.DB.prepare("DELETE FROM social_oauth_tokens WHERE grant_id IN (SELECT id FROM social_api_keys WHERE user_id = ? AND scope IN ('oauth_read','oauth_write'))").bind(userId).run();
  return results.length;
}

export async function oauthKeyRow(env, bearer) {
  // Một câu truy vấn: mã còn hạn, kết nối chưa ngắt, người cấp còn là Chủ hệ thống, và cờ bật/tắt (on).
  const row = await env.DB.prepare(
    `SELECT k.id AS key_id, k.name AS key_name, k.scope, k.last_used_at, u.id, u.email, u.name, u.role, u.status,
       (SELECT json_extract(value, '$.enabled') FROM social_settings WHERE key = 'claude_oauth') AS on_flag
     FROM social_oauth_tokens o JOIN social_api_keys k ON k.id = o.grant_id JOIN social_users u ON u.id = k.user_id
     WHERE o.token_hash = ? AND o.kind = 'access' AND o.expires_at > ? AND k.revoked_at IS NULL AND k.scope IN ('oauth_read','oauth_write')`
  ).bind(await sha256(bearer), now()).first();
  if (row && row.on_flag !== 1 && row.on_flag !== true) throw new HttpError(401, 'Kết nối Claude đang tắt', 'oauth_off');
  if (!row || row.status !== 'active' || row.role !== 'owner') throw new HttpError(401, 'Mã truy cập Claude không hợp lệ hoặc đã hết hạn', 'bad_token');
  return { ...row, scope: row.scope === 'oauth_write' ? 'api_write' : 'api_read', via: 'claude' };
}

// ---------- Quản lý (Chủ hệ thống) ----------
// GET /api/claude-oauth
export async function getSettings(request, env, user) {
  requireRole(user, 'owner');
  const cfg = await oauthCfg(env);
  const { results } = await env.DB.prepare(
    "SELECT k.id, k.name, k.scope, k.created_at, k.last_used_at, k.revoked_at, s.value AS opts, g.value AS meta FROM social_api_keys k LEFT JOIN social_settings s ON s.key = 'api_key:' || k.id LEFT JOIN social_settings g ON g.key = 'oauth_grant:' || k.id WHERE k.scope IN ('oauth_read','oauth_write') ORDER BY k.id DESC LIMIT 30"
  ).all();
  const { results: pages } = await env.DB.prepare("SELECT id, name FROM social_pages WHERE status != 'disconnected' ORDER BY name").all();
  const items = results.map(({ opts, meta, ...k }) => {
    const o = parseJson(opts || '') || {};
    const m = parseJson(meta || '') || {};
    return { ...k, scope: k.scope === 'oauth_write' ? 'write' : 'read', page_ids: Array.isArray(o.pages) && o.pages.length ? o.pages : null, inbox: !!o.inbox, redirect_host: m.redirect_host || null };
  });
  return json({ ...cfg, mcp_url: mcpUrl(request), items, pages });
}

// PUT /api/claude-oauth { enabled, loopback }
export async function saveSettings(request, env, user) {
  requireRole(user, 'owner');
  const b = await readJson(request);
  const old = await oauthCfg(env);
  const v = { enabled: b.enabled === undefined ? old.enabled : b.enabled === true, loopback: b.loopback === undefined ? old.loopback : b.loopback === true };
  await saveCfg(env, v);
  if (v.enabled !== old.enabled || v.loopback !== old.loopback) await audit(env, request, user.id, 'claude_oauth_settings', v.enabled ? 'Bật kết nối Claude' : 'Tắt kết nối Claude', v);
  return json(v);
}

// POST /api/claude-oauth/:id/revoke: ngắt một kết nối Claude (xóa mọi mã của kết nối).
export async function revokeConnection(request, env, user, id) {
  requireRole(user, 'owner');
  const g = await grantRow(env, Number(id));
  if (!g || g.revoked_at) throw new HttpError(404, 'Không tìm thấy kết nối hoặc kết nối đã ngắt', 'not_found');
  await revokeGrant(env, request, g.id, 'owner');
  return json({ ok: true });
}
