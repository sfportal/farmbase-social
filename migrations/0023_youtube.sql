-- Kênh YouTube: kết nối bằng đăng nhập Google (OAuth, quyền quản lý YouTube), soạn, duyệt rồi tải video từ Kho lên kênh.
-- Kênh gắn với một Fanpage (page_id) để dùng chung phân quyền: ai được giao Fanpage thì làm việc được trên kênh đó.
-- Kênh chưa gắn Fanpage chỉ Chủ hệ thống thấy. Mã làm mới (refresh token) của Google mã hóa AES-GCM bằng TOKEN_KEY.

CREATE TABLE social_yt_channels (
  id TEXT PRIMARY KEY,                -- id kênh YouTube (UC...)
  title TEXT NOT NULL,
  handle TEXT,                        -- @ten-kenh
  thumbnail_url TEXT,
  page_id TEXT REFERENCES social_pages(id) ON DELETE SET NULL,
  refresh_token_enc TEXT,
  uploads_playlist TEXT,              -- danh sách "Video tải lên" của kênh, để đọc video gần đây
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','error','disconnected')),
  subscriber_count INTEGER,
  video_count INTEGER,
  view_count INTEGER,
  stats_at INTEGER,
  last_error TEXT,
  connected_by INTEGER REFERENCES social_users(id),
  connected_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE social_yt_videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL REFERENCES social_yt_channels(id) ON DELETE CASCADE,
  media_id INTEGER REFERENCES social_media(id) ON DELETE SET NULL,       -- video trong Kho
  thumb_media_id INTEGER REFERENCES social_media(id) ON DELETE SET NULL, -- ảnh bìa (tùy chọn)
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  tags TEXT,                          -- JSON mảng thẻ
  category_id TEXT NOT NULL DEFAULT '22',
  privacy TEXT NOT NULL DEFAULT 'public' CHECK (privacy IN ('public','unlisted','private')),
  made_for_kids INTEGER NOT NULL DEFAULT 0,
  ai_label INTEGER NOT NULL DEFAULT 0, -- nội dung tổng hợp bằng AI trông như thật (status.containsSyntheticMedia)
  scheduled_at INTEGER,               -- giờ công khai (unix); NULL = đăng ngay khi duyệt
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','pending','rejected','uploading','scheduled','published','failed')),
  yt_video_id TEXT,
  reject_reason TEXT,
  last_error TEXT,
  warning TEXT,                       -- lỗi phụ không chặn đăng (ví dụ kênh chưa được đặt ảnh bìa riêng)
  views INTEGER,
  likes INTEGER,
  comments INTEGER,
  stats_at INTEGER,
  published_at INTEGER,
  created_by INTEGER REFERENCES social_users(id),
  approved_by INTEGER REFERENCES social_users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX social_idx_yt_videos_channel ON social_yt_videos(channel_id, status);
CREATE INDEX social_idx_yt_videos_time ON social_yt_videos(scheduled_at);
