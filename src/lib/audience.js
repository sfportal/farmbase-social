// Dữ liệu và quy tắc dùng chung: nhóm khách xem clip, tỉnh thành, Trang cộng đồng, nhãn AI.
import { HttpError } from './http.js';

export const AUDIENCES = {
  nha_vuon: 'Nhà vườn',
  htx: 'Hợp tác xã',
  thu_mua: 'Thu mua, xuất nhập khẩu',
  vat_tu: 'Phân bón, vật tư',
};

// 34 tỉnh, thành theo địa giới từ 7/2025.
export const PROVINCES = ['An Giang', 'Bắc Ninh', 'Cà Mau', 'Cao Bằng', 'Cần Thơ', 'Đà Nẵng', 'Đắk Lắk', 'Điện Biên', 'Đồng Nai', 'Đồng Tháp',
  'Gia Lai', 'Hà Nội', 'Hà Tĩnh', 'Hải Phòng', 'Huế', 'Hưng Yên', 'Khánh Hòa', 'Lai Châu', 'Lạng Sơn', 'Lào Cai', 'Lâm Đồng', 'Nghệ An',
  'Ninh Bình', 'Phú Thọ', 'Quảng Ngãi', 'Quảng Ninh', 'Quảng Trị', 'Sơn La', 'Tây Ninh', 'Thái Nguyên', 'Thanh Hóa', 'TP. Hồ Chí Minh',
  'Tuyên Quang', 'Vĩnh Long'];
export const MAX_PROVINCES = 10;

export const jsonOr = (s, d) => { try { return s ? JSON.parse(s) ?? d : d; } catch { return d; } };

// Lưu ý thêm cho AI khi viết bài của Trang cộng đồng.
const COMMUNITY_NOTE = 'Đây là Trang cộng đồng: chỉ chia sẻ kiến thức, câu chuyện; không nêu tên công ty, thương hiệu, dịch vụ, giá bán, hotline, website; không kêu gọi mua hàng hay liên hệ; kết bài bằng một câu hỏi mời bà con bình luận.';
export const styleNote = (style) => [style?.community ? COMMUNITY_NOTE : '', style?.note || ''].filter(Boolean).join(' ');

// Trang cộng đồng: những chỗ trong bài cần xem lại. Chỉ cảnh báo, người duyệt quyết định.
const L = '(?<![\\p{L}\\p{N}])';
const R = '(?![\\p{L}\\p{N}])';
const CHECKS = [
  [/farm\s*base/iu, 'tên FarmBase'],
  [new RegExp(`${L}bvi${R}`, 'iu'), 'tên BVI'],
  [/sale\s*fronts?/iu, 'tên Salefronts'],
  [new RegExp(`${L}dala${R}`, 'iu'), 'tên DaLa'],
  [/(?<!\d)(?:\+?84|0)(?:[\s.-]?\d){8,10}(?!\d)/u, 'số điện thoại'],
  [new RegExp(`\\d[\\d.,]*\\s*(?:nghìn|ngàn|triệu|tỷ)?\\s*(?:đồng(?!\\s+bào)|đ|vnđ|vnd)${R}|${L}\\d+k${R}`, 'iu'), 'giá tiền'],
  [new RegExp(`${L}(?:hotline|liên hệ|inbox|đặt mua|mua ngay|đặt hàng|khuyến mãi|giảm giá|ưu đãi)${R}`, 'iu'), 'lời mời mua hoặc liên hệ'],
];
export function communityWarnings(text) {
  const t = String(text || '').normalize('NFC');
  return CHECKS.filter(([re]) => re.test(t)).map(([, label]) => label);
}

// Các trường clip gửi từ khung Soạn bài hoặc API; không gửi thì giữ như cũ.
export function clipFields(body, row = {}) {
  const out = { ai_label: row.ai_label ?? null, audience: row.audience || null, provinces: row.provinces || null };
  if (body.ai_label !== undefined) out.ai_label = body.ai_label === null ? null : body.ai_label ? 1 : 0;
  if (body.audience !== undefined) {
    if (body.audience && !Object.hasOwn(AUDIENCES, body.audience)) throw new HttpError(400, `Nhóm khách không hợp lệ (dùng: ${Object.keys(AUDIENCES).join(', ')})`, 'bad_audience');
    out.audience = body.audience || null;
  }
  if (body.provinces !== undefined) {
    const list = [...new Set(Array.isArray(body.provinces) ? body.provinces.map((x) => String(x).normalize('NFC')) : [])];
    const bad = list.find((x) => !PROVINCES.includes(x));
    if (bad) throw new HttpError(400, `Không có tỉnh, thành "${bad.slice(0, 40)}" trong danh sách 34 tỉnh, thành`, 'bad_province');
    if (list.length > MAX_PROVINCES) throw new HttpError(400, `Mỗi clip chọn tối đa ${MAX_PROVINCES} tỉnh`, 'too_many');
    out.provinces = list.length ? JSON.stringify(list) : null;
  }
  return out;
}

// Nhãn AI thực tế của bài: chọn riêng cho bài, không chọn thì theo Trang (Trang cộng đồng bật sẵn).
export const aiLabelOn = (row, style) => (row.ai_label === null || row.ai_label === undefined ? !!style?.community : !!row.ai_label);
