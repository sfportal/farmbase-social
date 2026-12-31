-- Kết nối Claude qua OAuth 2.1 (claude.ai, Claude Desktop, Claude Code thêm FarmBase Social làm connector MCP).
-- Mỗi lần Chủ hệ thống cấp quyền tạo 1 dòng social_api_keys (scope 'oauth_read' | 'oauth_write', key_hash ngẫu nhiên không dùng được),
-- để dùng lại giới hạn Fanpage, quyền tin nhắn (social_settings 'api_key:<id>') và cột social_content.api_key_id.
-- Bật, tắt chung: social_settings 'claude_oauth' (mặc định tắt).

-- Ứng dụng tự đăng ký (Dynamic Client Registration, RFC 7591). Chỉ nhận địa chỉ trả về của Claude.
CREATE TABLE social_oauth_clients (
  id TEXT PRIMARY KEY,                  -- client_id ngẫu nhiên
  name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,          -- JSON
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);

-- Mã cấp quyền dùng 1 lần, sống 5 phút, bắt buộc PKCE S256.
CREATE TABLE social_oauth_codes (
  code_hash TEXT PRIMARY KEY,           -- SHA-256 của mã
  client_id TEXT NOT NULL,
  grant_id INTEGER NOT NULL,            -- social_api_keys.id
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

-- Mã truy cập (1 giờ) và mã làm mới (30 ngày, đổi mới mỗi lần dùng; dùng lại mã cũ = thu hồi cả kết nối).
CREATE TABLE social_oauth_tokens (
  token_hash TEXT PRIMARY KEY,          -- SHA-256 của mã
  grant_id INTEGER NOT NULL,
  client_id TEXT NOT NULL,
  kind TEXT NOT NULL,                   -- access | refresh
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER                       -- mã làm mới đã đổi
);
CREATE INDEX social_idx_oauth_tokens_grant ON social_oauth_tokens(grant_id);
CREATE INDEX social_idx_oauth_tokens_exp ON social_oauth_tokens(expires_at);
