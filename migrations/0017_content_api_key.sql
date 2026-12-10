-- Bài tạo qua API mở: ghi mã API đã tạo bài, để mã chỉ sửa, gửi duyệt được bài của chính mã.
ALTER TABLE social_content ADD COLUMN api_key_id INTEGER;
