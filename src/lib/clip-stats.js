// Số liệu từng clip Reels: đọc từ Facebook (video_insights), lưu tạm và lưu theo ngày; các phép tính cho báo cáo video.
import { decryptSecret } from './crypto.js';
import { chunks } from './http.js';
import { graph } from '../routes/facebook.js';

const CORE = ['blue_reels_play_count', 'post_video_avg_time_watched', 'post_video_social_actions', 'post_video_followers'];
const FULL = [...CORE, 'fb_reels_replay_count', 'post_video_view_time', 'post_video_likes_by_reaction_type', 'post_video_retention_graph'];
const FIELDS = ['views', 'avg_ms', 'shares', 'follows', 'replays', 'watch_ms', 'likes', 'comments', 'length_ms', 'retention', 'reach'];
export const vnDay = (t) => new Date((t + 7 * 3600) * 1000).toISOString().slice(0, 10);

// Biểu đồ giữ chân: Facebook trả các mốc dọc theo clip. Đưa về [[vị trí 0..1, tỷ lệ còn xem 0..1], ...].
export function readRetention(v) {
  if (!v || typeof v !== 'object') return null;
  const pts = Object.entries(v).map(([k, y]) => [Number(k), Number(y)]).filter(([k, y]) => Number.isFinite(k) && Number.isFinite(y) && y >= 0).sort((a, b) => a[0] - b[0]);
  if (pts.length < 3) return null;
  const first = pts[0][0]; const span = pts[pts.length - 1][0] - first;
  // Phần trăm (0..100) hay tỷ lệ (0..1): nhìn mốc lớn nhất, xem lại có thể đẩy tỷ lệ lên trên 1 một chút.
  const div = Math.max(...pts.map((p) => p[1])) > 2 ? 100 : 1;
  return pts.map(([k, y]) => [Math.round(((k - first) / span) * 1000) / 1000, Math.round((y / div) * 1000) / 1000]);
}

export function readReelMetrics(d) {
  const by = Object.fromEntries((d?.data || []).map((m) => [m.name, m.values?.[0]?.value]));
  const num = (v) => (typeof v === 'number' ? Math.round(v) : null);
  // Bình luận, chia sẻ chỉ lấy khi Facebook tách riêng từng loại; nếu trả một số gộp thì để trống.
  const act = by.post_video_social_actions;
  const pick = (re) => {
    if (!act || typeof act !== 'object') return null;
    const k = Object.keys(act).find((x) => re.test(x));
    return k ? num(act[k]) : 0;
  };
  const lk = by.post_video_likes_by_reaction_type;
  return {
    views: num(by.blue_reels_play_count), avg_ms: num(by.post_video_avg_time_watched), follows: num(by.post_video_followers),
    shares: pick(/^shares?$/i), comments: pick(/^comments?$/i), replays: num(by.fb_reels_replay_count), watch_ms: num(by.post_video_view_time),
    likes: lk && typeof lk === 'object' ? Object.values(lk).reduce((a, b) => a + (Number(b) || 0), 0) : num(lk),
    retention: readRetention(by.post_video_retention_graph),
  };
}

// Mã lỗi giới hạn lượt gọi, mã Trang hỏng, thiếu quyền: gọi lại cách khác cũng vô ích.
const FINAL = new Set([4, 10, 17, 32, 190, 200, 613]);

// Đọc 1 clip: tối đa 3 lệnh gọi. Trả { ...chỉ số, calls } hoặc { error, calls }.
async function readClip(env, token, c) {
  const id = c.fb_post_id;
  let calls = 0;
  const tries = [
    async () => { const d = await graph(env, id, { access_token: token, fields: `length,video_insights.metric(${FULL.join(',')})` }); return { ...readReelMetrics(d.video_insights), length_ms: d.length > 0 ? Math.round(d.length * 1000) : null }; },
    // Một chỉ số bị Facebook bỏ thì cả lượt lỗi: lùi về 4 chỉ số chính, rồi riêng lượt xem.
    async () => readReelMetrics(await graph(env, `${id}/video_insights`, { access_token: token, metric: CORE.join(',') })),
    async () => readReelMetrics(await graph(env, `${id}/video_insights`, { access_token: token, metric: CORE[0] })),
  ];
  let err;
  for (const go of tries) {
    calls++;
    try {
      const r = await go();
      if (r.views !== null) return { ...r, calls };
      err = new Error('Facebook chưa có số liệu của clip này');
    } catch (e) { err = e; if (FINAL.has(e.fb?.code)) break; }
  }
  return { error: String(err.message).slice(0, 200), calls };
}

// Đọc và lưu số liệu các clip ({id, page_id, fb_post_id}). Dừng khi có thể vượt `budget` lệnh gọi ra ngoài
// (gói miễn phí: 50 mỗi lượt chạy). Trả số clip đã xử lý; clip lỗi giữ số liệu cũ, chỉ ghi lỗi.
export async function collectClips(env, clips, t, budget = 45) {
  if (!clips.length) return 0;
  const tokens = {};
  for (const part of chunks([...new Set(clips.map((c) => c.page_id))])) {
    const { results } = await env.DB.prepare(`SELECT id, access_token_enc, status FROM social_pages WHERE id IN (${part.map(() => '?').join(',')})`).bind(...part).all();
    for (const p of results) if (p.access_token_enc && p.status !== 'disconnected') tokens[p.id] = await decryptSecret(p.access_token_enc, env.TOKEN_KEY).catch(() => null);
  }
  let used = 0; let done = 0;
  for (const part of chunks(clips, 5)) {
    if (used + part.length * 3 > budget) break;
    const got = await Promise.all(part.map((c) => (tokens[c.page_id] ? readClip(env, tokens[c.page_id], c) : { error: 'Fanpage chưa kết nối', calls: 0 })));
    used += got.reduce((a, g) => a + g.calls, 0);
    await env.DB.batch(part.flatMap((c, i) => saveClip(env, c.id, got[i], t)));
    done += part.length;
  }
  return done;
}

export function saveClip(env, id, g, t) {
  if (g.error) return [env.DB.prepare('INSERT INTO social_clip_stats (content_id, error, fetched_at) VALUES (?, ?, ?) ON CONFLICT(content_id) DO UPDATE SET error = excluded.error, fetched_at = excluded.fetched_at').bind(id, g.error, t)];
  const val = (k) => (k === 'retention' ? (g.retention ? JSON.stringify(g.retention) : null) : g[k] ?? null);
  return [
    // Chỉ số lần này Facebook không trả thì giữ giá trị cũ.
    env.DB.prepare(`INSERT INTO social_clip_stats (content_id, ${FIELDS.join(', ')}, error, fetched_at) VALUES (?, ${FIELDS.map(() => '?').join(', ')}, NULL, ?)
      ON CONFLICT(content_id) DO UPDATE SET ${FIELDS.map((k) => `${k} = COALESCE(excluded.${k}, ${k})`).join(', ')}, error = NULL, fetched_at = excluded.fetched_at`)
      .bind(id, ...FIELDS.map(val), t),
    env.DB.prepare('INSERT INTO social_clip_daily (content_id, day, at, views, likes, comments, shares, follows) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(content_id, day) DO NOTHING')
      .bind(id, vnDay(t), t, g.views, val('likes'), val('comments'), val('shares'), val('follows')),
  ];
}

// Cron: mỗi sáng lưu số liệu clip trong 30 ngày; clip cũ hơn (tới 1 năm) mỗi tuần một lần.
export async function runClipStats(env, t = Math.floor(Date.now() / 1000)) {
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.page_id, c.fb_post_id, COALESCE(c.published_at, c.scheduled_at) AS at
     FROM social_content c JOIN social_pages p ON p.id = c.page_id LEFT JOIN social_clip_stats s ON s.content_id = c.id
     WHERE c.as_reel = 1 AND c.fb_post_id IS NOT NULL AND p.status != 'disconnected' AND p.access_token_enc IS NOT NULL
       AND (c.status = 'published' OR (c.status = 'scheduled' AND c.scheduled_at <= ?1)) AND COALESCE(c.published_at, c.scheduled_at) >= ?1 - 365 * 86400
       AND NOT EXISTS (SELECT 1 FROM social_clip_daily d WHERE d.content_id = c.id AND d.day = ?2)
       AND (s.fetched_at IS NULL OR s.fetched_at < ?1 - CASE WHEN COALESCE(c.published_at, c.scheduled_at) >= ?1 - 30 * 86400 THEN 1200 ELSE 6 * 86400 END)
     ORDER BY at DESC LIMIT 40`
  ).bind(t, vnDay(t)).all();
  // Cùng lượt chạy còn gửi lại webhook lỗi: chừa lại một phần giới hạn lệnh gọi.
  return collectClips(env, results, t, 35);
}

// ---------- Phép tính ----------
// Tỷ lệ còn xem tại vị trí p (0..1), nội suy giữa 2 mốc.
export function retentionAt(pts, p) {
  if (!pts?.length) return null;
  const i = pts.findIndex((x) => x[0] >= p);
  if (i < 0) return pts[pts.length - 1][1];
  if (i === 0) return pts[0][1];
  const [a, b] = [pts[i - 1], pts[i]];
  return a[1] + ((b[1] - a[1]) * (p - a[0])) / (b[0] - a[0]);
}

// Chỉ số tính thêm của 1 clip. Không đủ dữ liệu thì null.
export function clipMetrics(c) {
  const pts = c.retention; const len = c.length_ms; const s = len ? len / 1000 : null;
  const r3 = (x) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 1000) / 1000);
  const per1k = (n) => (typeof n === 'number' && c.views > 0 ? Math.round((n / c.views) * 10000) / 10 : null);
  let drop = null;
  if (pts && s > 6) {
    // Đoạn mất người xem nhiều nhất sau 3 giây đầu (3 giây đầu clip nào cũng rơi mạnh).
    const w = Math.max(2, s / 10);
    for (let a = 3; a + w <= s + 0.01; a += 0.5) {
      const lost = retentionAt(pts, a / s) - retentionAt(pts, Math.min(1, (a + w) / s));
      if (lost > 0.02 && (!drop || lost > drop.lost)) drop = { from: a, to: Math.round((a + w) * 10) / 10, lost: r3(lost) };
    }
  }
  return {
    watched: len && c.avg_ms !== null ? r3(c.avg_ms / len) : null,
    hook: pts && s >= 3 ? r3(retentionAt(pts, 3 / s)) : null,
    finish: pts ? r3(retentionAt(pts, 0.95)) : null,
    share_1k: per1k(c.shares), comment_1k: per1k(c.comments), follow_1k: per1k(c.follows), like_1k: per1k(c.likes), drop,
  };
}

// Lượt xem tăng thêm mỗi ngày từ các lần đọc ({day, at, views}, tăng dần). Lần đọc buổi sáng tính cho ngày hôm trước;
// cách nhau nhiều ngày thì chia đều. Clip đọc lần đầu trong 2 ngày sau khi đăng thì tính luôn từ lúc đăng.
export function dailyGrowth(rows, publishedAt) {
  const list = [...rows];
  if (list.length && publishedAt && list[0].at - publishedAt <= 2 * 86400) list.unshift({ at: publishedAt, views: 0 });
  const out = {};
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1]; const b = list[i];
    const gain = Math.max(0, b.views - a.views);
    const days = [];
    const end = vnDay(b.at);
    for (let t = a.at; vnDay(t) < end; t += 86400) days.push(vnDay(t));
    if (!days.length) days.push(end);
    for (const d of days) out[d] = (out[d] || 0) + gain / days.length;
  }
  return Object.keys(out).sort().map((day) => ({ day, views: Math.round(out[day]) }));
}
