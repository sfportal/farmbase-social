-- Webhook đi: báo cho hệ thống bên thứ ba ngay khi Fanpage có tin nhắn, bình luận mới (để bên đó tự xử lý và trả lời qua API).
CREATE TABLE social_webhooks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  secret_enc TEXT NOT NULL,              -- khóa ký HMAC, mã hóa AES-GCM bằng TOKEN_KEY (cần bản gốc để ký)
  secret_prefix TEXT NOT NULL,           -- vài ký tự đầu để nhận biết
  events TEXT NOT NULL,                  -- JSON: ["message.received", ...]
  page_ids TEXT,                         -- JSON: danh sách id Trang; NULL = mọi Trang
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES social_users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_ok_at INTEGER,
  last_error TEXT,
  last_error_at INTEGER,
  fail_streak INTEGER NOT NULL DEFAULT 0
);

-- Nhật ký gửi (giữ 30 ngày): mỗi sự kiện cho mỗi webhook 1 dòng, gửi lại tự động khi lỗi.
CREATE TABLE social_webhook_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  webhook_id INTEGER NOT NULL REFERENCES social_webhooks(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  event_id TEXT NOT NULL,
  page_id TEXT,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ok','failed','gave_up')),
  attempts INTEGER NOT NULL DEFAULT 0,
  response_code INTEGER,
  response_body TEXT,
  error TEXT,
  duration_ms INTEGER,
  next_retry_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX social_webhook_deliveries_hook ON social_webhook_deliveries (webhook_id, created_at DESC);
CREATE INDEX social_webhook_deliveries_retry ON social_webhook_deliveries (status, next_retry_at);
