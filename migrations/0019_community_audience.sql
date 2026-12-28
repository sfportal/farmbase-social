-- Trang cộng đồng và nhóm khách xem clip.
-- ai_label: nhãn AI gửi lên Facebook (NULL = theo thiết lập của Trang, 1 = bật, 0 = tắt).
-- audience: clip dành cho nhóm khách nào (chỉ dùng nội bộ, không gửi lên Facebook).
-- provinces: JSON danh sách tỉnh được nhắc trong clip; tỉnh đầu tiên gắn làm vị trí trên Facebook nếu có mã địa điểm.
ALTER TABLE social_content ADD COLUMN ai_label INTEGER;
ALTER TABLE social_content ADD COLUMN audience TEXT;
ALTER TABLE social_content ADD COLUMN provinces TEXT;

-- Số liệu từng Reels đọc từ Facebook (video_insights), lưu tạm để không gọi lại mỗi lần mở trang.
CREATE TABLE social_clip_stats (
  content_id INTEGER PRIMARY KEY REFERENCES social_content(id) ON DELETE CASCADE,
  views INTEGER,
  avg_ms INTEGER,                         -- thời gian xem trung bình (mili giây)
  shares INTEGER,
  follows INTEGER,                        -- người theo dõi mới nhờ clip
  error TEXT,
  fetched_at INTEGER NOT NULL
);
