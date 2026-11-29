-- Cowork thiết kế hình cho bài trợ lý AI: việc thiết kế, file kết quả, mã kết nối cho Claude Desktop (Cowork).

CREATE TABLE social_design_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content_id INTEGER NOT NULL UNIQUE,   -- bài cần hình (social_content.id), mỗi bài 1 việc
  page_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'image' CHECK (kind IN ('image','video')),
  -- moi: chờ Cowork nhận · dang_lam: Cowork đang làm · da_giao: đã có file, chờ nhân sự chọn · huy: không làm nữa
  status TEXT NOT NULL DEFAULT 'moi' CHECK (status IN ('moi','dang_lam','da_giao','huy')),
  round INTEGER NOT NULL DEFAULT 1,
  request_type TEXT NOT NULL DEFAULT 'new' CHECK (request_type IN ('new','revise','more')),
  request_note TEXT,                    -- góp ý sửa hoặc yêu cầu thêm phương án của nhân sự
  want INTEGER NOT NULL DEFAULT 1,      -- số phương án cần làm ở vòng này
  worker_note TEXT,                     -- ghi chú của Cowork khi giao hoặc trả việc
  claim_key INTEGER,
  claim_until INTEGER,
  requested_by INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  delivered_at INTEGER
);
CREATE INDEX social_idx_design_status ON social_design_jobs(status, page_id);

CREATE TABLE social_design_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES social_design_jobs(id) ON DELETE CASCADE,
  round INTEGER NOT NULL,
  media_id INTEGER NOT NULL,            -- social_media.id (file trong R2)
  label TEXT,                           -- tên phương án: A, B, C...
  note TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX social_idx_design_files_job ON social_design_files(job_id);

CREATE TABLE social_api_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,        -- SHA-256 của mã, không lưu mã gốc
  prefix TEXT NOT NULL,                 -- vài ký tự đầu để nhận biết
  scope TEXT NOT NULL DEFAULT 'design',
  user_id INTEGER NOT NULL REFERENCES social_users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);
