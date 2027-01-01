// Kiểm tra hàm băm mật khẩu và mã hóa (chạy bằng Node 20+): node tests/unit.mjs
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword, encryptSecret, decryptSecret, tempPassword } from '../src/lib/crypto.js';
import { checkPasswordStrength } from '../src/lib/http.js';

const h = await hashPassword('MatKhau-2026');
assert.ok(h.startsWith('pbkdf2$25000$'));
assert.equal(await verifyPassword('MatKhau-2026', h), true);
assert.equal(await verifyPassword('matkhau-2026', h), false);
assert.equal(await verifyPassword('x', 'rác'), false);
assert.notEqual(await hashPassword('MatKhau-2026'), h, 'mỗi lần băm phải có muối khác nhau');

const blob = await encryptSecret('EAAB-ma-trang', 'khoa-1');
assert.ok(blob.startsWith('v1:'));
assert.equal(await decryptSecret(blob, 'khoa-1'), 'EAAB-ma-trang');
await assert.rejects(() => decryptSecret(blob, 'khoa-sai'));

const t = tempPassword();
assert.match(t, /^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}7$/);

assert.ok(checkPasswordStrength('ngan1'));
assert.ok(checkPasswordStrength('chichucaidaithoi'));
assert.equal(checkPasswordStrength('Matkhau2026'), null);

// Nguồn nội dung: đọc RSS, Atom, WordPress; chặn địa chỉ nội bộ
const { parseFeed, parseWp, safeUrl } = await import('../src/routes/sources.js');
const atom = parseFeed('<feed><entry><title type="html">Tin &amp; bài</title><link rel="alternate" href="https://a.vn/x"/><updated>2026-11-20T00:00:00Z</updated><summary>Tóm tắt</summary></entry></feed>');
assert.equal(atom.length, 1);
assert.equal(atom[0].title, 'Tin & bài');
assert.equal(atom[0].url, 'https://a.vn/x');
const wp = parseWp([{ link: 'https://b.vn/y', date_gmt: '2026-11-20T00:00:00', title: { rendered: 'Bài &#8211; WP' }, excerpt: { rendered: '<p>Đoạn đầu</p>' } }]);
assert.equal(wp[0].url, 'https://b.vn/y');
assert.equal(wp[0].summary, 'Đoạn đầu');
for (const bad of ['http://localhost/x', 'http://10.0.0.1/', 'ftp://a.vn', 'http://[::1]/', 'khong-phai-url']) assert.throws(() => safeUrl(bad), bad);
assert.equal(safeUrl('https://farmbase.vn/blog').hostname, 'farmbase.vn');
const { parseNews, newsFeedUrl } = await import('../src/routes/sources.js');
const nowTs = Date.UTC(2026, 10, 21) / 1000;
const news = parseNews('<rss><channel><item><title>S&#7847;u ri&#234;ng</title><link>https://www.bing.com/news/apiclick.aspx?ref=x&amp;url=https%3a%2f%2fbao.vn%2fa.html&amp;c=1</link><pubDate>Thu, 19 Nov 2026 22:30:00 GMT</pubDate><News:Source>Báo A</News:Source><News:Image>https://www.bing.com/th?id=1</News:Image></item><item><title>Cũ</title><link>https://www.bing.com/news/apiclick.aspx?url=https%3a%2f%2fbao.vn%2fb.html</link><pubDate>Thu, 01 Oct 2026 22:30:00 GMT</pubDate></item></channel></rss>', nowTs);
assert.equal(news.length, 1);
assert.equal(news[0].url, 'https://bao.vn/a.html');
assert.equal(news[0].title, 'Sầu riêng');
assert.equal(news[0].image, 'https://www.bing.com/th?id=1');
assert.ok(newsFeedUrl({}, 'sầu riêng', 'bao.vn').startsWith('https://www.bing.com/news/search?q=s%E1%BA%A7u%20ri%C3%AAng%20site%3Abao.vn&format=rss'));
const { enforceStyle } = await import('../src/routes/writing.js');
const styled = enforceStyle('🌱 Tin vui! 🚀🔥🎉 Quý khách chuẩn bị.\nLiên hệ qua số 0934567890 hoặc website farmbase.vn nhé.\n#FarmBase #TuNghiRa #MaSoVungTrong', { rules: 'tối đa 3 biểu tượng mỗi bài; 2 đến 4 hashtag', contact: 'Hotline BVI: 0944 374 068', hashtags: '#BVI #FarmBase #MaSoVungTrong' });
assert.equal(styled, '🌱 Tin vui! 🚀 Quý khách chuẩn bị.\n\nHotline BVI: 0944 374 068\n\n#FarmBase #MaSoVungTrong');
assert.equal(enforceStyle('Gọi 0911 111 222 nhé. Chào bà con.', {}), 'Chào bà con.', 'bỏ số điện thoại không có trong quy định');
assert.equal(enforceStyle('Gọi 0911 111 222 nhé.', { rules: 'Liên hệ 0911 111 222' }), 'Gọi 0911 111 222 nhé.');
assert.equal(enforceStyle('Tin mới 🌱🌱🔥. Ý một ✅. Ý hai 📌. Kêu gọi 👉', { rules: '2 đến 3 biểu tượng mỗi bài' }), 'Tin mới 🌱. Ý một ✅.\n\nÝ hai 📌. Kêu gọi', 'gộp biểu tượng liền nhau, tối đa 3');
assert.equal(enforceStyle('Chào bà con.', { rules: '2 đến 3 biểu tượng mỗi bài' }), '🌱 Chào bà con.', 'thiếu biểu tượng thì thêm ở câu mở đầu');
const { shortParagraphs } = await import('../src/routes/writing.js');
assert.equal(shortParagraphs('Đối tác hỏi: lô này từ vườn nào? Quý khách trả lời trong bao lâu? 🔎\n\nVới nhiều doanh nghiệp.'), 'Đối tác hỏi: lô này từ vườn nào? Quý khách trả lời trong bao lâu? 🔎\n\nVới nhiều doanh nghiệp.', 'biểu tượng cuối câu không bị tách thành đoạn riêng');
assert.equal(shortParagraphs('Mở đầu?\n\n🔎\n\nVới nhiều doanh nghiệp.\n\nKết.\n\n📩'), 'Mở đầu?\n\n🔎 Với nhiều doanh nghiệp.\n\nKết. 📩', 'dòng chỉ có biểu tượng được gắn vào câu');
const longP = 'Câu một khá dài về kỹ thuật chăm sóc vườn sầu riêng sau thu hoạch cho bà con. Câu hai nói về lịch bón phân hợp lý trong mùa mưa. Câu ba mời bà con đăng ký tham gia buổi tập huấn sắp tới.';
assert.equal(shortParagraphs(longP), 'Câu một khá dài về kỹ thuật chăm sóc vườn sầu riêng sau thu hoạch cho bà con. Câu hai nói về lịch bón phân hợp lý trong mùa mưa.\n\nCâu ba mời bà con đăng ký tham gia buổi tập huấn sắp tới.');
assert.equal(shortParagraphs('Mở đầu.\n- Ý một\n- Ý hai\nKết.'), 'Mở đầu.\n\n- Ý một\n- Ý hai\n\nKết.');
assert.equal(enforceStyle('Chào bà con.\n\nDakLak FarmBase', { strip: true }), 'Chào bà con.', 'bỏ dòng hashtag thiếu dấu #');

// Trợ lý: ngày giờ Việt Nam, kiểm tra quy tắc, đọc JSON của AI, bộ chủ đề mẫu
{
  const { vnDate, weekStart, addDays, tsAt, ruleCheck } = await import('../src/routes/assistant.js');
  const { parseJson } = await import('../src/lib/ai.js');
  const { TEMPLATES, templateFor } = await import('../src/lib/topic-templates.js');
  assert.equal(vnDate(Date.UTC(2026, 10, 23, 18, 0) / 1000), '2026-11-24', '1h sáng giờ Việt Nam đã sang ngày mới');
  assert.equal(weekStart('2026-11-29'), '2026-11-23', 'Chủ nhật thuộc tuần bắt đầu thứ Hai');
  assert.equal(weekStart('2026-11-23'), '2026-11-23');
  assert.equal(addDays('2026-11-30', 1), '2026-12-01');
  assert.equal(tsAt('2026-11-25', '19:30'), Date.UTC(2026, 10, 25, 12, 30) / 1000);
  assert.deepEqual(ruleCheck('FarmBase giúp bà con ghi nhật ký.'), []);
  assert.ok(ruleCheck('BVI cấp mã vùng trồng nhanh').length === 1);
  assert.deepEqual(ruleCheck('Việc cấp mã số vùng trồng thuộc thẩm quyền cơ quan quản lý nhà nước; BVI hỗ trợ kỹ thuật.'), []);
  assert.ok(ruleCheck('Gói Vàng 1,5 tỷ đồng', { campaign: true }).length >= 1, 'chặn chi phí tài trợ trên Fanpage chiến dịch');
  assert.ok(ruleCheck('Chiến dịch đã đạt 10.000 ha', { campaign: true }).length === 1);
  assert.ok(ruleCheck('Giải pháp số 1 cho bà con').length === 1);
  assert.ok(ruleCheck('FarmBase có trên 1.500 nông hộ, khoảng 1.600 ha').length === 1, 'không nêu số hộ, diện tích đã triển khai');
  assert.deepEqual(ruleCheck('FarmBase có trên 1.500 nông hộ', { stats: true }), [], 'được nêu khi người duyệt yêu cầu');
  assert.deepEqual(ruleCheck('Hướng tới 10.000 ha và 20.000 hộ', { campaign: true }), [], 'mục tiêu chiến dịch được nêu');
  assert.deepEqual(ruleCheck('Kế hoạch gồm 10 hội nghị'), [], 'không nhầm "hội nghị" với "hộ"');
  assert.ok(ruleCheck('Mang theo CCCD và sổ đỏ').length === 1);
  assert.ok(ruleCheck('Bà con ủy quyền cho HTX làm mã').length === 1);
  assert.deepEqual(parseJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJson('Đây là kết quả: {"posts":[{"x":"y"}]} xong'), { posts: [{ x: 'y' }] });
  assert.equal(parseJson('không có'), null);
  assert.deepEqual(parseJson('{"posts":[{"message":"Dòng 1\nDòng 2\tx",}]}'), { posts: [{ message: 'Dòng 1\nDòng 2 x' }] }, 'sửa xuống dòng trong chuỗi và dấu phẩy thừa');
  assert.equal(templateFor('Chiến dịch 10000ha'), '10000ha');
  assert.equal(templateFor('Chiến dịch 10.000 ha'), '10000ha');
  assert.equal(templateFor('FarmBase'), 'farmbase');
  assert.equal(templateFor('HTX An Nông'), null);
  for (const [k, tpl] of Object.entries(TEMPLATES)) {
    assert.equal(tpl.topics.reduce((a, t) => a + t.share, 0), 100, `${k}: tỷ trọng 100%`);
    for (const t of tpl.topics) for (const c of t.children) {
      assert.ok(c.title && c.goal && c.hook && c.message && c.cta && c.facts && c.formats && c.visual && c.prompt_ids, `${k}/${c.title}: đủ trường`);
      assert.deepEqual(ruleCheck(`${c.hook}\n${c.message}\n${c.cta}`, { campaign: k === '10000ha' }), [], `${k}/${c.title}: đúng quy tắc`);
    }
  }
  // Mã prompt trong bộ mẫu đều có trong Thư viện prompt
  globalThis.window = {};
  await import('../public/prompt/data.js');
  await import('../public/prompt/storyboard-mau.js');
  const ids = new Set(window.PROMPTS.map((p) => p.id));
  const sbs = new Set(window.SB_MAU.map((x) => x.id));
  // Bản mẫu prompt phía máy chủ khớp Thư viện (chạy python3 tools/prompt-index.py sau khi cập nhật Thư viện)
  const { PROMPT_LIB } = await import('../src/lib/prompt-lib.js');
  assert.deepEqual(Object.keys(PROMPT_LIB).sort(), [...ids].sort(), 'src/lib/prompt-lib.js khớp public/prompt/data.js');
  for (const p of window.PROMPTS) assert.equal(PROMPT_LIB[p.id].t, p.text.slice(0, 1500), `prompt ${p.id} khớp nội dung`);
  // Mẫu prompt hợp Trang: Trang FarmBase không dùng mẫu riêng Chiến dịch 10.000 ha
  const { mediaTemplates } = await import('../src/routes/assistant.js');
  const libA = await (await import('../src/routes/assistant.js')).promptLibrary({ DB: { prepare: () => ({ bind: () => ({ first: async () => null }), first: async () => null }) } });
  const fbIds = mediaTemplates(libA, { campaign: false, ids: ['cd-04', 'tx-04', 'tl-01'], format: 'Ảnh 4:5' });
  assert.ok(!fbIds.some((id) => id.startsWith('cd-') || id.startsWith('tl-')), fbIds.join(','));
  assert.ok(fbIds.includes('tx-04') && fbIds.includes('ha-01'), fbIds.join(','));
  assert.ok(mediaTemplates(libA, { campaign: true, ids: ['cd-04'] }).includes('cd-04'));
  for (const t of TEMPLATES.farmbase.topics) for (const c of t.children) assert.ok(!/cd-/.test(c.prompt_ids), `farmbase/${c.title}: không dùng mẫu 10.000 ha`);
  for (const tpl of Object.values(TEMPLATES)) for (const t of tpl.topics) for (const c of t.children) {
    for (const id of c.prompt_ids.split(',')) assert.ok(ids.has(id), `prompt ${id} có trong thư viện`);
    if (c.storyboard_id) assert.ok(sbs.has(c.storyboard_id), `storyboard ${c.storyboard_id} có trong thư viện`);
  }
}
// Theo dõi đối thủ: nhận diện link, link Ad Library, lọc tin nhắc tên đối thủ
{
  const { parseLink, adLibraryUrl, mentions } = await import('../src/routes/competitors.js');
  assert.deepEqual(parseLink('https://www.facebook.com/ads/library/?id=1131153172655563&ref=x'), { kind: 'ad', ext_id: '1131153172655563', url: 'https://www.facebook.com/ads/library/?id=1131153172655563' });
  assert.equal(parseLink('https://web.facebook.com/qcert.vn/posts/pfbid02x?__tn__=R').url, 'https://www.facebook.com/qcert.vn/posts/pfbid02x');
  assert.equal(parseLink('https://www.facebook.com/permalink.php?story_fbid=123&id=456&ref=a').url, 'https://www.facebook.com/permalink.php?story_fbid=123&id=456');
  assert.deepEqual(parseLink('https://btrace.vn/tin-tuc/bai-1?utm_source=fb').url, 'https://btrace.vn/tin-tuc/bai-1');
  assert.throws(() => parseLink('https://www.facebook.com/ads/library/?q=abc'));
  assert.ok(adLibraryUrl({ fb_page_id: '123456', name: 'X' }).endsWith('view_all_page_id=123456'));
  assert.ok(adLibraryUrl({ name: 'Hợp Trí', keywords: '' }).includes(`q=${encodeURIComponent('Hợp Trí')}`));
  assert.equal(mentions({ title: 'Qcert ra mắt dịch vụ', summary: '' }, { name: 'Qcert', keywords: 'Qcert' }), true);
  assert.equal(mentions({ title: 'Giá sầu riêng hôm nay', summary: '' }, { name: 'Qcert', keywords: 'Qcert' }), false);
  const { isoSeconds, kindOf, isVietnamese } = await import('../src/routes/videos.js');
  assert.ok(isVietnamese('Mã số vùng trồng là gì?')); assert.ok(!isVietnamese('Smart farm tour in Thailand')); assert.ok(isVietnamese('FarmBase demo', 'vi')); assert.ok(!isVietnamese('FarmBase demo', 'en'));
  assert.equal(isoSeconds('PT1H2M3S'), 3723); assert.equal(isoSeconds('PT45S'), 45); assert.equal(isoSeconds('P1D'), 86400);
  assert.equal(kindOf(45), 'short'); assert.equal(kindOf(180), 'short'); assert.equal(kindOf(181), 'clip'); assert.equal(kindOf(null), 'clip');
  const { parseVideoLink } = await import('../src/routes/videos.js');
  assert.deepEqual(parseVideoLink('https://youtu.be/abcDEF12345?si=x'), { platform: 'youtube', kind: 'clip', video_id: 'abcDEF12345', url: 'https://www.youtube.com/watch?v=abcDEF12345' });
  assert.equal(parseVideoLink('https://www.youtube.com/shorts/GVYsVAHi3jc').kind, 'short');
  assert.equal(parseVideoLink('https://m.facebook.com/reel/123456789/?s=1').url, 'https://www.facebook.com/reel/123456789');
  assert.equal(parseVideoLink('https://www.instagram.com/reel/Cxyz12/').platform, 'instagram');
  assert.throws(() => parseVideoLink('https://www.youtube.com/'));
  const { fetchCost } = await import('../src/routes/competitors.js');
  const T = 2_000_000_000;
  assert.equal(fetchCost({ keywords: 'X', website: 'https://a.vn', feed_url: 'https://a.vn/feed' }, T), 2);
  assert.equal(fetchCost({ keywords: 'X', website: 'https://a.vn', feed_type: 'none', feed_checked_at: T - 86400 }, T), 1, 'website không có RSS: 7 ngày mới dò lại');
  assert.equal(fetchCost({ keywords: 'X', website: 'https://a.vn', feed_type: 'none', feed_checked_at: T - 8 * 86400 }, T), 15);
}
// Kênh vệ tinh: slug không dấu, UTM, nhận diện trình đọc link, quy tắc 1,5 lần, ngày giờ Việt Nam, kênh mẫu đúng quy tắc nội dung
{
  const { slugify, withUtm, isBot, summarize, vnDay, COPHAM } = await import('../src/routes/satellite.js');
  assert.equal(slugify('Cô Pham & Chú Bây'), 'co-pham-chu-bay');
  assert.equal(slugify('Đồng Đất Việt!'), 'dong-dat-viet');
  assert.equal(withUtm('https://farmbase.vn/dich-vu?a=1', { channelSlug: 'co-pham-chu-bay', platform: 'tiktok', itemId: 7 }), 'https://farmbase.vn/dich-vu?a=1&utm_source=ve-tinh&utm_medium=tiktok&utm_campaign=co-pham-chu-bay&utm_content=video-7');
  assert.ok(withUtm('https://a.vn/?utm_source=rieng', { channelSlug: 'x' }).includes('utm_source=rieng'), 'giữ UTM có sẵn');
  assert.ok(isBot('facebookexternalhit/1.1') && isBot('') && isBot('Zalo preview') && !isBot('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 [FBAN/FBIOS]'));
  assert.equal(vnDay(Date.parse('2026-12-10T18:00:00Z') / 1000), '2026-12-11', 'sau 17h UTC là ngày hôm sau ở Việt Nam');
  const items = [1, 2, 3, 4].map((id) => ({ id, pillar: id <= 2 ? 1 : 2, status: 'da_dang' }));
  const posts = [{ item_id: 1, views: 1000, comments: 5, shares: 5 }, { item_id: 2, views: 1000, comments: 4, shares: 6 }, { item_id: 3, views: 1000, comments: 9, shares: 9 }, { item_id: 4, views: 100, comments: 50, shares: 50 }];
  const sm = summarize(items, posts, [{ clicks: 9 }], [{ day: vnDay(), n: 3 }, { day: '2000-01-01', n: 5 }]);
  assert.equal(sm.itemStats[4].eng_per_1k, null, 'dưới 200 lượt xem chưa tính');
  assert.equal(sm.itemStats[3].series, false, '3 video: 18 so với trung bình 12,7 chưa đủ 1,5 lần');
  const sm2 = summarize([...items, { id: 5, pillar: 1 }], [...posts, { item_id: 5, views: 1000, comments: 5, shares: 5 }, { item_id: 3, views: 0, comments: 20, shares: 0 }]);
  assert.equal(sm2.itemStats[3].series, true, 'vượt 1,5 lần trung bình kênh thì gợi ý làm series');
  assert.equal(sm.totals.clicks_7, 3); assert.equal(sm.totals.clicks_all, 9);
  assert.deepEqual(sm.pillars.map((p) => [p.pillar, p.videos]), [[1, 2], [2, 2]]);
  const all = JSON.stringify(COPHAM);
  assert.ok(!/\bha\b|hecta|nông hộ|hộ dân|cấp mã|DurianBase|0911/i.test(all), 'kênh mẫu không nêu diện tích, số hộ, cấp mã, số Mrs Ngọc');
  assert.equal(COPHAM.pillars.length, 8); assert.equal(COPHAM.items.length, 6);
}
console.log('unit: đạt');

// Trang cộng đồng, nhóm khách xem clip
{
  const { communityWarnings, PROVINCES, clipFields, aiLabelOn } = await import('../src/lib/audience.js');
  const { placeId, sumClips, readReelMetrics } = await import('../src/routes/audience.js');
  assert.equal(PROVINCES.length, 34); assert.equal(new Set(PROVINCES).size, 34);
  // Nội dung thật của kênh không bị cảnh báo nhầm
  for (const ok of ['Một ngàn cân mà cân lên chỉ có 500 ký', 'Bón 5 kg mỗi gốc, tưới 3 lần', 'Đà Lạt mùa này lạnh', '10 đồng bào Ê Đê kể chuyện', 'Năm 2026 trồng 1.200 cây', 'Tập 10 đăng lúc 19h30']) assert.deepEqual(communityWarnings(ok), [], ok);
  assert.deepEqual(communityWarnings('#FarmBase'), ['tên FarmBase']);
  assert.deepEqual(communityWarnings('Phân này 50k một bao'), ['giá tiền']);
  assert.deepEqual(communityWarnings('Cà phê 120.000 đồng'), ['giá tiền']);
  assert.deepEqual(communityWarnings('Mua ngay hôm nay'), ['lời mời mua hoặc liên hệ']);
  assert.equal(placeId('https://www.facebook.com/profile.php?id=123456'), '123456');
  assert.equal(placeId('https://facebook.com/pages/Gia-Lai/1234567/'), '1234567');
  assert.equal(placeId('https://facebook.com.xau.vn/1234567'), null);
  assert.equal(aiLabelOn({ ai_label: null }, { community: 1 }), true);
  assert.equal(aiLabelOn({ ai_label: 0 }, { community: 1 }), false);
  assert.equal(clipFields({}, { audience: 'htx' }).audience, 'htx');
  const s = sumClips([{ views: 100, avg_ms: 10000, shares: null }, { views: 300, avg_ms: 2000, shares: null }]);
  assert.deepEqual([s.views, s.avg_ms, s.shares], [400, 4000, null]);
  assert.equal(readReelMetrics({ data: [{ name: 'post_video_social_actions', values: [{ value: 9 }] }] }).shares, null, 'số gộp không tính là chia sẻ');
  console.log('unit: nhóm khách, Trang cộng đồng đạt');
}

// Báo cáo từng video: đọc biểu đồ giữ chân, chỉ số tính thêm, tăng theo ngày
{
  const { readRetention, readReelMetrics, clipMetrics, dailyGrowth, retentionAt, vnDay } = await import('../src/lib/clip-stats.js');
  assert.deepEqual(readRetention({ 0: 1, 2: 0.4, 1: 0.6 }), [[0, 1], [0.5, 0.6], [1, 0.4]], 'xếp theo số, không theo chữ');
  assert.deepEqual(readRetention({ 0: 100, 1: 60, 2: 40 }), [[0, 1], [0.5, 0.6], [1, 0.4]], 'nhận cả dạng phần trăm');
  assert.equal(readRetention([1.2, 0.8, 0.5])[0][1], 1.2, 'xem lại có thể vượt 100%');
  assert.equal(readRetention({}), null); assert.equal(readRetention(0.5), null);
  assert.equal(retentionAt([[0, 1], [0.5, 0.6], [1, 0.4]], 0.25), 0.8);
  const m = readReelMetrics({ data: [{ name: 'post_video_social_actions', values: [{ value: { COMMENT: 2 } }] }, { name: 'post_video_likes_by_reaction_type', values: [{ value: {} }] }] });
  assert.deepEqual([m.comments, m.shares, m.likes, m.replays], [2, 0, 0, null]);
  // Clip 40 giây, mất người mạnh ở giây 20 đến 24
  const c = clipMetrics({ views: 1000, shares: 12, comments: null, follows: 0, likes: 5, avg_ms: 10000, length_ms: 40000, retention: [[0, 1], [0.075, 0.7], [0.5, 0.6], [0.6, 0.2], [1, 0.1]] });
  assert.deepEqual([c.watched, c.hook, c.share_1k, c.comment_1k, c.follow_1k, c.drop.from, c.drop.to, c.drop.lost], [0.25, 0.7, 12, null, 0, 20, 24, 0.4]);
  assert.deepEqual(clipMetrics({ views: null, avg_ms: null, length_ms: null, retention: null }), { watched: null, hook: null, finish: null, share_1k: null, comment_1k: null, follow_1k: null, like_1k: null, drop: null });
  const T = (s) => Date.parse(`${s}+07:00`) / 1000;
  assert.equal(vnDay(T('2026-12-29T05:00:00')), '2026-12-29');
  const pub = T('2026-12-26T19:30:00');
  assert.deepEqual(dailyGrowth([{ at: T('2026-12-27T05:00:00'), views: 300 }, { at: T('2026-12-28T05:00:00'), views: 900 }, { at: T('2026-12-30T05:00:00'), views: 1100 }], pub),
    [{ day: '2026-12-26', views: 300 }, { day: '2026-12-27', views: 600 }, { day: '2026-12-28', views: 100 }, { day: '2026-12-29', views: 100 }], 'sáng tính cho hôm trước, thiếu ngày thì chia đều');
  assert.deepEqual(dailyGrowth([{ at: T('2026-12-27T05:00:00'), views: 5000 }], T('2026-12-01T19:30:00')), [], 'clip cũ mới đọc 1 lần: chưa biết mức tăng');
  assert.deepEqual(dailyGrowth([{ at: T('2026-12-27T05:00:00'), views: 100 }, { at: T('2026-12-28T05:00:00'), views: 90 }], 0), [{ day: '2026-12-27', views: 0 }], 'Facebook giảm số thì tính 0');
  console.log('unit: báo cáo từng video đạt');
}

// Kênh YouTube: kiểm tra tiêu đề, mô tả, thẻ, giờ hẹn và thân yêu cầu gửi YouTube
{
  const { cleanTitle, cleanDescription, cleanTags, cleanSchedule, videoResource } = await import('../src/routes/youtube.js');
  assert.equal(cleanTitle('  Sầu   riêng  '), 'Sầu riêng');
  assert.throws(() => cleanTitle('a <b>'), /dấu </);
  assert.throws(() => cleanTitle('ắ'.repeat(101)), /100 ký tự/);
  assert.equal(cleanTitle('ắ'.repeat(100)).length, 100, 'đếm theo ký tự, không theo byte');
  assert.throws(() => cleanDescription('đ'.repeat(2600)), /5.000 byte/, 'chữ có dấu 2 byte: 2.600 chữ vượt 5.000 byte');
  assert.deepEqual(cleanTags('#Sầu riêng, sầu riêng, ,FarmBase,<x>'), ['Sầu riêng', 'FarmBase', 'x']);
  assert.deepEqual(cleanTags(['a', 'b']), ['a', 'b']);
  assert.throws(() => cleanTags(Array.from({ length: 60 }, (_, i) => `the so ${i}`)), /500 ký tự/, 'thẻ có dấu cách tính thêm 2 ký tự');
  const t0 = 1_800_000_000;
  assert.equal(cleanSchedule('', t0), null);
  assert.throws(() => cleanSchedule(t0 + 600, t0), /15 phút/);
  assert.throws(() => cleanSchedule(t0 + 200 * 86400, t0), /180 ngày/);
  const base = { title: 'T', description: 'D', tags: '["a"]', category_id: '27', privacy: 'unlisted', made_for_kids: 0, ai_label: 1 };
  assert.deepEqual(videoResource({ ...base, scheduled_at: null }, t0).status, { privacyStatus: 'unlisted', selfDeclaredMadeForKids: false, containsSyntheticMedia: true, embeddable: true });
  const s = videoResource({ ...base, privacy: 'public', scheduled_at: t0 + 3600 }, t0);
  assert.deepEqual([s.status.privacyStatus, s.status.publishAt, s.snippet.tags, s.snippet.defaultLanguage], ['private', new Date((t0 + 3600) * 1000).toISOString(), ['a'], 'vi']);
  console.log('unit: kênh YouTube đạt');
}
