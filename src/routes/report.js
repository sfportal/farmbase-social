// Báo cáo hiệu quả Fanpage theo ngày: tin nhắn, bình luận, khách mới, trả lời, thời gian phản hồi (từ hộp thư),
// bài đăng và tương tác (từ bài viết), lượt xem, tương tác, người theo dõi mới (Page Insights, cần quyền read_insights).
// Chỉ đọc. Quyền: Fanpage được giao.
import { decryptSecret } from '../lib/crypto.js';
import { HttpError, json, chunks } from '../lib/http.js';
import { allowedPageIds } from '../lib/auth.js';
import { graph } from './facebook.js';

const TZ = 7 * 3600; // giờ Việt Nam
const DAY = 86400;
export const REPORT_DAYS = [7, 15, 30, 90];
// Chỉ số Page Insights thử lấy từng cái (Facebook đổi, bỏ chỉ số theo phiên bản; cái nào lỗi thì bỏ qua).
export const INSIGHT_METRICS = {
  page_post_engagements: 'Tương tác với nội dung',
  page_impressions_unique: 'Người tiếp cận',
  page_media_view: 'Lượt xem nội dung',
  page_views_total: 'Lượt xem Trang',
  page_total_actions: 'Lượt nhấp nút liên hệ trên Trang',
  page_daily_follows_unique: 'Người theo dõi mới',
  page_daily_unfollows_unique: 'Người bỏ theo dõi',
};

const dayKey = (ts) => new Date((ts + TZ) * 1000).toISOString().slice(0, 10);

function emptyDay(date) {
  return { date, messages_in: 0, comments_in: 0, new_chats: 0, new_commenters: 0, replies: 0, auto_replies: 0, posts: 0, reactions: 0, post_comments: 0, shares: 0, post_views: 0, insights: {} };
}
const grid = () => Array.from({ length: 7 }, () => Array(24).fill(0));
// Ô của lưới khung giờ: thứ (0 = thứ Hai) và giờ, giờ Việt Nam.
const cell = (ts) => { const d = new Date((ts + TZ) * 1000); return [(d.getUTCDay() + 6) % 7, d.getUTCHours()]; };

// Thời gian phản hồi: từ tin đầu tiên của khách (chưa được trả lời) tới tin trả lời đầu tiên của Trang trong cùng cuộc trò chuyện.
function responseTimes(rows) {
  const waiting = new Map();
  const out = [];
  for (const m of rows) {
    if (m.direction === 'in') { if (!waiting.has(m.conversation_id)) waiting.set(m.conversation_id, m.created_at); }
    else if (waiting.has(m.conversation_id)) {
      const d = m.created_at - waiting.get(m.conversation_id);
      waiting.delete(m.conversation_id);
      if (d >= 0 && d <= DAY) out.push({ at: m.created_at, secs: d, auto: !!m.auto });
    }
  }
  return { times: out, unanswered: waiting.size };
}

async function inboxStats(env, pageId, from, to) {
  const { results: msgs } = await env.DB.prepare(
    `SELECT m.conversation_id, m.direction, m.channel, m.auto, m.created_at, c.kind FROM social_messages m
     JOIN social_conversations c ON c.id = m.conversation_id
     WHERE c.page_id = ? AND m.created_at >= ? AND m.created_at < ? ORDER BY m.created_at, m.id LIMIT 20000`
  ).bind(pageId, from, to).all();
  const { results: convs } = await env.DB.prepare(
    'SELECT kind, created_at FROM social_conversations WHERE page_id = ? AND created_at >= ? AND created_at < ?'
  ).bind(pageId, from, to).all();
  return { msgs, convs };
}

function summarizeInbox({ msgs, convs }) {
  const s = { messages_in: 0, comments_in: 0, new_chats: 0, new_commenters: 0, replies: 0, auto_replies: 0 };
  for (const m of msgs) {
    if (m.direction === 'in') { if (m.channel === 'comment') s.comments_in++; else s.messages_in++; }
    else { s.replies++; if (m.auto) s.auto_replies++; }
  }
  for (const c of convs) { if (c.kind === 'message') s.new_chats++; else s.new_commenters++; }
  const rt = responseTimes(msgs.filter((m) => m.kind === 'message'));
  const manual = rt.times.filter((x) => !x.auto).map((x) => x.secs).sort((a, b) => a - b);
  s.answered = rt.times.length;
  s.unanswered = rt.unanswered;
  s.median_response_secs = manual.length ? manual[Math.floor(manual.length / 2)] : null;
  return s;
}

async function postsSince(env, pageId, token, since) {
  const out = [];
  let params = {
    access_token: token, since: String(since), limit: '100',
    fields: 'id,created_time,message,full_picture,permalink_url,status_type,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).filter(stream).limit(0)',
  };
  for (let i = 0; i < 3; i++) {
    const d = await graph(env, `${pageId}/posts`, params);
    out.push(...(d.data || []));
    const after = d.paging?.next ? d.paging?.cursors?.after : null;
    if (!after) break;
    params = { ...params, after };
  }
  return out;
}

async function insight(env, pageId, token, metric, since, until) {
  const d = await graph(env, `${pageId}/insights`, { access_token: token, metric, period: 'day', since: String(since), until: String(until) });
  const values = d.data?.[0]?.values || [];
  // end_time là cuối ngày theo giờ của Facebook: ngày của số liệu là ngày trước end_time.
  return values.map((v) => ({ date: dayKey(Math.floor(Date.parse(v.end_time) / 1000) - DAY), value: typeof v.value === 'number' ? v.value : Number(v.value) || 0 }));
}

// Lượt xem từng bài: thử post_media_view (chỉ số mới), không được thì post_impressions_unique; dò trên bài đầu rồi dùng cho cả nhóm.
// Các bài còn lại đọc theo nhóm 50 bài mỗi lượt gọi (?ids=), nhóm lỗi thì đọc từng bài (tối đa 20) để không vượt 50 yêu cầu con.
export async function postViews(env, token, ids) {
  if (!ids.length) return { metric: null, views: {} };
  const one = async (id, metric) => {
    const d = await graph(env, `${id}/insights`, { access_token: token, metric });
    const v = d.data?.[0]?.values?.[0]?.value;
    return typeof v === 'number' ? v : null;
  };
  let metric = null; const views = {};
  for (const m of ['post_media_view', 'post_impressions_unique']) {
    try { const v = await one(ids[0], m); if (v !== null) { metric = m; views[ids[0]] = v; break; } } catch { /* thử chỉ số sau */ }
  }
  if (!metric) return { metric: null, views };
  for (const part of chunks(ids.slice(1), 50)) {
    try {
      const d = await graph(env, '', { access_token: token, ids: part.join(','), fields: `insights.metric(${metric})` });
      for (const id of part) { const v = d[id]?.insights?.data?.[0]?.values?.[0]?.value; if (typeof v === 'number') views[id] = v; }
    } catch {
      const rest = await Promise.allSettled(part.slice(0, 20).map((id) => one(id, metric)));
      rest.forEach((r, i) => { if (r.status === 'fulfilled' && r.value !== null) views[part[i]] = r.value; });
    }
  }
  return { metric, views };
}

// Reels của Trang: Facebook có thể không trả Reels trong danh sách bài viết (/posts), nên đọc thêm /video_reels và bỏ cái đã có trong /posts.
// Lượt xem Reels: số lượt phát (blue_reels_play_count). Lỗi (chưa có quyền, Trang chưa có Reels) thì bỏ qua, không chặn báo cáo.
const REEL_FIELDS = 'id,created_time,description,permalink_url,picture,likes.summary(true).limit(0),comments.summary(true).limit(0)';
async function reelsSince(env, pageId, token, since, posts) {
  const d = await graph(env, `${pageId}/video_reels`, { access_token: token, fields: REEL_FIELDS, limit: '50' });
  const seen = new Set(posts.map((p) => String(p.id).split('_').pop()));
  const same = (r) => posts.some((p) => Math.abs(Date.parse(p.created_time) - Date.parse(r.created_time)) <= 300e3 && (p.message || '').trim().slice(0, 40) === (r.description || '').trim().slice(0, 40));
  const reels = (d.data || []).filter((r) => r.created_time && Date.parse(r.created_time) / 1000 >= since && !seen.has(String(r.id)) && !same(r));
  const plays = await Promise.allSettled(reels.slice(0, 15).map((r) => graph(env, `${r.id}/video_insights`, { access_token: token, metric: 'blue_reels_play_count' })));
  return reels.map((r, i) => {
    const v = plays[i]?.status === 'fulfilled' ? plays[i].value.data?.[0]?.values?.[0]?.value : null;
    return {
      id: r.id, created_time: r.created_time, message: r.description || '', full_picture: r.picture || null,
      permalink_url: r.permalink_url ? new URL(r.permalink_url, 'https://www.facebook.com').href : null, status_type: 'reel',
      reactions: { summary: { total_count: r.likes?.summary?.total_count ?? 0 } }, comments: { summary: { total_count: r.comments?.summary?.total_count ?? 0 } },
      reel_views: typeof v === 'number' ? v : null,
    };
  });
}

function countInbox(msgs, convs, from, to) {
  const s = { messages_in: 0, comments_in: 0, new_customers: 0, replies: 0 };
  for (const m of msgs) {
    if (m.created_at < from || m.created_at >= to) continue;
    if (m.direction === 'in') { if (m.channel === 'comment') s.comments_in++; else s.messages_in++; } else s.replies++;
  }
  for (const c of convs) if (c.created_at >= from && c.created_at < to) s.new_customers++;
  return s;
}

// GET /api/report?page_id=&days=30
export async function pageReport(request, env, user) {
  const q = new URL(request.url).searchParams;
  const days = Number(q.get('days') || 30);
  if (!REPORT_DAYS.includes(days)) throw new HttpError(400, 'Khoảng thời gian không hợp lệ', 'bad_days');
  const pageId = q.get('page_id') || '';
  const allowed = await allowedPageIds(env, user);
  if (!allowed.includes(pageId)) throw new HttpError(404, 'Không tìm thấy Fanpage', 'not_found');
  const page = await env.DB.prepare('SELECT id, name, access_token_enc, status FROM social_pages WHERE id = ?').bind(pageId).first();
  if (!page) throw new HttpError(404, 'Không tìm thấy Fanpage', 'not_found');

  // Khoảng: từ 0 giờ (giờ Việt Nam) của ngày đầu tới hết hôm nay; kỳ trước dài bằng kỳ này, liền trước.
  const nowTs = Math.floor(Date.now() / 1000);
  const todayStart = Math.floor((nowTs + TZ) / DAY) * DAY - TZ;
  const from = todayStart - (days - 1) * DAY;
  const to = todayStart + DAY;
  const prevFrom = from - days * DAY;

  const list = [];
  const byDate = new Map();
  for (let t = from; t < to; t += DAY) { const d = emptyDay(dayKey(t)); list.push(d); byDate.set(d.date, d); }

  // 1. Hộp thư (lưu trong hệ thống từ khi bật webhook).
  const cur = await inboxStats(env, pageId, from, to);
  const prev = await inboxStats(env, pageId, prevFrom, from);
  for (const m of cur.msgs) {
    const d = byDate.get(dayKey(m.created_at)); if (!d) continue;
    if (m.direction === 'in') { if (m.channel === 'comment') d.comments_in++; else d.messages_in++; }
    else { d.replies++; if (m.auto) d.auto_replies++; }
  }
  for (const c of cur.convs) { const d = byDate.get(dayKey(c.created_at)); if (d) { if (c.kind === 'message') d.new_chats++; else d.new_commenters++; } }
  // Hôm nay (tới giờ hiện tại) so với hôm qua cùng khung giờ và cả ngày hôm qua.
  const all = { msgs: [...prev.msgs, ...cur.msgs], convs: [...prev.convs, ...cur.convs] };
  const today = {
    today: countInbox(all.msgs, all.convs, todayStart, nowTs + 1),
    yesterday_same_time: countInbox(all.msgs, all.convs, todayStart - DAY, nowTs + 1 - DAY),
    yesterday: countInbox(all.msgs, all.convs, todayStart - DAY, todayStart),
    hour: new Date((nowTs + TZ) * 1000).getUTCHours(),
  };
  // Khung giờ khách tương tác theo thứ và giờ (giờ Việt Nam), 3 lớp:
  // heat_inbox: tin nhắn, bình luận của khách, đúng giờ khách gửi (hộp thư);
  // heat_views: lượt xem bài, Reels, video; heat_reacts: thích (cảm xúc), chia sẻ, bình luận bài: tính vào giờ đăng bài,
  // vì Facebook không cho biết giờ của từng lượt xem, lượt thích. heat = tổng 3 lớp.
  const heatInbox = grid(); const heatViews = grid(); const heatReacts = grid();
  for (const m of cur.msgs) {
    if (m.direction !== 'in') continue;
    const [r, h] = cell(m.created_at); heatInbox[r][h]++;
  }
  const first = await env.DB.prepare(
    'SELECT MIN(m.created_at) AS t FROM social_messages m JOIN social_conversations c ON c.id = m.conversation_id WHERE c.page_id = ?'
  ).bind(pageId).first();

  // 2. Bài đăng và 3. Page Insights (lỗi thì báo, không chặn báo cáo).
  const errors = [];
  const metrics = {};
  let postTotals = null;
  let recent = [];
  let viewsMetric = null;
  const stats = { fan_count: null, followers_count: null };
  if (page.access_token_enc && page.status !== 'disconnected') {
    const token = await decryptSecret(page.access_token_enc, env.TOKEN_KEY);
    const span = days <= 30 ? prevFrom : from; // Facebook cho tối đa khoảng 90 ngày mỗi lần
    const [info, posts, ...ins] = await Promise.allSettled([
      graph(env, pageId, { access_token: token, fields: 'fan_count,followers_count' }),
      postsSince(env, pageId, token, from).then(async (list) => {
        const reels = await reelsSince(env, pageId, token, from, list).catch(() => []);
        return [...list, ...reels].sort((a, b) => Date.parse(b.created_time) - Date.parse(a.created_time));
      }),
      ...Object.keys(INSIGHT_METRICS).map((m) => insight(env, pageId, token, m, span, to)),
    ]);
    if (info.status === 'fulfilled') {
      stats.fan_count = info.value.fan_count ?? null; stats.followers_count = info.value.followers_count ?? null;
      await env.DB.prepare('UPDATE social_pages SET fan_count = ?, followers_count = ?, stats_at = ? WHERE id = ?').bind(stats.fan_count, stats.followers_count, nowTs, pageId).run();
    }
    if (posts.status === 'fulfilled') {
      // Lượt xem của mọi bài trong kỳ (bài viết, video, Reels); Reels đọc riêng có sẵn số lượt phát.
      const pv = await postViews(env, token, posts.value.filter((p) => p.status_type !== 'reel').map((p) => p.id));
      viewsMetric = pv.metric;
      const viewsOf = (p) => (p.status_type === 'reel' ? p.reel_views : pv.views[p.id]) ?? null;
      const shaped = posts.value.map((p) => {
        const r = p.reactions?.summary?.total_count ?? 0; const c = p.comments?.summary?.total_count ?? 0; const sh = p.shares?.count ?? 0;
        const views = viewsOf(p);
        return { p, ts: Math.floor(Date.parse(p.created_time) / 1000), r, c, sh, views };
      });
      // Hiệu quả từng bài gần đây (tối đa 8 bài mới nhất trong kỳ). Tương tác = thích + bình luận + chia sẻ + lượt xem.
      recent = shaped.slice(0, 8).map(({ p, ts, r, c, sh, views }) => {
        const text = p.message || '';
        return { id: p.id, created_time: ts, message: text.length > 140 ? `${text.slice(0, 140)}…` : text, kind: p.status_type === 'reel' ? 'reel' : /video/.test(p.status_type || '') ? 'video' : 'post',
          picture: p.full_picture || null, permalink_url: p.permalink_url || null, reactions: r, comments: c, shares: sh, engagement: r + c + sh + (views || 0), views };
      });
      // Bình luận bài đã có trong hộp thư (đúng giờ khách gửi) khi hộp thư ghi nhận từ trước lúc đăng bài; nếu không thì tính vào giờ đăng bài.
      const inboxFrom = first?.t || null;
      postTotals = { posts: 0, reactions: 0, post_comments: 0, shares: 0, views: 0, with_views: 0 };
      for (const { ts, r, c, sh, views } of shaped) {
        const [row, h] = cell(ts);
        heatViews[row][h] += views || 0;
        heatReacts[row][h] += r + sh + (inboxFrom && inboxFrom <= ts ? 0 : c);
        const d = byDate.get(dayKey(ts)); if (!d) continue;
        d.posts++; d.reactions += r; d.post_comments += c; d.shares += sh; d.post_views += views || 0;
        postTotals.posts++; postTotals.reactions += r; postTotals.post_comments += c; postTotals.shares += sh; postTotals.views += views || 0;
        if (views !== null) postTotals.with_views++;
      }
    } else errors.push({ source: 'posts', message: posts.reason?.message || 'Lỗi' });
    const fromKey = dayKey(from);
    Object.keys(INSIGHT_METRICS).forEach((m, i) => {
      const r = ins[i];
      if (r.status !== 'fulfilled') { errors.push({ source: m, message: r.reason?.message || 'Lỗi' }); return; }
      // Không có giá trị nào (chưa cấp quyền read_insights hoặc Trang chưa đủ điều kiện có thống kê): coi như chưa có, không hiện số 0.
      if (!r.value.length) { errors.push({ source: m, message: 'Facebook chưa trả số liệu' }); return; }
      let total = 0; let prevTotal = 0;
      for (const v of r.value) {
        if (v.date >= fromKey) { const d = byDate.get(v.date); if (d) { d.insights[m] = v.value; total += v.value; } }
        else prevTotal += v.value;
      }
      metrics[m] = { label: INSIGHT_METRICS[m], total, prev: days <= 30 ? prevTotal : null };
    });
  } else errors.push({ source: 'page', message: 'Fanpage chưa kết nối hoặc đã ngắt' });

  return json({
    page: { id: page.id, name: page.name },
    days,
    from: dayKey(from),
    to: dayKey(to - 1),
    inbox_since: first?.t || null,
    daily: list,
    inbox: summarizeInbox(cur),
    inbox_prev: summarizeInbox(prev),
    posts: postTotals,
    stats,
    today,
    heat: heatInbox.map((row, r) => row.map((v, h) => v + heatViews[r][h] + heatReacts[r][h])),
    heat_inbox: heatInbox,
    heat_views: heatViews,
    heat_reacts: heatReacts,
    recent_posts: recent,
    views_metric: viewsMetric,
    metrics,
    errors,
  });
}
