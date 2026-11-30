// Ảnh, video thành prompt (image to prompt, video to prompt) cho Thư viện prompt.
// Cách làm theo các dự án mã nguồn mở: CLIP Interrogator, Florence-2, JoyCaption (mô tả ảnh thành prompt),
// Qwen2.5-VL, LLaVA-Video (đọc video theo các khung hình lấy mẫu đều). Trình duyệt thu nhỏ ảnh và cắt khung hình
// video (canvas), máy chủ chỉ gửi ảnh JPEG nhỏ cho mô hình thị giác. Mặc định dùng Llama 4 Scout trên Workers AI
// (mô hình mở, miễn phí trong hạn mức hằng ngày); chỉ dùng Claude (tốn phí) khi người dùng chọn. Không lưu ảnh lên máy chủ.
import Anthropic from '@anthropic-ai/sdk';
import { HttpError, json, readJson, now } from '../lib/http.js';
import { requireRole } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { aiProvider, parseJson, PROVIDER_LABELS, claudeModels, recordUsage } from '../lib/ai.js';
import { getSetting, putSetting, promptLibrary, pickMediaTemplates, ruleCheck } from './assistant.js';

const VISION_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';
const MAX_IMG = 400_000; // ký tự base64 mỗi ảnh (khoảng 300 KB)
const MAX_FRAMES = 8;
const tidy = (s, n) => String(s || '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);

function readImages(body, kind) {
  const list = Array.isArray(body.images) ? body.images : [];
  const imgs = [];
  for (const x of list.slice(0, kind === 'video' ? MAX_FRAMES : 1)) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(x || ''));
    if (!m) throw new HttpError(400, 'Ảnh gửi lên không hợp lệ (chỉ nhận JPEG, PNG, WebP)', 'bad_image');
    if (m[2].length > MAX_IMG) throw new HttpError(413, 'Ảnh quá lớn, vui lòng chọn ảnh nhỏ hơn', 'too_large');
    imgs.push({ type: m[1], data: m[2] });
  }
  if (!imgs.length) throw new HttpError(400, kind === 'video' ? 'Chưa lấy được khung hình nào từ video' : 'Chưa chọn ảnh', 'empty');
  return imgs;
}

const SYSTEM = [
  'Bạn là chuyên gia đọc hình ảnh, video và viết prompt (image to prompt, video to prompt) cho đội truyền thông BVI và FarmBase (nông nghiệp, sầu riêng, cà phê, truy xuất nguồn gốc).',
  'Nhìn kỹ nội dung được gửi và mô tả đúng những gì thấy: chủ thể, bối cảnh, bố cục, góc máy, ống kính, ánh sáng, màu sắc, chất liệu, chữ trên hình, phong cách. Không đoán tên người, không bịa thương hiệu hay số liệu không có trong hình.',
  'Không nêu số hộ, diện tích, số vùng trồng đã triển khai. Không viết FarmBase hay BVI "cấp mã". Không mô tả CCCD, sổ đỏ, số điện thoại hay khuôn mặt nhận diện được của bà con trong prompt; nếu hình có, ghi là cần làm mờ hoặc thay.',
  'Chỉ trả đúng một đối tượng JSON hợp lệ, không giải thích thêm.',
].join('\n\n');

function userPrompt(kind, n, duration, note) {
  const common = `"title":"tên ngắn cho prompt (tối đa 8 chữ)","summary":"mô tả nội dung 1–2 câu","prompt_vi":"prompt tiếng Việt chi tiết theo 8 mục, mỗi mục một dòng: 1. Chủ thể; 2. Bối cảnh; 3. Bố cục và khổ hình; 4. Góc máy, ống kính; 5. Ánh sáng; 6. Màu sắc, chất liệu; 7. Chữ trên hình (nếu có); 8. Phong cách và yêu cầu kỹ thuật","prompt_en":"one detailed English prompt (80–160 words) ready for image or video generators","negative":"những thứ cần tránh, cách nhau dấu phẩy","tags":["5–10 từ khóa tiếng Việt"],"aspect":"khổ hình đề xuất, ví dụ 4:5, 1:1, 9:16, 16:9","style":"phong cách (ảnh thật, phim tài liệu, quảng cáo sản phẩm...)"`;
  if (kind === 'video') {
    return `Đây là ${n} khung hình lấy đều theo thời gian từ một video${duration ? ` dài khoảng ${duration} giây` : ''}, xếp theo thứ tự. Hãy đọc video và viết prompt để tạo lại video tương tự.
${note ? `YÊU CẦU THÊM: ${note}\n` : ''}
Trả JSON {${common},"camera":"chuyển động máy quay chính","pace":"nhịp dựng, chuyển cảnh","storyline":"mạch truyện 3–5 câu","storyboard":"các cảnh theo thứ tự, mỗi dòng một cảnh: thời điểm, hình, chuyển động, chữ"}`;
  }
  return `Hãy đọc ảnh và viết prompt để tạo lại ảnh tương tự (image to prompt).
${note ? `YÊU CẦU THÊM: ${note}\n` : ''}
Trả JSON {${common}}`;
}

async function askVision(env, imgs, text, engine) {
  let provider = aiProvider(env);
  if (!provider) throw new HttpError(503, 'Chưa cài AI cho hệ thống', 'no_ai');
  if (provider !== 'fake') {
    if (engine === 'claude') {
      if (!env.ANTHROPIC_API_KEY) throw new HttpError(400, 'Hệ thống chưa cài khóa Claude, vui lòng chọn AI miễn phí', 'no_claude');
      provider = 'claude';
    } else {
      // Ưu tiên miễn phí: Workers AI; chỉ khi không bật Workers AI mới dùng Claude
      provider = env.AI ? 'workers' : env.ANTHROPIC_API_KEY ? 'claude' : null;
      if (!provider) throw new HttpError(503, 'Chưa bật Workers AI để đọc hình', 'no_ai');
    }
  }
  if (provider === 'fake') {
    return { provider, text: JSON.stringify({ title: 'Vườn sầu riêng buổi sáng', summary: 'Nông dân kiểm tra trái sầu riêng trong vườn.', prompt_vi: '1. Chủ thể: trái sầu riêng trên cành\n2. Bối cảnh: vườn sầu riêng buổi sáng\n3. Bố cục và khổ hình: 4:5, chủ thể giữa khung\n4. Góc máy, ống kính: 50mm, ngang tầm mắt\n5. Ánh sáng: nắng sớm xiên qua tán lá\n6. Màu sắc, chất liệu: xanh lá, vỏ gai rõ\n7. Chữ trên hình: không\n8. Phong cách và yêu cầu kỹ thuật: ảnh thật, sắc nét', prompt_en: 'Photorealistic durian fruit hanging on a branch in an orchard at sunrise, soft side light, 50mm lens, 4:5.', negative: 'vector, 3D, chữ méo', tags: ['sầu riêng', 'vườn', 'ảnh thật'], aspect: '4:5', style: 'Ảnh thật', camera: 'Đẩy máy chậm', pace: 'Chậm', storyline: 'Mở bằng vườn, cận trái, kết bằng nông dân mỉm cười.', storyboard: '0–3s: toàn cảnh vườn\n3–6s: cận trái sầu riêng' }) };
  }
  try {
    if (provider === 'claude') {
      const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
      const model = (await claudeModels(env)).fast; // Claude Haiku: rẻ nhất trong các model Claude
      const res = await client.messages.create({
        model, max_tokens: 3000, system: SYSTEM,
        messages: [{ role: 'user', content: [...imgs.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.type, data: i.data } })), { type: 'text', text }] }],
      });
      await recordUsage(env, model, res.usage, 'vision');
      return { provider, text: res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n') };
    }
    const out = await env.AI.run(VISION_MODEL, {
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: [...imgs.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.type};base64,${i.data}` } })), { type: 'text', text }] }],
      max_tokens: 2500, temperature: 0.4,
    });
    await recordUsage(env, 'workers', null, 'vision');
    const r = out?.response;
    return { provider: 'workers', text: r && typeof r === 'object' ? JSON.stringify(r) : r || '' };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    console.error('vision', provider, e?.message);
    throw new HttpError(502, provider === 'claude' ? `Claude báo lỗi: ${String(e?.message || '').slice(0, 200)}` : `AI miễn phí đang bận hoặc hết lượt trong ngày, vui lòng thử lại sau${env.ANTHROPIC_API_KEY ? ' hoặc chọn Claude' : ''}`, 'ai_error');
  }
}

// POST /api/prompt/from-media { kind: image|video, images: [dataURL], duration, note }
export async function mediaToPrompt(request, env, user) {
  if (user.role === 'agent') throw new HttpError(403, 'Không có quyền', 'forbidden');
  const body = await readJson(request);
  const kind = body.kind === 'video' ? 'video' : 'image';
  const imgs = readImages(body, kind);
  const duration = Math.min(Math.max(Math.round(Number(body.duration) || 0), 0), 3600);
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
  const engine = body.engine === 'claude' ? 'claude' : 'free';
  const { text, provider } = await askVision(env, imgs, userPrompt(kind, imgs.length, duration, note), engine);
  const r = parseJson(text) || {};
  const res = {
    kind,
    title: tidy(r.title, 80) || (kind === 'video' ? 'Prompt từ video' : 'Prompt từ ảnh'),
    summary: tidy(r.summary, 600),
    prompt_vi: tidy(r.prompt_vi, 4000),
    prompt_en: tidy(r.prompt_en, 3000),
    negative: tidy(r.negative, 600),
    tags: (Array.isArray(r.tags) ? r.tags : []).map((t) => tidy(t, 40)).filter(Boolean).slice(0, 12),
    aspect: tidy(r.aspect, 40),
    style: tidy(r.style, 200),
    camera: kind === 'video' ? tidy(r.camera, 400) : '',
    pace: kind === 'video' ? tidy(r.pace, 400) : '',
    storyline: kind === 'video' ? tidy(r.storyline, 1500) : '',
    storyboard: kind === 'video' ? tidy(r.storyboard, 3000) : '',
  };
  if (res.prompt_vi.length < 40 && res.prompt_en.length < 40) throw new HttpError(502, `AI chưa trả về prompt, vui lòng thử lại${provider === 'workers' && env.ANTHROPIC_API_KEY ? ' hoặc chọn Claude' : ''}`, 'ai_empty');
  // Gợi ý mẫu gần nhất trong Thư viện prompt để Quý khách đối chiếu
  const lib = await promptLibrary(env);
  const similar = pickMediaTemplates(lib, `${res.title} ${res.summary} ${res.tags.join(' ')}`, kind, /10\.?000/.test(res.summary), 3)
    .map((id) => ({ id, name: lib[id].n }));
  const issues = ruleCheck(`${res.summary}\n${res.prompt_vi}\n${res.storyline}\n${res.storyboard}`, {});
  await audit(env, request, user.id, 'media_to_prompt', `${kind === 'video' ? 'Video' : 'Ảnh'} thành prompt · ${res.title}`.slice(0, 80));
  return json({ ...res, frames: imgs.length, similar, issues, provider: PROVIDER_LABELS[provider], free: provider !== 'claude' });
}

// POST /api/prompt/extra { name, kind, text, keywords, why }: lưu prompt vào mục Prompt bổ sung (mã bs-NN), trợ lý dùng cho bài sau.
export async function savePromptExtra(request, env, user) {
  requireRole(user, 'owner', 'manager');
  const body = await readJson(request);
  const name = tidy(body.name, 80);
  const text = tidy(body.text, 6000);
  if (!name || text.length < 40) throw new HttpError(400, 'Thiếu tên hoặc nội dung prompt', 'invalid');
  const kind = body.kind === 'video' ? 'video' : 'image';
  const extra = await getSetting(env, 'prompt_extra', []);
  const n = extra.reduce((m, p) => Math.max(m, Number(String(p.id).split('-')[1]) || 0), 0) + 1;
  const id = `bs-${String(n).padStart(2, '0')}`;
  extra.push({ id, name, kind, text, keywords: tidy(body.keywords, 300), why: tidy(body.why, 300) || (kind === 'video' ? 'Tạo từ video mẫu' : 'Tạo từ ảnh mẫu'), at: now() });
  await putSetting(env, 'prompt_extra', extra, user.id);
  await audit(env, request, user.id, 'prompt_extra_added', `${id} · ${name}`.slice(0, 80));
  return json({ ok: true, id });
}

// GET /api/prompt/from-media: cho trang biết có Claude để chọn hay không (mặc định luôn dùng AI miễn phí)
export async function mediaToPromptInfo(request, env, user) {
  if (user.role === 'agent') throw new HttpError(403, 'Không có quyền', 'forbidden');
  return json({ free: !!env.AI || env.AI_FAKE_REPLY !== undefined, claude: !!env.ANTHROPIC_API_KEY });
}
