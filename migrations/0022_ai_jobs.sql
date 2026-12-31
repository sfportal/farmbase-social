-- Hàng chờ việc AI giao cho Claude qua connector (OAuth MCP).
-- Chủ hệ thống chọn từng nhóm việc chạy bằng khóa API trên máy chủ hay giao cho Claude của mình (social_settings 'ai_route').
-- Khi giao cho Claude: máy chủ ghi đề bài (system + prompt) vào đây, Claude nhận bằng công cụ MCP get_ai_job, trả bằng submit_ai_job;
-- máy chủ chạy lại đúng bước đó (replay) và lần này lấy câu trả lời của Claude thay cho lần gọi API.
CREATE TABLE social_ai_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,             -- SHA-256 của việc + system + prompt: cùng đề bài thì dùng lại câu trả lời
  task TEXT NOT NULL,                   -- nhãn [VIEC:...] (plan, draft, check, share, digest, suggest, prompts, write, revise, media, cmp_item, cmp_report)
  grp TEXT NOT NULL,                    -- nhóm việc trong cài đặt (daily, learn, suggest, compose, competitor)
  page_id TEXT,                         -- Trang liên quan (NULL: việc chung)
  system TEXT NOT NULL,
  prompt TEXT NOT NULL,
  max_tokens INTEGER NOT NULL DEFAULT 1200,
  replay TEXT,                          -- JSON: bước cần chạy lại khi có kết quả (NULL: việc bấm trên giao diện, người dùng bấm lại)
  status TEXT NOT NULL DEFAULT 'moi',   -- moi | nhan (Claude đang làm) | xong | huy | het (quá hạn)
  result TEXT,
  done_by TEXT,                         -- claude | api
  created_at INTEGER NOT NULL,
  claimed_at INTEGER,
  done_at INTEGER
);
CREATE INDEX idx_social_ai_jobs_status ON social_ai_jobs (status, created_at);
