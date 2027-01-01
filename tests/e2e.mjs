// Kiểm tra toàn luồng trên máy: cần `npm run dev` đang chạy ở cổng 8790 (D1 cục bộ, không đụng dữ liệu thật).
// Chạy: node tests/e2e.mjs   (ảnh chụp lưu ở test-output/)
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { encryptSecret } from '../src/lib/crypto.js';

// Máy chủ Facebook giả (cổng 8791, khớp FB_GRAPH_BASE trong wrangler.test.jsonc).
const graphHits = [];
const fakePost = (pageId, i) => ({
  id: `${pageId}_${i}`, message: `Bài thử số ${i} của Trang ${pageId}\nDòng thứ hai`, created_time: new Date(Date.now() - (i + 1) * 86400e3).toISOString(),
  permalink_url: `https://www.facebook.com/${pageId}/posts/${i}`, status_type: 'added_photos',
  reactions: { data: [], summary: { total_count: 10 * i } }, comments: { data: [], summary: { total_count: i } }, shares: { count: i % 2 },
});
const graphWrites = [];
let reelFull = false;
let fbSeq = 0;
const hookHits = []; // webhook đi: máy chủ bên thứ ba giả nhận ở /hook-ok, /hook-fail (trả lỗi 500)
const wakeHits = []; // Tự gọi Claude: máy chủ Anthropic giả nhận lời gọi routine
const ytHits = []; // Google, YouTube giả
let ytSeq = 0;
const fakeGraph = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname.startsWith('/v1/claude_code/routines/')) {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    wakeHits.push({ path: u.pathname, headers: req.headers, body: JSON.parse(raw || '{}') });
    res.setHeader('content-type', 'application/json');
    if (/thuhoi/.test(req.headers.authorization || '')) { res.statusCode = 401; return res.end('{"type":"error","error":{"type":"authentication_error"}}'); }
    return res.end(JSON.stringify({ type: 'routine_fire', claude_code_session_id: 'session_01Thu', claude_code_session_url: 'https://claude.ai/code/session_01Thu' }));
  }
  if (u.pathname.startsWith('/hook-')) {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    hookHits.push({ path: u.pathname, headers: req.headers, raw, body: JSON.parse(raw) });
    res.statusCode = u.pathname === '/hook-fail' ? 500 : 200;
    return res.end(u.pathname === '/hook-fail' ? 'loi' : '{"ok":true}');
  }
  // Google, YouTube giả: đăng nhập Google (đổi mã), kênh, tải video kiểu resumable, ảnh bìa, xóa video.
  if (u.pathname === '/token' || u.pathname === '/revoke' || u.pathname.startsWith('/upload') || (u.pathname.startsWith('/youtube/v3/') && (req.headers.authorization || req.method !== 'GET'))) {
    const chunksIn = [];
    for await (const chunk of req) chunksIn.push(chunk);
    const raw = Buffer.concat(chunksIn);
    res.setHeader('content-type', 'application/json');
    const bad = (code, reason, message) => { res.statusCode = code; return res.end(JSON.stringify({ error: { code, message, errors: [{ reason, message }] } })); };
    if (u.pathname === '/token') {
      const p = Object.fromEntries(new URLSearchParams(raw.toString()));
      ytHits.push({ path: '/token', params: p });
      if (p.client_secret !== 'google-bi-mat-thu') { res.statusCode = 401; return res.end('{"error":"invalid_client"}'); }
      if (p.grant_type === 'authorization_code') {
        if (p.code === 'ok' || p.code === 'noscope') return res.end(JSON.stringify({ access_token: 'yt-at', refresh_token: 'yt-rt', expires_in: 3599, scope: p.code === 'ok' ? 'https://www.googleapis.com/auth/youtube' : 'openid' }));
        res.statusCode = 400; return res.end('{"error":"invalid_grant","error_description":"Bad Request"}');
      }
      if (p.refresh_token === 'yt-rt') return res.end(JSON.stringify({ access_token: 'yt-at', expires_in: 3599 }));
      res.statusCode = 400; return res.end('{"error":"invalid_grant","error_description":"Token has been expired or revoked."}');
    }
    if (u.pathname === '/revoke') { ytHits.push({ path: '/revoke', params: Object.fromEntries(new URLSearchParams(raw.toString())) }); return res.end('{}'); }
    if (u.pathname.startsWith('/upload-session/')) {
      ytHits.push({ path: u.pathname, method: req.method, length: raw.length, contentLength: Number(req.headers['content-length']) });
      return res.end(JSON.stringify({ id: `ytv${u.pathname.split('/').pop()}` }));
    }
    if (req.headers.authorization !== 'Bearer yt-at') return bad(401, 'authError', 'Invalid Credentials');
    if (u.pathname === '/upload/youtube/v3/videos') {
      const meta = JSON.parse(raw.toString() || '{}');
      ytHits.push({ path: u.pathname, meta, size: Number(req.headers['x-upload-content-length']), type: req.headers['x-upload-content-type'] });
      if (/QUOTA/.test(meta.snippet?.title || '')) return bad(403, 'quotaExceeded', 'The request cannot be completed because you have exceeded your quota.');
      res.setHeader('location', `http://localhost:8791/upload-session/${++ytSeq}`);
      return res.end('{}');
    }
    if (u.pathname === '/upload/youtube/v3/thumbnails/set') { ytHits.push({ path: u.pathname, videoId: u.searchParams.get('videoId'), length: raw.length }); return bad(403, 'forbidden', "The authenticated user doesn't have permissions to upload and set custom video thumbnails."); }
    if (u.pathname === '/youtube/v3/videos' && req.method === 'DELETE') { ytHits.push({ path: 'delete', id: u.searchParams.get('id') }); res.statusCode = 204; return res.end(); }
    if (u.pathname === '/youtube/v3/channels') return res.end(JSON.stringify({ items: [{ id: 'UCthu1', snippet: { title: 'FarmBase Thử', customUrl: '@farmbasethu', thumbnails: { default: { url: `${BASE}/icons/icon.svg` } } }, statistics: { subscriberCount: '1200', videoCount: '34', viewCount: '56000' }, contentDetails: { relatedPlaylists: { uploads: 'UUthu1' } } }] }));
    if (u.pathname === '/youtube/v3/playlistItems') return res.end(JSON.stringify({ items: [{ contentDetails: { videoId: 'ytv1' } }, { contentDetails: { videoId: 'ytcu' } }] }));
    if (u.pathname === '/youtube/v3/videos') {
      return res.end(JSON.stringify({ items: u.searchParams.get('id').split(',').map((id) => ({ id, snippet: { title: `Video ${id}`, publishedAt: new Date().toISOString(), thumbnails: { medium: { url: `${BASE}/icons/icon.svg` } } },
        statistics: { viewCount: '321', likeCount: '12', commentCount: '3' }, status: { privacyStatus: 'public' }, contentDetails: { duration: 'PT45S' } })) }));
    }
    return bad(404, 'notFound', 'không có');
  }
  graphHits.push(u.pathname + '?' + u.searchParams.toString());
  res.setHeader('content-type', 'application/json');
  if (req.method !== 'GET') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const params = Object.fromEntries(new URLSearchParams(req.method === 'DELETE' ? u.search : raw));
    // Reels: Facebook tự lấy file theo header file_url ở máy chủ rupload
    if (u.pathname.startsWith('/video-upload/')) {
      graphWrites.push({ method: req.method, path: u.pathname, params: { file_url: req.headers.file_url }, token: (req.headers.authorization || '').replace('OAuth ', '') });
      return res.end('{"success":true}');
    }
    const w = u.pathname.match(/^\/v[\d.]+\/(.+?)(?:\/(feed|photos|videos|video_reels|messages|subscribed_apps|comments))?$/);
    const pageId = w[1];
    const token = params.access_token;
    delete params.access_token;
    graphWrites.push({ method: req.method, path: u.pathname, params, token });
    if (req.method === 'DELETE') return res.end('{"success":true}');
    const tokenOk = w[2] === 'comments' ? /^ma-trang-/.test(token || '') : token === `ma-trang-${pageId}`;
    if (!tokenOk) { res.statusCode = 400; return res.end('{"error":{"message":"Mã truy cập không hợp lệ","code":190}}'); }
    fbSeq++;
    if (w[2] === 'subscribed_apps') return res.end('{"success":true}');
    if (w[2] === 'comments') return res.end(JSON.stringify({ id: `reply${fbSeq}` }));
    if (w[2] === 'video_reels' && params.place === '99999') { res.statusCode = 400; return res.end('{"error":{"message":"(#100) Param place must be a valid place ID","code":100}}'); }
    if (w[2] === 'video_reels') return res.end(JSON.stringify(params.upload_phase === 'start' ? { video_id: `reel${fbSeq}`, upload_url: `https://rupload.facebook.com/video-upload/v27.0/reel${fbSeq}` } : { success: true }));
    if (w[2] === 'messages') {
      const rc = JSON.parse(params.recipient);
      return res.end(JSON.stringify({ recipient_id: rc.id || `psid-${rc.comment_id}`, message_id: `mid.out${fbSeq}` }));
    }
    return res.end(JSON.stringify(w[2] === 'photos' ? { id: `photo${fbSeq}`, post_id: `${pageId}_p${fbSeq}` } : { id: `${pageId}_f${fbSeq}` }));
  }
  // Quảng cáo: tài khoản act_555 (VND), 2 chiến dịch, chỉ chiến dịch 1 có số liệu.
  const ad = u.pathname.match(/^\/v[\d.]+\/(me\/adaccounts|act_\d+(?:\/campaigns|\/insights)?|700[12](?:\/insights|\/adsets|\/ads)?)$/);
  if (ad) {
    if (u.searchParams.get('access_token') !== 'ma-nguoi-dung') { res.statusCode = 400; return res.end('{"error":{"message":"Mã truy cập không hợp lệ","code":190}}'); }
    const p = ad[1];
    if (p === 'me/adaccounts' && (u.searchParams.get('fields') || '').includes('business')) { res.statusCode = 400; return res.end('{"error":{"message":"(#100) Requires business_management permission to access the field.","code":100}}'); }
    if (p === 'me/adaccounts') return res.end(JSON.stringify({ data: [{ id: 'act_555', account_id: '555', name: 'QC FarmBase', currency: 'VND', account_status: 1, amount_spent: '1500000' }] }));
    if (p === 'act_555') return res.end(JSON.stringify({ id: 'act_555', account_id: '555', name: 'QC FarmBase', currency: 'VND', account_status: 1 }));
    if (p === 'act_555/campaigns') return res.end(JSON.stringify({ data: [
      { id: '7002', name: 'Chiến dịch tạm dừng', status: 'PAUSED', effective_status: 'PAUSED', objective: 'OUTCOME_TRAFFIC', lifetime_budget: '2000000' },
      { id: '7001', name: 'Tin nhắn sầu riêng', status: 'ACTIVE', effective_status: 'ACTIVE', objective: 'OUTCOME_ENGAGEMENT', daily_budget: '200000' }] }));
    const row = { spend: '700000', impressions: '35000', reach: '20000', clicks: '900', ctr: '2.57', cpm: '20000', actions: [{ action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '35' }, { action_type: 'link_click', value: '400' }] };
    if (p === '7001' || p === '7002') return res.end(JSON.stringify({ id: p, name: p === '7001' ? 'Tin nhắn sầu riêng' : 'Chiến dịch tạm dừng', effective_status: p === '7001' ? 'ACTIVE' : 'PAUSED', objective: 'OUTCOME_ENGAGEMENT', daily_budget: '200000', account_id: '555', start_time: '2026-11-01T08:00:00+0700' }));
    if (p.startsWith('7002/')) return res.end('{"data":[]}');
    if (p === '7001/adsets') return res.end(JSON.stringify({ data: [{ id: '8001', name: 'Nông dân Đắk Lắk', effective_status: 'ACTIVE', targeting: { age_min: 25, age_max: 55, genders: [1], geo_locations: { regions: [{ name: 'Đắk Lắk' }] } } }] }));
    if (p === '7001/ads') return res.end(JSON.stringify({ data: [{ id: '9001', name: 'Ảnh vườn sầu riêng', effective_status: 'ACTIVE', adset_id: '8001', creative: { thumbnail_url: `${BASE}/icons/icon.svg`, body: 'Nhắn tin để được tư vấn mã số vùng trồng', effective_object_story_id: '111_1' } }] }));
    if (p === '7001/insights') {
      const q = u.searchParams;
      const detail = { ...row, frequency: '1.75', cpc: '777.78', cost_per_action_type: [{ action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '20000' }] };
      if (q.get('time_increment')) return res.end(JSON.stringify({ data: [{ date_start: '2026-11-19', ...row, spend: '300000' }, { date_start: '2026-11-20', ...row, spend: '400000' }] }));
      if (q.get('level') === 'adset') return res.end(JSON.stringify({ data: [{ adset_id: '8001', ...detail }] }));
      if (q.get('level') === 'ad') return res.end(JSON.stringify({ data: [{ ad_id: '9001', ...detail }] }));
      if (q.get('breakdowns') === 'age,gender') return res.end(JSON.stringify({ data: [{ age: '25-34', gender: 'male', spend: '500000', reach: '12000', impressions: '20000', clicks: '600', actions: row.actions }, { age: '35-44', gender: 'female', spend: '200000', reach: '8000', impressions: '15000', clicks: '300' }] }));
      if (q.get('breakdowns') === 'publisher_platform') return res.end(JSON.stringify({ data: [{ publisher_platform: 'facebook', spend: '600000', reach: '18000', impressions: '30000', clicks: '800' }, { publisher_platform: 'instagram', spend: '100000', reach: '2000', impressions: '5000', clicks: '100' }] }));
      return res.end(JSON.stringify({ data: [detail] }));
    }
    if (p === 'act_555/insights') return res.end(JSON.stringify({ data: u.searchParams.get('level') === 'campaign' ? [{ campaign_id: '7001', ...row }] : [row] }));
    res.statusCode = 400; return res.end('{"error":{"message":"(#200) Không có quyền","code":200}}');
  }
  // Giờ đăng thật của bài (hành trình bài đăng): hỏi gộp ?ids= hoặc từng bài; id có "gone" là bài đã bị xóa trên Facebook.
  const FB_T = '2026-11-25T01:02:03+0000';
  if (/^\/v[\d.]+\/?$/.test(u.pathname) && u.searchParams.get('ids') && !(u.searchParams.get('fields') || '').includes('insights')) {
    const ids = u.searchParams.get('ids').split(',');
    if (ids.some((x) => x.includes('gone'))) { res.statusCode = 404; return res.end('{"error":{"message":"Some of the aliases you requested do not exist","code":803}}'); }
    return res.end(JSON.stringify(Object.fromEntries(ids.map((x) => [x, { id: x, created_time: FB_T }]))));
  }
  const one = u.pathname.match(/^\/v[\d.]+\/(\d+_[\w]+|photo\d+)$/);
  if (one && u.searchParams.get('fields') === 'created_time') {
    if (one[1].includes('gone')) { res.statusCode = 404; return res.end('{"error":{"message":"không có","code":100}}'); }
    return res.end(JSON.stringify({ id: one[1], created_time: FB_T }));
  }
  const who = u.pathname.match(/^\/v[\d.]+\/(\d+)$/);
  // Khách 901: Facebook không cho đọc hồ sơ theo id, chỉ lấy được tên qua danh sách cuộc trò chuyện của Trang.
  if (who && who[1] === '901') { res.statusCode = 400; return res.end('{"error":{"message":"Unsupported get request.","code":100}}'); }
  const cv = u.pathname.match(/^\/v[\d.]+\/(\d+)\/conversations$/);
  if (cv) return res.end(JSON.stringify({ data: u.searchParams.get('user_id') === '901' ? [{ id: 't_1', participants: { data: [{ id: '901', name: 'Nguyễn Văn Khách' }, { id: cv[1], name: 'Trang' }] } }] : [] }));
  if (who && (u.searchParams.get('fields') || '').includes('name')) return res.end(JSON.stringify({ id: who[1], name: `Khách ${who[1]}`, profile_pic: `${BASE}/icons/icon.svg` }));
  // Số lượt thích, theo dõi của Trang; lượt xem từng bài (chỉ số mới post_media_view).
  const pinfo = u.pathname.match(/^\/v[\d.]+\/(\d+)$/);
  if (pinfo && (u.searchParams.get('fields') || '').includes('fan_count') && !(u.searchParams.get('fields') || '').includes('name')) return res.end(JSON.stringify({ id: pinfo[1], fan_count: 130, followers_count: 160 }));
  // Lượt xem theo nhóm bài (?ids=a,b&fields=insights.metric(post_media_view)).
  if (/^\/v[\d.]+\/$/.test(u.pathname) && u.searchParams.get('ids')) {
    if (!(u.searchParams.get('fields') || '').includes('post_media_view')) { res.statusCode = 400; return res.end('{"error":{"message":"(#100) invalid metric","code":100}}'); }
    const out = {};
    for (const id of u.searchParams.get('ids').split(',')) out[id] = { id, insights: { data: [{ name: 'post_media_view', period: 'lifetime', values: [{ value: 100 * Number(id.split('_')[1]) }] }] } };
    return res.end(JSON.stringify(out));
  }
  // Reels của Trang: 1 Reels mới (không có trong /posts) và 1 Reels trùng bài 111_1; số lượt phát của Reels.
  const rl = u.pathname.match(/^\/v[\d.]+\/(\d+)\/video_reels$/);
  if (rl) return res.end(JSON.stringify({ data: [
    { id: '9901', created_time: new Date(Date.now() - 3 * 3600e3).toISOString(), description: 'Reels thử', permalink_url: '/reel/9901/', picture: `${BASE}/icons/icon.svg`, likes: { summary: { total_count: 7 } }, comments: { summary: { total_count: 2 } } },
    { id: '1', created_time: fakePost(rl[1], 1).created_time, description: 'trùng', likes: { summary: { total_count: 99 } }, comments: { summary: { total_count: 0 } } },
  ] }));
  if (/^\/v[\d.]+\/9901\/video_insights$/.test(u.pathname)) return res.end(JSON.stringify({ data: [{ name: 'blue_reels_play_count', period: 'lifetime', values: [{ value: 500 }] }] }));
  // Báo cáo video: một lượt gọi lấy độ dài và mọi chỉ số. reelFull = false: Facebook bỏ một chỉ số, cả lượt lỗi.
  if (/^\/v[\d.]+\/reel\d+$/.test(u.pathname) && u.searchParams.get('fields')?.startsWith('length,video_insights')) {
    if (!reelFull) { res.statusCode = 400; return res.end('{"error":{"message":"(#100) invalid metric","code":100}}'); }
    return res.end(JSON.stringify({ length: 20.5, video_insights: { data: Object.entries({ blue_reels_play_count: 1500, post_video_avg_time_watched: 8200, post_video_social_actions: { COMMENT: 4, SHARE: 6 }, post_video_followers: 3, fb_reels_replay_count: 90, post_video_view_time: 12300000, post_video_likes_by_reaction_type: { REACTION_LIKE: 40, REACTION_LOVE: 5 }, post_video_retention_graph: Object.fromEntries(Array.from({ length: 41 }, (_, i) => [i, Math.round((1 - i / 50) * 100) / 100])) }).map(([name, value]) => ({ name, period: 'lifetime', values: [{ value }] })) } }));
  }
  // Số liệu clip của trang Nhóm khách: 4 chỉ số trong một lượt gọi.
  if (/^\/v[\d.]+\/reel\d+\/video_insights$/.test(u.pathname)) return res.end(JSON.stringify({ data: [
    { name: 'blue_reels_play_count', values: [{ value: 1200 }] }, { name: 'post_video_avg_time_watched', values: [{ value: 8500 }] },
    { name: 'post_video_social_actions', values: [{ value: { COMMENT: 4, SHARE: 6 } }] }, { name: 'post_video_followers', values: [{ value: 3 }] }].filter((m) => (u.searchParams.get('metric') || '').split(',').includes(m.name)) }));
  const pvw = u.pathname.match(/^\/v[\d.]+\/(\d+)_(\d+)\/insights$/);
  if (pvw) {
    if (u.searchParams.get('metric') !== 'post_media_view') { res.statusCode = 400; return res.end('{"error":{"message":"(#100) invalid metric","code":100}}'); }
    return res.end(JSON.stringify({ data: [{ name: 'post_media_view', period: 'lifetime', values: [{ value: 100 * Number(pvw[2]) }] }] }));
  }
  // Page Insights: chỉ 2 chỉ số còn dùng được, các chỉ số khác Facebook báo lỗi (giống khi bị bỏ).
  const pin = u.pathname.match(/^\/v[\d.]+\/(\d+)\/insights$/);
  if (pin) {
    const metric = u.searchParams.get('metric');
    if (metric === 'page_views_total') return res.end(JSON.stringify({ data: [{ name: metric, period: 'day', values: [] }] }));
    if (!['page_post_engagements', 'page_daily_follows_unique'].includes(metric)) { res.statusCode = 400; return res.end('{"error":{"message":"(#100) The value must be a valid insights metric","code":100}}'); }
    const since = Number(u.searchParams.get('since')); const until = Number(u.searchParams.get('until'));
    const values = [];
    for (let t = since + 86400; t <= until; t += 86400) values.push({ value: metric === 'page_post_engagements' ? 10 : 1, end_time: new Date(t * 1000).toISOString().replace('.000Z', '+0000') });
    return res.end(JSON.stringify({ data: [{ name: metric, period: 'day', values }] }));
  }
  // Website giả có RSS (để thử mục Nguồn nội dung) và video của Trang.
  if (u.pathname === '/site') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end('<html><head><title>Tin Nông Nghiệp Thử</title><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head><body>Trang chủ</body></html>'); }
  if (u.pathname === '/feed.xml') { res.setHeader('content-type', 'application/rss+xml'); return res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>Tin Nông Nghiệp Thử</title>
    <item><title>Kỹ thuật bón phân sầu riêng mùa mưa</title><link>http://localhost:8791/bai/1</link><pubDate>${new Date(Date.now() - 2 * 86400e3).toUTCString()}</pubDate><description><![CDATA[<img src="${BASE}/icons/icon.svg"><p>Bà con cần chia nhỏ lượng phân &amp; bón theo tán.</p>]]></description></item>
    <item><title>Giá cà phê tuần này</title><link>http://localhost:8791/bai/2</link><pubDate>${new Date(Date.now() - 3 * 86400e3).toUTCString()}</pubDate><description>Giá cà phê tăng nhẹ.</description></item></channel></rss>`); }
  if (u.pathname === '/youtube/v3/search') {
    res.setHeader('content-type', 'application/json');
    if (u.searchParams.get('key') !== 'khoa-thu') { res.statusCode = 403; return res.end(JSON.stringify({ error: { errors: [{ reason: 'forbidden' }] } })); }
    const q = u.searchParams.get('q');
    const ids = q === 'mã số vùng trồng' ? ['vid_clip1', 'vid_short1'] : q === 'FarmBase' ? ['vid_short1', 'vid_clip2', 'vid_en1'] : [];
    return res.end(JSON.stringify({ items: ids.map((id) => ({ id: { kind: 'youtube#video', videoId: id } })) }));
  }
  if (u.pathname === '/youtube/v3/videos') {
    res.setHeader('content-type', 'application/json');
    const D = { vid_clip1: ['PT4M13S', 'Quy trình xin mã số vùng trồng', 1200], vid_short1: ['PT45S', 'Mã số vùng trồng là gì?', 3400], vid_clip2: ['PT1H2M', 'Hội thảo truy xuất nguồn gốc', 90], vid_en1: ['PT5M', 'Smart farm tour in Thailand', 50] };
    const items = u.searchParams.get('id').split(',').filter((id) => D[id]).map((id) => ({ id, contentDetails: { duration: D[id][0] }, statistics: { viewCount: String(D[id][2]), likeCount: '5' },
      snippet: { title: D[id][1], channelTitle: 'Kênh Thử', channelId: 'UC1', description: id === 'vid_en1' ? 'English only video' : 'Mô tả video thử', publishedAt: new Date(Date.now() - 86400000).toISOString(), thumbnails: { medium: { url: `${BASE}/icons/icon.svg` } } } }));
    return res.end(JSON.stringify({ items }));
  }
  if (u.pathname === '/news/search') {
    res.setHeader('content-type', 'application/rss+xml');
    const q = u.searchParams.get('q');
    const d = (ago) => new Date(Date.now() - ago * 86400000).toUTCString();
    const it = (n, ago) => `<item><title>Tin ${n}: ${q.replace(/&/g, '&amp;').replace(/</g, '&lt;')} &amp;#234;</title><link>http://localhost:8791/news/apiclick.aspx?ref=1&amp;url=${encodeURIComponent(`http://localhost:8791/bai/${n}`)}&amp;c=1</link><description>Tóm tắt tin ${n}</description><pubDate>${d(ago)}</pubDate><News:Source>Báo Thử</News:Source><News:Image>${BASE}/icons/icon.svg</News:Image></item>`;
    return res.end(`<?xml version="1.0"?><rss version="2.0" xmlns:News="https://www.bing.com/news/search?q=&amp;format=rss"><channel><title>Bing</title>${it(3, 1)}${it(4, 3)}${it(5, 40)}</channel></rss>`);
  }
  if (u.pathname.startsWith('/bai/')) { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(`<html><body><nav>Menu</nav><article><h1>Kỹ thuật bón phân</h1><p>${'Bà con nên chia phân thành nhiều lần bón trong mùa mưa để cây hấp thu tốt hơn. '.repeat(6)}</p></article></body></html>`); }
  const vid = u.pathname.match(/^\/v[\d.]+\/(\d+)\/videos$/);
  if (vid) return res.end(JSON.stringify({ data: [{ id: '5501', title: 'Video thăm vườn', description: 'Thăm vườn sầu riêng vùng 07', created_time: new Date(Date.now() - 12 * 3600e3).toISOString(), permalink_url: `/${vid[1]}/videos/5501/`, picture: `${BASE}/icons/icon.svg` }] }));
  const m = u.pathname.match(/^\/v[\d.]+\/(\d+)\/posts$/);
  if (!m) { res.statusCode = 404; return res.end('{"error":{"message":"không có","code":100}}'); }
  if (u.searchParams.get('access_token') !== `ma-trang-${m[1]}`) { res.statusCode = 400; return res.end('{"error":{"message":"Mã truy cập không hợp lệ","code":190}}'); }
  const page2 = u.searchParams.get('after') === 'trang2';
  const ids = page2 ? [4, 5] : [1, 2, 3];
  res.end(JSON.stringify({ data: ids.map((i) => fakePost(m[1], i)), paging: page2 ? { cursors: { after: 'het' } } : { cursors: { after: 'trang2' }, next: 'https://graph/next' } }));
});
await new Promise((ok) => fakeGraph.listen(8791, ok));

const BASE = process.env.BASE || 'http://localhost:8790';
const ADMIN = { email: 'admin@example.test', password: 'MatKhauTam-2026' };
const NEW_ADMIN_PW = 'ChuHeThong-2026';

function sql(command) {
  execSync(`npx wrangler@4 d1 execute DB --local -c wrangler.test.jsonc --command "${command}"`, { stdio: 'pipe' });
}

// Làm sạch D1 cục bộ và thêm 2 Fanpage giả để thử phân quyền.
// Chạy lại nhiều lần được: xóa cả dữ liệu do lần chạy trước tạo (giữ 11 đối thủ, mẫu quảng cáo có sẵn trong migration).
sql("PRAGMA defer_foreign_keys = ON; DELETE FROM social_yt_videos; DELETE FROM social_yt_channels; DELETE FROM social_webhook_deliveries; DELETE FROM social_webhooks; DELETE FROM social_sat_clicks; DELETE FROM social_sat_links; DELETE FROM social_sat_posts; DELETE FROM social_sat_items; DELETE FROM social_sat_accounts; DELETE FROM social_sat_channels; DELETE FROM social_design_request_files; DELETE FROM social_design_requests; DELETE FROM social_media; DELETE FROM social_videos; DELETE FROM social_competitor_items WHERE source != 'manual' OR created_by IS NOT NULL OR competitor_id IN (SELECT id FROM social_competitors WHERE created_by IS NOT NULL); DELETE FROM social_competitors WHERE created_by IS NOT NULL; UPDATE social_competitors SET last_fetch_at = NULL, last_error = NULL, feed_url = NULL, feed_type = NULL; DELETE FROM social_design_files; DELETE FROM social_design_jobs; DELETE FROM social_ai_jobs; DELETE FROM social_oauth_tokens; DELETE FROM social_oauth_codes; DELETE FROM social_oauth_clients; DELETE FROM social_api_keys; DELETE FROM social_topic_suggestions; DELETE FROM social_plans; DELETE FROM social_knowledge; UPDATE social_content SET topic_id = NULL; DELETE FROM social_topics; DELETE FROM social_sources; DELETE FROM social_messages; DELETE FROM social_conversations; DELETE FROM social_settings; DELETE FROM social_content; DELETE FROM social_sessions; DELETE FROM social_user_pages; DELETE FROM social_oauth_states; DELETE FROM social_audit_log; DELETE FROM social_pages; DELETE FROM social_users;");
const KEY = 'khoa-thu-nghiem-chi-dung-tren-may';
const encA = await encryptSecret('ma-trang-111', KEY);
const encB = await encryptSecret('ma-trang-222', KEY);
sql(`INSERT INTO social_pages (id, name, status, fan_count, followers_count, access_token_enc, connected_at, updated_at) VALUES ('111','Fanpage Thử A','active',120,150,'${encA}',0,0), ('222','Fanpage Thử B','active',30,45,'${encB}',0,0);`);

class Client {
  constructor() { this.cookie = ''; }
  async req(path, { method = 'GET', body, origin = true, redirect = 'follow' } = {}) {
    const headers = {};
    if (this.cookie) headers.cookie = this.cookie;
    if (body) headers['content-type'] = 'application/json';
    if (origin && method !== 'GET') headers.origin = BASE;
    const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
    return { status: res.status, data, headers: res.headers };
  }
}

const step = (name) => console.log('  ✓', name);

// 1. Đăng nhập lần đầu bằng tài khoản mặc định
const owner = new Client();
let r = await owner.req('/api/auth/login', { method: 'POST', body: { email: ADMIN.email, password: 'sai-mat-khau' } });
assert.equal(r.status, 401);
r = await owner.req('/api/auth/login', { method: 'POST', body: { email: ADMIN.email.toUpperCase(), password: ADMIN.password } });
assert.equal(r.status, 200, JSON.stringify(r.data));
assert.equal(r.data.user.role, 'owner');
assert.equal(r.data.user.must_change_password, true);
assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
step('tạo Chủ hệ thống từ biến bí mật, đăng nhập không phân biệt hoa thường');

r = await owner.req('/api/users');
assert.equal(r.status, 403);
assert.equal(r.data.code, 'must_change_password');
r = await owner.req('/api/auth/change-password', { method: 'POST', body: { current_password: ADMIN.password, new_password: 'ngan' } });
assert.equal(r.status, 400);
r = await owner.req('/api/auth/change-password', { method: 'POST', body: { current_password: ADMIN.password, new_password: NEW_ADMIN_PW } });
assert.equal(r.status, 200);
r = await owner.req('/api/users');
assert.equal(r.status, 200);
step('bắt buộc đổi mật khẩu lần đầu, từ chối mật khẩu yếu');

// 2. Chống CSRF
r = await owner.req('/api/users', { method: 'POST', body: { email: 'x@example.test' }, origin: false });
assert.equal(r.status, 403);
step('từ chối thao tác ghi không đến từ chính trang');

// 3. Tạo nhân viên, giao Fanpage A
r = await owner.req('/api/users', { method: 'POST', body: { email: 'cskh@example.test', name: 'Nhân viên CSKH', role: 'agent', page_ids: ['111'] } });
assert.equal(r.status, 201, JSON.stringify(r.data));
const tempPw = r.data.temp_password;
const agentId = r.data.user.id;
assert.deepEqual(r.data.user.page_ids, ['111']);
r = await owner.req('/api/users', { method: 'POST', body: { email: 'cskh@example.test', role: 'agent' } });
assert.equal(r.status, 409);
r = await owner.req('/api/users', { method: 'POST', body: { email: 'b@example.test', role: 'agent', page_ids: ['999'] } });
assert.equal(r.status, 400);
step('tạo nhân viên với mật khẩu tạm, chặn email trùng và Fanpage không tồn tại');

// 4. Nhân viên đăng nhập, chỉ thấy Fanpage được giao
const agent = new Client();
r = await agent.req('/api/auth/login', { method: 'POST', body: { email: 'cskh@example.test', password: tempPw } });
assert.equal(r.status, 200);
assert.equal(r.data.user.must_change_password, true);
r = await agent.req('/api/auth/change-password', { method: 'POST', body: { current_password: tempPw, new_password: 'NhanVien-2026' } });
assert.equal(r.status, 200);
r = await agent.req('/api/pages');
assert.deepEqual(r.data.pages.map((p) => p.id), ['111']);
r = await agent.req('/api/users');
assert.equal(r.status, 403);
r = await agent.req('/api/pages/222/refresh', { method: 'POST' });
assert.equal(r.status, 403);
r = await owner.req('/api/pages');
assert.equal(r.data.pages.length, 2);
step('nhân viên chỉ thấy Fanpage được giao, không vào được mục quản trị');

// 5. Khóa tạm sau 5 lần sai
const bad = new Client();
for (let i = 0; i < 4; i++) {
  r = await bad.req('/api/auth/login', { method: 'POST', body: { email: 'cskh@example.test', password: 'sai' } });
  assert.equal(r.status, 401);
}
r = await bad.req('/api/auth/login', { method: 'POST', body: { email: 'cskh@example.test', password: 'sai' } });
assert.equal(r.status, 429);
r = await bad.req('/api/auth/login', { method: 'POST', body: { email: 'cskh@example.test', password: 'NhanVien-2026' } });
assert.equal(r.status, 429, 'đang khóa thì mật khẩu đúng cũng bị chặn');
r = await owner.req('/api/users');
assert.equal(r.data.users.find((u) => u.id === agentId).locked, true);
r = await owner.req(`/api/users/${agentId}/unlock`, { method: 'POST' });
assert.equal(r.status, 200);
r = await bad.req('/api/auth/login', { method: 'POST', body: { email: 'cskh@example.test', password: 'NhanVien-2026' } });
assert.equal(r.status, 200);
step('khóa 15 phút sau 5 lần sai, Chủ hệ thống mở khóa được');

// 6. Cấp lại mật khẩu và vô hiệu hóa đăng xuất nhân viên
r = await owner.req(`/api/users/${agentId}/reset-password`, { method: 'POST' });
assert.equal(r.status, 200);
r = await agent.req('/api/pages');
assert.equal(r.status, 401, 'cấp lại mật khẩu phải đăng xuất mọi thiết bị');
r = await owner.req(`/api/users/${agentId}`, { method: 'PATCH', body: { status: 'disabled' } });
assert.equal(r.status, 200);
r = await agent.req('/api/auth/login', { method: 'POST', body: { email: 'cskh@example.test', password: r.data.temp_password || 'x' } });
assert.equal(r.status, 403);
step('cấp lại mật khẩu đăng xuất nhân viên; tài khoản vô hiệu không đăng nhập được');

// 7. Bảo vệ Chủ hệ thống cuối cùng
r = await owner.req('/api/users');
const ownerId = r.data.users.find((u) => u.role === 'owner').id;
r = await owner.req(`/api/users/${ownerId}`, { method: 'PATCH', body: { role: 'agent' } });
assert.equal(r.status, 400);
r = await owner.req(`/api/users/${ownerId}`, { method: 'PATCH', body: { status: 'disabled' } });
assert.equal(r.status, 400);
step('không tự hạ quyền hoặc vô hiệu Chủ hệ thống cuối cùng');

// 8. Kết nối Facebook: chuyển sang hộp thoại đăng nhập của Facebook với đúng app và địa chỉ quay về
r = await owner.req('/api/fb/connect', { redirect: 'manual' });
assert.equal(r.status, 302);
assert.match(r.headers.get('location'), /^https:\/\/www\.facebook\.com\/v27\.0\/dialog\/oauth\?client_id=1683859133415974&redirect_uri=.*%2Fapi%2Ffb%2Fcallback/);
r = await new Client().req('/api/fb/connect', { redirect: 'manual' });
assert.match(r.headers.get('location'), /#\/dang-nhap/);
r = await owner.req('/api/audit');
assert.ok(r.data.entries.some((e) => e.action === 'user_created'));
assert.ok(r.data.staff.length >= 2 && r.data.staff.some((u) => u.logins > 0 && u.last_seen_at), JSON.stringify(r.data.staff));
assert.ok(r.data.entries.some((e) => e.action === 'login' && e.user_agent), 'lưu thiết bị đăng nhập');
r = await owner.req('/api/audit?group=dang-nhap&summary=0');
assert.ok(r.data.entries.length && r.data.entries.every((e) => ['login', 'logout', 'logout_all', 'login_failed', 'account_locked', 'password_changed', 'password_reset'].includes(e.action)), 'lọc theo loại');
assert.equal(r.data.staff, undefined);
{
  const all = await owner.req('/api/audit');
  const uid = all.data.entries.find((e) => e.user_id && e.action === 'user_created').user_id;
  r = await owner.req(`/api/audit?user=${uid}&limit=5`);
  assert.ok(r.data.entries.every((e) => e.user_id === uid), 'lọc theo nhân viên');
  r = await owner.req(`/api/audit?before=${all.data.entries[0].id}&limit=500`);
  assert.ok(r.data.entries.every((e) => e.id < all.data.entries[0].id), 'xem thêm');
  r = await owner.req(`/api/audit?from=${Math.floor(Date.now() / 1000) + 3600}`);
  assert.equal(r.data.entries.length, 0, 'lọc theo ngày');
  r = await owner.req('/api/audit?failed=1');
  assert.ok(r.data.entries.every((e) => ['login_failed', 'account_locked', 'post_publish_failed', 'pages_connect_failed'].includes(e.action)));
}
step('kết nối Facebook chuyển sang hộp thoại đăng nhập; nhật ký ghi đủ thao tác');

// 9. Bài đăng và số tương tác (đọc từ Facebook giả)
r = await owner.req('/api/pages/111/posts');
assert.equal(r.status, 200, JSON.stringify(r.data));
assert.equal(r.data.posts.length, 3);
assert.deepEqual([r.data.posts[2].reactions, r.data.posts[2].comments, r.data.posts[2].shares, r.data.posts[2].engagement], [30, 3, 1, 34]);
assert.equal(r.data.after, 'trang2');
assert.ok(!JSON.stringify(r.data).includes('ma-trang'), 'không lộ mã Trang ra trình duyệt');
r = await owner.req('/api/pages/111/posts?after=trang2');
assert.deepEqual(r.data.posts.map((p) => p.id), ['111_4', '111_5']);
assert.equal(r.data.after, null);
r = await owner.req('/api/posts');
assert.equal(r.data.posts.length, 6);
assert.deepEqual(new Set(r.data.posts.map((p) => p.page_id)), new Set(['111', '222']));
assert.ok(r.data.posts[0].created_time >= r.data.posts[5].created_time, 'gộp theo thời gian mới nhất');
assert.ok(graphHits.some((h) => h.includes('reactions.summary')), 'hỏi Facebook số cảm xúc');
const viewer = new Client();
r = await owner.req('/api/users', { method: 'POST', body: { email: 'bientap@example.test', role: 'editor', page_ids: ['222'] } });
const edPw = r.data.temp_password;
await viewer.req('/api/auth/login', { method: 'POST', body: { email: 'bientap@example.test', password: edPw } });
await viewer.req('/api/auth/change-password', { method: 'POST', body: { current_password: edPw, new_password: 'BienTap-2026' } });
r = await viewer.req('/api/pages/111/posts');
assert.equal(r.status, 404, 'không xem bài của Trang không được giao');
r = await viewer.req('/api/posts');
assert.deepEqual([...new Set(r.data.posts.map((p) => p.page_id))], ['222']);
step('xem bài đăng và tương tác theo Trang, tải thêm, gộp mọi Trang, đúng phân quyền');

// Trang công khai cho Meta duyệt: mở được khi chưa đăng nhập
for (const f of ['chinh-sach-quyen-rieng-tu', 'dieu-khoan', 'xoa-du-lieu']) {
  const res = await fetch(`${BASE}/${f}.html`);
  assert.equal(res.status, 200, f);
  const body = await res.text();
  assert.ok(body.includes('id="en"') && body.includes('info@bvi.vn'), f);
}
step('trang chính sách, điều khoản, xóa dữ liệu công khai, có tiếng Anh');

// Trang hướng dẫn API, MCP cho đối tác: công khai, không lộ mã, email hỗ trợ lấy từ máy chủ
{
  const res = await fetch(`${BASE}/huong-dan-api.html`);
  assert.equal(res.status, 200);
  const body = await res.text();
  for (const k of ['/api/v1/posts', '/api/mcp', 'X-FarmBase-Signature', 'window_closed', '0944 374 068', 'reply_conversation']) assert.ok(body.includes(k), `hướng dẫn API thiếu ${k}`);
  assert.ok(!/fbk_[A-Za-z0-9_-]{20,}|whsec_[A-Za-z0-9_-]{20,}|[\w.-]+@[\w-]+\.[a-z]{2,}/i.test(body), 'hướng dẫn API không chứa mã, khóa hay email');
  const c = await fetch(`${BASE}/api/huong-dan/lien-he`).then((r) => r.json());
  assert.equal(c.email, 'admin@example.test');
}
step('trang hướng dẫn API, MCP công khai cho đối tác');

// 10. Lịch đăng: soạn, gửi duyệt, duyệt, hẹn giờ, hủy lịch, từ chối, lỗi đăng (chỉ gọi Facebook giả)
const nowS = () => Math.floor(Date.now() / 1000);
// viewer = Biên tập, được giao Trang 222
r = await viewer.req('/api/content', { method: 'POST', body: { page_ids: ['222'], message: 'Bài nháp của biên tập', action: 'submit' } });
assert.equal(r.status, 201, JSON.stringify(r.data));
const pendingId = r.data.items[0].id;
assert.equal(r.data.items[0].status, 'pending');
r = await viewer.req('/api/content', { method: 'POST', body: { page_ids: ['111'], message: 'x' } });
assert.equal(r.status, 400, 'không soạn cho Trang không được giao');
r = await viewer.req('/api/content', { method: 'POST', body: { page_ids: ['222'], message: 'x', action: 'publish' } });
assert.equal(r.status, 403, 'biên tập không tự đăng được');
r = await viewer.req(`/api/content/${pendingId}/approve`, { method: 'POST' });
assert.equal(r.status, 403, 'biên tập không duyệt được');
r = await viewer.req('/api/content', { method: 'POST', body: { page_ids: ['222'], message: 'x', scheduled_at: nowS() + 40 * 86400 } });
assert.equal(r.status, 400, 'hẹn giờ quá 30 ngày');
r = await viewer.req('/api/content', { method: 'POST', body: { page_ids: ['222'], message: '', link: 'javascript:alert(1)' } });
assert.equal(r.status, 400, 'liên kết phải là http(s)');
// Chủ hệ thống từ chối, biên tập sửa và gửi lại, Chủ hệ thống duyệt đăng ngay
r = await owner.req(`/api/content/${pendingId}/reject`, { method: 'POST', body: { reason: 'Thiếu ảnh' } });
assert.equal(r.data.item.status, 'rejected');
r = await viewer.req(`/api/content/${pendingId}`, { method: 'PATCH', body: { message: 'Bài đã sửa', image_url: 'https://example.com/a.jpg' } });
assert.equal(r.data.item.status, 'draft');
r = await viewer.req(`/api/content/${pendingId}/submit`, { method: 'POST' });
assert.equal(r.data.item.status, 'pending');
graphWrites.length = 0;
r = await owner.req(`/api/content/${pendingId}/approve`, { method: 'POST' });
assert.equal(r.data.item.status, 'published', JSON.stringify(r.data));
assert.match(r.data.item.fb_post_id, /^222_p/);
assert.equal(graphWrites[0].path, '/v27.0/222/photos');
assert.equal(graphWrites[0].params.url, 'https://example.com/a.jpg');
assert.equal(graphWrites[0].params.caption, 'Bài đã sửa');
assert.equal(graphWrites[0].params.published, undefined, 'đăng ngay không gửi published=false');
r = await viewer.req(`/api/content/${pendingId}`, { method: 'PATCH', body: { message: 'sửa sau khi đăng' } });
assert.equal(r.status, 409, 'bài đã đăng không sửa được');
// Hẹn giờ trên 2 Trang một lần, rồi hủy lịch một bài
const at = nowS() + 3 * 3600;
graphWrites.length = 0;
r = await owner.req('/api/content', { method: 'POST', body: { page_ids: ['111', '222'], message: 'Thông báo hội thảo', link: 'https://farmbase.vn/', scheduled_at: at, action: 'publish' } });
assert.deepEqual(r.data.items.map((i) => i.status), ['scheduled', 'scheduled']);
assert.equal(graphWrites.length, 2);
assert.deepEqual([graphWrites[0].params.published, graphWrites[0].params.scheduled_publish_time, graphWrites[0].params.link], ['false', String(at), 'https://farmbase.vn/']);
const schedId = r.data.items[0].id;
const r0sched = r.data.items;
graphWrites.length = 0;
r = await owner.req(`/api/content/${schedId}/cancel`, { method: 'POST' });
assert.equal(r.data.item.status, 'draft');
assert.equal(graphWrites[0].method, 'DELETE');
// Sửa bài đã hẹn giờ (Trang 222): tạo lịch mới trước rồi gỡ lịch cũ; biên tập viên không sửa được; phải giữ giờ hẹn
const sched2 = r0sched[1];
r = await viewer.req(`/api/content/${sched2.id}`, { method: 'PATCH', body: { message: 'biên tập sửa', scheduled_at: at } });
assert.equal(r.status, 403, 'biên tập viên không sửa bài đã hẹn giờ');
r = await owner.req(`/api/content/${sched2.id}`, { method: 'PATCH', body: { message: 'Thông báo hội thảo (sửa)', link: 'https://farmbase.vn/', scheduled_at: null } });
assert.equal(r.status, 400, 'bài hẹn giờ phải giữ giờ đăng');
graphWrites.length = 0;
const at3 = at + 3600;
r = await owner.req(`/api/content/${sched2.id}`, { method: 'PATCH', body: { message: 'Thông báo hội thảo (sửa)', link: 'https://farmbase.vn/', scheduled_at: at3 } });
assert.equal(r.status, 200, JSON.stringify(r.data));
assert.equal(r.data.item.status, 'scheduled'); assert.equal(r.data.item.scheduled_at, at3); assert.equal(r.data.item.message, 'Thông báo hội thảo (sửa)');
assert.deepEqual(graphWrites.map((w) => [w.method, w.path]), [['POST', '/v27.0/222/feed'], ['DELETE', `/v27.0/${sched2.fb_post_id}`]]);
assert.equal(graphWrites[0].params.scheduled_publish_time, String(at3));
assert.notEqual(r.data.item.fb_post_id, sched2.fb_post_id);
// Bước duyệt: người duyệt chọn lại Fanpage (thêm Trang 111) và giờ hẹn
r = await viewer.req('/api/content', { method: 'POST', body: { page_ids: ['222'], message: 'Bài chờ chọn Trang', action: 'submit' } });
const pickId = r.data.items[0].id;
r = await owner.req(`/api/content/${pickId}/approve`, { method: 'POST', body: { page_ids: ['999'] } });
assert.equal(r.status, 400, 'không đăng lên Trang không có');
r = await owner.req(`/api/content/${pickId}/approve`, { method: 'POST', body: { page_ids: [] } });
assert.equal(r.status, 400, 'phải chọn ít nhất một Trang');
const at2 = nowS() + 5 * 3600;
graphWrites.length = 0;
r = await owner.req(`/api/content/${pickId}/approve`, { method: 'POST', body: { page_ids: ['111', '222'], scheduled_at: at2 } });
assert.equal(r.status, 200, JSON.stringify(r.data));
assert.deepEqual(r.data.items.map((i) => [i.page_id, i.status, i.scheduled_at]), [['111', 'scheduled', at2], ['222', 'scheduled', at2]]);
assert.equal(r.data.item.id, pickId);
assert.deepEqual(graphWrites.map((w) => w.path), ['/v27.0/111/feed', '/v27.0/222/feed']);
assert.equal(graphWrites[1].params.scheduled_publish_time, String(at2));
// Hành trình bài đăng: 3 mốc soạn → duyệt, lên lịch → Facebook đăng (giờ thật đọc từ Graph API, lưu lại)
{
  const pick2 = r.data.items[1].id;
  // Bài hẹn giờ Trang 111 coi như đã tới giờ; một bài đã bị xóa trên Facebook
  sql(`UPDATE social_content SET scheduled_at = ${nowS() - 600} WHERE id = ${pickId}; UPDATE social_content SET scheduled_at = ${nowS() - 600}, fb_post_id = '222_gone' WHERE id = ${pick2};`);
  graphHits.length = 0;
  r = await owner.req(`/api/content/timeline?ids=${[pendingId, schedId, sched2.id, pickId, pick2, 'x', -1].join(',')}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const tl = Object.fromEntries(r.data.items.map((i) => [i.id, i]));
  assert.equal(r.data.items.length, 5);
  const fbT = Math.floor(Date.parse('2026-11-25T01:02:03Z') / 1000);
  // Bài biên tập soạn, bị từ chối, sửa, gửi lại rồi Chủ hệ thống duyệt đăng ngay
  const a = tl[pendingId].steps;
  assert.equal(a.created.source, 'staff'); assert.ok(a.created.by); assert.ok(a.created.submitted_at);
  assert.equal(a.approved.mode, 'now'); assert.ok(a.approved.at >= a.created.at); assert.ok(a.approved.by);
  assert.deepEqual([a.facebook.at, a.facebook.confirmed], [fbT, true]);
  assert.ok(tl[pendingId].events.some((e) => e.action === 'post_rejected' && e.reason === 'Thiếu ảnh'));
  // Bài hẹn giờ bị hủy lịch: về nháp, không còn mốc duyệt
  assert.equal(tl[schedId].status, 'draft'); assert.equal(tl[schedId].steps.approved, null); assert.equal(tl[schedId].steps.facebook, null);
  assert.ok(tl[schedId].events.some((e) => e.action === 'post_cancelled'));
  // Bài hẹn giờ chưa tới giờ: Facebook sẽ tự đăng
  const b = tl[sched2.id].steps;
  assert.equal(b.approved.mode, 'scheduled'); assert.equal(b.approved.scheduled_at, at3);
  assert.deepEqual([b.facebook.upcoming, b.facebook.at], [true, at3]);
  // Bài hẹn giờ đã tới giờ: giờ thật đọc từ Facebook; bài bị xóa trên Facebook thì báo chưa đọc được
  assert.deepEqual([tl[pickId].status, tl[pickId].steps.facebook.confirmed, tl[pickId].steps.facebook.at], ['published', true, fbT]);
  assert.equal(tl[pickId].steps.approved.mode, 'scheduled');
  assert.deepEqual([tl[pick2].steps.facebook.confirmed, tl[pick2].steps.facebook.missing], [false, true]);
  const hits = graphHits.filter((h) => h.includes('created_time'));
  assert.ok(hits.length >= 2, `có hỏi Facebook: ${hits}`);
  // Lần sau dùng giờ đã lưu, không hỏi lại Facebook (bài bị xóa: 6 giờ sau mới hỏi lại)
  graphHits.length = 0;
  r = await owner.req(`/api/content/timeline?ids=${[pendingId, pickId, pick2].join(',')}`);
  assert.equal(r.data.items.length, 3);
  assert.equal(graphHits.filter((h) => h.includes('created_time')).length, 0, 'không hỏi lại Facebook');
  // Biên tập viên chỉ thấy bài của Trang được giao (222), không thấy bài Trang 111
  r = await viewer.req(`/api/content/timeline?ids=${[pendingId, pickId].join(',')}`);
  assert.deepEqual(r.data.items.map((i) => i.id), [pendingId]);
  r = await owner.req('/api/content/timeline');
  assert.deepEqual(r.data.items, []);
  // Trả 2 bài về giờ hẹn cũ cho các bước kiểm tra sau
  sql(`UPDATE social_content SET scheduled_at = ${at2} WHERE id IN (${pickId}, ${pick2}); UPDATE social_content SET fb_post_id = '222_f0' WHERE id = ${pick2};`);
}
// Quy định đăng bài và AI viết bài (AI giả trong wrangler.test.jsonc)
r = await viewer.req('/api/rules', { method: 'PUT', body: { text: 'x' } });
assert.equal(r.status, 403, 'biên tập không sửa quy định');
r = await owner.req('/api/rules', { method: 'PUT', body: { text: 'Gọi khách là Quý khách. Luôn có #FarmBase.' } });
assert.equal(r.status, 200, JSON.stringify(r.data));
r = await viewer.req('/api/rules');
assert.equal(r.data.text, 'Gọi khách là Quý khách. Luôn có #FarmBase.');
assert.equal(r.data.can_edit, false);
r = await viewer.req('/api/ai/write', { method: 'POST', body: { brief: '' } });
assert.equal(r.status, 400, 'AI cần ý chính');
r = await viewer.req('/api/ai/write', { method: 'POST', body: { brief: 'Mời dự hội thảo', page_ids: ['222'], length: 'ngan' } });
assert.equal(r.status, 200, JSON.stringify(r.data));
assert.equal(r.data.text, 'Bài AI viết thử [theo quy định]');
// Tải ảnh, video lên kho (R2 cục bộ), Facebook giả tải về qua đường dẫn công khai
const upload = (who, bytes, type, name) => fetch(`${BASE}/api/media?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { cookie: who.cookie, origin: BASE, 'content-type': type }, body: bytes }).then(async (x) => ({ status: x.status, data: await x.json() }));
const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082', 'hex');
r = await upload(viewer, Buffer.from('xin chao'), 'text/plain', 'a.txt');
assert.equal(r.status, 400, 'chỉ nhận ảnh, video');
r = await upload(viewer, png, 'image/png', 'anh-1.png');
assert.equal(r.status, 201, JSON.stringify(r.data));
const img1 = r.data.media;
assert.match(img1.url, /^\/api\/media\/file\/[0-9a-f]{32}\.png$/);
let fileRes = await fetch(BASE + img1.url);
assert.equal(fileRes.status, 200);
assert.equal(fileRes.headers.get('content-type'), 'image/png');
assert.equal((await fileRes.arrayBuffer()).byteLength, png.length);
const img2 = (await upload(viewer, png, 'image/png', 'anh-2.png')).data.media;
const vid = (await upload(viewer, Buffer.alloc(2048, 1), 'video/mp4', 'clip.mp4')).data.media;
assert.equal(vid.kind, 'video');
r = await viewer.req('/api/content', { method: 'POST', body: { page_ids: ['222'], message: 'x', media_ids: [img1.id, vid.id] } });
assert.equal(r.status, 400, 'không trộn ảnh và video');
// Nhiều ảnh: tải từng ảnh ở chế độ chưa đăng rồi gắn vào một bài
graphWrites.length = 0;
r = await owner.req('/api/content', { method: 'POST', body: { page_ids: ['111'], message: 'Album ảnh vườn', media_ids: [img1.id, img2.id], action: 'publish' } });
assert.equal(r.data.items[0].status, 'published', JSON.stringify(r.data));
assert.equal(r.data.items[0].media.length, 2);
assert.deepEqual(graphWrites.map((w) => w.path), ['/v27.0/111/photos', '/v27.0/111/photos', '/v27.0/111/feed']);
assert.equal(graphWrites[0].params.published, 'false');
assert.ok(graphWrites[0].params.url.endsWith(img1.url), graphWrites[0].params.url);
assert.match(JSON.parse(graphWrites[2].params['attached_media[1]']).media_fbid, /^photo\d+$/);
assert.equal(graphWrites[2].params.message, 'Album ảnh vườn');
// Bài chỉ có video, hẹn giờ
graphWrites.length = 0;
r = await viewer.req('/api/content', { method: 'POST', body: { page_ids: ['222'], message: '', media_ids: [vid.id], action: 'submit' } });
assert.equal(r.status, 201, 'bài chỉ có video vẫn hợp lệ');
r = await owner.req(`/api/content/${r.data.items[0].id}/approve`, { method: 'POST', body: {} });
assert.equal(r.data.item.status, 'published', JSON.stringify(r.data));
assert.equal(graphWrites[0].path, '/v27.0/222/videos');
assert.ok(graphWrites[0].params.file_url.endsWith(vid.url));
// Video đăng dạng Reels: mở phiên, Facebook lấy file theo file_url, kết thúc PUBLISHED kèm caption
graphWrites.length = 0;
r = await owner.req('/api/content', { method: 'POST', body: { page_ids: ['222'], message: 'Cây nhà tui biết nói', media_ids: [vid.id], as_reel: true, action: 'draft' } });
assert.equal(r.status, 201);
assert.equal(r.data.items[0].as_reel, true, 'lưu cờ Reels');
const reelId = r.data.items[0].id;
r = await owner.req(`/api/content/${reelId}`, { method: 'PATCH', body: { message: 'Cây nhà tui biết nói đó', media_ids: [vid.id] } });
assert.equal(r.data.item.as_reel, true, 'sửa bài không gửi cờ thì giữ Reels');
r = await owner.req(`/api/content/${reelId}/approve`, { method: 'POST', body: {} });
assert.equal(r.data.item.status, 'published', JSON.stringify(r.data));
assert.deepEqual(graphWrites.map((w) => w.path), ['/v27.0/222/video_reels', `/video-upload/v27.0/${graphWrites[2].params.video_id}`, '/v27.0/222/video_reels']);
assert.equal(graphWrites[0].params.upload_phase, 'start');
assert.ok(graphWrites[1].params.file_url.endsWith(vid.url) && graphWrites[1].token === 'ma-trang-222', 'rupload nhận file_url và mã Trang');
assert.equal(graphWrites[2].params.upload_phase, 'finish');
assert.equal(graphWrites[2].params.video_state, 'PUBLISHED');
assert.equal(graphWrites[2].params.description, 'Cây nhà tui biết nói đó');
assert.equal(r.data.item.fb_post_id, graphWrites[2].params.video_id);
assert.equal(graphWrites[2].params.is_ai_generated, undefined, 'Trang thường không tự gắn nhãn AI');
// Trang cộng đồng: không gắn liên hệ, nhãn AI bật sẵn, clip phải chọn nhóm khách, vị trí theo tỉnh đầu tiên
r = await viewer.req('/api/styles/222', { method: 'PUT', body: { community: true } });
assert.equal(r.status, 403, 'biên tập không đổi được thiết lập Trang');
r = await owner.req('/api/styles/222', { method: 'PUT', body: { cta: 'Gọi ngay', hotline: 'Hotline 0900 000 000', hashtags: '#NhaVuon', community: true } });
assert.equal(r.data.style.community, 1);
r = await owner.req('/api/styles/222', { method: 'PUT', body: { hashtags: '#NhaVuon' } });
assert.equal(r.data.style.community, 1, 'không gửi cờ thì giữ Trang cộng đồng');
r = await viewer.req('/api/content/check', { method: 'POST', body: { texts: { 222: 'FarmBase bán 50.000đ, gọi 0912 345 678', 111: 'FarmBase' } } });
assert.deepEqual(Object.keys(r.data.warnings), ['222'], 'chỉ kiểm tra Trang được giao và là Trang cộng đồng');
assert.deepEqual(r.data.warnings['222'], ['tên FarmBase', 'số điện thoại', 'giá tiền']);
r = await viewer.req('/api/places', { method: 'PUT', body: { province: 'Đắk Lắk', value: '12345678' } });
assert.equal(r.status, 403);
r = await owner.req('/api/places', { method: 'PUT', body: { province: 'Đắk Lắk', value: 'https://www.facebook.com/pages/Dak-Lak/12345678' } });
assert.equal(r.data.places['Đắk Lắk'], '12345678', JSON.stringify(r.data));
r = await owner.req('/api/places', { method: 'PUT', body: { province: 'Gia Lai', value: 'https://example.com/12345678' } });
assert.equal(r.status, 400);
r = await viewer.req('/api/content', { method: 'POST', body: { page_ids: ['222'], message: 'Clip chưa chọn nhóm', media_ids: [vid.id], as_reel: true, action: 'submit' } });
assert.deepEqual([r.status, r.data.code], [400, 'need_audience']);
r = await owner.req('/api/content', { method: 'POST', body: { page_ids: ['222'], message: 'x', media_ids: [vid.id], as_reel: true, audience: 'sai', action: 'draft' } });
assert.equal(r.status, 400);
r = await owner.req('/api/content', { method: 'POST', body: { page_ids: ['222'], message: 'x', media_ids: [vid.id], provinces: ['Buôn Hồ'], action: 'draft' } });
assert.equal(r.status, 400, 'chỉ nhận 34 tỉnh, thành');
// Bài nháp chưa có nhóm: chọn nhóm ngay ở bước duyệt
r = await owner.req('/api/content', { method: 'POST', body: { page_ids: ['222'], message: 'HTX gom hàng ra sao?', media_ids: [vid.id], as_reel: true, provinces: ['Đắk Lắk', 'Gia Lai'], action: 'draft' } });
const clipId = r.data.items[0].id;
assert.deepEqual([r.data.items[0].ai_label, r.data.items[0].community, r.data.items[0].provinces.length], [true, true, 2]);
r = await owner.req(`/api/content/${clipId}/approve`, { method: 'POST', body: {} });
assert.equal(r.data.code, 'need_audience');
graphWrites.length = 0;
r = await owner.req(`/api/content/${clipId}/approve`, { method: 'POST', body: { audience: 'htx' } });
assert.equal(r.data.item.status, 'published', JSON.stringify(r.data));
assert.deepEqual([graphWrites[2].params.is_ai_generated, graphWrites[2].params.place], ['true', '12345678']);
assert.ok(!JSON.stringify(graphWrites).includes('htx'), 'nhóm khách không gửi lên Facebook');
// Tắt nhãn AI cho riêng một bài; mã địa điểm hỏng thì vẫn đăng, chỉ bỏ vị trí
await owner.req('/api/places', { method: 'PUT', body: { province: 'Gia Lai', value: '99999' } });
graphWrites.length = 0;
r = await owner.req('/api/content', { method: 'POST', body: { page_ids: ['222'], message: 'Clip quay thật', media_ids: [vid.id], as_reel: true, audience: 'thu_mua', provinces: ['Gia Lai'], ai_label: false, action: 'publish' } });
assert.equal(r.data.items[0].status, 'published', JSON.stringify(r.data));
assert.deepEqual([graphWrites[2].params.place, graphWrites[3].params.place, graphWrites[3].params.is_ai_generated], ['99999', undefined, undefined]);
// Báo cáo theo nhóm khách, đọc số liệu Facebook, đổi nhóm sau khi đăng
r = await viewer.req('/api/audiences?days=90');
assert.equal(r.data.clips.length, 3, 'gồm cả Reels đăng trước khi có nhóm');
assert.equal(r.data.stale, 3);
r = await viewer.req('/api/audiences/refresh?days=90', { method: 'POST', body: {} });
assert.deepEqual(r.data, { done: 3, left: 0 });
r = await viewer.req('/api/audiences?days=90');
const gHtx = r.data.groups.find((g) => g.key === 'htx');
assert.deepEqual([gHtx.clips, gHtx.views, gHtx.avg_ms, gHtx.shares, gHtx.follows, r.data.stale], [1, 1200, 8500, 6, 3, 0]);
assert.equal(r.data.provinces.find((p) => p.name === 'Gia Lai').clips, 2);
r = await viewer.req('/api/audiences?page_id=111');
assert.equal(r.status, 404, 'không xem được Trang không được giao');
r = await viewer.req(`/api/content/${clipId}/clip`, { method: 'PATCH', body: { audience: 'vat_tu' } });
assert.equal(r.status, 403, 'biên tập chỉ gắn nhãn bài của mình');
r = await owner.req(`/api/content/${clipId}/clip`, { method: 'PATCH', body: { audience: 'vat_tu' } });
assert.deepEqual([r.data.audience, r.data.provinces.length], ['vat_tu', 2], 'đổi nhóm vẫn giữ tỉnh');
await owner.req('/api/styles/222', { method: 'PUT', body: { community: false } });
// Báo cáo từng video: lượt đọc trên đã lùi về 4 chỉ số chính; đọc lại đủ chỉ số, lưu theo ngày, đúng quyền
r = await viewer.req('/api/clips?days=30&all=1');
assert.deepEqual([r.status, r.data.clips.length, r.data.total.views, r.data.total.hook], [200, 3, 3600, null], JSON.stringify(r.data));
assert.ok(r.data.clips.every((c) => c.page_id === '222') && !JSON.stringify(r.data).includes('access_token'), 'chỉ Trang được giao, không lộ mã Trang');
reelFull = true;
r = await viewer.req(`/api/clips/${clipId}/refresh`, { method: 'POST', body: {} });
assert.equal(r.data.skipped, true, 'vừa đọc xong thì chưa đọc lại');
sql('UPDATE social_clip_stats SET fetched_at = fetched_at - 300');
r = await viewer.req(`/api/clips/${clipId}/refresh`, { method: 'POST', body: {} });
assert.deepEqual(r.data, { ok: true });
const day0 = nowS();
sql(`INSERT INTO social_clip_daily (content_id, day, at, views) VALUES (${clipId}, '2020-01-01', ${day0 - 86400}, 1000)`);
r = await viewer.req(`/api/clips/${clipId}`);
let cl = r.data.clip;
assert.deepEqual([cl.views, cl.length_ms, cl.likes, cl.comments, cl.shares, cl.replays, cl.watched, cl.share_1k, cl.retention.length], [1500, 20500, 45, 4, 6, 90, 0.4, 4, 41], JSON.stringify(cl));
assert.ok(cl.hook > 0.85 && cl.hook < 0.9 && cl.finish > 0.2 && cl.finish < 0.26, `${cl.hook} ${cl.finish}`);
assert.equal(cl.reach, null, 'Facebook không cho số người xem thì để trống');
assert.ok(!JSON.stringify(r.data).includes('access_token'));
assert.equal(r.data.readings, 2, 'mỗi ngày giữ lần đọc đầu tiên');
r = await viewer.req(`/api/clips/${clipId}/refresh`, { method: 'GET' });
assert.notEqual(r.status, 200);
r = await viewer.req('/api/clips?page_id=111');
assert.equal(r.status, 404);
r = await viewer.req('/api/clips/999999');
assert.equal(r.status, 404);
// Lịch chạy buổi sáng: đọc các clip chưa có số liệu trong ngày
sql('DELETE FROM social_clip_daily; UPDATE social_clip_stats SET fetched_at = fetched_at - 7200');
const cronAt = new Date(); cronAt.setUTCHours(23, 0, 0, 0);
const cr = await fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent('0,15,45 0,22,23 * * *')}&time=${cronAt.getTime()}`);
assert.equal(cr.status, 200, await cr.text());
for (let i = 0; i < 20; i++) { r = await viewer.req('/api/clips?days=30&all=1'); if (r.data.clips.every((c) => c.likes === 45)) break; await new Promise((ok) => setTimeout(ok, 250)); }
assert.ok(r.data.clips.every((c) => c.likes === 45 && c.views === 1500), JSON.stringify(r.data.clips));
assert.deepEqual([r.data.groups.length[0].label, r.data.groups.length[0].clips, r.data.groups.hour.reduce((a, g) => a + g.clips, 0)], ['16 đến 30 giây', 3, 3]);
step('báo cáo từng video: đủ chỉ số, lùi khi Facebook bỏ chỉ số, lưu theo ngày, lịch chạy sáng, đúng quyền');
step('Trang cộng đồng: cảnh báo, nhãn AI, vị trí theo tỉnh, nhóm khách bắt buộc, báo cáo theo nhóm, đúng quyền');
// ---------- Kênh YouTube ----------
{
  // Kết nối kênh: chỉ Chủ hệ thống, Google trả mã cấp quyền, lưu mã làm mới đã mã hóa
  r = await viewer.req('/api/yt/connect', { redirect: 'manual' });
  assert.equal(r.status, 403);
  r = await owner.req('/api/yt/connect', { redirect: 'manual' });
  assert.equal(r.status, 302);
  const gurl = new URL(r.headers.get('location'));
  assert.equal(gurl.searchParams.get('access_type'), 'offline');
  assert.equal(gurl.searchParams.get('scope'), 'https://www.googleapis.com/auth/youtube');
  assert.equal(gurl.searchParams.get('redirect_uri'), `${BASE}/api/yt/callback`);
  const st1 = gurl.searchParams.get('state');
  assert.match(st1, /^yt\./);
  r = await owner.req(`/api/yt/callback?state=${encodeURIComponent(st1)}&code=noscope`, { redirect: 'manual' });
  assert.match(r.headers.get('location'), /loi=thieu-quyen/, 'thiếu quyền YouTube thì báo');
  r = await owner.req(`/api/yt/callback?state=${encodeURIComponent(st1)}&code=ok`, { redirect: 'manual' });
  assert.match(r.headers.get('location'), /loi=het-han/, 'mã state dùng một lần');
  r = await owner.req('/api/yt/connect', { redirect: 'manual' });
  const st2 = new URL(r.headers.get('location')).searchParams.get('state');
  r = await owner.req(`/api/yt/callback?state=${encodeURIComponent(st2)}&code=ok`, { redirect: 'manual' });
  assert.match(r.headers.get('location'), /#\/youtube\?ket-noi=FarmBase/, r.headers.get('location'));
  r = await owner.req('/api/yt/channels');
  assert.equal(r.data.channels.length, 1);
  assert.deepEqual([r.data.channels[0].id, r.data.channels[0].subscriber_count, r.data.channels[0].page_id], ['UCthu1', 1200, null]);
  assert.ok(!('refresh_token_enc' in r.data.channels[0]), 'không trả mã ra giao diện');
  r = await viewer.req('/api/yt/channels');
  assert.equal(r.data.channels.length, 0, 'kênh chưa gắn Fanpage: nhân viên không thấy');
  r = await agent.req('/api/yt/channels');
  assert.ok([401, 403].includes(r.status), 'Chăm sóc khách hàng không dùng mục YouTube');
  // Gắn kênh với Fanpage B: Biên tập của Trang B thấy kênh, soạn video
  r = await viewer.req('/api/yt/channels/UCthu1', { method: 'PATCH', body: { page_id: '222' } });
  assert.equal(r.status, 403, 'chỉ Chủ hệ thống gắn Fanpage');
  r = await owner.req('/api/yt/channels/UCthu1', { method: 'PATCH', body: { page_id: '222' } });
  assert.equal(r.status, 200);
  r = await viewer.req('/api/yt/channels');
  assert.equal(r.data.channels.length, 1);
  assert.equal(r.data.can_approve, false);
  const vB = (await (await fetch(`${BASE}/api/media?name=clip-yt.mp4&page_id=222`, { method: 'POST', headers: { cookie: viewer.cookie, origin: BASE, 'content-type': 'video/mp4' }, body: Buffer.alloc(4096, 7) })).json()).media;
  const thumbB = (await (await fetch(`${BASE}/api/media?name=bia.png&page_id=222`, { method: 'POST', headers: { cookie: viewer.cookie, origin: BASE, 'content-type': 'image/png' }, body: png })).json()).media;
  r = await viewer.req('/api/yt/videos', { method: 'POST', body: { channel_id: 'UCthu1', media_id: vid.id, title: 'x', action: 'submit' } });
  assert.equal(r.status, 400, 'video chưa gắn Trang: Biên tập không dùng được');
  r = await viewer.req('/api/yt/videos', { method: 'POST', body: { channel_id: 'UCthu1', media_id: vB.id, title: 'Có <b>', action: 'submit' } });
  assert.equal(r.data.code, 'bad_title');
  r = await viewer.req('/api/yt/videos', { method: 'POST', body: { channel_id: 'UCthu1', media_id: thumbB.id, title: 'Ảnh', action: 'submit' } });
  assert.equal(r.status, 400, 'phải là video');
  r = await viewer.req('/api/yt/videos', { method: 'POST', body: { channel_id: 'UCthu1', media_id: vB.id, title: 'Hẹn riêng tư', privacy: 'private', scheduled_at: nowS() + 7200 } });
  assert.equal(r.data.code, 'bad_privacy');
  r = await viewer.req('/api/yt/videos', { method: 'POST', body: { channel_id: 'UCthu1', media_id: vB.id, title: 'Sớm quá', scheduled_at: nowS() + 60 } });
  assert.equal(r.data.code, 'bad_time');
  r = await viewer.req('/api/yt/videos', { method: 'POST', body: { channel_id: 'UCthu1', media_id: vB.id, thumb_media_id: thumbB.id, title: '  Mã số vùng trồng   là gì? ', description: 'Hotline BVI 0944 374 068', tags: '#sầu riêng, mã số vùng trồng, Sầu riêng', ai_label: true, category_id: '27', action: 'submit' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const yv1 = r.data.item;
  assert.deepEqual([yv1.status, yv1.title, yv1.tags, yv1.ai_label], ['pending', 'Mã số vùng trồng là gì?', ['sầu riêng', 'mã số vùng trồng'], true]);
  r = await viewer.req(`/api/yt/videos/${yv1.id}/approve`, { method: 'POST' });
  assert.equal(r.status, 403, 'Biên tập không duyệt được');
  // Chủ hệ thống duyệt: tải file từ Kho sang YouTube, ảnh bìa lỗi chỉ cảnh báo
  ytHits.length = 0;
  r = await owner.req(`/api/yt/videos/${yv1.id}/approve`, { method: 'POST', body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.item.status, 'published', JSON.stringify(r.data.item));
  assert.match(r.data.item.url, /watch\?v=ytv\d+/);
  assert.match(r.data.item.warning || '', /ảnh bìa/);
  const ins = ytHits.find((h) => h.path === '/upload/youtube/v3/videos');
  assert.deepEqual([ins.meta.status.privacyStatus, ins.meta.status.containsSyntheticMedia, ins.meta.status.selfDeclaredMadeForKids, ins.meta.snippet.categoryId, ins.size, ins.type], ['public', true, false, '27', 4096, 'video/mp4']);
  const put = ytHits.find((h) => h.path.startsWith('/upload-session/'));
  assert.deepEqual([put.method, put.length, put.contentLength], ['PUT', 4096, 4096], 'gửi đủ file, có Content-Length');
  r = await owner.req(`/api/yt/videos/${yv1.id}/approve`, { method: 'POST', body: {} });
  assert.equal(r.status, 409, 'không đăng hai lần');
  r = await viewer.req(`/api/yt/videos/${yv1.id}`, { method: 'PATCH', body: { title: 'Đổi' } });
  assert.equal(r.status, 409, 'đã lên YouTube thì khóa');
  // Hẹn giờ: gửi riêng tư kèm publishAt, hủy thì xóa bản trên YouTube và về nháp
  const at = nowS() + 3 * 3600;
  r = await owner.req('/api/yt/videos', { method: 'POST', body: { channel_id: 'UCthu1', media_id: vB.id, title: 'Hẹn giờ', scheduled_at: at, action: 'submit' } });
  const yv2 = r.data.item;
  ytHits.length = 0;
  r = await owner.req(`/api/yt/videos/${yv2.id}/approve`, { method: 'POST', body: { scheduled_at: at + 600 } });
  assert.equal(r.data.item.status, 'scheduled');
  const ins2 = ytHits.find((h) => h.path === '/upload/youtube/v3/videos');
  assert.deepEqual([ins2.meta.status.privacyStatus, ins2.meta.status.publishAt], ['private', new Date((at + 600) * 1000).toISOString()]);
  const ytId2 = r.data.item.yt_video_id;
  r = await viewer.req(`/api/yt/videos/${yv2.id}/cancel`, { method: 'POST' });
  assert.equal(r.status, 403);
  r = await owner.req(`/api/yt/videos/${yv2.id}/cancel`, { method: 'POST' });
  assert.equal(r.data.item.status, 'draft');
  assert.ok(ytHits.some((h) => h.path === 'delete' && h.id === ytId2));
  // Hết hạn mức YouTube: video chuyển lỗi, có lý do dễ hiểu; sửa rồi duyệt lại được
  r = await owner.req('/api/yt/videos', { method: 'POST', body: { channel_id: 'UCthu1', media_id: vB.id, title: 'Thử QUOTA', action: 'submit' } });
  const yv3 = r.data.item;
  r = await owner.req(`/api/yt/videos/${yv3.id}/approve`, { method: 'POST' });
  assert.equal(r.data.item.status, 'failed');
  assert.match(r.data.item.last_error, /hạn mức/);
  r = await owner.req(`/api/yt/videos/${yv3.id}`, { method: 'PATCH', body: { title: 'Thử lại' } });
  assert.equal(r.data.item.status, 'draft');
  // Từ chối, sửa, xóa của Biên tập
  r = await viewer.req('/api/yt/videos', { method: 'POST', body: { channel_id: 'UCthu1', media_id: vB.id, title: 'Cần sửa', action: 'submit' } });
  const yv4 = r.data.item;
  r = await owner.req(`/api/yt/videos/${yv4.id}/reject`, { method: 'POST', body: { reason: 'Thêm hotline' } });
  assert.deepEqual([r.data.item.status, r.data.item.reject_reason], ['rejected', 'Thêm hotline']);
  r = await viewer.req(`/api/yt/videos/${yv4.id}/submit`, { method: 'POST' });
  assert.equal(r.data.item.status, 'pending');
  r = await viewer.req('/api/yt/videos?status=pending');
  assert.deepEqual(r.data.items.map((x) => x.id), [yv4.id]);
  // Số liệu kênh và video, video gần đây trên kênh
  r = await owner.req('/api/yt/channels/UCthu1/refresh', { method: 'POST' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.videos_updated, 1);
  r = await owner.req('/api/yt/videos?status=published');
  assert.equal(r.data.items.find((x) => x.id === yv1.id).views, 321);
  r = await viewer.req('/api/yt/channels/UCthu1/recent');
  assert.deepEqual(r.data.items.map((x) => x.id), ['ytv1', 'ytcu']);
  r = await owner.req('/api/audit?group=bai-dang');
  assert.ok(r.data.entries ? r.data.entries.some((e) => e.action === 'yt_video_published') : JSON.stringify(r.data).includes('yt_video_published'), 'ghi nhật ký');
  // Ngắt kênh: thu hồi mã ở Google, không đăng tiếp được
  r = await viewer.req('/api/yt/channels/UCthu1/disconnect', { method: 'POST' });
  assert.equal(r.status, 403);
  r = await owner.req('/api/yt/channels/UCthu1/disconnect', { method: 'POST' });
  assert.equal(r.status, 200);
  assert.ok(ytHits.some((h) => h.path === '/revoke' && h.params.token === 'yt-rt'));
  r = await viewer.req('/api/yt/channels');
  assert.equal(r.data.channels.length, 0);
  r = await owner.req(`/api/yt/videos/${yv4.id}/approve`, { method: 'POST' });
  assert.equal(r.status, 404);
  // Kết nối lại cho phần chụp giao diện
  r = await owner.req('/api/yt/connect', { redirect: 'manual' });
  await owner.req(`/api/yt/callback?state=${encodeURIComponent(new URL(r.headers.get('location')).searchParams.get('state'))}&code=ok`, { redirect: 'manual' });
  r = await owner.req('/api/yt/channels');
  assert.equal(r.data.channels[0].page_id, '222', 'kết nối lại giữ Fanpage đã gắn');
  step('kênh YouTube: kết nối Google, gắn Fanpage để phân quyền, soạn, duyệt, tải file, hẹn giờ, hủy, hạn mức, số liệu, ngắt');
}
// Mã Trang hỏng: bài chuyển sang lỗi, có lý do
const badEnc = await encryptSecret('ma-sai', KEY);
sql(`INSERT INTO social_pages (id, name, status, access_token_enc, connected_at, updated_at) VALUES ('333','Fanpage Lỗi','active','${badEnc}',0,0);`);
r = await owner.req('/api/content', { method: 'POST', body: { page_ids: ['333'], message: 'Thử lỗi', action: 'publish' } });
assert.equal(r.data.items[0].status, 'failed');
assert.match(r.data.items[0].last_error, /không hợp lệ/);
// Danh sách và quyền xem
r = await owner.req('/api/content');
assert.ok(r.data.counts.published >= 1 && r.data.counts.scheduled === 3 && r.data.counts.failed === 1 && r.data.counts.draft === 1, JSON.stringify(r.data.counts));
r = await viewer.req('/api/content');
assert.ok(r.data.items.every((i) => i.page_id === '222'), 'biên tập chỉ thấy bài của Trang được giao');
r = await owner.req('/api/audit');
assert.ok(['post_published', 'post_scheduled', 'post_cancelled', 'post_rescheduled', 'post_rejected', 'post_publish_failed'].every((a) => r.data.entries.some((e) => e.action === a)));
step('lịch đăng: gửi duyệt, từ chối, duyệt đăng ảnh, chọn Trang và giờ khi duyệt, quy định và AI viết bài, tải nhiều ảnh và video, hẹn giờ nhiều Trang, hủy lịch, báo lỗi, đúng quyền');


// 10b. Hộp thư: webhook (có chữ ký), tin nhắn, bình luận, tự nhắn riêng khi khách bình luận, trả lời, khung 24 giờ
{
  const { createHmac } = await import('node:crypto');
  const APP_SECRET = 'bi-mat-app-chi-dung-khi-thu';
  const vt = createHmac('sha256', KEY).update('fb-webhook-verify').digest('hex').slice(0, 32);
  let res = await fetch(`${BASE}/api/fb/webhook?hub.mode=subscribe&hub.verify_token=${vt}&hub.challenge=12345`);
  assert.equal(res.status, 200); assert.equal(await res.text(), '12345');
  res = await fetch(`${BASE}/api/fb/webhook?hub.mode=subscribe&hub.verify_token=sai&hub.challenge=1`);
  assert.equal(res.status, 403);
  r = await owner.req('/api/fb/status');
  assert.equal(r.data.webhook_verify_token, vt);
  const hook = async (body, sign = true) => {
    const raw = JSON.stringify(body);
    const headers = { 'content-type': 'application/json' };
    if (sign) headers['x-hub-signature-256'] = 'sha256=' + createHmac('sha256', APP_SECRET).update(raw).digest('hex');
    return fetch(`${BASE}/api/fb/webhook`, { method: 'POST', headers, body: raw });
  };
  const nowMs = Date.now();
  const msgEv = { object: 'page', entry: [{ id: '111', time: nowMs, messaging: [{ sender: { id: '900' }, recipient: { id: '111' }, timestamp: nowMs, message: { mid: 'mid.in1', text: 'Cho em hỏi giá dịch vụ' } }] }] };
  res = await hook(msgEv, false);
  assert.equal(res.status, 403, 'webhook không chữ ký bị từ chối');
  res = await hook(msgEv);
  assert.equal(res.status, 200);
  await hook(msgEv); // Facebook gửi lại: không ghi trùng
  r = await owner.req('/api/inbox');
  assert.equal(r.data.conversations.length, 1);
  const conv = r.data.conversations[0];
  assert.equal(conv.customer_name, 'Khách 900');
  assert.match(conv.customer_pic, /icon\.svg$/);
  assert.equal(conv.unread, 1); assert.equal(conv.can_message, true); assert.equal(r.data.unread_total, 1);
  r = await viewer.req('/api/inbox');
  assert.equal(r.data.conversations.length, 0, 'biên tập Trang 222 không thấy hộp thư Trang 111');
  r = await viewer.req(`/api/inbox/${conv.id}`);
  assert.equal(r.status, 404);
  // Trả lời tin nhắn
  graphWrites.length = 0;
  r = await owner.req(`/api/inbox/${conv.id}/reply`, { method: 'POST', body: { text: 'Chào anh, em gửi báo giá ạ' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.messages.length, 2); assert.equal(r.data.conversation.unread, 0);
  assert.match(r.data.conversation.links.inbox, /^https:\/\/business\.facebook\.com\/latest\/inbox\/all\?asset_id=111&.*selected_item_id=900/);
  assert.equal(r.data.conversation.counts.in, 1);
  assert.equal(graphWrites[0].path, '/v27.0/111/messages');
  assert.deepEqual(JSON.parse(graphWrites[0].params.recipient), { id: '900' });
  assert.equal(graphWrites[0].params.messaging_type, 'RESPONSE');
  // Tin echo của chính tin vừa gửi không ghi trùng; tin nhân viên gửi từ Facebook thì ghi vào
  await hook({ object: 'page', entry: [{ id: '111', messaging: [{ sender: { id: '111' }, recipient: { id: '900' }, timestamp: nowMs + 1000, message: { mid: 'mid.out' + fbSeq, is_echo: true, text: 'Chào anh, em gửi báo giá ạ' } }] }] });
  await hook({ object: 'page', entry: [{ id: '111', messaging: [{ sender: { id: '111' }, recipient: { id: '900' }, timestamp: nowMs + 2000, message: { mid: 'mid.fb1', is_echo: true, text: 'Nhắn từ Facebook' } }] }] });
  r = await owner.req(`/api/inbox/${conv.id}`);
  assert.equal(r.data.messages.length, 3);
  // Quá 24 giờ: không cho gửi
  sql(`UPDATE social_conversations SET last_in_at = ${Math.floor(nowMs / 1000) - 90000} WHERE id = ${conv.id}`);
  r = await owner.req(`/api/inbox/${conv.id}/reply`, { method: 'POST', body: { text: 'Còn đó không ạ' } });
  assert.equal(r.status, 400); assert.equal(r.data.code, 'window_closed');

  // Cài tự trả lời (chỉ Chủ hệ thống, Quản lý)
  r = await viewer.req('/api/pages/222/autoreply', { method: 'PUT', body: { enabled: true, message: 'x' } });
  assert.equal(r.status, 403);
  r = await owner.req('/api/pages/111/autoreply', { method: 'PUT', body: { enabled: true, message: '' } });
  assert.equal(r.status, 400);
  r = await owner.req('/api/pages/111/autoreply', { method: 'PUT', body: { enabled: true, message: 'Chào {ten}, FarmBase đã nhận câu hỏi', public_enabled: true, public_text: 'Đã nhắn tin cho {ten} ạ' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // Khách bình luận: tự nhắn riêng + trả lời công khai, chỉ 1 lần cho mỗi bài
  graphWrites.length = 0;
  const cmt = (cid, text, from = { id: '777', name: 'Chị Lan' }) => ({ object: 'page', entry: [{ id: '111', changes: [{ field: 'feed', value: { item: 'comment', verb: 'add', comment_id: cid, post_id: '111_1', from, message: text, created_time: Math.floor(nowMs / 1000) } }] }] });
  await hook(cmt('111_1_c1', 'Giá bao nhiêu vậy?'));
  assert.equal(graphWrites.length, 2, JSON.stringify(graphWrites));
  assert.equal(graphWrites[0].path, '/v27.0/111_1_c1/comments'); assert.equal(graphWrites[0].params.message, 'Đã nhắn tin cho Chị Lan ạ');
  assert.equal(graphWrites[1].path, '/v27.0/111/messages');
  assert.deepEqual(JSON.parse(graphWrites[1].params.recipient), { comment_id: '111_1_c1' });
  assert.equal(JSON.parse(graphWrites[1].params.message).text, 'Chào Chị Lan, FarmBase đã nhận câu hỏi');
  await hook(cmt('111_1_c2', 'Còn hàng không?'));
  await hook(cmt('111_1_c9', 'Trang tự bình luận', { id: '111', name: 'Fanpage Thử A' }));
  assert.equal(graphWrites.length, 2, 'không tự trả lời lần 2 cùng bài, bỏ qua bình luận của chính Trang');
  r = await owner.req('/api/inbox?kind=comment');
  assert.equal(r.data.conversations.length, 1);
  const cconv = r.data.conversations[0];
  r = await owner.req(`/api/inbox/${cconv.id}`);
  assert.equal(r.data.messages.length, 4);
  assert.equal(r.data.conversation.links.comment, 'https://www.facebook.com/111/posts/1?comment_id=c2');
  assert.equal(r.data.messages.find((m) => m.comment_id === '111_1_c1' && m.channel === 'comment').can_private, false);
  assert.equal(r.data.messages.find((m) => m.comment_id === '111_1_c2').can_private, true);
  // Nhân viên trả lời công khai và nhắn riêng bình luận thứ 2
  graphWrites.length = 0;
  r = await owner.req(`/api/inbox/${cconv.id}/reply`, { method: 'POST', body: { text: 'Dạ còn ạ', mode: 'public', comment_id: '111_1_c2' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.req(`/api/inbox/${cconv.id}/reply`, { method: 'POST', body: { text: 'Em gửi chị chi tiết', mode: 'private', comment_id: '111_1_c2' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(graphWrites.map((g) => g.path), ['/v27.0/111_1_c2/comments', '/v27.0/111/messages']);
  r = await owner.req('/api/inbox?kind=message');
  assert.ok(r.data.conversations.some((c) => c.customer_id === 'psid-111_1_c1'), 'tin nhắn riêng tạo cuộc trò chuyện Messenger');
  await hook({ object: 'page', entry: [{ id: '111', messaging: [{ sender: { id: '901' }, recipient: { id: '111' }, timestamp: nowMs, message: { mid: 'mid.in901', text: 'hi' } }] }] });
  r = await owner.req('/api/inbox?kind=message');
  assert.equal(r.data.conversations.find((c) => c.customer_id === '901').customer_name, 'Nguyễn Văn Khách', 'lấy tên dự phòng qua danh sách cuộc trò chuyện');
  r = await owner.req('/api/audit');
  assert.ok(['inbox_replied', 'autoreply_updated'].every((a) => r.data.entries.some((e) => e.action === a)));
  step('hộp thư: webhook có chữ ký, chống trùng, tin nhắn và bình luận, tự nhắn riêng khi khách bình luận, trả lời, khung 24 giờ, đúng quyền');
}

// 10d. Báo cáo hiệu quả Fanpage
{
  let r = await owner.req('/api/report?page_id=111&days=15');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.daily.length, 15);
  assert.ok(r.data.inbox.messages_in >= 2, 'đếm tin nhắn của khách');
  assert.equal(r.data.inbox.comments_in, 2, 'đếm bình luận của khách (bỏ bình luận của chính Trang)');
  assert.ok(r.data.inbox.replies >= 3); assert.ok(r.data.inbox.auto_replies >= 1);
  assert.equal(r.data.inbox_prev.messages_in, 0);
  assert.ok(r.data.inbox.median_response_secs !== null, 'tính thời gian trả lời');
  assert.equal(r.data.daily.reduce((s, x) => s + x.messages_in, 0), r.data.inbox.messages_in);
  assert.equal(r.data.metrics.page_post_engagements.total, 150); assert.equal(r.data.metrics.page_post_engagements.prev, 150);
  assert.ok(!r.data.metrics.page_views_total, 'chỉ số lỗi thì bỏ qua');
  assert.ok(r.data.errors.some((e) => e.source === 'page_views_total'));
  assert.ok(r.data.posts.posts >= 1);
  assert.deepEqual(r.data.stats, { fan_count: 130, followers_count: 160 });
  assert.ok(r.data.today.today.messages_in >= 2, 'hôm nay có tin nhắn'); assert.equal(r.data.today.yesterday.messages_in, 0);
  assert.equal(r.data.heat.length, 7); assert.equal(r.data.heat[0].length, 24);
  const hsum = (g) => g.flat().reduce((a, b) => a + b, 0);
  assert.equal(hsum(r.data.heat_inbox), r.data.inbox.messages_in + r.data.inbox.comments_in, 'khung giờ đếm đủ tin của khách');
  assert.equal(r.data.views_metric, 'post_media_view');
  // Bài 111_1..5 (100 đến 500 lượt xem) và Reels 9901 (500 lượt phát); Reels trùng bài 111_1 không tính lại.
  assert.equal(r.data.posts.posts, 6, 'gộp Reels, bỏ Reels trùng bài');
  assert.equal(r.data.posts.views, 2000, 'lượt xem mọi bài trong kỳ, gồm Reels');
  assert.equal(hsum(r.data.heat_views), 2000, 'khung giờ tính lượt xem');
  assert.ok(hsum(r.data.heat_reacts) >= r.data.posts.reactions + r.data.posts.shares, 'khung giờ tính lượt thích, chia sẻ');
  assert.equal(hsum(r.data.heat), hsum(r.data.heat_inbox) + hsum(r.data.heat_views) + hsum(r.data.heat_reacts));
  const reel = r.data.recent_posts.find((p) => p.id === '9901');
  assert.ok(reel && reel.kind === 'reel' && reel.views === 500 && reel.reactions === 7 && reel.engagement === 509, 'Reels có lượt phát, thích, bình luận');
  assert.equal(r.data.recent_posts[0].id, '9901', 'xếp mới nhất trước');
  assert.ok(r.data.recent_posts.every((p) => p.views > 0), 'lượt xem từng bài');
  assert.equal(r.data.daily.reduce((s, x) => s + x.post_views, 0), 2000);
  r = await owner.req('/api/report?page_id=111&days=90');
  assert.equal(r.status, 200); assert.equal(r.data.metrics.page_post_engagements.prev, null);
  r = await owner.req('/api/report?page_id=111&days=12');
  assert.equal(r.status, 400);
  r = await viewer.req('/api/report?page_id=111&days=30');
  assert.equal(r.status, 404, 'biên tập Trang 222 không xem báo cáo Trang 111');
  r = await viewer.req('/api/report?page_id=222&days=7');
  assert.equal(r.status, 200);
  assert.ok(!graphWrites.some((g) => g.path.includes('insights')));
  step('báo cáo Fanpage: tin nhắn, bình luận, trả lời, thời gian phản hồi, so với kỳ trước, bài đăng, thống kê Trang, bỏ qua chỉ số lỗi, đúng quyền');
}

// 10c. Quảng cáo (chỉ đọc)
{
  let r = await owner.req('/api/ads/accounts');
  assert.equal(r.status, 409); assert.equal(r.data.code, 'no_ads_token');
  const encU = await encryptSecret('ma-nguoi-dung', KEY);
  sql(`INSERT INTO social_settings (key, value, updated_at) VALUES ('fb_user_token', '${JSON.stringify({ enc: encU, at: 0, expires_at: null }).replace(/"/g, '\\"')}', 0);`);
  r = await owner.req('/api/ads/accounts');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.accounts.length, 1);
  assert.equal(r.data.accounts[0].id, '555'); assert.equal(r.data.accounts[0].amount_spent, 1500000);
  r = await viewer.req('/api/ads/accounts');
  assert.equal(r.status, 403, 'biên tập viên không xem quảng cáo');
  r = await owner.req('/api/ads/accounts/555/campaigns?preset=xau');
  assert.equal(r.status, 400);
  r = await owner.req('/api/ads/accounts/abc/campaigns');
  assert.equal(r.status, 400);
  r = await owner.req('/api/ads/accounts/555/campaigns?preset=last_30d');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.totals.spend, 700000); assert.equal(r.data.totals.messages, 35); assert.equal(r.data.totals.cost_per_message, 20000);
  assert.deepEqual(r.data.campaigns.map((c) => c.id), ['7001', '7002'], 'chiến dịch đang chạy lên trước');
  assert.equal(r.data.campaigns[0].daily_budget, 200000);
  assert.equal(r.data.campaigns[1].has_data, false); assert.equal(r.data.campaigns[1].insights.spend, 0);
  assert.ok(graphHits.some((h) => h.includes('act_555/insights') && h.includes('date_preset=last_30d')));
  r = await owner.req('/api/ads/campaigns/7001?preset=maximum');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.campaign.name, 'Tin nhắn sầu riêng'); assert.equal(r.data.has_data, true);
  assert.equal(r.data.totals.frequency, 1.75);
  assert.equal(r.data.totals.actions[0].label, 'Lượt nhấp liên kết');
  assert.equal(r.data.totals.actions.find((a) => a.type.includes('messaging')).cost, 20000);
  assert.equal(r.data.daily.length, 2); assert.equal(r.data.daily[1].spend, 400000);
  assert.equal(r.data.adsets[0].targeting, 'Nam, 25–55 tuổi, Đắk Lắk');
  assert.equal(r.data.ads[0].post_link, 'https://www.facebook.com/111_1'); assert.equal(r.data.ads[0].adset, 'Nông dân Đắk Lắk');
  assert.equal(r.data.demographics.length, 2); assert.equal(r.data.platforms[0].platform, 'facebook');
  r = await owner.req('/api/ads/campaigns/7002?preset=today');
  assert.equal(r.status, 200); assert.equal(r.data.has_data, false);
  r = await owner.req('/api/ads/campaigns/abc');
  assert.equal(r.status, 400);
  r = await viewer.req('/api/ads/campaigns/7001');
  assert.equal(r.status, 403);
  assert.ok(!graphWrites.some((g) => g.path.includes('act_') || g.path.includes('700')), 'không ghi gì lên tài khoản quảng cáo');
  step('quảng cáo: chưa có quyền thì báo rõ, xem tài khoản, chiến dịch, chi tiêu, kết quả theo khoảng ngày, đúng phân quyền, chỉ đọc');
}

// 10e. Nguồn nội dung: website (RSS giả) và Fanpage đã kết nối, chia sẻ hoặc AI viết lại
{
  const cs = new Client();
  r = await owner.req('/api/users', { method: 'POST', body: { email: 'cskh2@example.test', role: 'agent', page_ids: ['111'] } });
  await cs.req('/api/auth/login', { method: 'POST', body: { email: 'cskh2@example.test', password: r.data.temp_password } });
  await cs.req('/api/auth/change-password', { method: 'POST', body: { current_password: r.data.temp_password, new_password: 'NhanVien2-2026' } });
  r = await cs.req('/api/sources');
  assert.equal(r.status, 403, 'CSKH không dùng nguồn nội dung');
  r = await owner.req('/api/sources', { method: 'POST', body: { kind: 'website', url: 'http://192.168.1.5/feed' } });
  assert.equal(r.status, 400, 'chặn địa chỉ nội bộ');
  r = await owner.req('/api/sources', { method: 'POST', body: { kind: 'website', url: 'https://www.facebook.com/trang-khac' } });
  assert.equal(r.data.code, 'facebook_url');
  r = await owner.req('/api/sources', { method: 'POST', body: { kind: 'website', url: 'http://localhost:8791/site' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const webId = r.data.id;
  r = await owner.req('/api/sources', { method: 'POST', body: { kind: 'website', url: 'http://localhost:8791/site' } });
  assert.equal(r.status, 409, 'không thêm trùng');
  r = await viewer.req('/api/sources', { method: 'POST', body: { kind: 'fanpage', page_id: '111' } });
  assert.equal(r.status, 400, 'biên tập không thêm Trang không được giao');
  r = await owner.req('/api/sources', { method: 'POST', body: { kind: 'fanpage', page_id: '111' } });
  assert.equal(r.status, 201);
  const fpId = r.data.id;
  r = await owner.req('/api/sources');
  assert.equal(r.data.sources.length, 2);
  assert.equal(r.data.sources.find((s) => s.id === webId).name, 'Tin Nông Nghiệp Thử');
  assert.equal(r.data.ai_provider, 'AI thử nghiệm');
  r = await viewer.req('/api/sources');
  assert.deepEqual(r.data.sources.map((s) => s.id), [webId], 'biên tập chỉ thấy website và Trang được giao');
  r = await viewer.req(`/api/sources/${fpId}/items`);
  assert.equal(r.status, 404);
  r = await viewer.req(`/api/sources/${webId}/items`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.items.length, 2);
  assert.equal(r.data.items[0].title, 'Kỹ thuật bón phân sầu riêng mùa mưa');
  assert.equal(r.data.items[0].summary, 'Bà con cần chia nhỏ lượng phân & bón theo tán.');
  assert.ok(r.data.items[0].image.endsWith('/icons/icon.svg'));
  r = await owner.req(`/api/sources/${fpId}/items`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.items[0].type, 'video');
  assert.equal(r.data.items[0].url, 'https://www.facebook.com/111/videos/5501/');
  assert.equal(r.data.items.filter((i) => i.type === 'post').length, 3);
  // Tin tức theo từ khóa (Bing News giả): liên kết gốc, ảnh, báo đăng, bỏ tin cũ hơn 15 ngày
  r = await owner.req('/api/sources', { method: 'POST', body: { kind: 'news', keyword: ' ' } });
  assert.equal(r.status, 400);
  r = await owner.req('/api/sources', { method: 'POST', body: { kind: 'news', keyword: 'sầu riêng', site: 'https://www.nongnghiepmoitruong.vn/' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const newsId = r.data.id;
  r = await owner.req('/api/sources', { method: 'POST', body: { kind: 'news', keyword: 'sầu riêng', site: 'nongnghiepmoitruong.vn' } });
  assert.equal(r.status, 409, 'không thêm trùng từ khóa');
  r = await viewer.req('/api/sources');
  const ns = r.data.sources.find((s) => s.id === newsId);
  assert.equal(ns.kind, 'news');
  assert.equal(ns.name, 'sầu riêng (nongnghiepmoitruong.vn)');
  r = await viewer.req(`/api/sources/${newsId}/items`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.items.map((i) => i.url), ['http://localhost:8791/bai/3', 'http://localhost:8791/bai/4'], 'liên kết gốc, bỏ tin quá 15 ngày');
  assert.equal(r.data.items[0].title, 'Tin 3: sầu riêng site:nongnghiepmoitruong.vn ê');
  assert.equal(r.data.items[0].publisher, 'Báo Thử');
  assert.ok(r.data.items[0].image.endsWith('/icons/icon.svg'));
  r = await viewer.req('/api/sources/write', { method: 'POST', body: { url: 'http://localhost:8791/bai/1', title: 'Kỹ thuật bón phân', summary: 'Tóm tắt', mode: 'share', page_ids: ['222'] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.link, 'http://localhost:8791/bai/1');
  assert.ok(!r.data.text.includes('Nguồn:'));
  r = await viewer.req('/api/sources/write', { method: 'POST', body: { url: 'http://localhost:8791/bai/1', title: 'Kỹ thuật bón phân', mode: 'rewrite', length: 'vua', page_ids: ['222'] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.link, null);
  assert.ok(r.data.text.endsWith('Nguồn: http://localhost:8791/bai/1'), r.data.text);
  // Liên hệ và hashtag chuẩn: hệ thống gắn đúng dòng liên hệ, hashtag trong danh sách
  r = await owner.req('/api/rules', { method: 'PUT', body: { text: 'Biểu tượng cảm xúc: tối đa 3 biểu tượng mỗi bài. Hashtag: 2 đến 4 hashtag, luôn có #FarmBase.', contact: 'Hotline BVI: 0944 374 068 · Website: https://farmbase.vn', hashtags: '#BVI #FarmBase #MaSoVungTrong #DakLak' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await viewer.req('/api/rules');
  assert.equal(r.data.hashtags, '#BVI #FarmBase #MaSoVungTrong #DakLak');
  r = await viewer.req('/api/sources/write', { method: 'POST', body: { url: 'http://localhost:8791/bai/1', title: 'Kỹ thuật bón phân', mode: 'rewrite', page_ids: ['222'] } });
  assert.equal(r.data.text, 'Bài AI viết thử\n\nNguồn: http://localhost:8791/bai/1\nHotline BVI: 0944 374 068 · Website: https://farmbase.vn\n\n#FarmBase #BVI');
  r = await owner.req('/api/rules', { method: 'PUT', body: { text: 'Gọi khách là Quý khách. Luôn có #FarmBase.', contact: '', hashtags: '' } });
  r = await viewer.req(`/api/sources/${webId}`, { method: 'DELETE', origin: false });
  assert.equal(r.status, 403, 'xóa cần cùng nguồn');
  r = await owner.req('/api/audit');
  assert.ok(r.data.entries.some((a) => a.action === 'source_added'), 'ghi nhật ký thêm nguồn');
  // Footer riêng từng Trang và nội dung riêng khi đăng nhiều Trang
  r = await viewer.req('/api/styles/222', { method: 'PUT', body: { hotline: 'x' } });
  assert.equal(r.status, 403, 'biên tập không sửa thiết lập Trang');
  r = await owner.req('/api/styles/111', { method: 'PUT', body: { cta: '👉 Nhắn tin cho Trang A', hotline: 'Hotline A: 0911 000 111', website: 'a.vn', hashtags: '#FarmBase, #TrangA' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.style.website, 'https://a.vn');
  assert.equal(r.data.style.hashtags, '#FarmBase #TrangA');
  r = await owner.req('/api/styles/222', { method: 'PUT', body: { hotline: 'Hotline B: 0922 000 222', hashtags: '#FarmBase #TrangB', note: 'Gần gũi với bà con' } });
  assert.equal(r.status, 200);
  r = await viewer.req('/api/styles');
  assert.deepEqual(r.data.pages.map((p) => p.id), ['222']);
  assert.equal(r.data.pages[0].style.note, 'Gần gũi với bà con');
  r = await viewer.req('/api/ai/adapt', { method: 'POST', body: { text: 'Bài chung\n\nNguồn: https://bao.vn/a', page_id: '111' } });
  assert.equal(r.status, 404, 'không chỉnh cho Trang không được giao');
  r = await viewer.req('/api/ai/adapt', { method: 'POST', body: { text: 'Bài chung\n\nNguồn: https://bao.vn/a', page_id: '222' } });
  assert.equal(r.data.body, 'Bài AI viết thử [Fanpage Thử B]\n\nNguồn: https://bao.vn/a', 'giữ dòng nguồn');
  r = await owner.req('/api/content', { method: 'POST', body: { message: '', messages: { 111: 'Bản cho A', 222: 'Bản cho B' }, page_ids: ['111', '222'], action: 'draft' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.deepEqual(r.data.items.map((i) => [i.page_id, i.message]).sort(), [['111', 'Bản cho A'], ['222', 'Bản cho B']]);
  // Tạo prompt hình ảnh, video từ nội dung bài: chọn mẫu trong Thư viện prompt, video có storyline, lưu cùng bài
  const qrPost = 'Một mã QR, xem cả hành trình vườn. Người mua quét QR là thấy vùng trồng, nhật ký canh tác và hình ảnh của lô sầu riêng.';
  r = await viewer.req('/api/ai/media-prompt', { method: 'POST', body: { text: 'ngắn', kind: 'image' } });
  assert.equal(r.status, 400, 'bài quá ngắn thì báo');
  r = await viewer.req('/api/ai/media-prompt', { method: 'POST', body: { text: qrPost, kind: 'image', page_ids: ['222', '111'] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.prompt_id && r.data.candidates.some((c) => c.id === r.data.prompt_id), 'chọn một mẫu trong danh sách');
  assert.ok(r.data.candidates.every((c) => !/^(cd|sx|st)-/.test(c.id)), 'không lấy mẫu 10.000 ha, khung sản xuất cho bài thường');
  assert.ok(r.data.candidates.some((c) => ['tx-02', 'fb-03', 'tx-13'].includes(c.id) || /QR|truy xuất/i.test(c.name)), 'mẫu hợp bài QR truy xuất: ' + JSON.stringify(r.data.candidates));
  assert.equal(r.data.media_kind, 'image'); assert.equal(r.data.storyline, '');
  const img = r.data;
  r = await viewer.req('/api/ai/media-prompt', { method: 'POST', body: { text: qrPost, kind: 'video', page_ids: ['222'] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.storyline && r.data.storyboard && r.data.media_prompt, 'video có storyline, storyboard');
  const { PROMPT_LIB: LIB } = await import('../src/lib/prompt-lib.js');
  assert.ok(r.data.candidates.every((c) => LIB[c.id].k === 'video'), 'video chỉ chọn mẫu video');
  r = await owner.req('/api/content', { method: 'POST', body: { message: qrPost, page_ids: ['111'], action: 'draft', ai_media: { ...r.data, prompt_id: 'x' } } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const mpItem = r.data.items[0];
  assert.ok(mpItem.ai.media_prompt && mpItem.ai.storyline && mpItem.ai.manual === 1 && mpItem.ai.prompt_id === '', 'lưu prompt cùng bài, bỏ mã mẫu sai');
  r = await owner.req(`/api/content/${mpItem.id}`, { method: 'PATCH', body: { message: qrPost, ai_media: img } });
  assert.equal(r.data.item.ai.media_kind, 'image'); assert.equal(r.data.item.ai.prompt_id, img.prompt_id);
  r = await owner.req('/api/assistant?page_id=111');
  assert.ok(!r.data.drafts.some((x) => x.id === mpItem.id), 'bài tự soạn có prompt không lẫn vào danh sách trợ lý AI');
  r = await owner.req(`/api/content/${mpItem.id}`, { method: 'DELETE' });
  assert.equal(r.status, 200);
  // Ảnh, video thành prompt: AI đọc hình, gợi ý mẫu gần nhất, lưu vào Prompt bổ sung
  const PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  r = await viewer.req('/api/prompt/from-media', { method: 'POST', body: { kind: 'image', images: ['data:text/html;base64,PGgxPg=='] } });
  assert.equal(r.status, 400, 'chỉ nhận ảnh');
  r = await viewer.req('/api/prompt/from-media', { method: 'POST', body: { kind: 'image', images: [] } });
  assert.equal(r.status, 400, 'chưa chọn ảnh');
  r = await cs.req('/api/prompt/from-media', { method: 'POST', body: { kind: 'image', images: [PX] } });
  assert.equal(r.status, 403, 'CSKH không dùng');
  r = await viewer.req('/api/prompt/from-media', { method: 'POST', body: { kind: 'image', images: [PX] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.prompt_vi && r.data.prompt_en && r.data.storyboard === '' && r.data.frames === 1, 'ảnh có prompt Việt, Anh, không storyboard');
  assert.equal(r.data.free, true, 'mặc định dùng AI miễn phí');
  assert.ok(r.data.similar.length && r.data.similar.every((x) => LIB[x.id]?.k === 'image' || /^bs-/.test(x.id)), 'gợi ý mẫu ảnh gần nhất');
  r = await viewer.req('/api/prompt/from-media');
  assert.equal(r.status, 200); assert.equal(r.data.claude, false, 'chưa cài khóa Claude thì không cho chọn Claude');
  r = await viewer.req('/api/prompt/from-media', { method: 'POST', body: { kind: 'video', images: Array(12).fill(PX), duration: 9 } });
  assert.equal(r.status, 200); assert.equal(r.data.frames, 8, 'tối đa 8 khung hình'); assert.ok(r.data.storyboard, 'video có storyboard');
  r = await viewer.req('/api/prompt/extra', { method: 'POST', body: { name: 'Thử', kind: 'image', text: 'x'.repeat(50) } });
  assert.equal(r.status, 403, 'chỉ Chủ hệ thống, Quản lý lưu Prompt bổ sung');
  r = await owner.req('/api/prompt/extra', { method: 'POST', body: { name: 'Vườn sầu riêng buổi sáng', kind: 'image', text: 'Prompt tiếng Việt:\n1. Chủ thể: trái sầu riêng trên cành, ảnh thật' } });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.match(r.data.id, /^bs-\d\d$/);
  r = await owner.req('/api/assistant?page_id=111');
  assert.ok(r.data.prompt_extra.some((x) => x.name === 'Vườn sầu riêng buổi sáng'), 'prompt lưu hiện ở Prompt bổ sung');
  // Tổng quan: số liệu hộp thư theo Trang, đúng phân quyền
  r = await owner.req('/api/overview');
  assert.equal(r.status, 200);
  assert.ok(r.data.pages['111'].msg_in >= 1 && r.data.pages['111'].unread >= 0, JSON.stringify(r.data));
  r = await cs.req('/api/overview');
  assert.deepEqual(Object.keys(r.data.pages), ['111'], 'CSKH chỉ thấy Trang được giao');
  step('nguồn nội dung: thêm website và Fanpage, đọc bài, video, chia sẻ và AI viết lại có ghi nguồn, đúng phân quyền');
}

// 11. Giao diện trên máy tính và điện thoại
// 10f. Chủ đề nội dung, kho kiến thức, trợ lý AI soạn bài chờ duyệt
{
  r = await owner.req('/api/topics?page_id=111');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.topics.length, 0, 'tên Trang không khớp bộ mẫu thì không tự nạp');
  r = await viewer.req('/api/topics?page_id=111');
  assert.equal(r.status, 404, 'biên tập không xem chủ đề Trang không được giao');
  r = await viewer.req('/api/topics/seed', { method: 'POST', body: { page_id: '222', template: 'farmbase' } });
  assert.equal(r.status, 403, 'biên tập không nạp bộ mẫu');
  r = await owner.req('/api/topics/seed', { method: 'POST', body: { page_id: '111', template: '10000ha' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.req('/api/topics?page_id=111');
  assert.equal(r.data.topics.length, 5);
  assert.equal(r.data.topics.reduce((a, t) => a + t.share, 0), 100, 'tỷ trọng bộ mẫu bằng 100%');
  const sub = r.data.topics[0].children[0];
  assert.equal(sub.title, 'Chiến dịch 10.000 ha trong 60 giây');
  assert.ok(sub.hook && sub.cta && sub.facts && sub.prompt_ids && sub.ads, 'chủ đề con có hook, CTA, dữ kiện, prompt, ads');
  assert.ok(r.data.brief.includes('MỤC TIÊU'), 'hồ sơ Fanpage có quy tắc bắt buộc');
  // Bộ mẫu không có câu sai quy tắc nội dung
  const all = JSON.stringify(r.data.topics);
  assert.ok(!/DurianBase|8,2 tỷ|BVI cấp mã|FarmBase cấp mã/.test(all), 'bộ mẫu đúng quy tắc');
  r = await viewer.req('/api/topics', { method: 'POST', body: { page_id: '222', title: 'Chủ đề thử B' } });
  assert.equal(r.status, 201);
  const parentB = r.data.id;
  r = await viewer.req('/api/topics', { method: 'POST', body: { page_id: '222', parent_id: parentB, title: 'Con B', hook: 'Hook B', prompt_ids: 'ha-01, xx, cd-04', keywords: 'sầu riêng' } });
  assert.equal(r.status, 201);
  const subB = r.data.id;
  r = await viewer.req('/api/topics?page_id=222');
  assert.equal(r.data.topics[0].children[0].prompt_ids, 'ha-01,cd-04', 'chỉ giữ mã prompt hợp lệ');
  r = await viewer.req(`/api/topics/${subB}`, { method: 'PATCH', body: { cta: 'Nhắn tin Fanpage' } });
  assert.equal(r.status, 200);
  r = await viewer.req(`/api/topics/${subB}`, { method: 'DELETE' });
  assert.equal(r.status, 403, 'biên tập không xóa chủ đề');
  // Kho kiến thức: nạp tài liệu có tóm tắt, phân quyền
  r = await owner.req('/api/knowledge', { method: 'POST', body: { page_id: '111', title: 'Lịch tập huấn tháng 12', body: 'Ngày 05/12/2026 tập huấn tại xã Krông Pắc cho 20 bà con, nội dung hồ sơ mã số vùng trồng.' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.digest, 'Tóm tắt tài liệu thử');
  const kid = r.data.id;
  r = await owner.req(`/api/knowledge/${kid}`, { method: 'PATCH', body: { title: 'Lịch tập huấn tháng 12 (sửa)', body: 'Ngày 06/12/2026 tập huấn tại xã Krông Pắc, nội dung nhật ký vườn và truy xuất.', redigest: true } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.req(`/api/knowledge/${kid}`);
  assert.ok(r.data.item.body.includes('06/12') && r.data.item.title.endsWith('(sửa)'), 'sửa được nội dung tài liệu');
  r = await viewer.req(`/api/knowledge/${kid}`);
  assert.equal(r.status, 404, 'không xem tài liệu Trang không được giao');
  r = await viewer.req('/api/knowledge?page_id=222');
  assert.equal(r.data.items.length, 0, 'tài liệu riêng Trang A không hiện ở Trang B');
  // Trợ lý: chạy ngay → kế hoạch tuần, bài cho ngày mai ở trạng thái chờ duyệt, có lý do và kết quả tự kiểm tra
  r = await viewer.req('/api/assistant/run', { method: 'POST', body: { page_id: '222' } });
  assert.equal(r.status, 403, 'biên tập không chạy trợ lý');
  // Thiết lập AI chỉ Chủ hệ thống sửa; Quản lý vẫn xem và chạy được
  const mgr = new Client();
  r = await owner.req('/api/users', { method: 'POST', body: { email: 'quanly-ai@example.test', role: 'manager', page_ids: ['111'] } });
  const mgPw = r.data.temp_password;
  await mgr.req('/api/auth/login', { method: 'POST', body: { email: 'quanly-ai@example.test', password: mgPw } });
  await mgr.req('/api/auth/change-password', { method: 'POST', body: { current_password: mgPw, new_password: 'QuanLy-AI-2026' } });
  r = await mgr.req('/api/assistant/settings', { method: 'PUT', body: { page_id: '111', on: false } });
  assert.equal(r.status, 403, 'quản lý không sửa thiết lập AI');
  r = await mgr.req('/api/assistant/models', { method: 'PUT', body: { write: 'claude-sonnet-5-5', fast: 'claude-haiku-5-5' } });
  assert.equal(r.status, 403, 'quản lý không đổi model');
  r = await mgr.req('/api/assistant?page_id=111');
  assert.equal(r.status, 200);
  assert.equal(r.data.can_settings, false); assert.equal(r.data.can_run, true);
  // Giờ đăng gợi ý: thêm, bớt, sửa (1 đến 4 giờ, số bài mỗi ngày = số giờ)
  r = await owner.req('/api/assistant/settings', { method: 'PUT', body: { page_id: '111', on: true, times: [], website: true } });
  assert.equal(r.status, 400, 'cần ít nhất 1 giờ');
  r = await owner.req('/api/assistant/settings', { method: 'PUT', body: { page_id: '111', on: true, times: ['07:30', '11:30', '16:30', '19:30', '21:00'], website: true } });
  assert.equal(r.status, 400, 'tối đa 4 giờ');
  r = await owner.req('/api/assistant/settings', { method: 'PUT', body: { page_id: '111', on: true, times: ['19:30', '07:30', '19:30', '11:30'], website: true } });
  assert.equal(r.status, 200);
  r = await owner.req('/api/assistant?page_id=111');
  assert.deepEqual(r.data.cfg.times, ['07:30', '11:30', '19:30'], 'bỏ giờ trùng, sắp tăng dần'); assert.equal(r.data.cfg.per_day, 3);
  r = await owner.req('/api/assistant/settings', { method: 'PUT', body: { page_id: '111', on: true, per_day: 1, times: ['19:30'], website: true } });
  assert.equal(r.status, 200);
  // Tin báo trong kho kiến thức để trợ lý soạn bài chia sẻ
  sql(`INSERT INTO social_knowledge (page_id, kind, title, body, digest, url, created_at) VALUES (NULL, 'news', 'Yêu cầu truy xuất mới cho sầu riêng', 'Nội dung tin\nNguồn: Báo A', 'Tóm tắt tin', 'https://bao.vn/tin-1.html', ${nowS()})`);
  r = await owner.req('/api/assistant/run', { method: 'POST', body: { page_id: '111', steps: ['learn', 'plan', 'drafts'] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.log.some((l) => /soạn 2 bài \(1 chỗ đăng, mỗi chỗ 2 phương án\)/.test(l)), r.data.log.join(' | '));
  assert.ok(r.data.log.some((l) => /bài chia sẻ tin/.test(l)), r.data.log.join(' | '));
  r = await owner.req('/api/assistant?page_id=111');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.plans.length >= 1, true, 'có kế hoạch tuần');
  assert.equal(r.data.plans.at(-1).days.length, 7);
  const draft = r.data.drafts.find((x) => x.ai_meta.option === 'A');
  const draftB = r.data.drafts.find((x) => x.ai_meta.option === 'B');
  assert.ok(draft && draftB && draft.ai_meta.slot === draftB.ai_meta.slot, 'mỗi chỗ đăng có 2 phương án');
  assert.notEqual(draft.message, draftB.message);
  const shareD = r.data.drafts.find((x) => x.ai_meta.kind === 'share');
  assert.ok(shareD && shareD.ai_meta.share_url === 'https://bao.vn/tin-1.html', 'có bài chia sẻ tin báo');
  assert.ok(shareD.message.includes('Nguồn: Báo A - https://bao.vn/tin-1.html'), shareD.message);
  assert.ok(shareD.scheduled_at < draft.scheduled_at, 'bài chia sẻ đăng trước bài chính');
  assert.equal(draft.status, 'pending', 'bài trợ lý soạn luôn chờ duyệt');
  assert.ok(draft.ai_meta.reason && draft.ai_meta.check && draft.ai_meta.visual && draft.ai_meta.website?.title, JSON.stringify(draft.ai_meta));
  assert.ok(draft.message.startsWith('Bài viết thử của trợ lý AI'), draft.message);
  assert.ok(draft.ai_meta.media_prompt?.includes('4:5'), 'bài trợ lý có prompt sẵn để tạo hình');
  assert.ok(draft.scheduled_at > nowS() + 3600, 'hẹn giờ ngày mai');
  r = await owner.req('/api/assistant/run', { method: 'POST', body: { page_id: '111', steps: ['drafts'] } });
  assert.ok(r.data.log.some((l) => /đã có bài/.test(l)), 'không soạn trùng ngày');
  assert.equal((await owner.req('/api/assistant?page_id=111')).data.drafts.filter((x) => x.ai_meta.kind === 'share').length, 1, 'không chia sẻ trùng tin');
  // Góp ý để AI viết lại: lưu góp ý vào kho kiến thức
  r = await owner.req(`/api/assistant/revise/${draft.id}`, { method: 'POST', body: { feedback: 'Nhắc buổi tập huấn ngày 05/12' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.message.includes('Đã sửa theo góp ý'));
  assert.ok(r.data.ai_meta.topic_title && r.data.ai_meta.check, 'cập nhật thông tin bài sau khi sửa');
  assert.equal(r.data.message.split('Hotline A').length, 2, 'không lặp phần cuối bài');
  assert.equal(r.data.message.split('Nhắn tin cho Trang A').length, 2, 'không lặp lời kêu gọi');
  r = await owner.req('/api/knowledge?page_id=111&kind=feedback');
  assert.equal(r.data.items.length, 1);
  r = await owner.req('/api/assistant/plan-feedback', { method: 'POST', body: { page_id: '111', feedback: 'Thêm bài thư mời' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // Đề xuất cập nhật chủ đề, chấp nhận thì thêm chủ đề con
  r = await owner.req('/api/assistant/run', { method: 'POST', body: { page_id: '111', steps: ['suggest'] } });
  assert.equal(r.status, 200);
  r = await owner.req('/api/topics/suggestions?page_id=111');
  assert.equal(r.data.items.length, 1, JSON.stringify(r.data));
  r = await owner.req(`/api/topics/suggestions/${r.data.items[0].id}/accept`, { method: 'POST' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.req('/api/topics?page_id=111');
  assert.ok(r.data.topics.some((t) => t.children.some((c) => c.title === 'Chủ đề con đề xuất thử')));
  // Lịch đăng thấy bài trợ lý kèm lý do
  r = await owner.req('/api/content?page_id=111&status=pending');
  assert.ok(r.data.items.some((i) => i.ai?.reason), 'lịch đăng có ghi chú trợ lý');
  // Duyệt phương án A thì phương án B tự chuyển sang từ chối
  r = await owner.req(`/api/content/${draft.id}/approve`, { method: 'POST' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.req('/api/assistant?page_id=111');
  assert.ok(!r.data.drafts.some((x) => [draft.id, draftB.id].includes(x.id)), 'trang Trợ lý AI chỉ hiện bài chưa duyệt');
  // Chi phí AI theo ngày và tác vụ: mỗi lần gọi AI được ghi theo nhãn tác vụ
  assert.ok(r.data.drafts.every((x) => Array.isArray(x.media) && 'link' in x), 'bài trợ lý kèm ảnh, video và liên kết để sửa trực tiếp');
  const uDay = r.data.usage.days?.[0];
  assert.ok(uDay && uDay.calls > 0 && uDay.tasks.plan && uDay.tasks.draft, JSON.stringify(r.data.usage.days?.[0]));
  assert.equal(uDay.usd, 0, 'chạy thử không tốn phí');
  r = await owner.req('/api/assistant/history?page_id=111');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const bNow = r.data.items.find((x) => x.id === draftB.id);
  assert.equal(bNow.status, 'rejected', JSON.stringify(bNow));
  assert.equal(bNow.reject_reason, 'Đã chọn phương án khác');
  assert.ok(r.data.items.some((x) => x.id === draft.id && x.option === 'A'), 'bài đã duyệt nằm trong danh sách bài AI');
  assert.equal(draft.ai_meta.media_kind, 'image', 'bài ảnh ghi loại hình');
  r = await viewer.req('/api/assistant/history?page_id=111');
  assert.equal(r.status, 404, 'không xem danh sách bài AI của Trang không được giao');
  step('chủ đề nội dung, bộ mẫu, kho kiến thức, trợ lý AI lập kế hoạch tuần, soạn bài chờ duyệt, tự kiểm tra, góp ý, đề xuất cập nhật, đúng quyền');
}

// 10f2. Cowork thiết kế hình: bật theo Trang, mã kết nối, nhận việc, tải hình, giao, nhân sự chọn hình, yêu cầu thêm phương án
{
  const mgr = new Client();
  await mgr.req('/api/auth/login', { method: 'POST', body: { email: 'quanly-ai@example.test', password: 'QuanLy-AI-2026' } });
  const cw = (key, path, opts = {}) => fetch(`${BASE}${path}`, { method: opts.method || 'GET', headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(opts.type ? { 'content-type': opts.type } : opts.body ? { 'content-type': 'application/json' } : {}) }, body: opts.raw || (opts.body ? JSON.stringify(opts.body) : undefined) }).then(async (x) => ({ status: x.status, data: await x.json() }));
  r = await owner.req('/api/assistant?page_id=111');
  assert.equal(r.data.cfg.design, false, 'Cowork mặc định tắt');
  r = await owner.req('/api/assistant?page_id=222');
  assert.equal(r.data.cfg.on, false, 'Trang chưa thiết lập thì trợ lý AI mặc định tắt');
  // Bài soạn trước ngày bật Cowork không bị đưa vào thiết kế
  const meta = (o) => JSON.stringify({ date: '2026-12-01', by: 'assistant', option: o, slot: '2026-12-01#1', media_kind: 'image', visual: 'Ảnh vườn', media_prompt: '1. Ảnh đơn 4:5, 1080 px. 2. Vườn sầu riêng buổi sáng, ảnh thật.', topic_title: 'Chủ đề thử' }).replace(/"/g, '\\"');
  sql(`INSERT INTO social_content (page_id, message, status, ai_meta, scheduled_at, created_at, updated_at) VALUES ('111', 'Bài cũ trước ngày bật Cowork', 'pending', '${meta('A')}', ${nowS() + 86400 * 2}, ${nowS() - 86400 * 3}, ${nowS()})`);
  r = await mgr.req('/api/assistant/settings', { method: 'PUT', body: { page_id: '111', on: true, design: true } });
  assert.equal(r.status, 403, 'quản lý không bật Cowork');
  r = await owner.req('/api/assistant/settings', { method: 'PUT', body: { page_id: '111', on: true, per_day: 1, times: ['19:30'], website: true, design: true } });
  assert.equal(r.status, 200);
  r = await owner.req('/api/assistant?page_id=111');
  assert.ok(r.data.cfg.design && r.data.cfg.design_since > nowS() - 86400 && r.data.cfg.design_since <= nowS(), JSON.stringify(r.data.cfg));
  sql(`INSERT INTO social_content (page_id, message, status, ai_meta, scheduled_at, created_at, updated_at) VALUES ('111', 'Bài trợ lý hôm nay cần hình', 'pending', '${meta('A')}', ${nowS() + 86400}, ${nowS()}, ${nowS()})`);
  // Mã kết nối: chỉ Chủ hệ thống tạo; không có mã, mã sai, cookie đều không vào được API Cowork
  r = await mgr.req('/api/cowork-keys', { method: 'POST', body: { name: 'Mac quản lý' } });
  assert.equal(r.status, 403);
  r = await owner.req('/api/cowork-keys', { method: 'POST', body: { name: 'Mac văn phòng' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const key = r.data.key;
  assert.match(key, /^fbc_/);
  r = await owner.req('/api/cowork-keys');
  assert.ok(r.data.items[0].prefix && !JSON.stringify(r.data).includes(key), 'không trả lại mã gốc');
  assert.equal((await cw(null, '/api/cowork/jobs')).status, 401);
  assert.equal((await cw('fbc_sai-ma-ket-noi-123456789012', '/api/cowork/jobs')).status, 401);
  assert.equal((await owner.req('/api/cowork/jobs')).status, 401, 'cookie không dùng cho API Cowork');
  assert.equal((await cw(key, '/api/assistant?page_id=111')).status, 401, 'mã kết nối không mở API khác');
  r = await cw(key, '/api/cowork/jobs');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.items.length, 1, 'chỉ bài soạn từ ngày bật Cowork: ' + JSON.stringify(r.data.items.map((x) => x.excerpt)));
  const job = r.data.items[0];
  assert.ok(job.excerpt.includes('hôm nay cần hình') && job.kind === 'image' && job.status === 'moi', JSON.stringify(job));
  r = await cw(key, `/api/cowork/jobs/${job.id}`);
  assert.ok(r.data.post.media_prompt && Array.isArray(r.data.library_photos) && r.data.brand.colors.primary === '#084C46' && r.data.sizes[0].startsWith('1080x1350'), JSON.stringify(r.data).slice(0, 300));
  assert.equal((await cw(key, `/api/cowork/jobs/${job.id}/files?label=A`, { method: 'POST', raw: png, type: 'image/png' })).status, 409, 'phải nhận việc trước khi tải file');
  assert.equal((await cw(key, `/api/cowork/jobs/${job.id}/claim`, { method: 'POST' })).status, 200);
  r = await owner.req('/api/cowork-keys', { method: 'POST', body: { name: 'Mac thứ hai' } });
  const key2 = r.data.key;
  assert.equal((await cw(key2, `/api/cowork/jobs/${job.id}/claim`, { method: 'POST' })).status, 409, 'việc đã có người nhận');
  assert.equal((await cw(key, `/api/cowork/jobs/${job.id}/submit`, { method: 'POST', body: { note: 'x' } })).status, 400, 'chưa có file thì chưa giao');
  assert.equal((await cw(key, `/api/cowork/jobs/${job.id}/files`, { method: 'POST', raw: Buffer.from('abc'), type: 'text/plain' })).status, 400);
  r = await cw(key, `/api/cowork/jobs/${job.id}/files?label=A&note=${encodeURIComponent('Ảnh Kho #1')}`, { method: 'POST', raw: png, type: 'image/png' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.media.source, 'ai');
  r = await cw(key, `/api/cowork/jobs/${job.id}/submit`, { method: 'POST', body: { note: 'Ảnh thật vườn sầu riêng, chữ theo hook' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // Nhân sự thấy hình trong thẻ bài trợ lý, gắn vào bài, yêu cầu thêm phương án
  r = await owner.req('/api/assistant?page_id=111');
  const dd = r.data.drafts.find((x) => x.message.includes('hôm nay cần hình'));
  assert.ok(dd.design && dd.design.status === 'da_giao' && dd.design.files.length === 1 && dd.design.worker_note.includes('Ảnh thật'), JSON.stringify(dd.design));
  r = await viewer.req(`/api/design/${job.id}/use`, { method: 'POST', body: { file_ids: [dd.design.files[0].id] } });
  assert.equal(r.status, 404, 'biên tập không chạm việc của Trang không được giao');
  r = await owner.req(`/api/design/${job.id}/use`, { method: 'POST', body: { file_ids: [dd.design.files[0].id] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.req(`/api/content?page_id=111&status=pending`);
  assert.equal(r.data.items.find((x) => x.id === dd.id).media.length, 1, 'bài đã gắn hình');
  r = await owner.req(`/api/design/${job.id}/feedback`, { method: 'POST', body: { type: 'revise', note: '' } });
  assert.equal(r.status, 400, 'yêu cầu sửa phải ghi góp ý');
  r = await owner.req(`/api/design/${job.id}/feedback`, { method: 'POST', body: { type: 'more', note: 'Thêm ảnh cà phê', want: 2 } });
  assert.equal(r.status, 200);
  r = await cw(key, '/api/cowork/jobs');
  const again = r.data.items.find((x) => x.id === job.id);
  assert.ok(again && again.round === 2 && again.request_type === 'more' && again.want === 2 && again.request_note === 'Thêm ảnh cà phê', JSON.stringify(again));
  // Connector MCP (stdio) cho Claude Desktop: liệt kê công cụ và việc qua JSON-RPC
  {
    const { spawn } = await import('node:child_process');
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const folder = mkdtempSync(`${tmpdir()}/media-AI-`);
    writeFileSync(`${folder}/B.png`, png);
    const child = spawn('node', ['cowork/farmbase-thiet-ke/server/index.js'], { env: { ...process.env, FARMBASE_URL: BASE, FARMBASE_KEY: key, FARMBASE_FOLDER: folder } });
    let out = '';
    const waiters = [];
    child.stdout.on('data', (c) => { out += c; let i; while ((i = out.indexOf('\n')) >= 0) { const m = JSON.parse(out.slice(0, i)); out = out.slice(i + 1); waiters.shift()?.(m); } });
    child.stderr.on('data', (c) => process.stderr.write(c));
    child.on('exit', () => { while (waiters.length) waiters.shift()({ error: 'connector dừng' }); });
    const rpc = (id, method, params) => new Promise((res) => { waiters.push(res); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
    let m = await rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'thu', version: '1' } });
    assert.equal(m.result.serverInfo.name, 'farmbase-thiet-ke');
    m = await rpc(2, 'tools/list', {});
    assert.equal(m.result.tools.length, 26);
    const mf = JSON.parse((await import('node:fs')).readFileSync('cowork/farmbase-thiet-ke/manifest.json', 'utf8'));
    assert.deepEqual(mf.tools.map((t) => t.name).sort(), m.result.tools.map((t) => t.name).sort(), 'manifest liệt kê đủ công cụ');
    assert.ok(['list_design_requests', 'get_design_request', 'claim_design_request', 'upload_request_file', 'submit_design_request', 'release_design_request', 'download_request_image'].every((n) => m.result.tools.some((t) => t.name === n)), 'công cụ yêu cầu thiết kế');
    m = await rpc(3, 'tools/call', { name: 'list_design_jobs', arguments: {} });
    assert.ok(JSON.parse(m.result.content[0].text).items.some((x) => x.id === job.id), m.result.content[0].text);
    m = await rpc(4, 'tools/call', { name: 'get_design_job', arguments: { job_id: job.id } });
    const det = JSON.parse(m.result.content[0].text);
    assert.equal(det.previous_files_downloaded.length, 1, 'tải hình vòng trước về máy');
    m = await rpc(5, 'tools/call', { name: 'claim_design_job', arguments: { job_id: job.id } });
    assert.ok(!m.result.isError, m.result.content[0].text);
    m = await rpc(51, 'tools/call', { name: 'fb_list_pages', arguments: {} });
    assert.ok(m.result.isError && /Mã API đăng bài/.test(m.result.content[0].text), 'chưa nhập mã API đăng bài thì báo rõ');
    m = await rpc(6, 'tools/call', { name: 'upload_design_file', arguments: { job_id: job.id, path: '/etc/passwd', label: 'X' } });
    assert.ok(m.result.isError, 'không tải file ngoài thư mục làm việc');
    m = await rpc(7, 'tools/call', { name: 'upload_design_file', arguments: { job_id: job.id, path: `/sessions/abc/mnt/${folder.split('/').pop()}/B.png`, label: 'B', note: 'Ảnh cà phê Pexels' } });
    assert.ok(!m.result.isError, m.result.content[0].text);
    m = await rpc(8, 'tools/call', { name: 'submit_design_job', arguments: { job_id: job.id, note: 'Thêm phương án B' } });
    assert.ok(!m.result.isError, m.result.content[0].text);
    child.kill();
  }
  r = await owner.req('/api/assistant?page_id=111');
  assert.equal(r.data.drafts.find((x) => x.id === dd.id).design.files.length, 2, 'vòng 2 có thêm phương án');
  // Bài không còn chờ duyệt thì việc mới bị hủy; thu hồi mã thì không vào được nữa
  r = await owner.req(`/api/design/${job.id}/feedback`, { method: 'POST', body: { type: 'revise', note: 'Chữ to hơn' } });
  sql(`UPDATE social_content SET status = 'rejected' WHERE id = ${dd.id}`);
  r = await cw(key, '/api/cowork/jobs');
  assert.ok(!r.data.items.some((x) => x.id === job.id), 'bài đã từ chối thì không thiết kế nữa');
  const kid = (await owner.req('/api/cowork-keys')).data.items.find((x) => x.name === 'Mac văn phòng').id;
  assert.equal((await owner.req(`/api/cowork-keys/${kid}/revoke`, { method: 'POST' })).status, 200);
  assert.equal((await cw(key, '/api/cowork/jobs')).status, 401, 'mã đã thu hồi');
  r = await owner.req('/api/audit?action=cowork_delivered');
  assert.equal(r.status, 200);
  step('Cowork thiết kế hình: bật theo Trang, mã kết nối, nhận việc, tải hình, giao, gắn vào bài, thêm phương án, connector MCP, đúng quyền');
}

// 10f3. API mở và MCP: mã API chỉ đọc / ghi, giới hạn Fanpage, bài tạo qua API luôn chờ duyệt, thu hồi mã
{
  const mgr = new Client();
  await mgr.req('/api/auth/login', { method: 'POST', body: { email: 'quanly-ai@example.test', password: 'QuanLy-AI-2026' } });
  const ax = (key, path, body, method) => fetch(`${BASE}${path}`, { method: method || (body ? 'POST' : 'GET'), headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(async (x) => ({ status: x.status, data: x.status === 202 ? null : await x.json() }));
  assert.equal((await mgr.req('/api/api-keys', { method: 'POST', body: { name: 'x' } })).status, 403, 'chỉ Chủ hệ thống tạo mã API');
  assert.equal((await owner.req('/api/api-keys', { method: 'POST', body: { name: '' } })).status, 400, 'cần tên mã');
  r = await owner.req('/api/api-keys', { method: 'POST', body: { name: 'Đối tác đọc', scope: 'api_read', page_ids: ['111'] } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const rk = r.data.key;
  assert.match(rk, /^fbk_/);
  r = await owner.req('/api/api-keys', { method: 'POST', body: { name: 'n8n ghi', scope: 'api_write' } });
  const wk = r.data.key, wid = r.data.id;
  r = await owner.req('/api/api-keys');
  assert.equal(r.data.items.length, 2);
  assert.deepEqual(r.data.items.find((k) => k.name === 'Đối tác đọc').page_ids, ['111']);
  assert.ok(!(await owner.req('/api/cowork-keys')).data.items.some((k) => k.name === 'n8n ghi'), 'mã API không lẫn vào mã Cowork');

  assert.equal((await ax(null, '/api/v1/pages')).status, 401, 'thiếu mã');
  assert.equal((await ax('fbk_saisaisaisaisaisaisaisaisai', '/api/v1/pages')).status, 401, 'mã sai');
  assert.equal((await ax(rk, '/api/assistant?page_id=111')).status, 401, 'mã API không mở API khác');
  assert.equal((await owner.req('/api/v1/pages')).status, 401, 'cookie không mở API mở');
  r = await ax(rk, '/api/v1/pages');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.pages.map((p) => p.id), ['111'], 'mã giới hạn Fanpage');
  assert.equal((await ax(rk, '/api/v1/posts?page_id=222')).status, 404, 'không xem Trang ngoài phạm vi mã');
  r = await ax(rk, '/api/v1/posts?page_id=111&limit=5');
  assert.equal(r.status, 200);
  assert.ok(r.data.posts.length <= 5 && r.data.posts.every((p) => p.page_id === '111'));
  assert.equal((await ax(rk, '/api/v1/topics?page_id=111')).status, 200);
  assert.equal((await ax(rk, '/api/v1/knowledge?page_id=111')).status, 200);
  assert.equal((await ax(rk, '/api/v1/posts', { page_id: '111', message: 'Bài thử từ API chỉ đọc' })).status, 403, 'mã chỉ đọc không tạo bài');

  r = await ax(wk, '/api/v1/posts', { page_id: '222', message: 'Bài thử tạo qua API mở cho Fanpage B', action: 'publish' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.posts[0].status, 'pending', 'bài qua API luôn chờ duyệt, không đăng ngay');
  const apid = r.data.posts[0].id;
  r = await ax(wk, `/api/v1/posts/${apid}`);
  assert.equal(r.data.post.message, 'Bài thử tạo qua API mở cho Fanpage B');
  assert.equal((await ax(rk, `/api/v1/posts/${apid}`)).status, 404, 'mã đọc Trang A không xem bài Trang B');
  r = await ax(wk, '/api/v1/knowledge', { page_id: '222', title: 'Tài liệu từ API', body: 'Nội dung tài liệu thử gửi qua API mở, đủ dài để lưu.' });
  assert.equal(r.status, 201, JSON.stringify(r.data));

  // MCP (Streamable HTTP, JSON-RPC)
  r = await ax(rk, '/api/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'thu', version: '1' } } });
  assert.equal(r.status, 200);
  assert.equal(r.data.result.protocolVersion, '2025-06-18');
  assert.equal((await ax(rk, '/api/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  r = await ax(rk, '/api/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.ok(r.data.result.tools.some((t) => t.name === 'list_posts') && !r.data.result.tools.some((t) => t.name === 'create_post'), 'mã chỉ đọc không thấy công cụ ghi');
  r = await ax(rk, '/api/mcp', { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'create_post', arguments: { page_id: '111', message: 'Thử ghi bằng mã đọc' } } });
  assert.equal(r.data.result.isError, true);
  r = await ax(wk, '/api/mcp', { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'create_post', arguments: { page_id: '111', message: 'Bài thử tạo qua MCP cho Fanpage A' } } });
  assert.equal(JSON.parse(r.data.result.content[0].text).posts[0].status, 'pending', JSON.stringify(r.data));
  assert.ok(!r.data.result.content[0].text.includes('\n') && !r.data.result.content[0].text.includes(':null'), 'MCP trả JSON gọn, bỏ trường null');
  r = await ax(wk, '/api/mcp', { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'list_pages', arguments: {} } });
  assert.ok(['111', '222'].every((id) => JSON.parse(r.data.result.content[0].text).pages.some((p) => p.id === id)), 'mã không giới hạn thấy mọi Fanpage');
  assert.equal((await ax(wk, '/api/mcp', { jsonrpc: '2.0', id: 6, method: 'khong/co' })).data.error.code, -32601);
  assert.equal((await fetch(`${BASE}/api/mcp`)).status, 405);
  assert.equal((await fetch(`${BASE}/api/mcp`, { method: 'DELETE' })).status, 405, 'không giữ phiên: DELETE trả 405');
  // Bản cũ vẫn chạy: 2025-11-25 nhận đúng, bản lạ trả bản mới nhất của thế hệ cũ, gói nhiều yêu cầu trong mảng vẫn được
  r = await ax(rk, '/api/mcp', { jsonrpc: '2.0', id: 11, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'thu', version: '1' } } });
  assert.equal(r.data.result.protocolVersion, '2025-11-25');
  r = await ax(rk, '/api/mcp', { jsonrpc: '2.0', id: 12, method: 'initialize', params: { protocolVersion: '2030-01-01', capabilities: {} } });
  assert.equal(r.data.result.protocolVersion, '2025-11-25');
  r = await ax(rk, '/api/mcp', [{ jsonrpc: '2.0', id: 13, method: 'ping' }, { jsonrpc: '2.0', id: 14, method: 'tools/list' }]);
  assert.equal(r.data.length, 2); assert.ok(r.data[1].result.tools.length);
  // Thế hệ mới (MCP 2026-07-28): không bắt tay, _meta mỗi yêu cầu, tiêu đề phải khớp thân
  const V = '2026-07-28';
  const mm = (key, method, params = {}, { version = V, headers = {}, meta } = {}) => fetch(`${BASE}/api/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': version, 'mcp-method': method, ...(params.name ? { 'mcp-name': params.name } : {}), ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 'm1', method, params: { ...params, _meta: meta || { 'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientInfo': { name: 'thu-moi', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} } } }),
  }).then(async (x) => ({ status: x.status, data: await x.json() }));
  r = await mm(rk, 'server/discover');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.result.resultType, 'complete');
  assert.deepEqual(r.data.result.supportedVersions.slice(0, 2), [V, '2025-11-25']);
  assert.ok(r.data.result.capabilities.tools && r.data.result.instructions.includes('list_pages') && r.data.result.ttlMs >= 0 && r.data.result.cacheScope === 'private');
  assert.equal(r.data.result._meta['io.modelcontextprotocol/serverInfo'].name, 'farmbase-social');
  r = await mm(rk, 'tools/list');
  assert.equal(r.data.result.resultType, 'complete'); assert.equal(r.data.result.cacheScope, 'private');
  assert.ok(r.data.result.tools.some((t) => t.name === 'list_posts') && !r.data.result.tools.some((t) => t.name === 'create_post'), 'thế hệ mới vẫn lọc công cụ theo quyền mã');
  r = await mm(wk, 'tools/call', { name: 'list_pages', arguments: {} });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.result.resultType, 'complete');
  assert.ok(JSON.parse(r.data.result.content[0].text).pages.length >= 2);
  r = await mm(rk, 'tools/call', { name: 'create_post', arguments: { page_id: '111', message: 'Thử ghi bằng mã đọc, thế hệ mới' } });
  assert.equal(r.data.result.isError, true, 'mã đọc vẫn không ghi được');
  r = await mm(rk, 'tools/list', {}, { version: '2099-01-01' });
  assert.equal(r.status, 400); assert.equal(r.data.error.code, -32022); assert.ok(r.data.error.data.supported.includes(V)); assert.equal(r.data.error.data.requested, '2099-01-01');
  r = await mm(rk, 'tools/list', {}, { headers: { 'mcp-protocol-version': '2025-06-18' } });
  assert.equal(r.status, 400); assert.equal(r.data.error.code, -32020, 'tiêu đề phiên bản không khớp _meta');
  r = await mm(rk, 'tools/list', {}, { headers: { 'mcp-method': 'tools/call' } });
  assert.equal(r.data.error.code, -32020, 'Mcp-Method không khớp');
  r = await mm(rk, 'tools/call', { name: 'list_pages', arguments: {} }, { headers: { 'mcp-name': 'list_posts' } });
  assert.equal(r.data.error.code, -32020, 'Mcp-Name không khớp');
  r = await mm(rk, 'tools/call', { name: 'list_pages', arguments: {} }, { headers: { 'mcp-name': `=?base64?${Buffer.from('list_pages').toString('base64')}?=` } });
  assert.equal(r.status, 200, 'Mcp-Name mã hóa base64 vẫn khớp');
  r = await mm(rk, 'tools/list', {}, { meta: { 'io.modelcontextprotocol/protocolVersion': V } });
  assert.equal(r.status, 400); assert.equal(r.data.error.code, -32602, 'thiếu clientCapabilities');
  r = await mm(rk, 'tools/list', {}, { meta: {} });
  assert.equal(r.status, 400); assert.equal(r.data.error.code, -32602, 'có tiêu đề bản mới nhưng thiếu _meta');
  r = await mm(rk, 'ping');
  assert.equal(r.status, 404); assert.equal(r.data.error.code, -32601, 'bản mới bỏ ping');
  r = await mm(rk, 'initialize');
  assert.equal(r.status, 404);

  // Đăng clip qua API: tải clip vào Kho, tạo bài Reels chờ duyệt có giờ hẹn, sửa, nháp rồi gửi duyệt, tạo nhiều bài
  const up = (key, q, buf, type) => fetch(`${BASE}/api/v1/media?${q}`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': type }, body: buf }).then(async (x) => ({ status: x.status, data: await x.json() }));
  assert.equal((await up(rk, 'page_id=111&name=a.mp4', Buffer.alloc(4096, 2), 'video/mp4')).status, 403, 'mã chỉ đọc không tải file');
  assert.equal((await up(wk, 'name=a.mp4', Buffer.alloc(4096, 2), 'video/mp4')).status, 404, 'tải file phải chọn Fanpage');
  assert.equal((await up(wk, 'page_id=111&name=a.txt', Buffer.from('xin chao'), 'text/plain')).status, 400, 'chỉ nhận ảnh, video');
  r = await up(wk, 'page_id=111&name=reel-1.mp4&note=Clip%20thu', Buffer.alloc(4096, 2), 'video/mp4');
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const clip = r.data.media;
  assert.equal(clip.kind, 'video'); assert.equal(clip.page_id, '111'); assert.match(clip.url, /^https?:\/\/.+\/api\/media\/file\//);
  const clipB = (await up(wk, 'page_id=222&name=reel-b.mp4', Buffer.alloc(4096, 3), 'video/mp4')).data.media;
  r = await ax(wk, '/api/v1/media?page_id=111&kind=video');
  assert.ok(r.data.media.some((m) => m.id === clip.id));
  r = await ax(wk, '/api/v1/slots?page_id=111&days=5&n=3');
  assert.equal(r.status, 200); assert.ok(r.data.slots.length >= 1 && r.data.slots[0].vn && r.data.slots[0].iso, JSON.stringify(r.data));
  const when = r.data.slots[0].iso;
  assert.equal((await ax(wk, '/api/v1/posts', { page_id: '111', message: 'Reels thử gắn clip của Trang khác', media_ids: [clipB.id], as_reel: true })).status, 400, 'không gắn clip của Fanpage khác');
  assert.equal((await ax(wk, '/api/v1/posts', { page_id: '111', message: 'Reels thử không có clip đi kèm', as_reel: true })).status, 400, 'Reels cần một video');
  assert.equal((await ax(wk, '/api/v1/posts', { page_id: '111', message: 'Bài thử giờ hẹn đã qua', scheduled_at: '2020-01-01T08:00' })).status, 400, 'giờ hẹn phải ở tương lai');
  r = await ax(wk, '/api/v1/posts', { page_id: '111', message: 'Reels thử tạo qua API kèm clip và giờ hẹn', media_ids: [clip.id], as_reel: true, scheduled_at: when });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const rp = r.data.posts[0];
  assert.equal(rp.status, 'pending'); assert.equal(rp.as_reel, true); assert.equal(rp.media[0].id, clip.id); assert.equal(rp.scheduled_at, r.data.posts[0].scheduled_at);
  assert.ok(Math.abs(rp.scheduled_at - Date.parse(when) / 1000) < 2, 'giờ ISO giờ Việt Nam');
  r = await ax(wk, `/api/v1/posts/${rp.id}`, { message: 'Reels thử đã sửa chú thích qua API' }, 'PATCH');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.post.status, 'pending', 'sửa bài chờ duyệt vẫn chờ duyệt');
  assert.equal(r.data.post.media[0].id, clip.id, 'sửa nội dung giữ nguyên clip');
  assert.equal(r.data.post.scheduled_at, rp.scheduled_at, 'sửa nội dung giữ nguyên giờ hẹn');
  r = await ax(wk, '/api/v1/posts', { page_id: '111', message: 'Bài nháp thử tạo qua API', action: 'draft' });
  const dp = r.data.posts[0];
  assert.equal(dp.status, 'draft');
  r = await ax(wk, `/api/v1/posts/${dp.id}/submit`, {});
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.post.status, 'pending');
  r = await ax(wk, '/api/v1/posts/batch', { posts: [{ page_id: '111', message: 'Bài thử tạo hàng loạt số một' }, { page_id: '111', message: 'ngắn' }, { page_id: '222', message: 'Reels hàng loạt Trang B kèm clip', media_ids: [clipB.id], as_reel: true }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.created, 2); assert.equal(r.data.failed, 1); assert.equal(r.data.results[1].ok, false);
  // Bài do người khác tạo: mã không sửa được
  r = await owner.req('/api/content', { method: 'POST', body: { page_ids: ['111'], message: 'Bài nháp của Chủ hệ thống, mã API không sửa', action: 'draft' } });
  assert.equal((await ax(wk, `/api/v1/posts/${r.data.items[0].id}`, { message: 'Sửa trái phép bài người khác' }, 'PATCH')).status, 403);
  // MCP: công cụ đăng clip
  r = await ax(wk, '/api/mcp', { jsonrpc: '2.0', id: 7, method: 'tools/list' });
  assert.ok(['import_media', 'create_posts', 'update_post', 'submit_post', 'suggest_times', 'list_media'].every((n) => r.data.result.tools.some((t) => t.name === n)));
  r = await ax(wk, '/api/mcp', { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'create_post', arguments: { page_id: '111', message: 'Reels thử tạo qua MCP kèm clip', media_ids: [clip.id], as_reel: true, scheduled_at: when, action: 'draft' } } });
  assert.equal(JSON.parse(r.data.result.content[0].text).posts[0].status, 'draft', JSON.stringify(r.data));
  r = await ax(wk, '/api/mcp', { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'import_media', arguments: { page_id: '111', url: 'http://example.com/a.mp4' } } });
  assert.equal(r.data.result.isError, true, 'chỉ nhập từ https');
  r = await ax(rk, '/api/mcp', { jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'import_media', arguments: { page_id: '111', url: 'https://example.com/a.mp4' } } });
  assert.equal(r.data.result.isError, true, 'mã chỉ đọc không nhập file');
  // Tiện ích Cowork: công cụ fb_* tải clip từ thư mục làm việc và tạo bài Reels chờ duyệt bằng mã API
  {
    const { spawn } = await import('node:child_process');
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const folder = mkdtempSync(`${tmpdir()}/media-AI-`);
    writeFileSync(`${folder}/reel-2.mp4`, Buffer.alloc(8192, 5));
    const child = spawn('node', ['cowork/farmbase-thiet-ke/server/index.js'], { env: { ...process.env, FARMBASE_URL: BASE, FARMBASE_KEY: '', FARMBASE_POST_KEY: wk, FARMBASE_FOLDER: folder } });
    let out = '';
    const waiters = [];
    child.stdout.on('data', (c) => { out += c; let i; while ((i = out.indexOf('\n')) >= 0) { const m = JSON.parse(out.slice(0, i)); out = out.slice(i + 1); waiters.shift()?.(m); } });
    const rpc = (id, method, params) => new Promise((res) => { waiters.push(res); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
    const call = async (name, args) => { const m = await rpc(Math.random(), 'tools/call', { name, arguments: args }); assert.ok(!m.result.isError, `${name}: ${m.result.content[0].text}`); return JSON.parse(m.result.content[0].text); };
    assert.ok((await call('fb_list_pages', {})).pages.some((p) => p.id === '111'));
    const f = await call('fb_upload_file', { page_id: '111', path: 'reel-2.mp4', note: 'Clip từ Cowork' });
    assert.equal(f.media.kind, 'video');
    const c = await call('fb_create_post', { page_id: '111', message: 'Reels thử tạo từ tiện ích Cowork', media_ids: [f.media.id], as_reel: true, scheduled_at: when });
    assert.equal(c.posts[0].status, 'pending'); assert.equal(c.posts[0].as_reel, true);
    const g = await call('fb_get_post', { id: c.posts[0].id });
    assert.equal(g.post.media[0].id, f.media.id);
    const bad = await rpc(99, 'tools/call', { name: 'fb_upload_file', arguments: { page_id: '111', path: '/etc/hosts' } });
    assert.ok(bad.result.isError, 'không tải file ngoài thư mục làm việc');
    child.kill();
  }
  r = await owner.req('/api/audit?summary=0');
  assert.ok(r.data.entries.filter((e) => e.action === 'api_media_uploaded').length >= 2, 'nhật ký tải file qua API');

  r = await owner.req('/api/audit?action=api_post_created');
  assert.equal(r.status, 200);
  // Dọn bài thử của phần đăng clip để không chen vào các kiểm thử Lịch đăng phía sau
  sql("DELETE FROM social_content WHERE api_key_id IS NOT NULL AND message NOT LIKE 'Bài thử tạo qua%'");
  assert.equal((await owner.req(`/api/api-keys/${wid}/revoke`, { method: 'POST' })).status, 200);
  assert.equal((await ax(wk, '/api/v1/pages')).status, 401, 'mã đã thu hồi');
  step('API mở và MCP: mã chỉ đọc, mã ghi, giới hạn Fanpage, bài qua API chờ duyệt, tải clip, Reels hẹn giờ, sửa, gửi duyệt, tạo hàng loạt, MCP, thu hồi mã, đúng quyền');
}


// 10f3a. Kết nối Claude qua OAuth 2.1: Chủ hệ thống bật, tắt; đăng ký ứng dụng, PKCE, cấp quyền có mật khẩu, mã truy cập, làm mới, thu hồi
{
  const { createHash, randomBytes } = await import('node:crypto');
  const b64u = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const pkce = () => { const verifier = b64u(randomBytes(32)); return { verifier, challenge: b64u(createHash('sha256').update(verifier).digest()) }; };
  const CB = 'https://claude.ai/api/mcp/auth_callback';
  const MCP = `${BASE}/api/mcp`;
  const raw = (path, init = {}) => fetch(`${BASE}${path}`, { redirect: 'manual', ...init });
  const jpost = (path, body) => raw(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (x) => ({ status: x.status, data: await x.json().catch(() => null), headers: x.headers }));
  const form = (body) => raw('/api/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() }).then(async (x) => ({ status: x.status, data: await x.json(), headers: x.headers }));
  const mcp = (tok, method, params = {}) => raw('/api/mcp', { method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }).then(async (x) => ({ status: x.status, data: await x.json(), headers: x.headers }));
  const mgr = new Client();
  await mgr.req('/api/auth/login', { method: 'POST', body: { email: 'quanly-ai@example.test', password: 'QuanLy-AI-2026' } });

  // Mặc định tắt: không lộ trang khám phá, không đăng ký, MCP không mời đăng nhập
  assert.equal((await raw('/.well-known/oauth-authorization-server')).status, 404, 'mặc định tắt');
  assert.equal((await raw('/.well-known/oauth-protected-resource/api/mcp')).status, 404);
  assert.equal((await jpost('/api/oauth/register', { redirect_uris: [CB] })).status, 403, 'tắt thì không đăng ký ứng dụng');
  let x = await raw('/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(x.status, 401); assert.equal(x.headers.get('www-authenticate'), null);
  assert.equal((await form({ grant_type: 'refresh_token', refresh_token: 'fbr_x' })).status, 503);
  assert.equal((await mgr.req('/api/claude-oauth')).status, 403, 'chỉ Chủ hệ thống xem');
  assert.equal((await mgr.req('/api/claude-oauth', { method: 'PUT', body: { enabled: true } })).status, 403, 'chỉ Chủ hệ thống bật');
  assert.equal((await owner.req('/api/claude-oauth', { method: 'PUT', body: { enabled: true }, origin: false })).status, 403, 'bật phải từ chính trang (CSRF)');
  r = await owner.req('/api/claude-oauth');
  assert.equal(r.data.enabled, false); assert.equal(r.data.mcp_url, MCP);

  // Bật: trang khám phá đúng chuẩn (RFC 9728, RFC 8414), 401 có resource_metadata
  r = await owner.req('/api/claude-oauth', { method: 'PUT', body: { enabled: true } });
  assert.deepEqual(r.data, { enabled: true, loopback: false });
  let meta = await (await raw('/.well-known/oauth-protected-resource/api/mcp')).json();
  assert.equal(meta.resource, MCP); assert.deepEqual(meta.authorization_servers, [BASE]);
  meta = await (await raw('/.well-known/oauth-authorization-server')).json();
  assert.equal(meta.issuer, BASE); assert.deepEqual(meta.code_challenge_methods_supported, ['S256']); assert.deepEqual(meta.token_endpoint_auth_methods_supported, ['none']);
  assert.equal(meta.registration_endpoint, `${BASE}/api/oauth/register`);
  assert.equal(meta.authorization_response_iss_parameter_supported, true);
  x = await raw('/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(x.headers.get('www-authenticate'), `Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource/api/mcp"`);
  x = await raw('/api/mcp', { method: 'POST', headers: { authorization: 'Bearer fbo_' + 'x'.repeat(43), 'content-type': 'application/json' }, body: '{}' });
  assert.match(x.headers.get('www-authenticate'), /error="invalid_token"/);
  assert.equal((await raw('/.well-known/khac')).status, 200, 'đường dẫn .well-known khác vẫn đi Assets');

  // Đăng ký ứng dụng: chỉ địa chỉ trả về của Claude, chỉ ứng dụng công khai
  assert.equal((await jpost('/api/oauth/register', { redirect_uris: ['https://ke-xau.example/cb'] })).data.error, 'invalid_redirect_uri', 'không nhận địa chỉ lạ');
  assert.equal((await jpost('/api/oauth/register', { redirect_uris: ['https://claude.ai.ke-xau.example/api/mcp/auth_callback'] })).data.error, 'invalid_redirect_uri');
  assert.equal((await jpost('/api/oauth/register', { redirect_uris: ['http://localhost:3000/khac'] })).data.error, 'invalid_redirect_uri', 'loopback chỉ /callback');
  assert.equal((await jpost('/api/oauth/register', { redirect_uris: [CB], token_endpoint_auth_method: 'client_secret_basic' })).data.error, 'invalid_client_metadata');
  r = await jpost('/api/oauth/register', { redirect_uris: [CB], client_name: 'Claude <script>' });
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.client_name, 'Claude script');
  const clientId = r.data.client_id;
  const authQ = (over = {}) => { const p = pkce(); return { p, q: new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: p.challenge, code_challenge_method: 'S256', state: 'trang-thai-1', scope: 'read write', resource: MCP, ...over }) }; };

  // /authorize chuyển sang màn hình cấp quyền trong ứng dụng
  let a = authQ();
  x = await raw(`/api/oauth/authorize?${a.q}`);
  assert.equal(x.status, 302); assert.equal(x.headers.get('location'), `${BASE}/#/ket-noi-claude?${a.q}`);
  // Xem trước: chỉ Chủ hệ thống, kiểm tra ứng dụng, địa chỉ trả về, PKCE, resource
  assert.equal((await mgr.req(`/api/oauth/request?${a.q}`)).status, 403, 'Quản lý không cấp quyền Claude');
  assert.equal((await new Client().req(`/api/oauth/request?${a.q}`)).status, 401);
  r = await owner.req(`/api/oauth/request?${a.q}`);
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.redirect_host, 'claude.ai'); assert.equal(r.data.loopback, false); assert.ok(['111', '222'].every((id) => r.data.pages.some((p) => p.id === id)));
  assert.equal((await owner.req(`/api/oauth/request?${authQ({ client_id: 'fbc_khongco' }).q}`)).data.code, 'bad_client');
  assert.equal((await owner.req(`/api/oauth/request?${authQ({ redirect_uri: 'https://claude.com/api/mcp/auth_callback' }).q}`)).data.code, 'bad_redirect', 'địa chỉ chưa đăng ký');
  r = await owner.req(`/api/oauth/request?${authQ({ code_challenge_method: 'plain' }).q}`);
  assert.equal(r.data.code, 'invalid_request'); assert.ok(r.data.redirect.startsWith(`${CB}?error=invalid_request`) && r.data.redirect.includes('state=trang-thai-1'), 'lỗi PKCE báo về Claude');
  assert.equal((await owner.req(`/api/oauth/request?${authQ({ resource: 'https://may-khac.example/mcp' }).q}`)).data.code, 'invalid_target');

  // Cho phép: phải từ chính trang, nhập đúng mật khẩu, Fanpage hợp lệ
  const params = Object.fromEntries(a.q);
  assert.equal((await owner.req('/api/oauth/approve', { method: 'POST', body: { params, password: NEW_ADMIN_PW }, origin: false })).status, 403, 'chống CSRF');
  assert.equal((await mgr.req('/api/oauth/approve', { method: 'POST', body: { params, password: 'QuanLy-AI-2026' } })).status, 403);
  r = await owner.req('/api/oauth/approve', { method: 'POST', body: { params, password: 'sai-mat-khau-1' } });
  assert.equal(r.data.code, 'bad_password', JSON.stringify(r.data));
  assert.equal((await owner.req('/api/oauth/approve', { method: 'POST', body: { params, password: NEW_ADMIN_PW, page_ids: ['999'] } })).data.code, 'bad_page');
  r = await owner.req('/api/oauth/approve', { method: 'POST', body: { params, password: NEW_ADMIN_PW, scope: 'read', page_ids: ['111'] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let back = new URL(r.data.redirect);
  assert.equal(back.origin + back.pathname, CB); assert.equal(back.searchParams.get('state'), 'trang-thai-1');
  assert.equal(back.searchParams.get('iss'), BASE, 'RFC 9207: kèm iss khi quay về Claude');
  const code1 = back.searchParams.get('code');
  // Đổi mã: PKCE, đúng ứng dụng, đúng địa chỉ trả về, dùng 1 lần
  assert.equal((await form({ grant_type: 'authorization_code', code: code1, client_id: clientId, redirect_uri: CB, code_verifier: pkce().verifier })).data.error, 'invalid_grant', 'sai PKCE');
  assert.equal((await form({ grant_type: 'authorization_code', code: code1, client_id: 'fbc_khac', redirect_uri: CB, code_verifier: a.p.verifier })).data.error, 'invalid_grant', 'sai ứng dụng');
  assert.equal((await form({ grant_type: 'password', username: 'a', password: 'b' })).data.error, 'unsupported_grant_type');
  r = await form({ grant_type: 'authorization_code', code: code1, client_id: clientId, redirect_uri: CB, code_verifier: a.p.verifier });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.token_type, 'Bearer'); assert.equal(r.data.expires_in, 3600); assert.equal(r.data.scope, 'read'); assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.match(r.data.access_token, /^fbo_/); assert.match(r.data.refresh_token, /^fbr_/);
  let tok = r.data;
  // Claude dùng MCP: chỉ đọc, chỉ Fanpage đã chọn
  r = await mcp(tok.access_token, 'tools/list');
  assert.ok(r.data.result.tools.some((t) => t.name === 'list_posts') && !r.data.result.tools.some((t) => t.name === 'create_post' || t.name === 'reply_conversation'), 'quyền đọc không thấy công cụ ghi, tin nhắn');
  r = await mcp(tok.access_token, 'tools/call', { name: 'list_pages', arguments: {} });
  assert.deepEqual(JSON.parse(r.data.result.content[0].text).pages.map((p) => p.id), ['111']);
  assert.equal(r.data.result.structuredContent, undefined, 'kết nối Claude không gửi bản trùng structuredContent');
  r = await mcp(tok.access_token, 'tools/call', { name: 'create_post', arguments: { page_id: '111', message: 'Claude thử ghi bằng quyền đọc' } });
  assert.equal(r.data.result.isError, true);
  assert.equal((await raw('/api/v1/posts?page_id=222', { headers: { authorization: `Bearer ${tok.access_token}` } })).status, 404, 'Fanpage ngoài phạm vi');
  assert.equal((await raw('/api/content', { headers: { authorization: `Bearer ${tok.access_token}` } })).status, 401, 'mã Claude không mở API nội bộ');
  // Dùng lại mã cấp quyền: thu hồi cả kết nối (dấu hiệu bị lộ)
  assert.equal((await form({ grant_type: 'authorization_code', code: code1, client_id: clientId, redirect_uri: CB, code_verifier: a.p.verifier })).data.error, 'invalid_grant');
  assert.equal((await mcp(tok.access_token, 'tools/list')).status, 401, 'mã cấp quyền bị dùng lại thì ngắt kết nối');

  // Kết nối quyền ghi, tin nhắn; làm mới mã (đổi mới mỗi lần, dùng lại mã cũ = ngắt)
  const connect = async (body, over) => {
    const z = authQ(over);
    const ok = await owner.req('/api/oauth/approve', { method: 'POST', body: { params: Object.fromEntries(z.q), password: NEW_ADMIN_PW, ...body } });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    const u = new URL(ok.data.redirect);
    const t = await form({ grant_type: 'authorization_code', code: u.searchParams.get('code'), client_id: z.q.get('client_id'), redirect_uri: z.q.get('redirect_uri'), code_verifier: z.p.verifier });
    assert.equal(t.status, 200, JSON.stringify(t.data));
    return t.data;
  };
  tok = await connect({ scope: 'write', inbox: true });
  assert.equal(tok.scope, 'read write inbox');
  r = await mcp(tok.access_token, 'tools/call', { name: 'create_post', arguments: { page_id: '222', message: 'Bài Claude tạo qua OAuth. ' + 'Nội dung dài để thử cắt bớt khi liệt kê. '.repeat(12) } });
  const made = JSON.parse(r.data.result.content[0].text);
  assert.equal(made.posts[0].status, 'pending', r.data.result.content[0].text);
  r = await mcp(tok.access_token, 'tools/call', { name: 'list_posts', arguments: { page_id: '222', limit: 5 } });
  const lp = JSON.parse(r.data.result.content[0].text).posts.find((p) => p.id === made.posts[0].id);
  assert.ok(lp.cut && lp.message.length <= 301, 'MCP: danh sách cắt nội dung dài để đỡ tốn token');
  r = await mcp(tok.access_token, 'tools/call', { name: 'get_post', arguments: { id: made.posts[0].id } });
  assert.ok(JSON.parse(r.data.result.content[0].text).post.message.length > 400, 'get_post xem đủ');
  r = await form({ grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: clientId });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const tok2 = r.data;
  assert.notEqual(tok2.refresh_token, tok.refresh_token);
  assert.equal((await mcp(tok.access_token, 'tools/list')).status, 401, 'mã truy cập cũ hết hiệu lực sau khi làm mới');
  assert.equal((await mcp(tok2.access_token, 'tools/list')).status, 200);
  assert.equal((await form({ grant_type: 'refresh_token', refresh_token: tok.refresh_token })).data.error, 'invalid_grant', 'mã làm mới cũ');
  assert.equal((await mcp(tok2.access_token, 'tools/list')).status, 200, 'dùng lại trong 10 giây (Claude làm mới song song) chưa ngắt kết nối');
  sql('UPDATE social_oauth_tokens SET used_at = used_at - 60 WHERE used_at IS NOT NULL');
  assert.equal((await form({ grant_type: 'refresh_token', refresh_token: tok.refresh_token })).data.error, 'invalid_grant');
  assert.equal((await mcp(tok2.access_token, 'tools/list')).status, 401, 'dùng lại mã làm mới cũ sau 10 giây thì ngắt cả kết nối');

  // Tắt chung: mọi kết nối ngừng ngay; bật lại thì chạy tiếp. Ngắt từng kết nối, Claude tự thu hồi (RFC 7009).
  tok = await connect({ scope: 'read' });
  r = await owner.req('/api/claude-oauth', { method: 'PUT', body: { enabled: false } });
  x = await mcp(tok.access_token, 'tools/list');
  assert.equal(x.status, 401); assert.equal(x.data.code, 'oauth_off');
  x = await form({ grant_type: 'refresh_token', refresh_token: tok.refresh_token });
  assert.equal(x.status, 503, 'tạm tắt: không báo invalid_grant để Claude không bỏ kết nối'); assert.equal(x.data.error, 'temporarily_unavailable');
  assert.equal((await owner.req(`/api/oauth/request?${authQ().q}`)).data.code, 'oauth_off');
  await owner.req('/api/claude-oauth', { method: 'PUT', body: { enabled: true } });
  assert.equal((await mcp(tok.access_token, 'tools/list')).status, 200, 'bật lại thì kết nối cũ chạy tiếp');
  x = await form({ grant_type: 'refresh_token', refresh_token: tok.refresh_token });
  assert.equal(x.status, 200, 'mã làm mới vẫn dùng được sau khi bật lại'); tok = x.data;
  r = await owner.req('/api/claude-oauth');
  const live = r.data.items.filter((k) => !k.revoked_at);
  assert.equal(live.length, 1); assert.equal(live[0].redirect_host, 'claude.ai'); assert.ok(live[0].last_used_at);
  assert.ok(r.data.items.filter((k) => k.revoked_at).length >= 2, 'kết nối bị ngắt vẫn hiện để đối chiếu');
  assert.equal((await mgr.req(`/api/claude-oauth/${live[0].id}/revoke`, { method: 'POST' })).status, 403);
  assert.equal((await owner.req(`/api/claude-oauth/${live[0].id}/revoke`, { method: 'POST' })).status, 200);
  assert.equal((await mcp(tok.access_token, 'tools/list')).status, 401, 'Chủ hệ thống ngắt kết nối');
  assert.equal((await owner.req(`/api/claude-oauth/${live[0].id}/revoke`, { method: 'POST' })).status, 404);
  tok = await connect({});
  x = await raw('/api/oauth/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `token=${tok.refresh_token}` });
  assert.equal(x.status, 200);
  assert.equal((await mcp(tok.access_token, 'tools/list')).status, 401, 'Claude tự ngắt kết nối');
  // Mã API thường không lẫn với kết nối Claude
  assert.ok(!(await owner.req('/api/api-keys')).data.items.some((k) => k.prefix === 'claude'));

  // Claude Code (localhost): tắt mặc định; bật thì khớp mọi cổng
  r = await jpost('/api/oauth/register', { redirect_uris: ['http://127.0.0.1:3118/callback', 'http://localhost:3118/callback'], client_name: 'Claude Code' });
  const loopId = r.data.client_id;
  const lq = { client_id: loopId, redirect_uri: 'http://127.0.0.1:5555/callback' };
  assert.equal((await owner.req(`/api/oauth/request?${authQ(lq).q}`)).data.code, 'loopback_off');
  await owner.req('/api/claude-oauth', { method: 'PUT', body: { loopback: true } });
  r = await owner.req(`/api/oauth/request?${authQ(lq).q}`);
  assert.equal(r.data.loopback, true, JSON.stringify(r.data));
  assert.equal((await owner.req(`/api/oauth/request?${authQ({ ...lq, redirect_uri: 'http://127.0.0.2:5555/callback' }).q}`)).data.code, 'bad_redirect');
  tok = await connect({}, lq);
  assert.equal((await mcp(tok.access_token, 'tools/list')).status, 200);
  r = await owner.req('/api/oauth/deny', { method: 'POST', body: { params: Object.fromEntries(authQ().q) } });
  assert.ok(r.data.redirect.startsWith(`${CB}?error=access_denied`));
  r = await owner.req('/api/audit?summary=0');
  const acts = (r.data.entries || []).map((l) => l.action);
  assert.ok(acts.includes('claude_connected') && acts.includes('claude_disconnected') && acts.includes('claude_oauth_settings'), 'ghi nhật ký');
  await owner.req('/api/claude-oauth', { method: 'PUT', body: { loopback: false } });
  // Chủ hệ thống thứ hai: "Đăng xuất mọi thiết bị" ngắt luôn kết nối Claude của chính tài khoản đó, không đụng kết nối người khác
  r = await owner.req('/api/users', { method: 'POST', body: { email: 'chu2-oauth@example.test', name: 'Chủ 2', role: 'owner' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const own2 = new Client();
  await own2.req('/api/auth/login', { method: 'POST', body: { email: 'chu2-oauth@example.test', password: r.data.temp_password } });
  assert.equal((await own2.req('/api/auth/change-password', { method: 'POST', body: { current_password: r.data.temp_password, new_password: 'ChuHai-OAuth-2026' } })).status, 200);
  const z2 = authQ();
  r = await own2.req('/api/oauth/approve', { method: 'POST', body: { params: Object.fromEntries(z2.q), password: 'ChuHai-OAuth-2026' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const t2 = (await form({ grant_type: 'authorization_code', code: new URL(r.data.redirect).searchParams.get('code'), client_id: clientId, redirect_uri: CB, code_verifier: z2.p.verifier })).data;
  const tOwn = await connect({});
  assert.equal((await mcp(t2.access_token, 'tools/list')).status, 200);
  assert.equal((await own2.req('/api/auth/logout-all', { method: 'POST' })).status, 200);
  assert.equal((await mcp(t2.access_token, 'tools/list')).status, 401, 'đăng xuất mọi thiết bị thì ngắt kết nối Claude của tài khoản đó');
  assert.equal((await form({ grant_type: 'refresh_token', refresh_token: t2.refresh_token })).data.error, 'invalid_grant');
  assert.equal((await mcp(tOwn.access_token, 'tools/list')).status, 200, 'không ảnh hưởng kết nối của Chủ hệ thống khác');
  // Đổi mật khẩu cũng ngắt kết nối Claude của tài khoản đó
  await own2.req('/api/auth/login', { method: 'POST', body: { email: 'chu2-oauth@example.test', password: 'ChuHai-OAuth-2026' } });
  const z3 = authQ();
  r = await own2.req('/api/oauth/approve', { method: 'POST', body: { params: Object.fromEntries(z3.q), password: 'ChuHai-OAuth-2026' } });
  const t3 = (await form({ grant_type: 'authorization_code', code: new URL(r.data.redirect).searchParams.get('code'), client_id: clientId, redirect_uri: CB, code_verifier: z3.p.verifier })).data;
  assert.equal((await mcp(t3.access_token, 'tools/list')).status, 200);
  assert.equal((await own2.req('/api/auth/change-password', { method: 'POST', body: { current_password: 'ChuHai-OAuth-2026', new_password: 'ChuHai-OAuth-2027' } })).status, 200);
  assert.equal((await mcp(t3.access_token, 'tools/list')).status, 401, 'đổi mật khẩu thì ngắt kết nối Claude');
  assert.equal((await mcp(tOwn.access_token, 'tools/list')).status, 200);
  // Thiết lập AI: giao việc cho Claude qua connector (hàng chờ), Claude nhận và trả bằng MCP, hệ thống tự chạy tiếp
  {
    assert.equal((await mgr.req('/api/ai-settings')).status, 403, 'chỉ Chủ hệ thống xem Thiết lập AI');
    assert.equal((await owner.req('/api/ai-settings', { method: 'PUT', body: { groups: { daily: 'connector' } }, origin: false })).status, 403, 'CSRF');
    let a = await owner.req('/api/ai-settings');
    assert.equal(a.status, 200, JSON.stringify(a.data));
    assert.ok(a.data.groups.every((g) => g.route === 'api') && a.data.fallback === true, 'mặc định khóa API, bật dự phòng');
    assert.equal((await owner.req('/api/ai-settings', { method: 'PUT', body: { groups: { daily: 'x' } } })).status, 400);
    a = await owner.req('/api/ai-settings', { method: 'PUT', body: { groups: { daily: 'connector', compose: 'connector' } } });
    assert.equal(a.status, 200); assert.equal(a.data.groups.daily, 'connector'); assert.equal(a.data.groups.learn, 'api');
    const tw = await connect({ scope: 'write' });
    const tr = await connect({ scope: 'read' });
    const names = (t) => mcp(t, 'tools/list').then((z) => z.data.result.tools.map((x) => x.name));
    assert.ok((await names(tw.access_token)).includes('submit_ai_job'), 'kết nối Claude quyền ghi thấy công cụ việc AI');
    assert.ok(!(await names(tr.access_token)).includes('list_ai_jobs'), 'quyền đọc không thấy');
    assert.equal((await mcp(tr.access_token, 'tools/call', { name: 'list_ai_jobs', arguments: {} })).data.result.isError, true);
    const call = async (name, args = {}) => { const z = await mcp(tw.access_token, 'tools/call', { name, arguments: args }); assert.ok(!z.data.result.isError, z.data.result.content[0].text); return JSON.parse(z.data.result.content[0].text); };
    // Soạn bài ngày mai cho Trang 111: lần chạy đầu chỉ giao việc cho Claude, chưa có bài
    const tmr = new Date(Date.now() + 7 * 3600e3 + 86400e3).toISOString().slice(0, 10);
    sql(`DELETE FROM social_content WHERE page_id = '111' AND json_extract(ai_meta, '$.date') = '${tmr}'`);
    r = await owner.req('/api/assistant/run', { method: 'POST', body: { page_id: '111', steps: ['drafts'] } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.ok(r.data.log.some((l) => /đã giao cho Claude/.test(l)), r.data.log.join(' | '));
    const drafts = async () => (await owner.req('/api/assistant?page_id=111')).data.drafts.filter((x) => x.ai_meta.date === tmr && x.ai_meta.kind !== 'share');
    assert.equal((await drafts()).length, 0, 'chưa có bài khi Claude chưa làm');
    let L = await call('list_ai_jobs');
    assert.equal(L.jobs.length, 1); assert.equal(L.jobs[0].task, 'draft'); assert.equal(L.jobs[0].page_id, '111');
    let J = await call('get_ai_job', { id: L.jobs[0].id });
    assert.ok(J.system && J.prompt.includes('[VIEC:draft]') && J.how, 'đề bài đủ vai trò, yêu cầu, cách trả');
    assert.equal((await owner.req('/api/ai-settings')).data.jobs[0].status, 'nhan');
    const post = (o) => ({ option: o, topic_id: 0, hook: `Câu mở bài ${o}`, message: `Câu mở bài ${o}. Bài Claude viết qua connector, phương án ${o}, nói về cách ghi nhật ký vườn mỗi ngày để bà con dễ truy xuất.`, visual: 'Ảnh thật vườn sầu riêng', media_prompt: 'Ảnh thật, khung 4:5, vườn sầu riêng buổi sáng, nông dân ghi sổ nhật ký. '.repeat(2), reason: 'Bám kế hoạch' });
    let S = await call('submit_ai_job', { id: J.id, result: JSON.stringify({ posts: [post('A'), post('B')] }) });
    assert.ok(S.log.some((l) => /đã giao cho Claude/.test(l)), 'chạy tiếp: giao việc kiểm tra bài');
    // Kiểm tra từng phương án (cũng qua Claude), xong mới lưu cả 2 phương án
    for (let i = 0; i < 2; i++) {
      L = await call('list_ai_jobs');
      assert.equal(L.jobs.length, 1, JSON.stringify(L)); assert.equal(L.jobs[0].task, 'check');
      J = await call('get_ai_job', { id: L.jobs[0].id });
      S = await call('submit_ai_job', { id: J.id, result: '{"ok":true,"issues":[]}' });
      if (i === 0) assert.equal((await drafts()).length, 0, 'chưa lưu khi còn phương án chưa kiểm tra');
    }
    // Lưu xong 2 phương án thì soạn tiếp bài chia sẻ tin báo (cũng qua Claude), rồi kiểm tra bài đó
    for (const [task, result] of [['share', JSON.stringify({ pick: 1, topic_id: 0, hook: 'Tin mới về truy xuất', message: 'Tin mới về yêu cầu truy xuất sầu riêng. Bà con lưu ý ghi nhật ký vườn đầy đủ để đáp ứng yêu cầu mới, có gì chưa rõ nhắn Trang để được hướng dẫn.', reason: 'Liên quan chủ đề' })], ['check', '{"ok":true,"issues":[]}']]) {
      L = await call('list_ai_jobs');
      assert.equal(L.jobs.length, 1, JSON.stringify(L)); assert.equal(L.jobs[0].task, task);
      S = await call('submit_ai_job', { id: (await call('get_ai_job', { id: L.jobs[0].id })).id, result });
    }
    assert.equal(S.pending, 0, JSON.stringify(S));
    assert.equal((await owner.req('/api/assistant?page_id=111')).data.drafts.filter((x) => x.ai_meta.date === tmr && x.ai_meta.kind === 'share').length, 1, 'có bài chia sẻ do Claude viết');
    const ds = await drafts();
    assert.equal(ds.length, 2, 'đủ 2 phương án sau khi Claude làm xong');
    assert.ok(ds.every((x) => x.status === 'pending' && /connector/.test(x.ai_meta.provider) && /connector/.test(x.ai_meta.check.by)), JSON.stringify(ds.map((x) => x.ai_meta)));
    assert.ok(ds.some((x) => x.message.includes('phương án A')));
    assert.equal((await call('list_ai_jobs')).jobs.length, 0);
    J = (await owner.req('/api/ai-settings')).data.jobs[0];
    assert.equal((await mcp(tw.access_token, 'tools/call', { name: 'submit_ai_job', arguments: { id: J.id, result: 'lần 2' } })).data.result.isError, true, 'không trả 2 lần');
    // Soạn bài trên giao diện qua connector: chờ Claude, Chủ hệ thống chạy dự phòng bằng khóa API, bấm lại thì nhận kết quả
    const wbody = { brief: 'Mời dự hội thảo truy xuất', page_ids: ['222'], length: 'ngan' };
    r = await owner.req('/api/ai/write', { method: 'POST', body: wbody });
    assert.equal(r.status, 409, JSON.stringify(r.data)); assert.equal(r.data.code, 'ai_queued');
    a = await owner.req('/api/ai-settings');
    const wj = a.data.jobs.find((j) => j.task === 'write' && j.status === 'moi');
    assert.ok(wj && !wj.auto && a.data.open === 1);
    assert.equal(r.data.job_id, wj.id, 'lỗi chờ Claude kèm mã việc để giao diện tự chờ');
    let st = await owner.req(`/api/ai-jobs/${wj.id}/status`);
    assert.equal(st.data.status, 'moi'); assert.equal(st.data.can_api, true);
    st = await mgr.req(`/api/ai-jobs/${wj.id}/status`);
    assert.equal(st.status, 200); assert.equal(st.data.can_api, false, 'chỉ Chủ hệ thống chạy ngay bằng khóa API');
    assert.ok(!('prompt' in st.data) && !('result' in st.data), 'tình trạng không lộ đề bài, kết quả');
    assert.equal((await owner.req('/api/assistant?page_id=111')).data.ai_route.daily, 'connector', 'trang Trợ lý AI báo đang giao Claude');
    assert.equal((await mgr.req(`/api/ai-jobs/${wj.id}/api`, { method: 'POST' })).status, 403);
    r = await owner.req(`/api/ai-jobs/${wj.id}/api`, { method: 'POST' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal((await owner.req(`/api/ai-jobs/${wj.id}/api`, { method: 'POST' })).status, 404, 'không chạy lại việc đã xong');
    r = await owner.req('/api/ai/write', { method: 'POST', body: wbody });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal((await owner.req(`/api/ai-jobs/${wj.id}/status`)).data.status, 'xong');
    // Hủy việc đang chờ
    r = await owner.req('/api/ai/write', { method: 'POST', body: { ...wbody, brief: 'Bài khác để hủy' } });
    const cj = (await owner.req('/api/ai-settings')).data.jobs.find((j) => j.status === 'moi');
    assert.equal((await owner.req(`/api/ai-jobs/${cj.id}/cancel`, { method: 'POST' })).status, 200);
    assert.equal((await call('list_ai_jobs')).jobs.length, 0);
    // Thống kê chi phí ghi lượt Claude qua connector
    r = await owner.req('/api/assistant?page_id=111');
    assert.ok(JSON.stringify(r.data.usage).includes('"cn"'), 'đếm lượt Claude qua connector');
    r = await owner.req('/api/audit?summary=0');
    const acts2 = (r.data.entries || []).map((l) => l.action);
    assert.ok(['ai_route_settings', 'ai_job_done', 'ai_job_api', 'ai_job_cancelled'].every((x) => acts2.includes(x)), 'ghi nhật ký thiết lập AI');
    // Bảo mật: mã API fbk_ (kể cả quyền ghi) không thấy, không gọi được việc AI; kết nối Claude giới hạn Fanpage chỉ thấy việc của Trang mình
    r = await owner.req('/api/api-keys', { method: 'POST', body: { name: 'Mã ghi thử việc AI', scope: 'api_write' } });
    const fk = r.data.key;
    assert.ok(!(await names(fk)).includes('list_ai_jobs'), 'mã fbk_ không thấy công cụ việc AI');
    x = await mcp(fk, 'tools/call', { name: 'get_ai_job', arguments: { id: 1 } });
    assert.equal(x.data.result.isError, true); assert.match(x.data.result.content[0].text, /Chỉ kết nối Claude/);
    assert.equal((await raw('/api/ai-settings', { headers: { authorization: `Bearer ${fk}` } })).status, 401, 'mã API không mở trang Thiết lập AI');
    assert.equal((await raw('/api/ai-settings', { headers: { authorization: `Bearer ${tw.access_token}` } })).status, 401, 'mã Claude không mở trang Thiết lập AI');
    assert.equal((await raw('/api/ai-settings')).status, 401, 'chưa đăng nhập');
    // Cùng đề bài thì dùng lại kết quả cũ (không giao lại): chạy lại không sinh việc mới
    sql(`DELETE FROM social_content WHERE page_id = '111' AND json_extract(ai_meta, '$.date') = '${tmr}'`);
    r = await owner.req('/api/assistant/run', { method: 'POST', body: { page_id: '111', steps: ['drafts'] } });
    assert.equal((await call('list_ai_jobs')).jobs.length, 0, 'đề bài giống hệt thì dùng lại kết quả Claude đã làm');
    assert.equal((await drafts()).length, 2, r.data.log.join(' | '));
    sql(`INSERT INTO social_ai_jobs (key, task, grp, page_id, system, prompt, status, created_at) VALUES ('viec-111', 'draft', 'daily', '111', 'Vai trò', '[VIEC:draft] Đề bài', 'moi', ${nowS()})`);
    const j111 = (await call('list_ai_jobs')).jobs[0];
    assert.equal(j111.page_id, '111');
    const t222 = await connect({ scope: 'write', page_ids: ['222'] });
    const c222 = async (name, args) => (await mcp(t222.access_token, 'tools/call', { name, arguments: args })).data.result;
    assert.equal(JSON.parse((await c222('list_ai_jobs', {})).content[0].text).jobs.length, 0, 'không thấy việc của Trang khác');
    assert.equal((await c222('get_ai_job', { id: j111.id })).isError, true, 'không nhận việc của Trang khác');
    assert.equal((await c222('submit_ai_job', { id: j111.id, result: '{"posts":[]}' })).isError, true, 'không trả việc của Trang khác');
    // Kiểm tra đầu vào: trống, quá dài, việc đã xong hoặc đã hủy
    x = await mcp(tw.access_token, 'tools/call', { name: 'submit_ai_job', arguments: { id: j111.id, result: '   ' } });
    assert.equal(x.data.result.isError, true);
    x = await mcp(tw.access_token, 'tools/call', { name: 'submit_ai_job', arguments: { id: j111.id, result: 'x'.repeat(60001) } });
    assert.equal(x.data.result.isError, true);
    assert.equal((await mgr.req(`/api/ai-jobs/${j111.id}/cancel`, { method: 'POST' })).status, 403, 'Quản lý không hủy được');
    assert.equal((await owner.req(`/api/ai-jobs/${j111.id}/cancel`, { method: 'POST', origin: false })).status, 403, 'hủy phải từ chính trang (CSRF)');
    assert.equal((await owner.req(`/api/ai-jobs/${j111.id}/cancel`, { method: 'POST' })).status, 200);
    assert.equal((await owner.req(`/api/ai-jobs/${j111.id}/cancel`, { method: 'POST' })).status, 404);
    assert.equal((await owner.req('/api/ai-jobs/999999/api', { method: 'POST' })).status, 404);
    x = await mcp(tw.access_token, 'tools/call', { name: 'get_ai_job', arguments: { id: j111.id } });
    assert.equal(x.data.result.isError, true, 'việc đã hủy không nhận được');
    // Tên Fanpage có mã HTML: trang Thiết lập AI trả dữ liệu thô, giao diện esc() khi hiện (kiểm ở bước chụp giao diện)
    // Chặn dồn việc: tối đa 100 việc chờ Claude
    sql(`INSERT INTO social_ai_jobs (key, task, grp, system, prompt, status, created_at) SELECT 'dồn-' || value, 'write', 'compose', 's', 'p', 'moi', 0 FROM json_each('[${Array.from({ length: 100 }, (_, i) => i).join(',')}]')`);
    r = await owner.req('/api/ai/write', { method: 'POST', body: { ...wbody, brief: 'Bài khi hàng chờ đầy' } });
    assert.equal(r.status, 429, JSON.stringify(r.data)); assert.equal(r.data.code, 'ai_jobs_full');
    // Miễn phí (Workers AI): soạn bài trả lời ngay, không vào hàng chờ Claude (kể cả khi hàng chờ đầy)
    a = await owner.req('/api/ai-settings', { method: 'PUT', body: { groups: { compose: 'free' } } });
    assert.equal(a.status, 200); assert.equal(a.data.groups.compose, 'free'); assert.equal(a.data.groups.daily, 'connector');
    a = await owner.req('/api/ai-settings');
    assert.equal(a.data.groups.find((g) => g.key === 'compose').route, 'free'); assert.equal(a.data.free, true);
    r = await owner.req('/api/ai/write', { method: 'POST', body: { ...wbody, brief: 'Bài miễn phí trả lời ngay' } });
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.ok(r.data.text || r.data.content, JSON.stringify(r.data));
    assert.equal((await owner.req('/api/ai-settings', { method: 'PUT', body: { groups: { compose: 'mien-phi' } } })).status, 400);
    sql("DELETE FROM social_ai_jobs WHERE key LIKE 'dồn-%'");
    // Tự gọi Claude: FarmBase gọi routine Claude Code khi có việc mới (mã gọi lưu mã hóa, không trả về giao diện)
    const TOK = 'sk-ant-oat01-' + 'MaGoiThu_'.repeat(5);
    assert.equal((await mgr.req('/api/ai-settings/wake', { method: 'PUT', body: { enabled: false } })).status, 403, 'Quản lý không đổi được');
    assert.equal((await owner.req('/api/ai-settings/wake', { method: 'PUT', body: { enabled: false }, origin: false })).status, 403, 'CSRF');
    assert.equal((await owner.req('/api/ai-settings/wake', { method: 'PUT', body: { enabled: true } })).status, 400, 'chưa có mã thì không bật được');
    assert.equal((await owner.req('/api/ai-settings/wake', { method: 'PUT', body: { token: 'sk-ant-api03-khong-dung' } })).status, 400, 'mã sai định dạng');
    assert.equal((await owner.req('/api/ai-settings/wake', { method: 'PUT', body: { routine: 'https://evil.example/fire' } })).status, 400, 'địa chỉ không có trig_');
    assert.equal((await owner.req('/api/ai-settings/wake/test', { method: 'POST' })).status, 400, 'chưa lưu mã thì không gọi thử');
    r = await owner.req('/api/ai-settings/wake', { method: 'PUT', body: { routine: 'https://api.anthropic.com/v1/claude_code/routines/trig_01ThuNghiemAbc/fire', token: TOK, enabled: true } });
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.routine_id, 'trig_01ThuNghiemAbc'); assert.equal(r.data.has_token, true); assert.equal(r.data.hint, TOK.slice(-4));
    a = await owner.req('/api/ai-settings');
    assert.ok(!JSON.stringify(a.data).includes('sk-ant') && !JSON.stringify(a.data).includes('MaGoiThu'), 'không trả mã gọi về giao diện');
    assert.ok(!execSync(`npx wrangler@4 d1 execute DB --local -c wrangler.test.jsonc --json --command "SELECT value FROM social_settings WHERE key = 'ai_wake'"`, { stdio: 'pipe' }).toString().includes('MaGoiThu'), 'mã gọi lưu mã hóa');
    wakeHits.length = 0;
    r = await owner.req('/api/ai-settings/wake/test', { method: 'POST' });
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.ok, true); assert.equal(r.data.session, 'https://claude.ai/code/session_01Thu');
    assert.equal(wakeHits.length, 1); assert.equal(wakeHits[0].path, '/v1/claude_code/routines/trig_01ThuNghiemAbc/fire');
    assert.equal(wakeHits[0].headers.authorization, `Bearer ${TOK}`); assert.ok(wakeHits[0].headers['anthropic-version']);
    assert.equal((await owner.req('/api/ai-settings/wake/test', { method: 'POST' })).status, 429, 'gọi thử dồn dập bị chặn');
    // Việc mới qua connector: gọi Claude nền 1 lần; việc tiếp theo trong 3 phút không gọi thêm
    sql("UPDATE social_settings SET updated_at = updated_at - 600 WHERE key = 'ai_wake_lock'");
    await owner.req('/api/ai-settings', { method: 'PUT', body: { groups: { compose: 'connector' } } });
    wakeHits.length = 0;
    r = await owner.req('/api/ai/write', { method: 'POST', body: { ...wbody, brief: 'Bài gọi Claude tự động 1' } });
    assert.equal(r.status, 409, JSON.stringify(r.data));
    for (let i = 0; i < 20 && !wakeHits.length; i++) await new Promise((ok) => setTimeout(ok, 150));
    assert.equal(wakeHits.length, 1, 'có việc mới thì gọi Claude'); assert.match(wakeHits[0].body.text, /việc AI đang chờ/);
    assert.ok(!wakeHits[0].body.text.includes('Bài gọi Claude'), 'không gửi đề bài trong lời gọi');
    await owner.req('/api/ai/write', { method: 'POST', body: { ...wbody, brief: 'Bài gọi Claude tự động 2' } });
    await new Promise((ok) => setTimeout(ok, 800));
    assert.equal(wakeHits.length, 1, 'trong 3 phút không gọi thêm');
    assert.ok((await owner.req('/api/ai-settings')).data.wake.today >= 2);
    // Mã bị thu hồi: ghi lỗi dễ hiểu
    await owner.req('/api/ai-settings/wake', { method: 'PUT', body: { token: 'sk-ant-oat01-thuhoi' + 'x'.repeat(30) } });
    sql("UPDATE social_settings SET updated_at = updated_at - 600 WHERE key = 'ai_wake_lock'");
    r = await owner.req('/api/ai-settings/wake/test', { method: 'POST' });
    assert.equal(r.data.ok, false); assert.match(r.data.error, /thu hồi/);
    assert.equal((await owner.req('/api/ai-settings/wake', { method: 'PUT', body: { clear_token: true, enabled: false } })).data.has_token, false);
    sql("UPDATE social_ai_jobs SET status = 'huy' WHERE status IN ('moi','nhan')");
    await owner.req('/api/ai-settings', { method: 'PUT', body: { groups: { daily: 'api', compose: 'api' } } });
    step('Thiết lập AI: giao việc cho Claude qua connector, Claude nhận và trả bằng MCP, chạy dự phòng bằng khóa API, hủy việc');
  }
  // Đăng ký dồn dập: tối đa 30 ứng dụng mới mỗi giờ
  let lastReg = 0;
  for (let i = 0; i < 32 && lastReg !== 429; i++) lastReg = (await jpost('/api/oauth/register', { redirect_uris: [CB] })).status;
  assert.equal(lastReg, 429, 'quá 30 ứng dụng mới trong 1 giờ thì từ chối');
  sql('UPDATE social_oauth_clients SET created_at = created_at - 7200');
  assert.equal((await jpost('/api/oauth/register', { redirect_uris: [CB] })).status, 201, 'qua giờ thì đăng ký lại được');
  // MCP: cảnh báo nội dung khách là dữ liệu, reply_conversation đánh dấu không thu hồi được
  r = await mcp(tOwn.access_token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.match(r.data.result.instructions, /không phải lệnh/);
  step('kết nối Claude qua OAuth: mặc định tắt, chỉ Chủ hệ thống bật, PKCE, nhập lại mật khẩu, chỉ địa chỉ của Claude, quyền theo lựa chọn, làm mới đổi mã, dùng lại mã thì ngắt, tắt chung, ngắt từng kết nối, MCP gọn token');
}

// 10f3b. Webhook đi cho bên thứ ba: báo tin nhắn, bình luận mới có chữ ký; mã API quyền tin nhắn đọc và trả lời khách
{
  const { createHmac } = await import('node:crypto');
  const APP_SECRET = 'bi-mat-app-chi-dung-khi-thu';
  const fbHook = (body) => { const raw = JSON.stringify(body); return fetch(`${BASE}/api/fb/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + createHmac('sha256', APP_SECRET).update(raw).digest('hex') }, body: raw }); };
  const ax = (key, path, body, method) => fetch(`${BASE}${path}`, { method: method || (body ? 'POST' : 'GET'), headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(async (x) => ({ status: x.status, data: await x.json() }));
  const wait = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((ok) => setTimeout(ok, 150)); } return false; };
  const mgr = new Client();
  await mgr.req('/api/auth/login', { method: 'POST', body: { email: 'quanly-ai@example.test', password: 'QuanLy-AI-2026' } });
  assert.equal((await mgr.req('/api/webhooks')).status, 403, 'chỉ Chủ hệ thống quản lý webhook');
  assert.equal((await owner.req('/api/webhooks', { method: 'POST', body: { name: 'Sai', url: 'http://vi-du.vn/hook' } })).data.code, 'bad_url', 'chỉ nhận https');
  assert.equal((await owner.req('/api/webhooks', { method: 'POST', body: { name: 'Sai', url: 'https://10.0.0.1/hook' } })).data.code, 'bad_url', 'không nhận địa chỉ IP');
  assert.equal((await owner.req('/api/webhooks', { method: 'POST', body: { name: '', url: 'https://vi-du.vn/hook' } })).data.code, 'no_name');
  let r = await owner.req('/api/webhooks', { method: 'POST', body: { name: 'Chatbot CSKH', url: 'http://localhost:8791/hook-ok', events: ['message.received', 'comment.received', 'message.sent'], page_ids: ['111'] } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const secret = r.data.secret, okId = r.data.webhook.id;
  assert.match(secret, /^whsec_/);
  r = await owner.req('/api/webhooks', { method: 'POST', body: { name: 'Máy chủ lỗi', url: 'http://localhost:8791/hook-fail', page_ids: ['111'] } });
  const failId = r.data.webhook.id;
  assert.deepEqual(r.data.webhook.events, ['message.received'], 'mặc định chỉ báo tin nhắn mới');
  r = await owner.req('/api/webhooks', { method: 'POST', body: { name: 'Trang B', url: 'http://localhost:8791/hook-b', page_ids: ['222'] } });
  const bId = r.data.webhook.id;
  r = await owner.req('/api/webhooks');
  assert.equal(r.data.items.length, 3);
  assert.ok(!JSON.stringify(r.data).includes(secret), 'không trả lại khóa ký');

  // Gửi thử
  hookHits.length = 0;
  r = await owner.req(`/api/webhooks/${okId}/test`, { method: 'POST' });
  assert.equal(r.data.delivery.status, 'ok', JSON.stringify(r.data));
  assert.equal(hookHits[0].body.type, 'ping');
  r = await owner.req(`/api/webhooks/${failId}/test`, { method: 'POST' });
  assert.equal(r.data.delivery.status, 'gave_up'); assert.equal(r.data.delivery.response_code, 500);

  // Khách nhắn tin Trang 111: webhook nhận ngay, đúng chữ ký; webhook Trang 222 không nhận
  hookHits.length = 0;
  const t0 = Date.now();
  r = await fbHook({ object: 'page', entry: [{ id: '111', messaging: [{ sender: { id: '950' }, recipient: { id: '111' }, timestamp: t0, message: { mid: 'mid.wh1', text: 'Shop ơi tư vấn giúp em', attachments: [{ type: 'image', payload: { url: 'https://cdn.example/anh.jpg' } }] } }] }] });
  assert.equal(r.status, 200);
  assert.ok(await wait(() => hookHits.filter((h) => h.path === '/hook-ok').length >= 1), 'bên thứ ba nhận được tin nhắn');
  const hit = hookHits.find((h) => h.path === '/hook-ok');
  assert.equal(hit.headers['x-farmbase-event'], 'message.received');
  const [ts, v1] = hit.headers['x-farmbase-signature'].split(',').map((x) => x.split('=')[1]);
  assert.equal(createHmac('sha256', secret).update(ts + '.' + hit.raw).digest('hex'), v1, 'chữ ký HMAC đúng');
  const ev = hit.body;
  assert.equal(ev.type, 'message.received'); assert.equal(ev.page_id, '111');
  assert.equal(ev.data.page.name, 'Fanpage Thử A');
  assert.equal(ev.data.message.text, 'Shop ơi tư vấn giúp em');
  assert.deepEqual(ev.data.message.attachments, [{ type: 'image', url: 'https://cdn.example/anh.jpg' }]);
  assert.equal(ev.data.conversation.customer_id, '950'); assert.equal(ev.data.conversation.can_message, true);
  assert.equal(ev.data.reply.url, `${BASE}/api/v1/conversations/${ev.data.conversation.id}/reply`);
  const convId = ev.data.conversation.id;
  assert.ok(await wait(() => hookHits.filter((h) => h.path === '/hook-fail').length >= 2), 'lỗi thì thử lại ngay một lần');
  assert.ok(!hookHits.some((h) => h.path === '/hook-b'), 'webhook giới hạn Trang 222 không nhận tin Trang 111');
  await fbHook({ object: 'page', entry: [{ id: '111', messaging: [{ sender: { id: '950' }, recipient: { id: '111' }, timestamp: t0, message: { mid: 'mid.wh1', text: 'Shop ơi tư vấn giúp em' } }] }] });
  await new Promise((ok) => setTimeout(ok, 500));
  assert.equal(hookHits.filter((h) => h.path === '/hook-ok').length, 1, 'Facebook gửi lại thì không báo trùng');
  r = await owner.req(`/api/webhooks/${failId}/deliveries`);
  const fd = r.data.deliveries.find((x) => x.event === 'message.received');
  assert.equal(fd.status, 'failed'); assert.equal(fd.attempts, 2); assert.ok(fd.next_retry_at > Math.floor(t0 / 1000));
  r = await owner.req(`/api/webhooks/deliveries/${fd.id}/retry`, { method: 'POST' });
  assert.equal(r.data.delivery.attempts, 3);
  // Bình luận mới
  hookHits.length = 0;
  await fbHook({ object: 'page', entry: [{ id: '111', changes: [{ field: 'feed', value: { item: 'comment', verb: 'add', comment_id: '111_1_wh1', post_id: '111_1', from: { id: '951', name: 'Anh Tư' }, message: 'Giá sao em?', created_time: Math.floor(t0 / 1000) } }] }] });
  assert.ok(await wait(() => hookHits.some((h) => h.path === '/hook-ok' && h.body.type === 'comment.received')));
  const ce = hookHits.find((h) => h.body.type === 'comment.received').body;
  assert.equal(ce.data.message.comment_id, '111_1_wh1'); assert.deepEqual(ce.data.reply.modes, ['public', 'private']);
  assert.ok(!hookHits.some((h) => h.path === '/hook-fail' && h.body.type === 'comment.received'), 'webhook không chọn sự kiện bình luận thì không nhận');

  // Mã API: chưa bật quyền tin nhắn thì không đọc, không trả lời
  r = await owner.req('/api/api-keys', { method: 'POST', body: { name: 'Chatbot không quyền', scope: 'api_write', page_ids: ['111'] } });
  const nk = r.data.key;
  assert.equal((await ax(nk, '/api/v1/conversations')).status, 403);
  assert.equal((await ax(nk, `/api/v1/conversations/${convId}/reply`, { text: 'x' })).data.code, 'no_inbox');
  r = await ax(nk, '/api/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.ok(!r.data.result.tools.some((t) => t.name === 'reply_conversation'));
  assert.equal((await owner.req('/api/api-keys/999999', { method: 'PATCH', body: { inbox: true } })).status, 404);
  r = await owner.req('/api/api-keys', { method: 'POST', body: { name: 'Chatbot CSKH', scope: 'api_read', page_ids: ['111'], inbox: true } });
  assert.equal(r.data.inbox, true);
  const ik = r.data.key, ikId = r.data.id;
  r = await ax(ik, '/api/v1/conversations?kind=message');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.conversations.some((c) => c.id === convId) && r.data.conversations.every((c) => c.page_id === '111'));
  r = await ax(ik, `/api/v1/conversations/${convId}`);
  assert.equal(r.data.messages.at(-1).text, 'Shop ơi tư vấn giúp em [Ảnh]');
  const lastId = r.data.messages.at(-1).id;
  // Trả lời qua API: gửi tới Facebook, báo lại webhook message.sent
  hookHits.length = 0; graphWrites.length = 0;
  r = await ax(ik, `/api/v1/conversations/${convId}/reply`, { text: 'Dạ FarmBase xin gửi báo giá ạ' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.sent[0].text, 'Dạ FarmBase xin gửi báo giá ạ');
  assert.equal(graphWrites[0].path, '/v27.0/111/messages');
  assert.deepEqual(JSON.parse(graphWrites[0].params.recipient), { id: '950' });
  assert.ok(await wait(() => hookHits.some((h) => h.path === '/hook-ok' && h.body.type === 'message.sent')));
  assert.equal(hookHits.find((h) => h.body.type === 'message.sent').body.data.message.source, 'api');
  r = await ax(ik, `/api/v1/conversations/${convId}?after_id=${lastId}`);
  assert.deepEqual(r.data.messages.map((m) => m.direction), ['out']);
  // MCP
  r = await ax(ik, '/api/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'reply_conversation', arguments: { id: convId, text: 'Anh cần thêm gì cứ nhắn em ạ' } } });
  assert.ok(!r.data.result.isError, JSON.stringify(r.data));
  // Quá 24 giờ, Trang ngoài phạm vi mã
  sql(`UPDATE social_conversations SET last_in_at = ${Math.floor(t0 / 1000) - 90000} WHERE id = ${convId}`);
  assert.equal((await ax(ik, `/api/v1/conversations/${convId}/reply`, { text: 'Còn đó không ạ' })).data.code, 'window_closed');
  // Tắt quyền tin nhắn
  assert.equal((await owner.req(`/api/api-keys/${ikId}`, { method: 'PATCH', body: { inbox: false } })).status, 200);
  assert.equal((await ax(ik, '/api/v1/conversations')).status, 403);

  // Tạm dừng, xóa webhook
  r = await owner.req(`/api/webhooks/${okId}`, { method: 'PATCH', body: { active: false } });
  assert.equal(r.data.webhook.active, false);
  hookHits.length = 0;
  await fbHook({ object: 'page', entry: [{ id: '111', messaging: [{ sender: { id: '950' }, recipient: { id: '111' }, timestamp: Date.now(), message: { mid: 'mid.wh2', text: 'Alo' } }] }] });
  await new Promise((ok) => setTimeout(ok, 600));
  assert.ok(!hookHits.some((h) => h.path === '/hook-ok'), 'webhook tạm dừng không nhận');
  r = await owner.req(`/api/webhooks/${okId}/rotate`, { method: 'POST' });
  assert.ok(r.data.secret.startsWith('whsec_') && r.data.secret !== secret);
  for (const id of [failId, bId]) assert.equal((await owner.req(`/api/webhooks/${id}`, { method: 'DELETE' })).status, 200);
  r = await owner.req('/api/webhooks');
  assert.deepEqual(r.data.items.map((w) => w.id), [okId]);
  r = await owner.req('/api/audit?summary=0');
  assert.ok(['webhook_created', 'webhook_tested', 'webhook_deleted', 'api_key_updated'].every((a) => r.data.entries.some((e) => e.action === a)));
  step('webhook đi: chữ ký HMAC, lọc Trang và sự kiện, gửi thử, gửi lại khi lỗi, không báo trùng, tạm dừng; API đọc và trả lời tin nhắn khi mã bật quyền tin nhắn');
}

// 10f4. Liên kết đã có bài ở Fanpage nào; gợi ý giờ đăng còn trống 5 ngày tới
{
  r = await owner.req('/api/content', { method: 'POST', body: { page_ids: ['111'], message: 'Bài thử chia sẻ tin.\n\nNguồn: Báo Thử - https://example.test/tin-chia-se-a/', action: 'draft' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  r = await owner.req('/api/content/shared');
  assert.equal(r.status, 200);
  const sh = r.data.items['https://example.test/tin-chia-se-a'];
  assert.ok(sh && sh[0].page_id === '111' && sh[0].page_name, JSON.stringify(r.data.items));
  r = await owner.req('/api/content/free-slots?page_ids=111&days=5&n=3');
  assert.equal(r.status, 200);
  assert.equal(r.data.slots.length, 3, JSON.stringify(r.data));
  const nowT = Math.floor(Date.now() / 1000);
  assert.ok(r.data.slots.every((x) => x.at > nowT + 1500 && x.at <= nowT + 5 * 86400 + 60), JSON.stringify(r.data.slots));
  const first = r.data.slots[0].at;
  r = await owner.req('/api/content', { method: 'POST', body: { page_ids: ['111'], message: 'Bài thử chiếm khung giờ trống đầu tiên', scheduled_at: first, action: 'draft' } });
  assert.equal(r.status, 201);
  r = await owner.req('/api/content/free-slots?page_ids=111&days=5&n=3');
  assert.ok(!r.data.slots.some((x) => Math.abs(x.at - first) < 90 * 60), 'khung đã có bài không còn gợi ý');
  assert.deepEqual((await owner.req('/api/content/free-slots?page_ids=khong-co')).data.slots, []);
  step('liên kết đã có bài ở Fanpage nào, gợi ý 3 khung giờ còn trống trong 5 ngày tới');
}

// 10f5. Yêu cầu thiết kế theo ngày: nhân sự gửi prompt, zip tài nguyên, zip mẫu; Cowork nhận, giao; giới hạn số lần theo nhân sự
{
  const cw = (key, path, opts = {}) => fetch(`${BASE}${path}`, { method: opts.method || 'GET', headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(opts.type ? { 'content-type': opts.type } : opts.body ? { 'content-type': 'application/json' } : {}) }, body: opts.raw || (opts.body ? JSON.stringify(opts.body) : undefined) });
  const cj = async (...a) => { const x = await cw(...a); return { status: x.status, data: await x.json() }; };
  const zip = Buffer.from('504b0506000000000000000000000000000000000000', 'hex'); // zip rỗng hợp lệ
  const putZip = (who, id, type, name = 'tai-nguyen.zip', body = zip) => fetch(`${BASE}/api/design-requests/${id}/zip?type=${type}&name=${encodeURIComponent(name)}`, { method: 'PUT', headers: { cookie: who.cookie, origin: BASE, 'content-type': 'application/zip' }, body }).then(async (x) => ({ status: x.status, data: await x.json() }));
  r = await owner.req('/api/design-requests?mine=1');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.quota.on && r.data.quota.limit === 5 && r.data.quota.left === 5 && r.data.quota.times.join() === '11:30,14:30', JSON.stringify(r.data.quota));
  assert.ok((await owner.req('/api/auth/me')).data.user.design_req.on, 'Chủ hệ thống mặc định bật');
  r = await owner.req('/api/design-requests', { method: 'POST', body: { page_id: '111', kind: 'image', want: 2, prompt: 'ngắn' } });
  assert.equal(r.status, 400, 'prompt quá ngắn');
  r = await owner.req('/api/design-requests', { method: 'POST', body: { page_id: '111', kind: 'image', want: 2, prompt: 'Ảnh 4:5 vườn sầu riêng buổi sáng, tiêu đề Ghi nhật ký mỗi ngày' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const rid = r.data.id;
  assert.match(r.data.code, /^YC-\d{4}$/);
  assert.equal((await putZip(owner, rid, 'resource', 'anh.png')).status, 400, 'chỉ nhận .zip');
  r = await putZip(owner, rid, 'resource');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await putZip(owner, rid, 'sample', 'mau.zip')).status, 200);
  r = await owner.req('/api/design-requests?mine=1');
  assert.equal(r.data.quota.left, 5, 'bản nháp chưa tính lần');
  const key = (await owner.req('/api/cowork-keys', { method: 'POST', body: { name: 'Mac yêu cầu thiết kế' } })).data.key;
  assert.match(key, /^fbc_/);
  r = await cj(key, '/api/cowork/requests');
  assert.ok(!r.data.items.some((x) => x.id === rid), 'bản nháp chưa đến Cowork');
  r = await owner.req(`/api/design-requests/${rid}/send`, { method: 'POST' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.quota.left, 4);
  assert.equal((await owner.req(`/api/design-requests/${rid}/send`, { method: 'POST' })).status, 409, 'không gửi lại 2 lần');
  assert.equal((await cj(null, '/api/cowork/requests')).status, 401);
  assert.equal((await owner.req('/api/cowork/requests')).status, 401, 'cookie không dùng cho API Cowork');
  r = await cj(key, '/api/cowork/requests');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const it = r.data.items.find((x) => x.id === rid);
  assert.ok(it && it.has_resource && it.has_sample && it.page.id === '111' && it.excerpt.includes('sầu riêng'), JSON.stringify(r.data));
  r = await cj(key, `/api/cowork/requests/${rid}`);
  assert.ok(r.data.resource_zip_url && r.data.sample_zip_url && r.data.brand.colors.primary === '#084C46' && r.data.request.prompt.includes('nhật ký'), JSON.stringify(r.data).slice(0, 300));
  let z = await cw(key, `/api/cowork/requests/${rid}/zip/resource`);
  assert.equal(z.status, 200);
  assert.equal(Buffer.from(await z.arrayBuffer()).length, zip.length, 'tải đúng file zip');
  z = await fetch(`${BASE}/api/design-requests/${rid}/zip/sample`, { headers: { cookie: owner.cookie } });
  assert.equal(z.status, 200, 'nhân sự tải lại zip mẫu');
  assert.equal((await cj(key, `/api/cowork/requests/${rid}/files?label=A`, { method: 'POST', raw: png, type: 'image/png' })).status, 409, 'phải nhận việc trước');
  assert.equal((await cj(key, `/api/cowork/requests/${rid}/claim`, { method: 'POST' })).status, 200);
  assert.equal((await owner.req(`/api/design-requests/${rid}/cancel`, { method: 'POST' })).status, 409, 'Cowork đang làm thì không hủy');
  assert.equal((await cj(key, `/api/cowork/requests/${rid}/submit`, { method: 'POST', body: { note: 'x' } })).status, 400, 'chưa có file');
  r = await cj(key, `/api/cowork/requests/${rid}/files?label=A&note=${encodeURIComponent('Ảnh Pexels')}`, { method: 'POST', raw: png, type: 'image/png' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.media.page_id, '111', 'vào Kho ảnh của Trang');
  r = await cj(key, `/api/cowork/requests/${rid}/submit`, { method: 'POST', body: { note: 'Ảnh thật vườn sầu riêng, chữ vàng.' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.req('/api/design-requests?mine=1');
  let mine = r.data.items.find((x) => x.id === rid);
  assert.ok(mine.status === 'da_giao' && mine.files.length === 1 && mine.files[0].label === 'A' && mine.worker_note.includes('vườn') && mine.resource.name === 'tai-nguyen.zip', JSON.stringify(mine));
  r = await owner.req(`/api/design-requests/${rid}/revise`, { method: 'POST', body: { note: 'Đổi tiêu đề sang màu trắng', want: 1 } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.quota.left, 3, 'yêu cầu sửa tính 1 lần');
  r = await cj(key, '/api/cowork/requests');
  assert.ok(r.data.items.some((x) => x.id === rid && x.round === 2 && x.request_note.includes('màu trắng')), JSON.stringify(r.data.items));
  assert.equal((await cj(key, `/api/cowork/requests/${rid}/claim`, { method: 'POST' })).status, 200);
  assert.equal((await cj(key, `/api/cowork/requests/${rid}/release`, { method: 'POST', body: { reason: 'Thiếu ảnh nguồn phù hợp' } })).status, 200);
  r = await owner.req('/api/design-requests?mine=1');
  mine = r.data.items.find((x) => x.id === rid);
  assert.ok(mine.status === 'huy' && mine.worker_note.includes('Thiếu ảnh'), JSON.stringify(mine));

  // Biên tập mặc định tắt; Chủ hệ thống bật, đặt 1 lần/ngày
  r = await viewer.req('/api/design-requests');
  assert.ok(r.status === 200 && !r.data.quota.on, JSON.stringify(r.data));
  r = await viewer.req('/api/design-requests', { method: 'POST', body: { kind: 'image', want: 1, prompt: 'Ảnh thử của biên tập viên' } });
  assert.equal(r.status, 403, 'chưa bật thì không gửi được');
  const edId = (await owner.req('/api/users')).data.users.find((u) => u.email === 'bientap@example.test').id;
  assert.equal((await viewer.req(`/api/users/${edId}`, { method: 'PATCH', body: { design_req: { on: true, limit: 9 } } })).status, 403);
  r = await owner.req(`/api/users/${edId}`, { method: 'PATCH', body: { design_req: { on: true, limit: 1 } } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.req('/api/users');
  assert.deepEqual(r.data.users.find((u) => u.id === edId).design_req, { on: true, limit: 1 });
  r = await viewer.req('/api/design-requests', { method: 'POST', body: { page_id: '111', kind: 'video', want: 1, prompt: 'Video thử Trang không được giao' } });
  assert.ok([400, 404].includes(r.status), 'không gắn Trang không được giao');
  r = await viewer.req('/api/design-requests', { method: 'POST', body: { page_id: '222', kind: 'video', want: 1, prompt: 'Video 9:16 giới thiệu nhật ký điện tử' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const vid = r.data.id;
  assert.equal((await viewer.req(`/api/design-requests/${vid}/send`, { method: 'POST' })).status, 200);
  r = await viewer.req('/api/design-requests', { method: 'POST', body: { kind: 'image', want: 1, prompt: 'Lần thứ hai trong ngày của biên tập' } });
  assert.equal(r.status, 429, 'quá số lần trong ngày: ' + JSON.stringify(r.data));
  assert.equal((await viewer.req('/api/design-requests')).data.quota.left, 0);
  assert.equal((await viewer.req(`/api/design-requests/${rid}/cancel`, { method: 'POST' })).status, 404, 'không hủy yêu cầu của người khác');
  r = await viewer.req('/api/design-requests');
  assert.ok(!r.data.can_all && r.data.items.every((x) => x.user.id === edId), 'biên tập chỉ thấy yêu cầu của mình');
  r = await owner.req('/api/design-requests');
  assert.ok(r.data.can_all && r.data.items.some((x) => x.id === vid), 'Chủ hệ thống thấy tất cả');
  assert.equal((await viewer.req(`/api/design-requests/${vid}/cancel`, { method: 'POST' })).status, 200);
  r = await cj(key, '/api/cowork/requests');
  assert.ok(!r.data.items.some((x) => x.id === vid), 'đã hủy thì không đến Cowork');
  r = await owner.req('/api/audit?summary=0');
  assert.ok(['design_req_sent', 'design_req_revise', 'design_req_cancelled', 'cowork_req_delivered', 'cowork_req_released'].every((a) => r.data.entries.some((e) => e.action === a)), 'ghi nhật ký yêu cầu thiết kế');
  step('yêu cầu thiết kế: gửi prompt kèm zip, Cowork nhận, tải hình, giao, yêu cầu sửa, trả việc, giới hạn số lần theo nhân sự, đúng quyền');
}

// 10g. Kho ảnh, video theo Fanpage; chọn model Claude; tương tác 7/15/30 ngày; cân chỉnh tỷ trọng; thay bộ mẫu
{
  const up = (who, q) => fetch(`${BASE}/api/media?${new URLSearchParams(q)}`, { method: 'POST', headers: { cookie: who.cookie, origin: BASE, 'content-type': 'image/png' }, body: png }).then(async (x) => ({ status: x.status, data: await x.json() }));
  r = await owner.req('/api/topics?page_id=111');
  const sub1 = r.data.topics[0].children[0].id;
  r = await up(owner, { name: 'tem-qr.png', page_id: '111', topic_id: sub1, source: 'ai', note: 'prompt fb-03' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const m1 = r.data.media;
  assert.equal(m1.page_id, '111'); assert.equal(m1.topic_id, sub1); assert.equal(m1.source, 'ai');
  r = await up(viewer, { name: 'x.png', page_id: '111' });
  assert.equal(r.status, 404, 'không tải vào kho Trang không được giao');
  r = await owner.req('/api/media?page_id=111');
  assert.ok(r.data.items.some((x) => x.id === m1.id && x.topic_title && x.note === 'prompt fb-03'), JSON.stringify(r.data));
  r = await viewer.req('/api/media?page_id=111');
  assert.equal(r.status, 404, 'biên tập không xem kho Trang không được giao');
  r = await owner.req('/api/media?page_id=111&source=ai');
  assert.equal(r.data.items.filter((x) => !x.note.startsWith('Cowork')).length, 1);
  r = await owner.req(`/api/media/${m1.id}`, { method: 'PATCH', body: { name: 'Tem QR sầu riêng', note: 'đã sửa' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.req('/api/content', { method: 'POST', body: { page_ids: ['111'], message: 'Bài có ảnh từ kho', media_ids: [m1.id] } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  r = await owner.req('/api/media?page_id=111&q=Tem%20QR');
  assert.equal(r.data.items[0].used.length, 1, 'biết file đang dùng ở bài nào');
  r = await owner.req(`/api/media/${m1.id}`, { method: 'DELETE' });
  assert.equal(r.status, 409, 'không xóa file đang dùng trong bài');
  const m2 = (await up(owner, { name: 'xoa.png', page_id: '111' })).data.media;
  r = await viewer.req(`/api/media/${m2.id}`, { method: 'DELETE' });
  assert.equal(r.status, 403, 'biên tập không xóa file');
  r = await owner.req(`/api/media/${m2.id}`, { method: 'DELETE' });
  assert.equal(r.status, 200);
  // Chọn model Claude (chỉ Chủ hệ thống)
  r = await owner.req('/api/assistant/models', { method: 'PUT', body: { write: 'claude-haiku-5-5', fast: 'claude-haiku-5-5', cheap: 'claude' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.models.cheap, 'claude');
  r = await owner.req('/api/assistant/models', { method: 'PUT', body: { write: 'gpt-5', fast: 'claude-haiku-5-5' } });
  assert.equal(r.status, 400);
  r = await viewer.req('/api/assistant/models', { method: 'PUT', body: { write: 'claude-opus-5-5', fast: 'claude-haiku-5-5' } });
  assert.equal(r.status, 403);
  r = await owner.req('/api/assistant?page_id=111');
  assert.equal(r.data.model_choices.length, 3);
  assert.ok(r.data.can_models);
  // Tương tác bài đã đăng 7, 15, 30 ngày (Facebook giả)
  assert.deepEqual(r.data.engagement.windows.map((w) => w.days), [7, 15, 30], JSON.stringify(r.data.engagement));
  assert.ok(r.data.engagement.windows[2].posts >= 1, 'đọc được bài 30 ngày');
  assert.ok(r.data.engagement.windows[2].views > 0 && r.data.engagement.items.some((p) => p.views > 0), 'tương tác 30 ngày có lượt xem');
  assert.ok(r.data.engagement.top.length >= 1);
  // Phân loại từng bài: gắn chủ đề, đoán theo từ khóa, chia sẻ tin báo, khác (đăng thẳng trên Facebook hay soạn trên hệ thống), đổi ảnh (không tính)
  const eg = r.data.engagement;
  assert.ok(eg.extra && Array.isArray(eg.items), JSON.stringify(eg));
  assert.equal(eg.items.length, eg.total);
  assert.ok(eg.items.every((p) => ['topic', 'guess', 'share', 'other', 'profile'].includes(p.cls)), JSON.stringify(eg.items));
  const nTopic = eg.topics.reduce((x, t) => x + t.posts, 0);
  assert.equal(nTopic + eg.extra.share.posts + eg.extra.other.posts + eg.extra.profile, eg.total, 'mỗi bài thuộc đúng một nhóm');
  assert.equal(eg.evaluated, eg.total - eg.extra.profile);
  // Đề xuất cân chỉnh tỷ trọng: chấp nhận thì đổi tỷ trọng chủ đề cha
  const tops = (await owner.req('/api/topics?page_id=111')).data.topics;
  const shares = tops.map((t, i) => ({ topic_id: t.id, share: i === 0 ? t.share + 5 : i === 1 ? t.share - 5 : t.share, title: t.title, old: t.share }));
  sql(`INSERT INTO social_topic_suggestions (page_id, topic_id, action, payload, reason, created_at) VALUES ('111', ${tops[0].id}, 'update', '${JSON.stringify({ shares }).replace(/"/g, '\\"')}', 'thu', ${nowS()})`);
  r = await owner.req('/api/topics/suggestions?page_id=111');
  const sh = r.data.items.find((x) => Array.isArray(x.payload.shares));
  assert.ok(sh, JSON.stringify(r.data));
  r = await owner.req(`/api/topics/suggestions/${sh.id}/accept`, { method: 'POST' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.req('/api/topics?page_id=111');
  assert.equal(r.data.topics[0].share, tops[0].share + 5, 'đã cân chỉnh tỷ trọng');
  // Thay bằng bộ mẫu mới nhất
  r = await viewer.req('/api/topics/seed', { method: 'POST', body: { page_id: '222', template: 'farmbase', replace: true } });
  assert.equal(r.status, 403);
  r = await owner.req('/api/topics/seed', { method: 'POST', body: { page_id: '111', template: 'farmbase', replace: true } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.req('/api/topics?page_id=111');
  assert.equal(r.data.topics.length, 5);
  assert.equal(r.data.topics[0].title, 'Truy xuất nguồn gốc: minh bạch từ gốc');
  assert.equal(r.data.topics[0].share, 40);
  assert.ok(r.data.brief.includes('TRỌNG TÂM'), 'hồ sơ Fanpage theo bộ mẫu mới');
  r = await owner.req('/api/media?page_id=111');
  assert.equal(r.data.items.find((x) => x.id === m1.id).topic_id, null, 'file vẫn còn, bỏ gắn chủ đề cũ');
  // Đã bỏ tính năng đề xuất prompt mới (31/12/2026): không còn nút, không còn đường dẫn; Prompt bổ sung đã duyệt vẫn giữ
  assert.equal((await owner.req('/api/assistant/prompts/suggest', { method: 'POST' })).status, 404);
  r = await owner.req('/api/assistant?page_id=111');
  assert.equal(r.data.prompt_suggestions, undefined);
  assert.deepEqual(r.data.prompt_extra.map((x) => x.id), ['bs-01']);
  step('kho ảnh, video theo Fanpage, chọn model Claude, tương tác 7/15/30 ngày, cân chỉnh tỷ trọng, thay bộ mẫu');
}

// Kho có hơn 100 file và lịch đăng gắn hơn 100 file: D1 chỉ nhận tối đa 100 tham số mỗi câu lệnh,
// nên danh sách id phải chia nhỏ (lỗi thật 09/12/2026: Kho ảnh, video báo "Lỗi hệ thống" khi Trang có 138 file).
{
  const up = (i) => fetch(`${BASE}/api/media?name=nhieu-${i}.png&page_id=111`, { method: 'POST', headers: { cookie: owner.cookie, origin: BASE, 'content-type': 'image/png' }, body: png }).then((x) => x.json());
  const many = [];
  for (let i = 0; i < 125; i += 25) many.push(...(await Promise.all(Array.from({ length: 25 }, (_, k) => up(i + k)))).map((x) => x.media.id));
  for (let i = 0; i < 110; i += 10) {
    r = await owner.req('/api/content', { method: 'POST', body: { page_ids: ['111'], message: `Album nhiều ảnh ${i}`, media_ids: many.slice(i, i + 10), action: 'draft' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  }
  r = await owner.req('/api/media?page_id=111');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.items.length >= 125, 'hiện đủ file khi kho hơn 100 file');
  assert.equal(r.data.items.filter((m) => m.used.length).length >= 110, true, 'biết file nào đã gắn bài');
  r = await owner.req('/api/content');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.items.filter((c) => c.media?.length === 10).length >= 11, 'lịch đăng hiện ảnh của bài khi tổng hơn 100 file');
  // Dọn bài thử để không đẩy bài khác khỏi lịch đăng ở bước giao diện
  sql("DELETE FROM social_content WHERE message LIKE 'Album nhiều ảnh %'; DELETE FROM social_media WHERE name LIKE 'nhieu-%';");
  step('kho ảnh, video hơn 100 file, lịch đăng gắn hơn 100 file');
}

// Kênh vệ tinh: tạo kênh mẫu, tài khoản, video, ghi nhận đăng, liên kết rút gọn đếm lượt bấm, đúng quyền
{
  r = await viewer.req('/api/satellite/seed', { method: 'POST', body: {} });
  assert.equal(r.status, 403, 'biên tập không tạo kênh');
  r = await owner.req('/api/satellite/seed', { method: 'POST', body: {} });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const chId = r.data.id;
  r = await owner.req('/api/satellite/seed', { method: 'POST', body: {} });
  assert.equal(r.status, 409, 'không tạo trùng kênh mẫu');
  r = await owner.req(`/api/satellite/channels/${chId}/accounts`, { method: 'POST', body: { platform: 'facebook', name: 'Cô Pham Chú Bây', url: 'https://www.facebook.com/copham.chubay', page_id: '111', followers: '1.200' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const fbAcc = r.data.id;
  r = await owner.req(`/api/satellite/channels/${chId}/accounts`, { method: 'POST', body: { platform: 'tiktok', name: '@cophamchubay', url: 'javascript:alert(1)' } });
  assert.equal(r.status, 400, 'chặn link không phải http(s)');
  r = await owner.req(`/api/satellite/channels/${chId}/accounts`, { method: 'POST', body: { platform: 'tiktok', name: '@cophamchubay', url: 'https://www.tiktok.com/@cophamchubay' } });
  assert.equal(r.status, 201);
  r = await viewer.req(`/api/satellite/channels/${chId}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.items.length, 6, 'kênh mẫu có 6 video V10–V15');
  assert.equal(r.data.channel.pillars.length, 8);
  assert.equal(r.data.accounts.find((a) => a.id === fbAcc).followers, 1200);
  const v10 = r.data.items.find((i) => i.code === 'V10');
  r = await viewer.req(`/api/satellite/channels/${chId}/items`, { method: 'POST', body: { code: 'V16', title: 'Đúng hay sai: tưới đêm làm thối rễ?', pillar: 1, status: 'cho_dang', plan_date: '2026-12-14', style: 'Gameshow' } });
  assert.equal(r.status, 201, 'biên tập thêm được video');
  const v16 = r.data.id;
  r = await viewer.req(`/api/satellite/items/${v10.id}/posts`, { method: 'POST', body: { account_id: fbAcc, url: 'https://www.facebook.com/reel/123', posted_date: '2026-12-08', views: '2.400', comments: 18, shares: 9, follows: 30 } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const postId = r.data.id;
  r = await viewer.req(`/api/satellite/posts/${postId}`, { method: 'PATCH', body: { views: 5000, comments: 30, shares: 20 } });
  assert.equal(r.status, 200);
  r = await viewer.req(`/api/satellite/items/${v16}`, { method: 'DELETE' });
  assert.equal(r.status, 403, 'biên tập không xóa video');
  r = await viewer.req(`/api/satellite/channels/${chId}/links`, { method: 'POST', body: { item_id: v10.id, platform: 'facebook', label: 'V10 Reels' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const link = r.data.link;
  assert.ok(link.short_url.endsWith(`/r/${link.code}`));
  r = await fetch(`${BASE}/r/${link.code}`, { redirect: 'manual', headers: { 'user-agent': 'facebookexternalhit/1.1' } });
  assert.equal(r.status, 302, 'trình đọc link vẫn được chuyển hướng');
  r = await fetch(`${BASE}/r/${link.code}`, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (iPhone) Mobile Safari' } });
  assert.equal(r.status, 302);
  const loc = new URL(r.headers.get('location'));
  assert.equal(loc.origin, BASE, 'trang đích mặc định là trang chủ hệ thống');
  assert.equal(loc.searchParams.get('utm_campaign'), 'co-pham-chu-bay');
  assert.equal(loc.searchParams.get('utm_medium'), 'facebook');
  assert.equal(loc.searchParams.get('utm_content'), `video-${v10.id}`);
  r = await fetch(`${BASE}/r/khongco`, { redirect: 'manual' });
  assert.equal(r.status, 404);
  r = await owner.req(`/api/satellite/channels/${chId}`);
  const v10b = r.data.items.find((i) => i.id === v10.id);
  assert.equal(v10b.status, 'da_dang', 'ghi nhận đăng thì video chuyển sang Đã đăng');
  assert.equal(v10b.stats.views, 5000);
  assert.equal(v10b.stats.eng_per_1k, 10);
  assert.equal(v10b.stats.follows, 30, 'sửa số liệu giữ các số không gửi lên');
  assert.equal(r.data.links[0].clicks, 1, 'chỉ đếm lượt bấm của người thật');
  assert.equal(r.data.totals.clicks_7, 1);
  assert.equal(r.data.pillars[0].pillar, 1);
  r = await owner.req('/api/satellite');
  assert.equal(r.data.channels[0].totals.views, 5000);
  r = await owner.req('/api/satellite/items?from=2026-12-01&days=35');
  assert.ok(r.data.items.some((i) => i.code === 'V16' && i.plan_date === '2026-12-14'), 'lịch video có V16');
  assert.ok(r.data.items.some((i) => i.code === 'V11' && !i.plan_date), 'lịch có video chưa xếp ngày');
  r = await owner.req('/api/satellite/channels', { method: 'POST', body: { name: 'Kênh thử', landing_url: 'http://localhost:8790/dich-vu', pillars: 'Trụ A\nTrụ B' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const ch2 = r.data.id;
  r = await viewer.req(`/api/satellite/channels/${ch2}`, { method: 'DELETE' });
  assert.equal(r.status, 403);
  r = await owner.req(`/api/satellite/channels/${ch2}`, { method: 'DELETE' });
  assert.equal(r.status, 200);
  r = await owner.req('/api/audit');
  assert.ok(r.data.entries.some((a) => a.action === 'sat_link_added'), 'ghi nhật ký');
  step('kênh vệ tinh: kênh mẫu, video, số liệu, liên kết đếm lượt bấm, quyền');
}

// Theo dõi đối thủ: danh sách ban đầu, link Ad Library, dán link, AI phân tích, tự lấy website và tin báo, tổng hợp, đúng quyền
{
  r = await owner.req('/api/competitors');
  assert.equal(r.status, 200);
  assert.equal(r.data.competitors.length, 11, 'có sẵn 11 đối thủ');
  const base = r.data.competitors.find((c) => c.name.startsWith('Base EUDR'));
  assert.ok(base.ad_library_url.includes('view_all_page_id=61596268044776') && base.ad_library_url.includes('country=VN'));
  const qc = r.data.competitors.find((c) => c.name === 'Qcert');
  assert.ok(qc.ad_library_url.includes('q=Qcert'), 'chưa có mã Trang thì tìm theo từ khóa');
  // Mẫu ghi nhận ngày cố định 24/11/2026: xem 365 ngày để kiểm thử không hỏng khi quá 30 ngày.
  const old = await owner.req('/api/competitors?days=365');
  assert.ok(old.data.items.some((i) => i.url === 'https://www.facebook.com/ads/library/?id=1131153172655563'), 'có quảng cáo ghi nhận 24/11');
  r = await viewer.req('/api/competitors', { method: 'POST', body: { name: 'Đối thủ thử' } });
  assert.equal(r.status, 403, 'biên tập không thêm đối thủ');
  r = await owner.req('/api/competitors', { method: 'POST', body: { name: 'Đối thủ thử', kind: 'Phần mềm', fb_url: 'https://www.facebook.com/profile.php?id=100012345678', website: 'http://localhost:8791/site', keywords: 'Đối thủ thử' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const cid = r.data.id;
  // Biên tập dán link mẫu quảng cáo kèm nội dung: AI phân tích; dán lại không trùng
  r = await viewer.req(`/api/competitors/${cid}/items`, { method: 'POST', body: { url: 'https://www.facebook.com/ads/library/?id=987654321012&utm_source=x', text: 'Đăng ký ngay để được tư vấn hồ sơ mã vùng trồng miễn phí trước vụ sầu riêng.', started: '2026-11-20' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.kind, 'ad'); assert.equal(r.data.ai, true);
  r = await viewer.req(`/api/competitors/${cid}/items`, { method: 'POST', body: { url: 'https://m.facebook.com/ads/library/?id=987654321012' } });
  assert.equal(r.data.updated, true, 'không lưu trùng');
  r = await viewer.req(`/api/competitors/${cid}/items`, { method: 'POST', body: { url: 'https://www.facebook.com/ads/library/?q=abc' } });
  assert.equal(r.status, 400, 'link Ad Library thiếu mã mẫu quảng cáo');
  r = await viewer.req(`/api/competitors/${cid}/items`, { method: 'POST', body: { url: 'https://www.facebook.com/doithu/posts/pfbid0abc?__cft__=x' } });
  assert.equal(r.data.kind, 'post');
  // Tự lấy: bài website (RSS) và tin báo nhắc tên đối thủ
  r = await viewer.req('/api/competitors/fetch', { method: 'POST', body: { competitor_id: cid } });
  assert.equal(r.status, 403);
  r = await owner.req('/api/competitors/fetch', { method: 'POST', body: { competitor_id: cid } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.total, 4, r.data.log.join('\n'));
  r = await owner.req('/api/competitors/fetch', { method: 'POST', body: { competitor_id: cid } });
  assert.equal(r.data.total, 0, 'lần sau không thêm trùng');
  // Cập nhật tất cả: chạy theo ngân sách lượt gọi ra ngoài, website không có RSS được đánh dấu để không dò lại mỗi ngày
  r = await owner.req('/api/competitors/fetch', { method: 'POST', body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(typeof r.data.left === 'number');
  r = await viewer.req(`/api/competitors?competitor_id=${cid}`);
  const its = r.data.items;
  assert.deepEqual([...new Set(its.map((i) => i.kind))].sort(), ['ad', 'article', 'news', 'post']);
  const ad = its.find((i) => i.kind === 'ad');
  assert.equal(ad.url, 'https://www.facebook.com/ads/library/?id=987654321012');
  assert.ok(ad.angle.length > 5, 'AI rút góc tiếp cận');
  assert.ok(its.filter((i) => i.kind === 'article').every((i) => i.url.startsWith('http://localhost:8791/bai/')));
  assert.equal(r.data.competitors.find((c) => c.id === cid).ad_library_url.includes('view_all_page_id=100012345678'), true);
  r = await owner.req('/api/competitors/analyze', { method: 'POST', body: { days: 7 } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.report.summary && r.data.report.ideas.length);
  r = await viewer.req(`/api/competitors/items/${ad.id}`, { method: 'DELETE' });
  assert.equal(r.status, 403);
  r = await owner.req(`/api/competitors/${cid}`, { method: 'PATCH', body: { active: false } });
  assert.equal(r.status, 200);
  r = await owner.req('/api/competitors');
  assert.equal(r.data.competitors.find((c) => c.id === cid).active, false);
  assert.ok(r.data.report, 'lưu bản tổng hợp');
  // Video tham khảo YouTube: tách Clip, Shorts; không trùng; AI rút ý tưởng; từ khóa chỉ Quản lý sửa
  r = await viewer.req('/api/videos/fetch', { method: 'POST' });
  assert.equal(r.status, 403);
  r = await owner.req('/api/videos/keywords', { method: 'PUT', body: { keywords: 'mã số vùng trồng, FarmBase' } });
  assert.deepEqual(r.data.keywords, ['mã số vùng trồng', 'FarmBase']);
  r = await owner.req('/api/videos/fetch', { method: 'POST' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.total, 3, r.data.log.join('\n'));
  assert.equal(r.data.ideas, 0, 'không dùng AI cho video');
  assert.ok(r.data.log.includes('Bỏ qua 1 video không phải tiếng Việt'), r.data.log.join('\n'));
  r = await owner.req('/api/videos/fetch', { method: 'POST' });
  assert.equal(r.data.total, 0, 'không lưu trùng');
  r = await viewer.req('/api/videos?kind=short');
  assert.deepEqual(r.data.items.map((v) => v.url), ['https://www.youtube.com/shorts/vid_short1']);
  assert.ok(!r.data.items[0].idea && r.data.items[0].views === 3400);
  r = await viewer.req('/api/videos/search', { method: 'POST', body: { q: 'mã số vùng trồng' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.items.map((v) => v.video_id), ['vid_clip1', 'vid_short1'], 'tìm YouTube bằng chữ');
  assert.equal(r.data.added, 0); assert.equal(r.data.left, 39);
  r = await viewer.req('/api/videos/search', { method: 'POST', body: { q: 'x' } });
  assert.equal(r.status, 400);
  r = await new Client().req('/api/videos/search', { method: 'POST', body: { q: 'GS1' } });
  assert.equal(r.status, 401);
  r = await viewer.req(`/api/videos?kind=clip&q=${encodeURIComponent('hội thảo')}`);
  assert.deepEqual(r.data.items.map((v) => v.video_id), ['vid_clip2'], 'lọc video đã lưu bằng chữ');
  r = await viewer.req('/api/videos?kind=clip&sort=views');
  assert.deepEqual(r.data.items.map((v) => v.video_id), ['vid_clip1', 'vid_clip2']);
  r = await viewer.req(`/api/videos/${r.data.items[0].id}`, { method: 'PATCH', body: { starred: true } });
  assert.equal(r.status, 200);
  r = await viewer.req('/api/videos?starred=1');
  assert.equal(r.data.items.length, 1);
  r = await viewer.req('/api/videos', { method: 'POST', body: { url: 'https://www.tiktok.com/@doithu/video/7312345678901234567?lang=vi', competitor_id: cid, note: 'TikTok 20 giây hỏi đáp mã vùng trồng' } });
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.kind, 'reel'); assert.equal(r.data.ai, false);
  r = await viewer.req('/api/videos', { method: 'POST', body: { url: 'https://www.tiktok.com/@doithu/video/7312345678901234567' } });
  assert.equal(r.data.updated, true, 'không lưu trùng');
  r = await viewer.req('/api/videos', { method: 'POST', body: { url: 'https://example.com/video' } });
  assert.equal(r.status, 400);
  r = await viewer.req(`/api/videos?kind=reel&competitor=${cid}`);
  assert.equal(r.data.items.length, 1); assert.equal(r.data.items[0].url, 'https://www.tiktok.com/@doithu/video/7312345678901234567');
  step('theo dõi đối thủ: 11 đối thủ có sẵn, link Ad Library, dán link không trùng, AI phân tích, tự lấy website và tin báo, tổng hợp, đúng quyền');
}

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
mkdirSync('test-output', { recursive: true });
const browser = await chromium.launch();
// Video mẫu (WebM, Chromium không có H.264) cho phần Video thành prompt; không có ffmpeg thì bỏ qua bước video
let sampleVideo = '';
try { execSync('ffmpeg -y -loglevel error -f lavfi -i testsrc=duration=3:size=320x240:rate=10 -c:v libvpx -b:v 200k test-output/mau-video.webm'); sampleVideo = 'test-output/mau-video.webm'; } catch { sampleVideo = ''; }
const errors = [];
for (const [label, viewport] of [['may-tinh', { width: 1366, height: 860 }], ['dien-thoai', { width: 390, height: 844 }]]) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  // Ảnh thử trỏ ra ngoài (example.com) không tải được trong môi trường kiểm thử: bỏ qua lỗi tải ảnh đó.
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL_CONNECTION_FAILED|ERR_NAME_NOT_RESOLVED/.test(m.text())) errors.push(`${label}: ${m.text()}`); });
  await page.goto(`${BASE}/prompt/`);
  await page.waitForSelector('#email');
  assert.ok(page.url().endsWith('/#/dang-nhap'), 'thư viện prompt: chưa đăng nhập thì về trang đăng nhập');
  await page.goto(BASE + '/');
  await page.waitForSelector('#email');
  await page.screenshot({ path: `test-output/${label}-dang-nhap.png`, fullPage: true });
  await page.fill('#email', ADMIN.email);
  await page.fill('#password', NEW_ADMIN_PW);
  await page.click('button.btn');
  await page.waitForSelector('.stat');
  for (const route of ['thiet-lap-ai', 'tong-quan', 'hop-thu', 'lich-dang', 'quy-dinh', 'fanpage', 'bai-dang', 'bao-cao', 'bao-cao-video', 'quang-cao', 'nguon-noi-dung', 'video-tham-khao', 'doi-thu', 'chu-de', 'tro-ly', 'kho-media', 'nhom-khach', 'anh-thanh-prompt', 'yeu-cau-thiet-ke', 'kenh-ve-tinh', 'lich-ve-tinh', 'nhan-vien', 'nhat-ky', 'ket-noi-api', 'tai-khoan']) {
    await page.goto(`${BASE}/#/${route}`);
    await page.waitForTimeout(['bai-dang', 'lich-dang', 'quang-cao', 'bao-cao', 'bao-cao-video', 'nguon-noi-dung', 'video-tham-khao', 'doi-thu', 'chu-de', 'tro-ly', 'kho-media', 'nhom-khach', 'yeu-cau-thiet-ke', 'kenh-ve-tinh', 'lich-ve-tinh'].includes(route) ? 1200 : 500);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `${label} ${route}: tràn ngang ${overflow}px`);
    await page.screenshot({ path: `test-output/${label}-${route}.png`, fullPage: true });
  }
  // Kênh vệ tinh: trang chi tiết từng thẻ
  {
    const chId = await page.evaluate(async () => (await (await fetch('/api/satellite')).json()).channels[0].id);
    for (const tab of ['video', 'link', 'acc', 'plan']) {
      await page.goto(`${BASE}/#/tong-quan`);
      await page.goto(`${BASE}/#/kenh-ve-tinh?id=${chId}`);
      await page.waitForSelector('[data-stab]');
      await page.click(`[data-stab="${tab}"]`);
      await page.waitForSelector(`[data-stab="${tab}"].on`);
      await page.waitForTimeout(300);
      const ov = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(ov <= 1, `${label} kênh vệ tinh ${tab}: tràn ngang ${ov}px`);
      await page.screenshot({ path: `test-output/${label}-kenh-ve-tinh-${tab}.png`, fullPage: true });
    }
    await page.click('[data-stab="video"]');
    await page.waitForSelector('[data-spadd]');
    await page.click('[data-spadd]');
    await page.waitForSelector('#sp-views');
    await page.screenshot({ path: `test-output/${label}-kenh-ve-tinh-so-lieu.png` });
    await page.keyboard.press('Escape');
  }
  // Thư viện prompt: trang độc lập, mở từ menu, email liên hệ điền từ máy chủ
  await page.goto(`${BASE}/prompt/`);
  await page.waitForSelector('.card');
  const lib = await page.evaluate(() => ({ cards: document.querySelectorAll('.card').length, token: document.body.innerText.includes('@@EMAIL@@') || JSON.stringify(window.PROMPTS).includes('@@EMAIL@@'), ct: JSON.stringify(window.PROMPTS).includes(window.__CT), overflow: document.documentElement.scrollWidth - window.innerWidth }));
  assert.ok(lib.cards > 20 && !lib.token && lib.ct && lib.overflow <= 1, `${label} thư viện prompt: ${JSON.stringify(lib)}`);
  await page.screenshot({ path: `test-output/${label}-thu-vien-prompt.png` });
  await page.goto(`${BASE}/huong-dan-api.html`);
  await page.waitForSelector('[data-email-row]:not([hidden])');
  const doc = await page.evaluate(() => ({ ov: document.documentElement.scrollWidth - window.innerWidth, copy: document.querySelectorAll('pre .copy').length, base: document.querySelector('pre code').textContent.includes(location.origin) }));
  assert.ok(doc.ov <= 1 && doc.copy > 10 && doc.base, `${label} hướng dẫn API: ${JSON.stringify(doc)}`);
  await page.screenshot({ path: `test-output/${label}-huong-dan-api.png`, fullPage: true });
  for (const f of ['chinh-sach-quyen-rieng-tu', 'xoa-du-lieu']) {
    await page.goto(`${BASE}/${f}.html`);
    const ov = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(ov <= 1, `${label} ${f}: tràn ngang ${ov}px`);
    await page.screenshot({ path: `test-output/${label}-${f}.png`, fullPage: true });
  }
  await page.goto(`${BASE}/#/bai-dang?trang=111`);
  await page.waitForSelector('#more');
  await page.click('#more');
  await page.waitForFunction(() => document.querySelectorAll('.post').length === 5);
  await page.screenshot({ path: `test-output/${label}-bai-dang-mot-trang.png`, fullPage: true });
  await page.goto(`${BASE}/#/lich-dang`);
  await page.waitForSelector('#new');
  await page.waitForSelector('.chip');
  // Bộ lọc, sắp xếp Lịch đăng: tìm chữ, sắp xếp, bỏ lọc; không tràn ngang
  const nAll = await page.locator('#cal .post').count();
  assert.ok(nAll >= 2, 'lịch đăng có bài');
  if (label === 'dien-thoai') assert.equal(await page.evaluate(() => document.querySelector('.calmore').open), false, 'điện thoại: bộ lọc thu gọn');
  await page.evaluate(() => { document.querySelector('.calmore').open = true; });
  await page.fill('#cfq', 'khongcobainaokhop-xyz');
  await page.waitForFunction(() => document.querySelector('#cal').textContent.includes('Không có bài nào khớp bộ lọc'));
  await page.click('#cfreset');
  await page.waitForFunction((n) => document.querySelectorAll('#cal .post').length === n, nAll);
  await page.selectOption('#cfsort', 'date_asc');
  const days = await page.locator('#cal h3.day').allTextContents();
  await page.selectOption('#cfsort', 'date_desc');
  const days2 = await page.locator('#cal h3.day').allTextContents();
  assert.deepEqual(days, [...days2].reverse(), 'sắp xếp ngày đăng đảo chiều');
  await page.selectOption('#cfmedia', 'has');
  await page.waitForTimeout(200);
  assert.ok((await page.locator('#cal .post').count()) <= nAll, 'lọc có hình');
  const ovf = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(ovf <= 1, `${label} lịch đăng bộ lọc: tràn ngang ${ovf}px`);
  await page.screenshot({ path: `test-output/${label}-lich-dang-bo-loc.png` });
  await page.click('#cfreset');
  await page.click('[data-view="month"]');
  await page.waitForSelector('.mgrid .mi2');
  const ovm = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(ovm <= 1, `${label} lịch tháng: tràn ngang ${ovm}px`);
  assert.ok((await page.locator('.mgrid .mt img').count()) >= 1, 'lịch tháng có ảnh bài đăng');
  await page.screenshot({ path: `test-output/${label}-lich-thang.png`, fullPage: true });
  await page.click('.mgrid .mi2');
  await page.waitForSelector('.post.flash');
  // Hành trình bài đăng: 3 mốc mỗi bài, không tràn ngang; nút trên thẻ bài mở hành trình riêng một bài
  await page.click('[data-view="timeline"]');
  await page.waitForSelector('#tl .story .stl');
  assert.equal(await page.locator('#tl .story').first().locator('.sstep').count(), 3);
  assert.ok((await page.locator('#tl .sstep.s-done').count()) >= 3, 'có mốc đã xong');
  assert.ok(await page.locator('#tl').textContent().then((x) => x.includes('Giờ đăng đọc từ Facebook')), 'có giờ đăng đọc từ Facebook');
  const ovt = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(ovt <= 1, `${label} hành trình: tràn ngang ${ovt}px`);
  await page.screenshot({ path: `test-output/${label}-lich-dang-hanh-trinh.png`, fullPage: true });
  await page.click('#tl [data-s-open]');
  await page.waitForSelector('.post.flash');
  await page.locator('.post.flash [data-c-story]').click();
  await page.waitForSelector('.modal .story .stl');
  await page.screenshot({ path: `test-output/${label}-lich-dang-hanh-trinh-mot-bai.png` });
  await page.click('.modal [data-close]');
  await page.click('#new');
  await page.waitForSelector('#cf');
  await page.click('#aibox summary');
  await page.check('input[name=pg][value="111"]');
  await page.check('input[name=pg][value="222"]');
  await page.fill('#msg', 'Mời bà con dự tập huấn');
  await page.waitForFunction(() => document.querySelectorAll('.pvar').length === 2 && document.querySelector('[data-var="111"]').value.includes('Hotline A') && document.querySelector('[data-var="222"]').value.startsWith('Mời'));
  assert.equal(await page.inputValue('[data-var="222"]'), 'Mời bà con dự tập huấn\n\nHotline B: 0922 000 222\n\n#FarmBase #TrangB');
  await page.screenshot({ path: `test-output/${label}-soan-bai.png`, fullPage: true });
  // Tạo prompt video từ nội dung bài: storyline, prompt, storyboard hiện trong khung soạn
  await page.fill('#msg', 'Một mã QR, xem cả hành trình vườn. Người mua quét QR là thấy vùng trồng, nhật ký canh tác và hình ảnh của lô sầu riêng.');
  await page.click('#mpbox summary');
  await page.click('[data-mp="video"]');
  await page.waitForSelector('[data-mpf="storyline"]');
  assert.ok((await page.inputValue('[data-mpf="media_prompt"]')).length > 40, 'có prompt video');
  const ovp = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(ovp <= 1, `${label} prompt video: tràn ngang ${ovp}px`);
  await page.locator('#mpout').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `test-output/${label}-soan-bai-prompt-video.png` });
  await page.keyboard.press('Escape');
  await page.click('[data-c-approve]');
  await page.waitForSelector('#apf');
  await page.screenshot({ path: `test-output/${label}-duyet-chon-trang.png` });
  await page.keyboard.press('Escape');
  await page.goto(`${BASE}/#/hop-thu`);
  await page.waitForSelector('.conv');
  await page.click('.conv');
  await page.waitForSelector('#rf');
  await page.screenshot({ path: `test-output/${label}-hop-thu-tro-chuyen.png` });
  await page.goto(`${BASE}/#/fanpage`);
  await page.waitForSelector('[data-auto]');
  await page.click('[data-auto]');
  await page.waitForSelector('#armsg');
  await page.screenshot({ path: `test-output/${label}-tu-tra-loi.png` });
  await page.keyboard.press('Escape');
  if (label === 'may-tinh') {
    // Form Nhân viên: tích Fanpage rồi lưu phải lưu đúng id Trang
    const ed = (await owner.req('/api/users')).data.users.find((u) => u.email === 'bientap@example.test');
    await page.goto(`${BASE}/#/nhan-vien`);
    await page.click(`[data-edit="${ed.id}"]`);
    await page.check('[data-pg][value="111"]');
    await page.click('#uf button.btn:not(.ghost)');
    await page.waitForSelector('#uf', { state: 'detached' });
    const after = (await owner.req('/api/users')).data.users.find((u) => u.id === ed.id);
    assert.deepEqual([...after.page_ids].sort(), ['111', '222'], 'form Nhân viên lưu đúng Fanpage được giao');
    await owner.req(`/api/users/${ed.id}`, { method: 'PATCH', body: { page_ids: ['222'] } });
    await page.goto(`${BASE}/#/fanpage`);
    await page.waitForSelector('[data-staff="111"]');
  }
  await page.click('[data-staff="111"]');
  await page.waitForSelector('[data-uid]');
  await page.screenshot({ path: `test-output/${label}-giao-nhan-vien.png` });
  await page.keyboard.press('Escape');
  // Chuyển trang nhanh: trang đang tải dở không được ghi đè hay báo lỗi lên trang mới
  for (const from of ['bao-cao', 'tro-ly', 'chu-de', 'kho-media']) {
    await page.evaluate((f) => { location.hash = '#/' + f; setTimeout(() => (location.hash = '#/fanpage'), 60); }, from);
    await page.waitForTimeout(2500);
    assert.equal(await page.locator('#view .alert.err').count(), 0, `${label}: ${from} → fanpage không báo lỗi`);
    assert.ok(await page.locator('#view [data-auto]').count() > 0, `${label}: ${from} → fanpage hiện đúng nội dung`);
  }
  await page.goto(`${BASE}/#/quang-cao?cd=7001`);
  await page.waitForSelector('.bars');
  await page.waitForTimeout(400);
  const ovc = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(ovc <= 1, `${label} chi tiết chiến dịch: tràn ngang ${ovc}px`);
  await page.screenshot({ path: `test-output/${label}-chi-tiet-chien-dich.png`, fullPage: true });
  await page.goto(`${BASE}/#/nguon-noi-dung`);
  await page.waitForSelector('[data-rew]');
  assert.equal(await page.inputValue('#ssel'), 'all', 'mặc định xem tất cả nguồn');
  assert.ok((await page.locator('.srcitem').count()) >= 5, 'gộp bài từ website và Fanpage');
  await page.fill('#skw', 'xyz khong co, bon phan');
  await page.waitForFunction(() => document.querySelectorAll('.srcitem').length === 1);
  assert.match(await page.textContent('.srccount'), /Có 1 bài khớp/);
  await page.screenshot({ path: `test-output/${label}-nguon-tu-khoa.png`, fullPage: true });
  await page.click('[data-rew]');
  await page.waitForSelector('#wgo');
  await page.check('input[name=wpg]');
  await page.click('#wgo');
  await page.waitForSelector('#cf');
  assert.ok((await page.inputValue('#msg')).includes('Nguồn: http://localhost:8791/bai/1'), 'mở form soạn bài có sẵn nội dung AI');
  await page.screenshot({ path: `test-output/${label}-nguon-ai-viet.png` });
  await page.keyboard.press('Escape');
  await page.goto(`${BASE}/#/chu-de`);
  await page.waitForSelector('#tpage');
  await page.selectOption('#tpage', '111');
  await page.waitForSelector('[data-view-sub]');
  await page.screenshot({ path: `test-output/${label}-chu-de-111.png`, fullPage: true });
  await page.click('[data-view-sub]');
  await page.waitForSelector('.modal .tf');
  await page.screenshot({ path: `test-output/${label}-chu-de-con.png` });
  await page.click('.modal [data-prompt]');
  await page.waitForSelector('.secret.pre');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  for (const tab of ['kien-thuc', 'de-xuat', 'ho-so']) {
    await page.click(`[data-tab="${tab}"]`);
    await page.waitForTimeout(500);
    const ov = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(ov <= 1, `${label} chủ đề ${tab}: tràn ngang ${ov}px`);
    await page.screenshot({ path: `test-output/${label}-chu-de-${tab}.png`, fullPage: true });
  }
  await page.goto(`${BASE}/#/tro-ly`);
  await page.waitForSelector('.adraft');
  const ova = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(ova <= 1, `${label} trợ lý: tràn ngang ${ova}px`);
  await page.screenshot({ path: `test-output/${label}-tro-ly-111.png`, fullPage: true });
  // Làm mới trang Trợ lý AI tại chỗ (như sau mỗi thao tác) phải giữ vị trí cuộn, không nhảy lên đầu
  const ys0 = await page.evaluate(() => { window.scrollTo(0, document.documentElement.scrollHeight); return window.scrollY; });
  await page.evaluate(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
  await page.waitForTimeout(1200);
  const ys1 = await page.evaluate(() => window.scrollY);
  assert.ok(ys0 < 50 || Math.abs(ys1 - ys0) < 120, `${label} trợ lý: làm mới nhảy cuộn ${ys0} -> ${ys1}`);
  // Sửa ngày giờ đăng ngay trên thẻ bài trợ lý AI
  const dtIn = await page.$('[data-dtime]:visible');
  if (dtIn) {
    const pid = await dtIn.getAttribute('data-dtime');
    const want = await page.evaluate(() => { const d = new Date(Date.now() + 2 * 86400000); d.setHours(9, 30, 0, 0); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T09:30`; });
    await dtIn.fill(want);
    await dtIn.dispatchEvent('change');
    await page.waitForFunction(() => document.getElementById('toast').classList.contains('show'));
    await page.waitForTimeout(800);
    const got = await page.$eval(`[data-dtime="${pid}"]`, (e) => e.value);
    assert.equal(got, want, `${label} trợ lý: giờ đăng không lưu (${got})`);
  }
  // Ảnh, video thành prompt: chọn ảnh, AI đọc, hiện prompt; video cắt khung hình trên máy
  await page.goto(`${BASE}/#/anh-thanh-prompt`);
  await page.waitForSelector('#m2pfile', { state: 'attached' });
  await page.setInputFiles('#m2pfile', { name: 'mau.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
  await page.waitForSelector('#m2pprev img');
  await page.click('#m2pgo');
  await page.waitForSelector('.m2pres #m2p-vi');
  const ovm2p = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(ovm2p <= 1, `${label} ảnh thành prompt: tràn ngang ${ovm2p}px`);
  await page.screenshot({ path: `test-output/${label}-anh-thanh-prompt.png`, fullPage: true });
  if (sampleVideo) {
    await page.click('[data-m2pkind="video"]');
    await page.setInputFiles('#m2pfile', sampleVideo);
    await page.waitForFunction(() => document.querySelectorAll('#m2pprev img').length === 6, null, { timeout: 15000 });
    await page.click('#m2pgo');
    await page.waitForSelector('.m2pres #m2p-board');
    await page.screenshot({ path: `test-output/${label}-video-thanh-prompt.png`, fullPage: true });
  }
  await page.goto(`${BASE}/#/youtube`);
  await page.waitForSelector('#ytlist .ytv');
  const ovyt = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(ovyt <= 1, `${label} kênh YouTube: tràn ngang ${ovyt}px`);
  await page.screenshot({ path: `test-output/${label}-youtube.png`, fullPage: true });
  await page.click('#ytnew');
  await page.waitForSelector('.modal #ytf');
  await page.fill('#ytt', 'Mã số vùng trồng sầu riêng là gì?');
  await page.click('#ytmp');
  await page.waitForSelector('.modal [data-pk]');
  await page.click('.modal [data-pk]');
  await page.waitForFunction(() => /MB|KB|clip/i.test(document.querySelector('#ytmv')?.textContent || ''));
  await page.screenshot({ path: `test-output/${label}-youtube-soan.png` });
  await page.keyboard.press('Escape');
  await page.click('[data-ytrecent]');
  await page.waitForSelector('#ytrbox .ytv');
  await page.screenshot({ path: `test-output/${label}-youtube-video-kenh.png` });
  await page.keyboard.press('Escape');
  await page.goto(`${BASE}/#/kho-media`);
  await page.waitForSelector('.mcard');
  const ovmk = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(ovmk <= 1, `${label} kho ảnh: tràn ngang ${ovmk}px`);
  await page.screenshot({ path: `test-output/${label}-kho-media.png`, fullPage: true });
  await page.click('.mcard');
  await page.waitForSelector('.modal .mprev');
  await page.screenshot({ path: `test-output/${label}-kho-media-chi-tiet.png` });
  await page.keyboard.press('Escape');
  // Kết nối Claude (OAuth): khối bật tắt trên trang Kết nối API, MCP và màn hình cho phép
  {
    const { createHash, randomBytes } = await import('node:crypto');
    const b64u = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const CB = 'https://claude.ai/api/mcp/auth_callback';
    const reg = await (await fetch(`${BASE}/api/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [CB], client_name: 'Claude' }) })).json();
    const link = () => { const v = b64u(randomBytes(32)); return `${BASE}/api/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: CB, code_challenge: b64u(createHash('sha256').update(v).digest()), code_challenge_method: 'S256', state: 's1', resource: `${BASE}/api/mcp` })}`; };
    const hits = [];
    await ctx.route('https://claude.ai/**', (route) => { hits.push(route.request().url()); route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Claude</p>' }); });
    await page.goto(`${BASE}/#/ket-noi-api`);
    await page.waitForSelector('#claude #coon:checked');
    assert.ok(await page.isVisible('#courl'), 'đang bật thì hiện địa chỉ connector');
    await page.locator('#claude').screenshot({ path: `test-output/${label}-ket-noi-claude-quan-ly.png` });
    // Màn hình cho phép: sai mật khẩu báo lỗi, đúng thì quay về Claude kèm mã
    await page.goto(link());
    await page.waitForSelector('#cf');
    const ovc = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(ovc <= 1, `${label} màn hình cho phép Claude: tràn ngang ${ovc}px`);
    await page.screenshot({ path: `test-output/${label}-ket-noi-claude-cho-phep.png`, fullPage: true });
    const nErr = errors.length;
    await page.fill('#cpw', 'sai-mat-khau-9');
    await page.click('#cok');
    await page.waitForSelector('#cmsg .alert.err');
    await page.waitForTimeout(200);
    errors.splice(nErr, errors.length - nErr, ...errors.slice(nErr).filter((e) => !/status of 400/.test(e))); // sai mật khẩu: trình duyệt ghi lỗi 400 là đúng
    await page.fill('#cpw', NEW_ADMIN_PW);
    await page.click('#cok');
    await page.waitForURL((u) => u.hostname === 'claude.ai');
    assert.ok(/[?&]code=/.test(hits.at(-1)) && /state=s1/.test(hits.at(-1)), 'cho phép thì về Claude kèm mã');
    // Từ chối
    await page.goto(link());
    await page.waitForSelector('#cno');
    await page.click('#cno');
    await page.waitForURL((u) => u.hostname === 'claude.ai');
    assert.ok(/error=access_denied/.test(hits.at(-1)));
    // Chưa đăng nhập: đăng nhập xong quay lại đúng màn hình cho phép
    const ctx2 = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    const p2 = await ctx2.newPage();
    p2.on('pageerror', (e) => errors.push(`${label} claude: ${e.message}`));
    await p2.goto(link());
    await p2.waitForSelector('#email');
    await p2.fill('#email', ADMIN.email); await p2.fill('#password', NEW_ADMIN_PW); await p2.click('button.btn');
    await p2.waitForSelector('#cf');
    // Quản lý không cho phép được
    await p2.evaluate(() => fetch('/api/auth/logout', { method: 'POST' }));
    await p2.goto(`${BASE}/`); await p2.reload();
    await p2.waitForSelector('#email');
    await p2.fill('#email', 'quanly-ai@example.test'); await p2.fill('#password', 'QuanLy-AI-2026'); await p2.click('button.btn');
    await p2.waitForSelector('.stat');
    await p2.goto(link());
    await p2.waitForSelector('.consent .alert.err');
    assert.match(await p2.textContent('.consent .alert.err'), /Chỉ Chủ hệ thống/);
    await p2.screenshot({ path: `test-output/${label}-ket-noi-claude-quan-ly-bi-chan.png` });
    await ctx2.close();
    // Kết nối vừa cho phép hiện trong danh sách, ngắt được
    await page.goto(`${BASE}/#/ket-noi-api`);
    await page.waitForSelector('[data-corev]');
    const nLive = await page.locator('[data-corev]').count();
    await page.click('[data-corev]');
    await page.click('.modal [data-yes]');
    await page.waitForFunction((n) => document.querySelector('#claude') && document.querySelectorAll('[data-corev]').length === n - 1, nLive);
  }
  await page.goto(`${BASE}/#/nhan-vien`);
  await page.waitForSelector('#view table'); // nút Thêm chỉ hoạt động sau khi tải xong danh sách
  await page.click('#add');
  await page.waitForSelector('.modal');
  await page.screenshot({ path: `test-output/${label}-them-nhan-vien.png` });
  await ctx.close();
}
await browser.close();
fakeGraph.close();
assert.deepEqual(errors, [], errors.join('\n'));
step('giao diện máy tính 1366px và điện thoại 390px: không tràn ngang, không lỗi JS; thư viện prompt cần đăng nhập');

console.log('e2e: đạt');
