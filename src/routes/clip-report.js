// Báo cáo từng video (#/bao-cao-video): Reels đăng từ FarmBase Social. Chỉ đọc Facebook, không ghi gì lên đó.
import { HttpError, json, now, chunks } from '../lib/http.js';
import { allowedPageIds } from '../lib/auth.js';
import { AUDIENCES, jsonOr } from '../lib/audience.js';
import { graph } from './facebook.js';
import { decryptSecret } from '../lib/crypto.js';
import { collectClips, clipMetrics, dailyGrowth, retentionAt as at, vnDay } from '../lib/clip-stats.js';
import { scope, publishedClips, isStale, staffOnly } from './audience.js';

const title = (m) => (String(m || '').split('\n').find((x) => x.trim()) || '').trim().slice(0, 160);
const vnHour = (t) => new Date((t + 7 * 3600) * 1000).getUTCHours();
const LENGTHS = [[15, 'Đến 15 giây'], [30, '16 đến 30 giây'], [60, '31 đến 60 giây'], [Infinity, 'Trên 60 giây']];

export function shapeClip(c) {
  const x = { ...c, retention: jsonOr(c.retention, null), provinces: jsonOr(c.provinces, []) };
  return { ...x, ...clipMetrics(x), title: title(c.message) };
}

// Gộp một nhóm clip: trung bình mỗi clip; tỷ lệ chia sẻ tính trên tổng lượt xem của các clip có số liệu.
export function groupStats(clips) {
  const seen = clips.filter((c) => typeof c.views === 'number');
  const avg = (k) => { const v = seen.map((c) => c[k]).filter((n) => typeof n === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const rate = (k) => { const v = seen.filter((c) => typeof c[k] === 'number' && c.views > 0); const n = v.reduce((a, c) => a + c.views, 0); return n ? Math.round((v.reduce((a, c) => a + c[k], 0) / n) * 10000) / 10 : null; };
  const r3 = (n) => (n === null ? null : Math.round(n * 1000) / 1000);
  return { clips: clips.length, measured: seen.length, views: seen.length ? Math.round(avg('views')) : null, avg_ms: avg('avg_ms') === null ? null : Math.round(avg('avg_ms')), watched: r3(avg('watched')), hook: r3(avg('hook')), finish: r3(avg('finish')), share_1k: rate('shares'), follow_1k: rate('follows'), comment_1k: rate('comments') };
}

function groupBy(clips, keyOf) {
  const m = new Map();
  for (const c of clips) for (const k of [].concat(keyOf(c) ?? [])) m.set(k, [...(m.get(k) || []), c]);
  return [...m].map(([label, list]) => ({ label, ...groupStats(list) }));
}

async function dailyRows(env, ids, fromDay) {
  const by = {};
  for (const part of chunks(ids)) {
    const { results } = await env.DB.prepare(`SELECT content_id, day, at, views, likes, comments, shares, follows FROM social_clip_daily WHERE content_id IN (${part.map(() => '?').join(',')}) AND day >= ? ORDER BY day`).bind(...part, fromDay).all();
    for (const r of results) (by[r.content_id] ||= []).push(r);
  }
  return by;
}

// GET /api/clips?page_id=&days=30&all=1
export async function clipList(request, env, user) {
  const s = await scope(request, env, user);
  const t = now();
  const rows = await publishedClips(env, s.ids, s.days, t);
  const clips = rows.map((r) => ({ ...shapeClip(r), message: undefined, retention: undefined, created_by: undefined, audience_label: AUDIENCES[r.audience] || null }));
  const sum = (k) => { const v = clips.map((c) => c[k]).filter((n) => typeof n === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
  const daily = await dailyRows(env, clips.map((c) => c.id), vnDay(t - 31 * 86400));
  const grow = {};
  for (const c of clips) for (const d of dailyGrowth(daily[c.id] || [], c.at)) grow[d.day] = (grow[d.day] || 0) + d.views;
  const today = vnDay(t);
  return json({
    days: s.days, pages: s.pages, clips, stale: clips.filter((c) => isStale(c, t)).length,
    total: { views: sum('views'), watch_ms: sum('watch_ms'), likes: sum('likes'), comments: sum('comments'), shares: sum('shares'), follows: sum('follows'), ...Object.fromEntries(Object.entries(groupStats(clips)).filter(([k]) => ['clips', 'measured', 'avg_ms', 'watched', 'hook', 'finish'].includes(k))) },
    growth: Object.keys(grow).filter((d) => d < today).sort().slice(-30).map((day) => ({ day, views: grow[day] })),
    groups: {
      hour: groupBy(clips, (c) => vnHour(c.at)).sort((a, b) => a.label - b.label).map((g) => ({ ...g, label: `${g.label}h` })),
      length: groupBy(clips, (c) => (c.length_ms ? LENGTHS.findIndex(([n]) => Math.round(c.length_ms / 1000) <= n) : null)).sort((a, b) => a.label - b.label).map((g) => ({ ...g, label: LENGTHS[g.label][1] })),
      audience: groupBy(clips, (c) => c.audience).map((g) => ({ ...g, label: AUDIENCES[g.label] || g.label })),
      province: groupBy(clips, (c) => c.provinces),
    },
  });
}

async function clipRow(env, user, id) {
  staffOnly(user);
  const row = await env.DB.prepare(
    `SELECT c.id, c.page_id, p.name AS page_name, c.message, c.fb_post_id, c.audience, c.provinces, COALESCE(c.published_at, c.scheduled_at) AS at, c.status, p.access_token_enc, s.*
     FROM social_content c JOIN social_pages p ON p.id = c.page_id LEFT JOIN social_clip_stats s ON s.content_id = c.id
     WHERE c.id = ? AND c.as_reel = 1 AND c.fb_post_id IS NOT NULL AND (c.status = 'published' OR (c.status = 'scheduled' AND c.scheduled_at <= ?))`
  ).bind(Number(id) || 0, now()).first();
  if (!row || !(await allowedPageIds(env, user)).includes(row.page_id)) throw new HttpError(404, 'Không tìm thấy clip đã đăng', 'not_found');
  return row;
}

// GET /api/clips/:id : chi tiết 1 clip, so với trung bình các clip khác của cùng Trang trong 90 ngày
export async function clipDetail(request, env, user, id) {
  const { access_token_enc: _t, content_id: _c, ...row } = await clipRow(env, user, id);
  const t = now();
  const others = (await publishedClips(env, [row.page_id], 90, t)).filter((c) => c.id !== row.id).map(shapeClip);
  const rows = (await dailyRows(env, [row.id], '2000-01-01'))[row.id] || [];
  const base = groupStats(others);
  const curves = others.map((c) => c.retention).filter(Boolean);
  return json({
    clip: { ...shapeClip(row), audience_label: AUDIENCES[row.audience] || null, link: `https://www.facebook.com/reel/${encodeURIComponent(row.fb_post_id)}` },
    page_avg: base.measured >= 3 ? base : null, others: base.measured,
    // Đường trung bình Trang trên biểu đồ giữ chân: 21 mốc dọc theo clip.
    page_curve: curves.length >= 3 ? Array.from({ length: 21 }, (_, i) => [i / 20, Math.round((curves.reduce((a, c) => a + at(c, i / 20), 0) / curves.length) * 1000) / 1000]) : null,
    growth: dailyGrowth(rows, row.at).filter((d) => d.day < vnDay(t)).slice(-60), readings: rows.length, stale: isStale(row, t),
  });
}

// POST /api/clips/:id/refresh : đọc lại ngay 1 clip, cách nhau ít nhất 2 phút
export async function refreshClip(request, env, user, id) {
  const row = await clipRow(env, user, id);
  const t = now();
  if (row.fetched_at && t - row.fetched_at < 120) return json({ ok: true, skipped: true });
  await collectClips(env, [row], t);
  // Số người xem: Facebook đổi chỉ số này trong năm 2026, không có thì bỏ qua.
  try {
    const token = await decryptSecret(row.access_token_enc, env.TOKEN_KEY);
    const d = await graph(env, `${row.page_id}_${row.fb_post_id}/insights`, { access_token: token, metric: 'post_total_media_view_unique' });
    const v = d.data?.[0]?.values?.[0]?.value;
    if (typeof v === 'number') await env.DB.prepare('UPDATE social_clip_stats SET reach = ? WHERE content_id = ?').bind(v, row.id).run();
  } catch { /* chưa có số người xem */ }
  return json({ ok: true });
}
