// Chọn cách chạy việc AI: khóa API trên máy chủ, hoặc giao cho Claude của Chủ hệ thống qua connector (OAuth MCP).
// Giao cho Claude: generate() ghi đề bài vào social_ai_jobs rồi dừng bước đó (lỗi 'ai_queued'); Claude nhận việc bằng
// get_ai_job, trả bằng submit_ai_job; máy chủ chạy lại đúng bước đó (replay) và lần này lấy câu trả lời đã có (cùng đề bài
// thì cùng khóa SHA-256). Ngữ cảnh chạy (Trang, bước cần chạy lại) truyền qua AsyncLocalStorage (cờ nodejs_als).
import { AsyncLocalStorage } from 'node:async_hooks';
import { HttpError, now } from './http.js';
import { sha256 } from './crypto.js';
import { wakeSoon } from './ai-wake.js';

export const aiCtx = new AsyncLocalStorage();
export const withAi = (ctx, fn) => aiCtx.run(ctx, fn);

// Nhóm việc AI chọn được cách chạy. bg: chạy theo lịch, có bước chạy lại tự động; còn lại là việc bấm trên giao diện.
export const AI_GROUPS = [
  { key: 'daily', name: 'Trợ lý AI hằng ngày', note: 'Lập kế hoạch tuần, soạn bài 2 phương án, tự kiểm tra bài, bài chia sẻ tin báo (7h00).', tasks: ['plan', 'draft', 'check', 'share'], bg: true },
  { key: 'learn', name: 'Đọc tin báo hằng ngày', note: 'Tóm tắt tin mới vào kho kiến thức (7h00). Khóa API mặc định dùng Workers AI miễn phí.', tasks: ['digest'], bg: true },
  { key: 'suggest', name: 'Đề xuất cân chỉnh chủ đề', note: 'Sáng thứ Hai, thứ Năm: đề xuất cân chỉnh chủ đề theo tương tác (Quý khách bấm Chấp nhận mới áp dụng).', tasks: ['suggest'], bg: true },
  { key: 'compose', name: 'Soạn bài trên giao diện', note: 'Nút AI viết, viết lại, sửa theo góp ý, tạo prompt hình hoặc video. Qua connector: màn hình hiện khung "Đang chờ Claude", Claude làm xong thì kết quả tự hiện (chủ hệ thống có nút chạy ngay bằng khóa API).', tasks: ['write', 'revise', 'media'], bg: false },
  { key: 'competitor', name: 'Phân tích đối thủ', note: 'Phân tích mục dán vào và báo cáo đối thủ khi bấm nút. Qua connector: chờ Claude như Soạn bài trên giao diện.', tasks: ['cmp_item', 'cmp_report'], bg: false },
];
// Luôn dùng khóa API (cần kết quả ngay khi lưu, hoặc cần đọc hình): tóm tắt tài liệu, ý tưởng video, ảnh thành prompt.
export const API_ONLY = ['Tóm tắt tài liệu khi thêm vào kho kiến thức', 'Ý tưởng từ video YouTube tham khảo', 'Ảnh, video thành prompt (cần mô hình đọc hình)'];
const GROUP_OF = Object.fromEntries(AI_GROUPS.flatMap((g) => g.tasks.map((t) => [t, g.key])));
// Kiểm tra bài đi theo việc gọi nó: trong lượt chạy theo lịch thuộc Trợ lý hằng ngày, bấm trên giao diện thì thuộc Soạn bài.
export const groupOf = (task) => (task === 'check' ? (aiCtx.getStore()?.replay ? 'daily' : 'compose') : GROUP_OF[task] || null);
export const TASK_LABELS = {
  plan: 'Kế hoạch tuần', draft: 'Soạn bài trợ lý', check: 'Kiểm tra bài', share: 'Bài chia sẻ tin báo', digest: 'Tóm tắt tin báo',
  suggest: 'Đề xuất chủ đề', prompts: 'Đề xuất prompt', write: 'AI viết bài', revise: 'Sửa bài theo góp ý', media: 'Prompt hình, video',
  cmp_item: 'Phân tích mục đối thủ', cmp_report: 'Báo cáo đối thủ',
};

// Cách chạy: 'api' (khóa API đã cài), 'connector' (Claude của Chủ hệ thống), 'free' (Workers AI miễn phí của Cloudflare, trả lời ngay).
export const ROUTES = ['api', 'connector', 'free'];
// Cài đặt 'ai_route': { groups: { daily: 'api' | 'connector' | 'free', ... }, fallback: true }.
// fallback: 7h45 Claude chưa làm xong việc theo lịch thì máy chủ tự chạy bằng khóa API (nếu có).
export async function aiRoute(env) {
  let v = {};
  try {
    const row = env.DB ? await env.DB.prepare("SELECT value FROM social_settings WHERE key = 'ai_route'").first() : null;
    v = JSON.parse(row?.value || '{}') || {};
  } catch { v = {}; }
  const groups = {};
  for (const g of AI_GROUPS) groups[g.key] = ROUTES.includes(v.groups?.[g.key]) ? v.groups[g.key] : 'api';
  return { groups, fallback: v.fallback !== false };
}
export async function usesConnector(env, task) {
  const g = groupOf(task);
  return !!g && (await aiRoute(env)).groups[g] === 'connector';
}
// Nhóm việc chọn "Miễn phí": generate() dùng Workers AI dù đã cài khóa Claude, DeepSeek.
export async function usesFree(env, task) {
  const g = groupOf(task);
  return !!g && (await aiRoute(env)).groups[g] === 'free';
}
export async function anyConnector(env) {
  return Object.values((await aiRoute(env)).groups).includes('connector');
}

export const MAX_OPEN = 100;
export const isQueued = (e) => e?.code === 'ai_queued';
function queued(bg, id) {
  const e = new HttpError(409, bg
    ? 'Đã giao việc này cho Claude qua connector; Claude làm xong, hệ thống tự chạy tiếp.'
    : 'Đã giao việc này cho Claude qua connector. Khi Claude làm xong (xem Thiết lập AI), Quý khách bấm lại nút này để nhận kết quả.', 'ai_queued');
  // Giao diện dùng job_id để tự chờ Claude làm xong rồi gửi lại yêu cầu (không phải bấm lại).
  if (id) e.extra = { job_id: id };
  return e;
}

// Lấy câu trả lời Claude đã làm cho đúng đề bài này, chưa có thì ghi việc mới và dừng bước (lỗi ai_queued).
export async function viaConnector(env, { task, system, prompt, maxTokens }) {
  const grp = groupOf(task);
  const key = await sha256(`${task}\n${system}\n${prompt}`);
  const row = await env.DB.prepare('SELECT id, status, result FROM social_ai_jobs WHERE key = ?').bind(key).first();
  if (row && (row.status === 'xong' || row.status === 'dung') && row.result) {
    if (row.status === 'xong') await env.DB.prepare("UPDATE social_ai_jobs SET status = 'dung' WHERE id = ?").bind(row.id).run();
    return { text: row.result, provider: 'connector' };
  }
  const ctx = aiCtx.getStore() || {};
  const bg = AI_GROUPS.find((g) => g.key === grp)?.bg && !!ctx.replay;
  if (!row || row.status === 'huy' || row.status === 'het') {
    // Chặn dồn việc (bấm liên tục, lỗi lặp): tối đa MAX_OPEN việc chờ Claude cùng lúc.
    const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM social_ai_jobs WHERE status IN ('moi','nhan')").first();
    if (open.n >= MAX_OPEN) throw new HttpError(429, `Đang có ${open.n} việc chờ Claude, vui lòng nhờ Claude làm bớt hoặc hủy bớt trên trang Thiết lập AI`, 'ai_jobs_full');
    const t = now();
    await env.DB.prepare(`INSERT INTO social_ai_jobs (key, task, grp, page_id, system, prompt, max_tokens, replay, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'moi', ?)
      ON CONFLICT(key) DO UPDATE SET status = 'moi', result = NULL, done_by = NULL, claimed_at = NULL, done_at = NULL, replay = excluded.replay, created_at = excluded.created_at`)
      .bind(key, task, grp, ctx.page_id || null, system, prompt, maxTokens, bg ? JSON.stringify(ctx.replay) : null, t).run();
    const fresh = await env.DB.prepare('SELECT id FROM social_ai_jobs WHERE key = ?').bind(key).first();
    wakeSoon(env); // bật "Tự gọi Claude" thì mở phiên Claude làm ngay (tối đa 1 lần mỗi 3 phút)
    throw queued(bg, fresh?.id);
  }
  throw queued(bg, row?.id);
}

// Việc theo lịch của một Trang đã dùng kết quả Claude trong ngày (tránh đề xuất lặp khi chạy lại nhiều lần).
export async function usedToday(env, task, pageId, since) {
  const r = await env.DB.prepare("SELECT 1 FROM social_ai_jobs WHERE task = ? AND COALESCE(page_id, '') = ? AND status = 'dung' AND done_at >= ? LIMIT 1")
    .bind(task, pageId || '', since).first();
  return !!r;
}
