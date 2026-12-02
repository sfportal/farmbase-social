-- Yêu cầu thiết kế theo ngày của nhân sự: prompt, file zip tài nguyên, file zip mẫu (tùy chọn) gửi cho Cowork.
-- Cowork nhận việc lúc 11h30 và 14h30, trả hình, video về. Số lần gửi mỗi ngày theo từng nhân sự (social_settings 'design_req').

CREATE TABLE social_design_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES social_users(id),
  page_id TEXT,                          -- Fanpage gắn kèm (tùy chọn): file kết quả vào Kho ảnh, video của Trang
  kind TEXT NOT NULL DEFAULT 'image' CHECK (kind IN ('image','video')),
  prompt TEXT NOT NULL,
  want INTEGER NOT NULL DEFAULT 1,       -- số phương án cần làm ở vòng này
  resource_key TEXT, resource_name TEXT, resource_size INTEGER,  -- zip tài nguyên (R2)
  sample_key TEXT, sample_name TEXT, sample_size INTEGER,        -- zip mẫu muốn làm tương tự (R2)
  -- nhap: đang tải file, chưa gửi · moi: chờ Cowork · dang_lam: Cowork đang làm · da_giao: đã có kết quả · huy: đã hủy hoặc Cowork trả việc
  status TEXT NOT NULL DEFAULT 'nhap' CHECK (status IN ('nhap','moi','dang_lam','da_giao','huy')),
  round INTEGER NOT NULL DEFAULT 1,
  request_note TEXT,                     -- góp ý sửa ở vòng sau
  worker_note TEXT,
  claim_key INTEGER,
  claim_until INTEGER,
  created_at INTEGER NOT NULL,
  sent_at INTEGER,
  updated_at INTEGER NOT NULL,
  delivered_at INTEGER
);
CREATE INDEX social_idx_dreq_status ON social_design_requests(status, sent_at);
CREATE INDEX social_idx_dreq_user ON social_design_requests(user_id, created_at);

CREATE TABLE social_design_request_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id INTEGER NOT NULL REFERENCES social_design_requests(id) ON DELETE CASCADE,
  round INTEGER NOT NULL,
  media_id INTEGER NOT NULL,             -- social_media.id
  label TEXT,
  note TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX social_idx_dreq_files ON social_design_request_files(request_id);
