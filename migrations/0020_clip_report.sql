-- Báo cáo chi tiết từng video: thêm chỉ số Reels và lưu số liệu mỗi ngày (Facebook chỉ trả số cộng dồn).
ALTER TABLE social_clip_stats ADD COLUMN replays INTEGER;      -- lượt xem lại
ALTER TABLE social_clip_stats ADD COLUMN watch_ms INTEGER;     -- tổng thời gian xem (mili giây)
ALTER TABLE social_clip_stats ADD COLUMN likes INTEGER;
ALTER TABLE social_clip_stats ADD COLUMN comments INTEGER;
ALTER TABLE social_clip_stats ADD COLUMN length_ms INTEGER;    -- độ dài clip
ALTER TABLE social_clip_stats ADD COLUMN retention TEXT;       -- JSON [[vị trí 0..1, tỷ lệ còn xem 0..1], ...]
ALTER TABLE social_clip_stats ADD COLUMN reach INTEGER;        -- số người xem, chỉ có khi Facebook trả

-- Mỗi clip mỗi ngày (giờ Việt Nam) một dòng: lần đọc đầu tiên trong ngày.
CREATE TABLE social_clip_daily (
  content_id INTEGER NOT NULL REFERENCES social_content(id) ON DELETE CASCADE,
  day TEXT NOT NULL,                      -- YYYY-MM-DD
  at INTEGER NOT NULL,
  views INTEGER NOT NULL,
  likes INTEGER,
  comments INTEGER,
  shares INTEGER,
  follows INTEGER,
  PRIMARY KEY (content_id, day)
);
