-- Bài có video: đăng thành Reels (video dọc 9:16, 3–90 giây) thay vì video thường.
ALTER TABLE social_content ADD COLUMN as_reel INTEGER NOT NULL DEFAULT 0;
