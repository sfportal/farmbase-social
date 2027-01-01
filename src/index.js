// FarmBase Social: Worker phục vụ API /api/* ; giao diện PWA nằm trong public/ (Cloudflare Assets).
import { HttpError, json, ctxOf } from './lib/http.js';
import { currentUser } from './lib/auth.js';
import * as auth from './routes/auth.js';
import * as users from './routes/users.js';
import * as fb from './routes/facebook.js';
import * as posts from './routes/posts.js';
import * as content from './routes/content.js';
import * as media from './routes/media.js';
import * as writing from './routes/writing.js';
import * as inbox from './routes/inbox.js';
import * as ads from './routes/ads.js';
import * as prompt from './routes/prompt.js';
import * as m2p from './routes/media2prompt.js';
import * as report from './routes/report.js';
import * as sources from './routes/sources.js';
import * as overviewR from './routes/overview.js';
import * as topics from './routes/topics.js';
import * as assistant from './routes/assistant.js';
import * as competitors from './routes/competitors.js';
import * as videos from './routes/videos.js';
import * as cowork from './routes/cowork.js';
import * as dreq from './routes/design-requests.js';
import * as openapi from './routes/openapi.js';
import * as sat from './routes/satellite.js';
import * as aud from './routes/audience.js';
import * as clipReport from './routes/clip-report.js';
import { runClipStats } from './lib/clip-stats.js';
import * as webhooks from './routes/webhooks.js';
import * as oauth from './routes/oauth.js';
import * as aiSettings from './routes/ai-settings.js';
import * as yt from './routes/youtube.js';
import { bgCtx, wakeSoon } from './lib/ai-wake.js';

// [method, mẫu đường dẫn, hàm, tùy chọn]
// machine: Cowork (Claude Desktop) gọi bằng mã kết nối Bearer, không cookie nên không cần kiểm tra cùng nguồn; mã kết nối chỉ mở được các API này ·
// api: hệ thống bên ngoài gọi bằng mã API Bearer (read: chỉ đọc, write: cần mã quyền ghi), không cookie ·
// public: không cần đăng nhập · external: yêu cầu từ máy chủ khác (Facebook), bỏ kiểm tra cùng nguồn vì đã kiểm tra chữ ký · allowMustChange: dùng được khi chưa đổi mật khẩu lần đầu · nav: điều hướng trình duyệt (lỗi thì chuyển trang)
const ROUTES = [
  ['GET', '/api/health', () => json({ ok: true, service: 'farmbase-social' }), { public: true }],
  ['POST', '/api/auth/login', auth.login, { public: true }],
  ['POST', '/api/auth/logout', auth.logout, { public: true }],
  ['POST', '/api/auth/logout-all', auth.logoutAll, { allowMustChange: true }],
  ['GET', '/api/auth/me', auth.me, { public: true }],
  ['POST', '/api/auth/change-password', auth.changePassword, { allowMustChange: true }],
  ['GET', '/api/users', users.listUsers],
  ['POST', '/api/users', users.createUser],
  ['PATCH', '/api/users/:id', users.updateUser],
  ['POST', '/api/users/:id/reset-password', users.resetPassword],
  ['POST', '/api/users/:id/unlock', users.unlockUser],
  ['GET', '/api/audit', users.listAudit],
  ['GET', '/api/pages', fb.listPages],
  ['GET', '/api/pages/:id/posts', posts.pagePosts],
  ['GET', '/api/posts', posts.allPosts],
  ['POST', '/api/pages/:id/refresh', fb.refreshPage],
  ['POST', '/api/pages/:id/disconnect', fb.disconnectPage],
  ['GET', '/api/content', content.listContent],
  ['GET', '/api/content/shared', content.sharedLinks],
  ['GET', '/api/content/free-slots', content.freeSlots],
  ['GET', '/api/clip-options', aud.clipOptions],
  ['PUT', '/api/places', aud.savePlace],
  ['POST', '/api/content/check', aud.checkTexts],
  ['PATCH', '/api/content/:id/clip', aud.tagClip],
  ['GET', '/api/audiences', aud.audienceReport],
  ['POST', '/api/audiences/refresh', aud.refreshStats],
  ['GET', '/api/clips', clipReport.clipList],
  ['GET', '/api/clips/:id', clipReport.clipDetail],
  ['POST', '/api/clips/:id/refresh', clipReport.refreshClip],
  ['GET', '/api/content/timeline', content.contentTimeline],
  ['POST', '/api/content', content.createContent],
  ['PATCH', '/api/content/:id', content.updateContent],
  ['DELETE', '/api/content/:id', content.deleteContent],
  ['POST', '/api/content/:id/submit', content.submitContent],
  ['POST', '/api/content/:id/approve', content.approveContent],
  ['POST', '/api/content/:id/time', content.updateContentTime],
  ['POST', '/api/content/:id/reject', content.rejectContent],
  ['POST', '/api/content/:id/cancel', content.cancelContent],
  ['POST', '/api/media', media.uploadMedia],
  ['GET', '/api/media', media.listMedia],
  ['PATCH', '/api/media/:id', media.updateMedia],
  ['DELETE', '/api/media/:id', media.deleteMedia],
  ['GET', '/api/media/file/:key', media.mediaFile, { public: true }],
  ['GET', '/api/rules', writing.readRules],
  ['PUT', '/api/rules', writing.saveRules],
  ['POST', '/api/ai/write', writing.aiWrite],
  ['POST', '/api/ai/adapt', writing.aiAdapt],
  ['POST', '/api/ai/media-prompt', assistant.aiMediaPrompt],
  ['GET', '/api/styles', writing.listStyles],
  ['PUT', '/api/styles/:id', writing.saveStyle],
  ['GET', '/api/fb/status', fb.fbStatus],
  ['GET', '/api/fb/webhook', inbox.webhookVerify, { public: true }],
  ['POST', '/api/fb/webhook', inbox.webhookReceive, { public: true, external: true }],
  ['GET', '/api/inbox', inbox.listInbox],
  ['GET', '/api/inbox/:id', inbox.readConversation],
  ['POST', '/api/inbox/:id/reply', inbox.replyConversation],
  ['GET', '/api/pages/:id/autoreply', inbox.readAutoReply],
  ['PUT', '/api/pages/:id/autoreply', inbox.saveAutoReply],
  ['GET', '/api/report', report.pageReport],
  ['GET', '/api/overview', overviewR.overview],
  ['GET', '/api/sources', sources.listSources],
  ['POST', '/api/sources', sources.createSource],
  ['POST', '/api/sources/write', sources.writeFromSource],
  ['DELETE', '/api/sources/:id', sources.deleteSource],
  ['GET', '/api/sources/:id/items', sources.sourceItems],
  ['GET', '/api/topics', topics.listTopics],
  ['POST', '/api/topics', topics.createTopic],
  ['POST', '/api/topics/seed', topics.seedTopics],
  ['PUT', '/api/topics/brief', topics.saveBrief],
  ['GET', '/api/topics/suggestions', topics.listSuggestions],
  ['POST', '/api/topics/suggestions/:id/accept', topics.acceptSuggestion],
  ['POST', '/api/topics/suggestions/:id/dismiss', topics.dismissSuggestion],
  ['PATCH', '/api/topics/:id', topics.updateTopic],
  ['DELETE', '/api/topics/:id', topics.deleteTopic],
  ['GET', '/api/knowledge', topics.listKnowledge],
  ['POST', '/api/knowledge', topics.createKnowledge],
  ['GET', '/api/knowledge/:id', topics.getKnowledge],
  ['PATCH', '/api/knowledge/:id', topics.updateKnowledge],
  ['DELETE', '/api/knowledge/:id', topics.deleteKnowledge],
  ['GET', '/api/assistant', assistant.assistantState],
  ['GET', '/api/assistant/history', assistant.assistantHistory],
  ['GET', '/api/cowork/jobs', cowork.coworkJobs, { machine: true }],
  ['GET', '/api/cowork/jobs/:id', cowork.coworkJob, { machine: true }],
  ['POST', '/api/cowork/jobs/:id/claim', cowork.coworkClaim, { machine: true }],
  ['POST', '/api/cowork/jobs/:id/files', cowork.coworkUpload, { machine: true }],
  ['POST', '/api/cowork/jobs/:id/submit', cowork.coworkSubmit, { machine: true }],
  ['POST', '/api/cowork/jobs/:id/release', cowork.coworkRelease, { machine: true }],
  // API mở và MCP cho hệ thống bên ngoài: mã API Bearer fbk_..., chỉ mở các đường dẫn này.
  ['GET', '/api/v1/pages', openapi.v1Pages, { api: 'read' }],
  ['GET', '/api/v1/posts', openapi.v1Posts, { api: 'read' }],
  ['GET', '/api/v1/posts/:id', openapi.v1Post, { api: 'read' }],
  ['POST', '/api/v1/posts', openapi.v1CreatePost, { api: 'write' }],
  ['POST', '/api/v1/posts/batch', openapi.v1CreatePosts, { api: 'write' }],
  ['PATCH', '/api/v1/posts/:id', openapi.v1UpdatePost, { api: 'write' }],
  ['POST', '/api/v1/posts/:id/submit', openapi.v1SubmitPost, { api: 'write' }],
  ['GET', '/api/v1/slots', openapi.v1Slots, { api: 'read' }],
  ['GET', '/api/v1/media', openapi.v1Media, { api: 'read' }],
  ['POST', '/api/v1/media', openapi.v1UploadMedia, { api: 'write' }],
  ['POST', '/api/v1/media/import', openapi.v1ImportMedia, { api: 'write' }],
  ['GET', '/api/v1/topics', openapi.v1Topics, { api: 'read' }],
  ['GET', '/api/v1/knowledge', openapi.v1Knowledge, { api: 'read' }],
  ['POST', '/api/v1/knowledge', openapi.v1AddKnowledge, { api: 'write' }],
  // Hộp thư qua API: cần mã bật quyền tin nhắn (kiểm tra trong openapi.js); trả lời là gửi thật cho khách.
  ['GET', '/api/v1/conversations', openapi.v1Conversations, { api: 'read' }],
  ['GET', '/api/v1/conversations/:id', openapi.v1Conversation, { api: 'read' }],
  ['POST', '/api/v1/conversations/:id/reply', openapi.v1Reply, { api: 'read' }],
  ['POST', '/api/mcp', openapi.mcp, { api: 'read' }],
  ['GET', '/api/mcp', openapi.mcpGet, { public: true }],
  ['DELETE', '/api/mcp', openapi.mcpGet, { public: true, external: true }],
  // Kết nối Claude qua OAuth 2.1 cho /api/mcp (Chủ hệ thống bật, tắt; mặc định tắt). register, token, revoke do máy chủ Claude gọi.
  ['POST', '/api/oauth/register', oauth.register, { public: true, external: true }],
  ['GET', '/api/oauth/authorize', oauth.authorize, { public: true }],
  ['POST', '/api/oauth/token', oauth.token, { public: true, external: true }],
  ['POST', '/api/oauth/revoke', oauth.revoke, { public: true, external: true }],
  ['GET', '/api/oauth/request', oauth.preview],
  ['POST', '/api/oauth/approve', oauth.approve],
  ['POST', '/api/oauth/deny', oauth.deny],
  ['GET', '/api/claude-oauth', oauth.getSettings],
  ['PUT', '/api/claude-oauth', oauth.saveSettings],
  ['POST', '/api/claude-oauth/:id/revoke', oauth.revokeConnection],
  ['GET', '/api/ai-settings', aiSettings.getAiSettings],
  ['PUT', '/api/ai-settings', aiSettings.saveAiSettings],
  ['PUT', '/api/ai-settings/wake', aiSettings.saveWake],
  ['POST', '/api/ai-settings/wake/test', aiSettings.testWake],
  ['GET', '/api/ai-jobs/:id/status', aiSettings.jobStatus],
  ['POST', '/api/ai-jobs/:id/api', aiSettings.jobRunApi],
  ['POST', '/api/ai-jobs/:id/cancel', aiSettings.jobCancel],
  ['GET', '/api/huong-dan/lien-he', openapi.docsContact, { public: true }],
  ['GET', '/api/api-keys', openapi.listApiKeys],
  ['POST', '/api/api-keys', openapi.createApiKey],
  ['POST', '/api/api-keys/:id/revoke', openapi.revokeApiKey],
  ['PATCH', '/api/api-keys/:id', openapi.updateApiKey],
  // Webhook đi cho bên thứ ba (Chủ hệ thống): báo ngay khi Fanpage có tin nhắn, bình luận mới.
  ['GET', '/api/webhooks', webhooks.listWebhooks],
  ['POST', '/api/webhooks', webhooks.createWebhook],
  ['PATCH', '/api/webhooks/:id', webhooks.updateWebhook],
  ['DELETE', '/api/webhooks/:id', webhooks.deleteWebhook],
  ['POST', '/api/webhooks/:id/rotate', webhooks.rotateWebhook],
  ['POST', '/api/webhooks/:id/test', webhooks.testWebhook],
  ['GET', '/api/webhooks/:id/deliveries', webhooks.listDeliveries],
  ['POST', '/api/webhooks/deliveries/:id/retry', webhooks.retryDelivery],
  ['GET', '/api/cowork/requests', dreq.coworkRequests, { machine: true }],
  ['GET', '/api/cowork/requests/:id', dreq.coworkRequest, { machine: true }],
  ['GET', '/api/cowork/requests/:id/zip/:type', dreq.coworkZip, { machine: true }],
  ['POST', '/api/cowork/requests/:id/claim', dreq.coworkClaimReq, { machine: true }],
  ['POST', '/api/cowork/requests/:id/files', dreq.coworkUploadReq, { machine: true }],
  ['POST', '/api/cowork/requests/:id/submit', dreq.coworkSubmitReq, { machine: true }],
  ['POST', '/api/cowork/requests/:id/release', dreq.coworkReleaseReq, { machine: true }],
  ['GET', '/api/design-requests', dreq.listRequests],
  ['POST', '/api/design-requests', dreq.createRequest],
  ['PUT', '/api/design-requests/:id/zip', dreq.uploadZip],
  ['POST', '/api/design-requests/:id/send', dreq.sendRequest],
  ['POST', '/api/design-requests/:id/revise', dreq.reviseRequest],
  ['POST', '/api/design-requests/:id/cancel', dreq.cancelRequest],
  ['GET', '/api/design-requests/:id/zip/:type', dreq.downloadZip],
  ['GET', '/api/cowork-keys', cowork.listKeys],
  ['POST', '/api/cowork-keys', cowork.createKey],
  ['POST', '/api/cowork-keys/:id/revoke', cowork.revokeKey],
  ['POST', '/api/design/request', cowork.requestDesign],
  ['POST', '/api/design/:id/feedback', cowork.designFeedback],
  ['POST', '/api/design/:id/use', cowork.designUse],
  ['POST', '/api/design/:id/cancel', cowork.designCancel],
  ['PUT', '/api/assistant/settings', assistant.saveAssistantSettings],
  ['PUT', '/api/assistant/models', assistant.saveModels],
  ['POST', '/api/assistant/run', assistant.runNow],
  ['POST', '/api/assistant/plan-feedback', assistant.planFeedback],
  ['POST', '/api/assistant/revise/:id', assistant.reviseDraft],
  ['GET', '/api/competitors', competitors.listCompetitors],
  ['POST', '/api/competitors', competitors.createCompetitor],
  ['POST', '/api/competitors/fetch', competitors.fetchNow],
  ['POST', '/api/competitors/analyze', competitors.analyze],
  ['DELETE', '/api/competitors/items/:id', competitors.deleteItem],
  ['PATCH', '/api/competitors/:id', competitors.updateCompetitor],
  ['DELETE', '/api/competitors/:id', competitors.deleteCompetitor],
  ['POST', '/api/competitors/:id/items', competitors.addItem],
  ['GET', '/api/satellite', sat.listChannels],
  ['POST', '/api/satellite/seed', sat.seedCoPham],
  ['GET', '/api/satellite/items', sat.listItems],
  ['POST', '/api/satellite/channels', sat.createChannel],
  ['GET', '/api/satellite/channels/:id', sat.getChannel],
  ['PATCH', '/api/satellite/channels/:id', sat.updateChannel],
  ['DELETE', '/api/satellite/channels/:id', sat.deleteChannel],
  ['POST', '/api/satellite/channels/:id/accounts', sat.addAccount],
  ['POST', '/api/satellite/channels/:id/items', sat.addItem],
  ['POST', '/api/satellite/channels/:id/links', sat.addLink],
  ['PATCH', '/api/satellite/accounts/:id', sat.updateAccount],
  ['DELETE', '/api/satellite/accounts/:id', sat.deleteAccount],
  ['PATCH', '/api/satellite/items/:id', sat.updateItem],
  ['DELETE', '/api/satellite/items/:id', sat.deleteItem],
  ['POST', '/api/satellite/items/:id/posts', sat.addPost],
  ['PATCH', '/api/satellite/posts/:id', sat.updatePost],
  ['DELETE', '/api/satellite/posts/:id', sat.deletePost],
  ['DELETE', '/api/satellite/links/:id', sat.deleteLink],
  ['GET', '/api/videos', videos.listVideos],
  ['PUT', '/api/videos/keywords', videos.saveKeywords],
  ['POST', '/api/videos', videos.addVideo],
  ['POST', '/api/videos/fetch', videos.fetchVideos],
  ['POST', '/api/videos/search', videos.searchVideos],
  ['PATCH', '/api/videos/:id', videos.updateVideo],
  ['GET', '/api/ads/accounts', ads.listAdAccounts],
  ['GET', '/api/ads/accounts/:id/campaigns', ads.accountCampaigns],
  ['GET', '/api/ads/campaigns/:id', ads.campaignDetail],
  ['GET', '/api/prompt/lien-he', prompt.promptContact, { public: true }],
  ['GET', '/api/prompt/from-media', m2p.mediaToPromptInfo],
  ['POST', '/api/prompt/from-media', m2p.mediaToPrompt],
  ['POST', '/api/prompt/extra', m2p.savePromptExtra],
  // Kênh YouTube: kết nối bằng đăng nhập Google, soạn, duyệt rồi tải video từ Kho lên kênh.
  ['GET', '/api/yt/status', yt.ytStatus],
  ['GET', '/api/yt/channels', yt.listChannels],
  ['PATCH', '/api/yt/channels/:id', yt.updateChannel],
  ['POST', '/api/yt/channels/:id/refresh', yt.refreshChannel],
  ['POST', '/api/yt/channels/:id/disconnect', yt.disconnectChannel],
  ['GET', '/api/yt/channels/:id/recent', yt.recentVideos],
  ['GET', '/api/yt/videos', yt.listVideos],
  ['POST', '/api/yt/videos', yt.createVideo],
  ['PATCH', '/api/yt/videos/:id', yt.updateVideo],
  ['DELETE', '/api/yt/videos/:id', yt.deleteVideo],
  ['POST', '/api/yt/videos/:id/submit', yt.submitVideo],
  ['POST', '/api/yt/videos/:id/approve', yt.approveVideo],
  ['POST', '/api/yt/videos/:id/reject', yt.rejectVideo],
  ['POST', '/api/yt/videos/:id/cancel', yt.cancelVideo],
  ['GET', '/api/yt/connect', yt.ytConnect, { nav: true }],
  ['GET', '/api/yt/callback', yt.ytCallback, { nav: true }],
  ['GET', '/api/fb/connect', fb.fbConnect, { nav: true }],
  ['GET', '/api/fb/callback', fb.fbCallback, { nav: true }],
];

function match(method, pathname) {
  for (const [m, pattern, handler, opts = {}] of ROUTES) {
    if (m !== method) continue;
    const a = pattern.split('/');
    const b = pathname.split('/');
    if (a.length !== b.length) continue;
    const params = [];
    let ok = true;
    for (let i = 0; i < a.length; i++) {
      if (a[i].startsWith(':')) params.push(decodeURIComponent(b[i]));
      else if (a[i] !== b[i]) { ok = false; break; }
    }
    if (ok) return { handler, opts, params };
  }
  return null;
}

// Chống giả mạo yêu cầu từ trang khác (CSRF): thao tác ghi phải đến từ chính trang này.
function sameOrigin(request) {
  const origin = request.headers.get('origin');
  if (origin) return origin === new URL(request.url).origin;
  return request.headers.get('sec-fetch-site') === 'same-origin';
}

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
};

async function handleApi(request, env) {
  const url = new URL(request.url);
  const found = match(request.method, url.pathname.replace(/\/+$/, '') || '/');
  if (!found) throw new HttpError(404, 'Không tìm thấy', 'not_found');
  const { handler, opts, params } = found;

  if (opts.api) return handler(request, env, await openapi.apiUser(env, request, opts.api), ...params);
  if (opts.machine) return handler(request, env, await cowork.machineUser(env, request), ...params);
  if (request.method !== 'GET' && !opts.external && !sameOrigin(request)) {
    throw new HttpError(403, 'Yêu cầu không hợp lệ', 'bad_origin');
  }

  const user = await currentUser(env, request);
  if (!opts.public) {
    if (!user) {
      if (opts.nav) return Response.redirect(`${url.origin}/#/dang-nhap`, 302);
      throw new HttpError(401, 'Vui lòng đăng nhập', 'unauthenticated');
    }
    if (user.must_change_password && !opts.allowMustChange) {
      if (opts.nav) return Response.redirect(`${url.origin}/#/doi-mat-khau`, 302);
      throw new HttpError(403, 'Vui lòng đổi mật khẩu trước khi tiếp tục', 'must_change_password');
    }
  }
  return handler(request, env, user, ...params);
}

const app = {
  async fetch(request, env, ctx) {
    if (ctx) ctxOf.set(request, ctx);
    const url = new URL(request.url);
    // Liên kết rút gọn của kênh vệ tinh: /r/<mã> chuyển tới trang đích kèm UTM và đếm lượt bấm.
    const short = url.pathname.match(/^\/r\/([^/]+)\/?$/);
    if (short && (request.method === 'GET' || request.method === 'HEAD')) {
      try { return await sat.redirect(request, env, short[1]); } catch (e) { console.error('redirect', e?.message); return Response.redirect(`${url.origin}/`, 302); }
    }
    // Khám phá OAuth cho Claude (chỉ khi Chủ hệ thống bật kết nối Claude); đường dẫn khác trong /.well-known/ đi Assets.
    if (url.pathname.startsWith('/.well-known/oauth-') && request.method === 'GET') {
      try { const r = await oauth.wellKnown(request, env, url.pathname.replace(/\/+$/, '')); if (r) return r; } catch (e) { console.error('well-known', e?.message); }
      return json({ error: 'Không tìm thấy', code: 'not_found' }, 404);
    }
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    let res;
    try {
      res = await handleApi(request, env);
    } catch (e) {
      if (e instanceof HttpError) {
        res = json({ error: e.message, code: e.code, ...(e.extra || {}) }, e.status);
      } else {
        console.error(e);
        res = json({ error: 'Lỗi hệ thống, vui lòng thử lại', code: 'internal' }, 500);
      }
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
    // MCP chưa có mã hợp lệ: chỉ cho Claude chỗ đọc thông tin OAuth để mở màn hình đăng nhập (RFC 9728).
    if (out.status === 401 && url.pathname.replace(/\/+$/, '') === '/api/mcp') {
      const on = await oauth.oauthCfg(env).then((c) => c.enabled).catch(() => false);
      if (on) out.headers.set('www-authenticate', `Bearer resource_metadata="${url.origin}/.well-known/oauth-protected-resource/api/mcp"${request.headers.get('authorization') ? ', error="invalid_token"' : ''}`);
    }
    return out;
  },
  // Lịch tự chạy hằng ngày (Cron), không bao giờ tự đăng bài; chỉ đọc nguồn công khai.
  async scheduled(event, env, ctx) {
    // Gói miễn phí chỉ cho 5 lịch Cron cho cả tài khoản (dùng chung với các Worker khác),
    // nên Worker này dùng đúng 1 lịch "0,15,45 0,22,23 * * *" (giờ UTC) và tự chia việc theo giờ:
    // 7h00 VN: trợ lý AI; 5h15 VN: video YouTube tham khảo; 5h45, 6h15, 6h45 VN: cập nhật đối thủ;
    // 5h00, 6h00, 7h15, 7h45 VN: lưu số liệu từng clip Reels của ngày; 7h45 VN thêm: việc AI giao Claude chưa xong thì chạy bằng khóa API.
    const d = new Date(event.scheduledTime || Date.now());
    const h = d.getUTCHours();
    const m = d.getUTCMinutes();
    const run = (name, p) => ctx.waitUntil(p.catch((e) => console.error(name, e?.message)));
    run('webhooks', webhooks.retryDue(env)); // gửi lại webhook lỗi đã tới hạn, dọn nhật ký cũ
    wakeSoon(env, { reason: 'cron' }); // còn việc AI chưa ai nhận thì gọi Claude (nếu bật Tự gọi Claude)
    if (h === 0 && m < 10) return run('assistant', assistant.runDaily(env));
    if (h === 22 && m >= 10 && m < 30) return run('videos', videos.runVideos(env));
    if ((h === 22 && m >= 40) || (h === 23 && m >= 10)) return run('competitors', competitors.runCompetitors(env, { staleHours: 20 }));
    if (h === 0 && m >= 40) run('ai-fallback', aiSettings.fallbackDue(env));
    return run('clips', runClipStats(env));
  },
};

// Ngữ cảnh chạy nền (ctx.waitUntil) cho việc gọi Claude sau khi đã trả lời (src/lib/ai-wake.js).
export default {
  fetch: (request, env, ctx) => bgCtx.run(ctx || null, () => app.fetch(request, env, ctx)),
  scheduled: (event, env, ctx) => bgCtx.run(ctx || null, () => app.scheduled(event, env, ctx)),
};
