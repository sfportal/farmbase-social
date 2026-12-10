-- Kênh vệ tinh: các kênh nội dung riêng (ví dụ kênh hoạt hình "Cô Pham & Chú Bây") tạo lượt xem tự nhiên,
-- sau này chạy quảng cáo và dẫn người xem về trang bán dịch vụ. Mỗi kênh có tài khoản trên nhiều nền tảng,
-- danh sách video theo trụ nội dung, bài đã đăng kèm số liệu, và liên kết rút gọn đếm lượt bấm (/r/<mã>).

CREATE TABLE social_sat_channels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,              -- không dấu, dùng làm utm_campaign
  description TEXT,
  pillars TEXT,                           -- JSON: ["Hiểu cây, thương cây", ...] (trụ nội dung, đánh số từ 1)
  schedule TEXT,                          -- JSON: {"1": "Trụ 1 · Hiểu cây", ...} lịch tuần, 1 = thứ Hai ... 7 = Chủ nhật
  landing_url TEXT,                       -- trang đích mặc định của liên kết rút gọn
  status TEXT NOT NULL DEFAULT 'chuan_bi' CHECK (status IN ('chuan_bi','dang_chay','tam_dung')),
  note TEXT,
  created_by INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE social_sat_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id INTEGER NOT NULL REFERENCES social_sat_channels(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('facebook','youtube','tiktok','instagram','zalo','khac')),
  name TEXT,
  url TEXT,
  page_id TEXT,                           -- Fanpage đã kết nối trong hệ thống (tùy chọn)
  followers INTEGER,
  followers_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX social_idx_sat_acc ON social_sat_accounts(channel_id);

CREATE TABLE social_sat_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id INTEGER NOT NULL REFERENCES social_sat_channels(id) ON DELETE CASCADE,
  code TEXT,                              -- mã video nội bộ, ví dụ V10
  title TEXT NOT NULL,
  pillar INTEGER,                         -- số trụ nội dung
  style TEXT,                             -- dạng video: hoạt hình phẳng, game 8-bit, ...
  hook TEXT,
  status TEXT NOT NULL DEFAULT 'y_tuong' CHECK (status IN ('y_tuong','kich_ban','dang_lam','cho_dang','da_dang','bo')),
  plan_date TEXT,                         -- YYYY-MM-DD
  script TEXT,
  media_note TEXT,                        -- nơi để file (thư mục trên máy, Kho ảnh, Drive)
  created_by INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX social_idx_sat_items ON social_sat_items(channel_id, plan_date);

CREATE TABLE social_sat_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES social_sat_items(id) ON DELETE CASCADE,
  account_id INTEGER REFERENCES social_sat_accounts(id) ON DELETE SET NULL,
  platform TEXT NOT NULL,
  url TEXT,
  posted_at INTEGER,
  views INTEGER NOT NULL DEFAULT 0,
  likes INTEGER NOT NULL DEFAULT 0,
  comments INTEGER NOT NULL DEFAULT 0,
  shares INTEGER NOT NULL DEFAULT 0,
  saves INTEGER NOT NULL DEFAULT 0,
  follows INTEGER NOT NULL DEFAULT 0,     -- người theo dõi mới nhờ video
  metrics_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX social_idx_sat_posts ON social_sat_posts(item_id);

CREATE TABLE social_sat_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  channel_id INTEGER NOT NULL REFERENCES social_sat_channels(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES social_sat_items(id) ON DELETE SET NULL,
  platform TEXT,                          -- utm_medium
  label TEXT,
  target_url TEXT NOT NULL,
  clicks INTEGER NOT NULL DEFAULT 0,
  last_click_at INTEGER,
  created_by INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX social_idx_sat_links ON social_sat_links(channel_id);

CREATE TABLE social_sat_clicks (
  link_id INTEGER NOT NULL REFERENCES social_sat_links(id) ON DELETE CASCADE,
  day TEXT NOT NULL,                      -- YYYY-MM-DD giờ Việt Nam
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (link_id, day)
);
