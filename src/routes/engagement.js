// Tương tác bài đã đăng của Fanpage trong 7, 15, 30 ngày, gom theo chủ đề.
// Trợ lý AI dùng bản tóm tắt này khi lập kế hoạch, soạn bài và đề xuất cân chỉnh chủ đề (Quý khách duyệt).
// Đọc Facebook một lần, lưu tạm 12 giờ trong social_settings 'engagement:<id Trang>' để tiết kiệm lượt gọi.
import { fetchPagePosts } from './posts.js';
import { now } from '../lib/http.js';
import { loadTopics } from './topics.js';
import { postViews } from './report.js';
import { decryptSecret } from '../lib/crypto.js';

const DAY = 86400;
const TTL = 12 * 3600;
const VERSION = 3; // đổi cách tính thì tăng số này để bản lưu cũ được tính lại
// Bài hệ thống của Facebook (đổi ảnh đại diện, ảnh bìa): không phải nội dung, không tính khi đánh giá chủ đề.
const PROFILE_RE = /updated (their|his|her|the) (profile picture|cover photo)|đã cập nhật ảnh (đại diện|bìa)|changed (their|the) profile picture/i;
const norm = (s) => String(s || '').toLowerCase().normalize('NFC');
// Từ khóa của chủ đề con: trường keywords (phân tách bằng dấu phẩy, chấm phẩy, xuống dòng) và tên chủ đề con.
function topicKeys(c) {
  return [...new Set([...String(c.keywords || '').split(/[,;\n]/), c.title].map((x) => norm(x).trim()).filter((x) => x.length >= 4))];
}
// Đoán chủ đề con cho bài chưa gắn chủ đề: cần khớp ít nhất 2 từ khóa, hoặc 1 cụm dài (từ 8 ký tự).
function guessTopic(message, subs) {
  const m = norm(message);
  let best = null;
  for (const s of subs) {
    const hits = s.keys.filter((k) => m.includes(k));
    const score = hits.length + (hits.some((k) => k.length >= 8) ? 1 : 0);
    if (score >= 2 && (!best || score > best.score)) best = { id: s.id, score, hits: hits.slice(0, 3) };
  }
  return best;
}
const cut = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const avg = (sum, n) => (n ? Math.round((sum / n) * 10) / 10 : 0);

export async function cachedEngagement(env, pageId) {
  const row = await env.DB.prepare('SELECT value FROM social_settings WHERE key = ?').bind(`engagement:${pageId}`).first();
  try { return row ? JSON.parse(row.value) : null; } catch { return null; }
}

// Tính lại (nếu bản lưu đã cũ hơn 12 giờ hoặc fresh = true). Lỗi Facebook thì trả bản cũ, kèm lỗi.
export async function pageEngagement(env, pageId, { fresh = false } = {}) {
  const old = await cachedEngagement(env, pageId);
  if (!fresh && old && old.v === VERSION && now() - old.at < TTL) return old;
  const page = await env.DB.prepare('SELECT id, name, picture_url, access_token_enc FROM social_pages WHERE id = ?').bind(pageId).first();
  if (!page) return null;
  const t = now();
  let posts = [];
  try {
    let after = '';
    for (let i = 0; i < 3; i++) { // tối đa 3 trang x 50 bài trong 30 ngày
      const r = await fetchPagePosts(env, page, { limit: 50, after, since: t - 30 * DAY });
      posts.push(...r.posts.filter((p) => p.created_time && p.created_time >= t - 30 * DAY));
      if (!r.after || r.posts.length < 50) break;
      after = r.after;
    }
  } catch (e) {
    return old ? { ...old, error: cut(e.message, 200) } : { at: t, error: cut(e.message, 200), windows: [], topics: [], top: [], low: [], text: '' };
  }
  // Lượt xem từng bài (bài viết, video, Reels); lỗi thì bỏ qua, chỉ thiếu lượt xem.
  try {
    const pv = await postViews(env, await decryptSecret(page.access_token_enc, env.TOKEN_KEY), posts.map((p) => p.id));
    posts = posts.map((p) => ({ ...p, views: pv.views[p.id] ?? null }));
  } catch { posts = posts.map((p) => ({ ...p, views: null })); }
  const viewsOf = (l) => l.reduce((a, p) => a + (p.views || 0), 0);
  const withViews = (l) => l.filter((p) => p.views !== null).length;
  // Bài đăng qua hệ thống: chủ đề con (topic_id) và loại bài (ai_meta.kind = 'share' là bài chia sẻ tin báo), khớp theo id bài Facebook.
  const { results: rows } = await env.DB.prepare('SELECT fb_post_id, topic_id, json_extract(ai_meta, \'$.kind\') AS kind FROM social_content WHERE page_id = ? AND fb_post_id IS NOT NULL').bind(pageId).all();
  const sys = {};
  for (const r of rows) { sys[r.fb_post_id] = r; sys[`${pageId}_${r.fb_post_id}`] = r; }
  const tops = await loadTopics(env, pageId);
  const subMap = {};
  const subs = [];
  for (const p of tops) for (const c of p.children) { subMap[c.id] = { sub: c, parent: p }; subs.push({ id: c.id, keys: topicKeys(c) }); }
  // Phân loại từng bài: topic (gắn chủ đề khi soạn), guess (đoán theo từ khóa), share (chia sẻ tin báo, liên kết),
  // other (không khớp chủ đề; đăng thẳng trên Facebook hoặc soạn trên hệ thống chưa gắn chủ đề), profile (đổi ảnh đại diện, ảnh bìa: không tính).
  posts = posts.map((p) => {
    const r = sys[p.id] || sys[String(p.id).split('_').pop()] || null;
    const base = { ...p, source: r ? 'system' : 'facebook', topic_id: null };
    if (r?.topic_id && subMap[r.topic_id]) return { ...base, cls: 'topic', topic_id: r.topic_id };
    if (r?.kind === 'share' || (!r && p.type === 'shared_story')) return { ...base, cls: 'share' };
    if (PROFILE_RE.test(p.message || '')) return { ...base, cls: 'profile' };
    const g = guessTopic(p.message, subs);
    if (g) return { ...base, cls: 'guess', topic_id: g.id, hits: g.hits };
    return { ...base, cls: 'other' };
  });

  const windows = [7, 15, 30].map((d) => {
    const list = posts.filter((p) => p.created_time >= t - d * DAY);
    const sum = list.reduce((a, p) => a + p.engagement, 0);
    return { days: d, posts: list.length, engagement: sum, avg: avg(sum, list.length), views: viewsOf(list), avg_views: avg(viewsOf(list), withViews(list)), comments: list.reduce((a, p) => a + p.comments, 0), shares: list.reduce((a, p) => a + p.shares, 0) };
  });
  // Theo chủ đề cha (30 ngày): bài gắn chủ đề và bài đoán theo từ khóa; tỷ lệ thực tế tính trên mọi bài nội dung (trừ đổi ảnh đại diện, ảnh bìa).
  const evaluated = posts.filter((p) => p.cls !== 'profile');
  const tagged = posts.filter((p) => p.cls === 'topic');
  const pct = (n) => (evaluated.length ? Math.round((n / evaluated.length) * 100) : 0);
  const sumOf = (l) => l.reduce((a, x) => a + x.engagement, 0);
  const topics = tops.map((p) => {
    const list = posts.filter((x) => x.topic_id && subMap[x.topic_id].parent.id === p.id);
    const subsOut = p.children.map((c) => {
      const l2 = list.filter((x) => x.topic_id === c.id);
      return { id: c.id, title: c.title, posts: l2.length, guessed: l2.filter((x) => x.cls === 'guess').length, avg: avg(sumOf(l2), l2.length), avg_views: avg(viewsOf(l2), withViews(l2)) };
    }).filter((x) => x.posts);
    return { id: p.id, title: p.title, share: p.share || 0, posts: list.length, guessed: list.filter((x) => x.cls === 'guess').length, actual: pct(list.length), avg: avg(sumOf(list), list.length), avg_views: avg(viewsOf(list), withViews(list)), subs: subsOut };
  });
  const shareL = posts.filter((p) => p.cls === 'share');
  const otherL = posts.filter((p) => p.cls === 'other');
  const extra = {
    share: { posts: shareL.length, actual: pct(shareL.length), avg: avg(sumOf(shareL), shareL.length), system: shareL.filter((x) => x.source === 'system').length },
    other: { posts: otherL.length, actual: pct(otherL.length), avg: avg(sumOf(otherL), otherL.length), facebook: otherL.filter((x) => x.source === 'facebook').length, system: otherL.filter((x) => x.source === 'system').length },
    profile: posts.filter((p) => p.cls === 'profile').length,
  };
  const label = (p) => (p.cls === 'topic' || p.cls === 'guess' ? subMap[p.topic_id].sub.title : null);
  const brief = (p) => ({ id: p.id, line: cut(p.message.split('\n')[0], 90), created_time: p.created_time, engagement: p.engagement, views: p.views, reactions: p.reactions, comments: p.comments, shares: p.shares, permalink_url: p.permalink_url, topic: label(p), cls: p.cls, source: p.source, hits: p.hits || undefined });
  const sorted = [...evaluated].sort((a, b) => b.engagement - a.engagement);
  const top = sorted.slice(0, 3).map(brief);
  const low = evaluated.length > 5 ? sorted.slice(-3).reverse().map(brief) : [];
  const items = [...posts].sort((a, b) => b.created_time - a.created_time).slice(0, 60).map(brief);
  const out = { v: VERSION, at: t, windows, topics, extra, items, top, low, tagged: tagged.length, guessed: posts.filter((p) => p.cls === 'guess').length, evaluated: evaluated.length, total: posts.length };
  out.text = engagementText(out);
  await env.DB.prepare('INSERT INTO social_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .bind(`engagement:${pageId}`, JSON.stringify(out), t).run();
  return out;
}

// Bản tóm tắt ngắn cho AI (khoảng 150–300 token).
export function engagementText(e) {
  if (!e || !e.total) return '';
  const w = e.windows.map((x) => `${x.days} ngày: ${x.posts} bài, ${x.engagement} thích/bình luận/chia sẻ, TB ${x.avg}/bài${x.views ? `, ${x.views} lượt xem, TB ${x.avg_views}/bài` : ''}`).join(' | ');
  const tp = e.topics.filter((x) => x.posts || x.share).map((x) => `- ${x.title} (id ${x.id}): kế hoạch ${x.share}%, thực tế ${x.actual}% (${x.posts} bài), TB ${x.avg} tương tác/bài${x.avg_views ? `, ${x.avg_views} lượt xem/bài` : ''}${x.subs.length ? `; chủ đề con: ${x.subs.map((s) => `${s.title} ${s.posts} bài TB ${s.avg}`).join(', ')}` : ''}`).join('\n');
  const top = e.top.map((p) => `- ${p.engagement} tương tác${p.views ? `, ${p.views} lượt xem` : ''}${p.topic ? ` [${p.topic}]` : ''}: ${p.line}`).join('\n');
  const low = e.low.map((p) => `- ${p.engagement} tương tác${p.views ? `, ${p.views} lượt xem` : ''}${p.topic ? ` [${p.topic}]` : ''}: ${p.line}`).join('\n');
  const x = e.extra;
  const ex = x ? [x.share.posts ? `- Chia sẻ tin báo, liên kết: ${x.share.actual}% (${x.share.posts} bài), TB ${x.share.avg} tương tác/bài` : '', x.other.posts ? `- Khác, không khớp chủ đề: ${x.other.actual}% (${x.other.posts} bài: ${x.other.facebook} đăng thẳng trên Facebook, ${x.other.system} soạn trên hệ thống chưa gắn chủ đề), TB ${x.other.avg} tương tác/bài` : ''].filter(Boolean).join('\n') : '';
  const head = e.evaluated !== undefined ? `Theo chủ đề (30 ngày, ${e.evaluated} bài nội dung: ${e.tagged} gắn chủ đề, ${e.guessed} đoán theo từ khóa):` : `Theo chủ đề (30 ngày, ${e.tagged}/${e.total} bài có gắn chủ đề):`;
  return [`TƯƠNG TÁC BÀI ĐÃ ĐĂNG: ${w}`, (e.tagged || e.guessed || ex) ? `${head}\n${tp}${ex ? `\n${ex}` : ''}` : '', top ? `Bài tương tác cao:\n${top}` : '', low ? `Bài tương tác thấp:\n${low}` : ''].filter(Boolean).join('\n');
}
