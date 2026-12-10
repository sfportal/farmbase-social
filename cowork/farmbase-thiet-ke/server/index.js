#!/usr/bin/env node
// Máy chủ MCP (stdio) cho Cowork: gọi API /api/cowork/* của FarmBase Social bằng mã kết nối.
// Không cần thư viện ngoài (Node 18+). Chỉ đọc, ghi file trong thư mục làm việc đã chọn khi cài.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const BASE = String(process.env.FARMBASE_URL || 'https://farmbase-social.sfportal.workers.dev').replace(/\/+$/, '');
const KEY = String(process.env.FARMBASE_KEY || '').trim();
// Mã API đăng bài (fbk_..., quyền ghi) cho các công cụ fb_*: tải clip, tạo bài chờ duyệt, hẹn giờ. Không bắt buộc.
const POST_KEY = String(process.env.FARMBASE_POST_KEY || '').trim();
const MAX_CLIP = 95 * 1024 * 1024;
// Thư mục làm việc: nhận ~, $HOME, ${HOME} (Claude Desktop có thể truyền nguyên chuỗi chưa thay); đường dẫn tương đối tính từ thư mục nhà.
function homePath(v) {
  const h = os.homedir();
  let p = String(v || '').trim().replace(/\$\{HOME\}|\$HOME(?![A-Za-z0-9_])/g, h).replace(/^~(?=$|[\/\\])/, h);
  if (!p || p.includes('${')) p = path.join(h, 'media-AI');
  return path.isAbsolute(p) ? path.resolve(p) : path.resolve(h, p);
}
const ROOT = homePath(process.env.FARMBASE_FOLDER);
const WORK = 'cowork-thiet-ke';
const MAX_DOWNLOAD = 25 * 1024 * 1024;
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.gif': 'image/gif' };

const code = (id) => `TK-${String(id).padStart(4, '0')}`;
const rcode = (id) => `YC-${String(id).padStart(4, '0')}`;
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');

// Đường dẫn Cowork đưa vào có thể là: tương đối trong thư mục làm việc, tuyệt đối trên máy, hoặc đường dẫn trong máy ảo
// dạng .../mnt/<tên thư mục>/x. Mọi trường hợp đều phải nằm trong thư mục làm việc.
function resolveIn(p) {
  let s = String(p || '').trim();
  if (!s) throw new Error('Thiếu đường dẫn file');
  const marker = `/mnt/${path.basename(ROOT)}/`;
  const i = s.indexOf(marker);
  let abs;
  if (i >= 0) abs = path.join(ROOT, s.slice(i + marker.length));
  else if (path.isAbsolute(s)) abs = s;
  else abs = path.join(ROOT, s.replace(/^\.?\/+/, ''));
  abs = path.resolve(abs);
  const real = fs.existsSync(abs) ? fs.realpathSync(abs) : abs;
  const root = fs.existsSync(ROOT) ? fs.realpathSync(ROOT) : ROOT;
  if (real !== root && !real.startsWith(root + path.sep)) throw new Error(`Chỉ dùng file trong thư mục làm việc ${ROOT}`);
  return real;
}
function reqDir(id, ...sub) {
  const d = path.join(ROOT, WORK, rcode(id), ...sub);
  fs.mkdirSync(d, { recursive: true });
  return d;
}
function jobDir(id, ...sub) {
  const d = path.join(ROOT, WORK, code(id), ...sub);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

async function api(method, p, { body, raw, type } = {}) {
  if (!KEY) throw new Error('Chưa nhập Mã kết nối Cowork trong cài đặt tiện ích');
  const headers = { authorization: `Bearer ${KEY}` };
  let payload;
  if (raw) { payload = raw; headers['content-type'] = type; headers['content-length'] = String(raw.length); }
  else if (body !== undefined) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
  const res = await fetch(`${BASE}${p}`, { method, headers, body: payload });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${data.error || `FarmBase Social trả lỗi ${res.status}`}${data.code ? ` (${data.code})` : ''}`);
  return data;
}

// Tải file zip của yêu cầu (cần mã kết nối) rồi giải nén bằng lệnh unzip có sẵn trên máy (bỏ qua đường dẫn ra ngoài thư mục).
async function downloadZip(url, dir, name) {
  const res = await fetch(url, { headers: { authorization: `Bearer ${KEY}` } });
  if (!res.ok) throw new Error(`Không tải được file zip (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(dir, { recursive: true });
  const zip = path.join(dir, `${name}.zip`);
  fs.writeFileSync(zip, buf);
  const out = path.join(dir, name);
  let unzipped = false, error = '';
  try {
    require('child_process').execFileSync('unzip', ['-o', '-q', zip, '-d', out], { stdio: 'ignore', timeout: 120000 });
    unzipped = true;
  } catch (e) { error = 'Chưa giải nén được, vui lòng tự giải nén file zip'; }
  const files = [];
  const walk = (d) => { for (const f of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) { if (f.name.startsWith('.') || f.name === '__MACOSX') continue; const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (files.length < 200) files.push(rel(p)); } };
  if (unzipped) walk(out);
  return { zip: rel(zip), bytes: buf.length, folder: unzipped ? rel(out) : null, files, error: error || undefined };
}

async function download(url, dest) {
  const u = new URL(url, BASE);
  if (u.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) throw new Error('Chỉ tải từ địa chỉ https');
  const res = await fetch(u, { redirect: 'follow', headers: { 'user-agent': 'farmbase-cowork/1.0' } });
  if (!res.ok) throw new Error(`Không tải được ảnh (${res.status})`);
  const type = (res.headers.get('content-type') || '').split(';')[0];
  if (!/^image\/|^video\/mp4/.test(type)) throw new Error(`Địa chỉ không phải ảnh (${type || 'không rõ loại'})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_DOWNLOAD) throw new Error('Ảnh quá lớn (tối đa 25 MB)');
  const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'video/mp4': '.mp4' }[type] || '';
  const file = path.extname(dest) ? dest : dest + ext;
  fs.writeFileSync(file, buf);
  return { path: rel(file), host_path: file, bytes: buf.length, type };
}

const safeName = (s, fb) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || fb;

// ---------- Đăng bài qua API mở (mã fbk_...) ----------
async function postApi(method, p, { body, raw, type } = {}) {
  if (!/^fbk_/.test(POST_KEY)) throw new Error('Chưa nhập "Mã API đăng bài" (fbk_..., quyền ghi) trong cài đặt tiện ích. Chủ hệ thống tạo mã ở FarmBase Social, mục Kết nối API, MCP.');
  const headers = { authorization: `Bearer ${POST_KEY}` };
  let payload;
  if (raw) { payload = raw; headers['content-type'] = type; headers['content-length'] = String(raw.length); }
  else if (body !== undefined) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
  const res = await fetch(`${BASE}${p}`, { method, headers, body: payload });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${data.error || `FarmBase Social trả lỗi ${res.status}`}${data.code ? ` (${data.code})` : ''}`);
  return data;
}
// Các công cụ fb_* (trừ tải file trên máy) gọi thẳng công cụ cùng tên trên máy chủ MCP /api/mcp.
const REMOTE = { fb_list_pages: 'list_pages', fb_list_posts: 'list_posts', fb_get_post: 'get_post', fb_list_media: 'list_media', fb_suggest_times: 'suggest_times', fb_import_media: 'import_media', fb_create_post: 'create_post', fb_create_posts: 'create_posts', fb_update_post: 'update_post', fb_submit_post: 'submit_post', fb_list_topics: 'list_topics' };
async function callPostTool(name, a) {
  if (name === 'fb_upload_file') {
    const file = resolveIn(a.path);
    const type = MIME[path.extname(file).toLowerCase()];
    if (!type) throw new Error('Chỉ tải JPG, PNG, WEBP, GIF hoặc MP4, MOV');
    const size = fs.statSync(file).size;
    if (type.startsWith('video/') && size > MAX_CLIP) throw new Error(`Clip ${Math.round(size / 1048576)} MB, tối đa 95 MB: vui lòng xuất lại nhẹ hơn (ví dụ ffmpeg -crf 26) rồi tải lại`);
    const q = new URLSearchParams({ page_id: String(a.page_id || ''), name: String(a.name || path.basename(file)).slice(0, 200) });
    if (a.note) q.set('note', String(a.note).slice(0, 900));
    if (a.source === 'ai') q.set('source', 'ai');
    return postApi('POST', `/api/v1/media?${q}`, { raw: fs.readFileSync(file), type });
  }
  const tool = REMOTE[name];
  if (!tool) throw new Error(`Không có công cụ ${name}`);
  const d = await postApi('POST', '/api/mcp', { body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: a } } });
  if (d.error) throw new Error(d.error.message);
  const r = d.result || {};
  if (r.isError) throw new Error((r.content || []).map((c) => c.text).join(' ') || 'Lỗi');
  return r.structuredContent || r.content;
}
const PAGE = { type: 'string', description: 'id Fanpage (lấy từ fb_list_pages)' };
const WHEN = { description: 'Giờ đăng: "2026-12-12T19:30" (giờ Việt Nam) hoặc Unix giây; cách hiện tại ít nhất 15 phút' };
const POST_PROPS = { page_id: PAGE, message: { type: 'string', description: 'Nội dung bài, chú thích clip' }, media_ids: { type: 'array', items: { type: 'integer' }, description: 'id clip (đúng 1) hoặc ảnh (tối đa 10) từ fb_upload_file' }, as_reel: { type: 'boolean', description: 'Đăng dạng Reels: clip dọc 9:16, 3 đến 90 giây' }, scheduled_at: WHEN, link: { type: 'string' }, action: { type: 'string', enum: ['submit', 'draft'], description: 'submit = chờ duyệt (mặc định), draft = nháp' } };
const POST_TOOLS = [
  { name: 'fb_list_pages', description: 'Đăng bài: danh sách Fanpage mã API được dùng (id, tên).', inputSchema: { type: 'object', properties: {} } },
  { name: 'fb_upload_file', description: 'Đăng bài: tải một clip MP4/MOV (tối đa 95 MB) hoặc ảnh (tối đa 10 MB) từ thư mục làm việc trên máy vào Kho của Fanpage. Trả về media.id để dùng cho fb_create_post. Không cần trình duyệt.', inputSchema: { type: 'object', properties: { page_id: PAGE, path: { type: 'string', description: 'Đường dẫn file trong thư mục làm việc' }, name: { type: 'string' }, note: { type: 'string' }, source: { type: 'string', enum: ['upload', 'ai'] } }, required: ['page_id', 'path'] } },
  { name: 'fb_import_media', description: 'Đăng bài: nhập clip hoặc ảnh từ link https công khai vào Kho của Fanpage (clip tối đa 300 MB).', inputSchema: { type: 'object', properties: { page_id: PAGE, url: { type: 'string' }, name: { type: 'string' }, note: { type: 'string' } }, required: ['page_id', 'url'] } },
  { name: 'fb_list_media', description: 'Đăng bài: ảnh, clip đã có trong Kho của Fanpage.', inputSchema: { type: 'object', properties: { page_id: PAGE, kind: { type: 'string', enum: ['image', 'video'] }, limit: { type: 'integer' } }, required: ['page_id'] } },
  { name: 'fb_suggest_times', description: 'Đăng bài: gợi ý giờ đăng còn trống của Fanpage.', inputSchema: { type: 'object', properties: { page_id: PAGE, days: { type: 'integer' }, n: { type: 'integer' } }, required: ['page_id'] } },
  { name: 'fb_list_topics', description: 'Đăng bài: chủ đề nội dung của Fanpage.', inputSchema: { type: 'object', properties: { page_id: PAGE }, required: ['page_id'] } },
  { name: 'fb_create_post', description: 'Đăng bài: tạo bài CHỜ DUYỆT (hoặc nháp) kèm clip/ảnh, Reels, giờ hẹn. Không đăng ngay: nhân sự duyệt trên FarmBase Social.', inputSchema: { type: 'object', properties: POST_PROPS, required: ['page_id', 'message'] } },
  { name: 'fb_create_posts', description: 'Đăng bài: tạo nhiều bài một lần (tối đa 20), mỗi phần tử như fb_create_post.', inputSchema: { type: 'object', properties: { posts: { type: 'array', items: { type: 'object', properties: POST_PROPS, required: ['page_id', 'message'] } } }, required: ['posts'] } },
  { name: 'fb_list_posts', description: 'Đăng bài: danh sách bài và trạng thái (draft, pending, scheduled, published, rejected, failed).', inputSchema: { type: 'object', properties: { page_id: PAGE, status: { type: 'string' }, limit: { type: 'integer' } } } },
  { name: 'fb_get_post', description: 'Đăng bài: xem một bài, trạng thái, lý do từ chối, lỗi đăng.', inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] } },
  { name: 'fb_update_post', description: 'Đăng bài: sửa bài nháp/chờ duyệt do mã tạo (nội dung, clip, giờ hẹn, Reels); chỉ gửi trường cần đổi.', inputSchema: { type: 'object', properties: { id: { type: 'integer' }, message: { type: 'string' }, media_ids: { type: 'array', items: { type: 'integer' } }, as_reel: { type: 'boolean' }, scheduled_at: WHEN, link: { type: 'string' } }, required: ['id'] } },
  { name: 'fb_submit_post', description: 'Đăng bài: gửi duyệt bài nháp do mã tạo.', inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] } },
];

const TOOLS = [
  { name: 'list_design_jobs', description: 'Liệt kê việc thiết kế đang chờ trên FarmBase Social (bài trợ lý AI chưa có hình, việc cần sửa, việc thêm phương án). Gọi đầu mỗi lượt.', inputSchema: { type: 'object', properties: {} } },
  { name: 'get_design_job', description: 'Lấy chi tiết một việc: nội dung bài, prompt hình, kích thước, ảnh thật trong Kho ảnh của Trang (có url), quy tắc nhận diện và nội dung, góp ý của nhân sự, hình các vòng trước (tự tải về thư mục làm việc). Trả về thư mục làm việc của việc.', inputSchema: { type: 'object', properties: { job_id: { type: 'integer' } }, required: ['job_id'] } },
  { name: 'claim_design_job', description: 'Nhận việc trước khi làm. Giữ việc 2 giờ. Việc đã có người nhận sẽ báo lỗi, khi đó bỏ qua.', inputSchema: { type: 'object', properties: { job_id: { type: 'integer' } }, required: ['job_id'] } },
  { name: 'download_image', description: 'Tải một ảnh (url https: ảnh trong Kho ảnh của hệ thống, ảnh Google Drive công khai, ảnh miễn phí Unsplash, Pexels, Pixabay) về thư mục nguồn của việc. Trả về đường dẫn trong thư mục làm việc.', inputSchema: { type: 'object', properties: { job_id: { type: 'integer' }, url: { type: 'string' }, name: { type: 'string', description: 'Tên file gợi ý, không dấu' } }, required: ['job_id', 'url'] } },
  { name: 'upload_design_file', description: 'Tải một file đã thiết kế (JPG, PNG, WEBP tối đa 10 MB; MP4 tối đa 95 MB) lên FarmBase Social cho việc đang giữ. path là đường dẫn trong thư mục làm việc (tương đối, hoặc đường dẫn .../mnt/<thư mục>/...).', inputSchema: { type: 'object', properties: { job_id: { type: 'integer' }, path: { type: 'string' }, label: { type: 'string', description: 'Tên phương án: A, B, C' }, note: { type: 'string', description: 'Ý tưởng, nguồn ảnh (ghi rõ Kho #mã hoặc link ảnh miễn phí)' } }, required: ['job_id', 'path'] } },
  { name: 'submit_design_job', description: 'Báo đã giao sau khi tải đủ file. note: tóm tắt ý tưởng, nguồn ảnh, điểm nhân sự cần lưu ý.', inputSchema: { type: 'object', properties: { job_id: { type: 'integer' }, note: { type: 'string' } }, required: ['job_id'] } },
  { name: 'release_design_job', description: 'Trả việc khi không làm được (thiếu ảnh phù hợp, yêu cầu trái quy tắc...), ghi lý do để nhân sự xử lý.', inputSchema: { type: 'object', properties: { job_id: { type: 'integer' }, reason: { type: 'string' } }, required: ['job_id', 'reason'] } },
  { name: 'list_design_requests', description: 'Liệt kê yêu cầu thiết kế nhân sự gửi theo ngày (prompt, zip tài nguyên, zip mẫu). Cowork làm lúc 11h30 và 14h30.', inputSchema: { type: 'object', properties: {} } },
  { name: 'get_design_request', description: 'Chi tiết một yêu cầu: prompt, loại, số phương án, góp ý sửa, quy tắc nội dung; tự tải và giải nén zip tài nguyên, zip mẫu, hình các vòng trước về thư mục làm việc.', inputSchema: { type: 'object', properties: { request_id: { type: 'integer' } }, required: ['request_id'] } },
  { name: 'claim_design_request', description: 'Nhận yêu cầu trước khi làm (giữ 2 giờ). Đã có người nhận thì bỏ qua.', inputSchema: { type: 'object', properties: { request_id: { type: 'integer' } }, required: ['request_id'] } },
  { name: 'download_request_image', description: 'Tải một ảnh nguồn (https: Kho ảnh, Google Drive công khai, Unsplash, Pexels, Pixabay) về thư mục nguồn của yêu cầu.', inputSchema: { type: 'object', properties: { request_id: { type: 'integer' }, url: { type: 'string' }, name: { type: 'string' } }, required: ['request_id', 'url'] } },
  { name: 'upload_request_file', description: 'Tải một file kết quả (JPG, PNG, WEBP tối đa 10 MB; MP4 tối đa 95 MB) lên cho yêu cầu đang giữ.', inputSchema: { type: 'object', properties: { request_id: { type: 'integer' }, path: { type: 'string' }, label: { type: 'string' }, note: { type: 'string' } }, required: ['request_id', 'path'] } },
  { name: 'submit_design_request', description: 'Báo đã giao yêu cầu sau khi tải đủ file, kèm ghi chú.', inputSchema: { type: 'object', properties: { request_id: { type: 'integer' }, note: { type: 'string' } }, required: ['request_id'] } },
  { name: 'release_design_request', description: 'Trả yêu cầu khi không làm được, ghi lý do để nhân sự xử lý.', inputSchema: { type: 'object', properties: { request_id: { type: 'integer' }, reason: { type: 'string' } }, required: ['request_id', 'reason'] } },
];

async function uploadFrom(file, a, url) {
  const type = MIME[path.extname(file).toLowerCase()];
  if (!type) throw new Error('Chỉ tải JPG, PNG, WEBP hoặc MP4');
  const raw = fs.readFileSync(file);
  const q = new URLSearchParams({ name: path.basename(file) });
  if (a.label) q.set('label', String(a.label));
  if (a.note) q.set('note', String(a.note).slice(0, 900));
  return api('POST', `${url}?${q}`, { raw, type });
}

async function callRequestTool(name, a) {
  if (name === 'list_design_requests') return { work_folder: ROOT, ...(await api('GET', '/api/cowork/requests')) };
  const id = Math.floor(Number(a.request_id));
  if (!(id > 0)) throw new Error('Thiếu request_id');
  switch (name) {
    case 'get_design_request': {
      const d = await api('GET', `/api/cowork/requests/${id}`);
      const dir = reqDir(id);
      const out = { ...d, job_folder: rel(dir), job_folder_host: dir, sources_folder: rel(reqDir(id, 'nguon')), output_folder: rel(reqDir(id, `ket-qua-vong-${d.request.round}`)) };
      if (d.resource_zip_url) { try { out.resource = await downloadZip(d.resource_zip_url, dir, 'tai-nguyen'); } catch (e) { out.resource = { error: e.message }; } }
      if (d.sample_zip_url) { try { out.sample = await downloadZip(d.sample_zip_url, dir, 'mau'); } catch (e) { out.sample = { error: e.message }; } }
      const prev = [];
      for (const f of d.request.files || []) {
        try { prev.push({ round: f.round, label: f.label, ...(await download(f.full_url, path.join(reqDir(id, `vong-${f.round}`), safeName(`${f.label}-${f.id}`, String(f.id))))) }); } catch (e) { prev.push({ round: f.round, label: f.label, error: e.message }); }
      }
      out.previous_files_downloaded = prev;
      return out;
    }
    case 'claim_design_request': return api('POST', `/api/cowork/requests/${id}/claim`);
    case 'download_request_image': return download(String(a.url || ''), path.join(reqDir(id, 'nguon'), safeName(a.name, `anh-${Date.now()}`)));
    case 'upload_request_file': return uploadFrom(resolveIn(a.path), a, `/api/cowork/requests/${id}/files`);
    case 'submit_design_request': return api('POST', `/api/cowork/requests/${id}/submit`, { body: { note: String(a.note || '') } });
    case 'release_design_request': return api('POST', `/api/cowork/requests/${id}/release`, { body: { reason: String(a.reason || '') } });
    default: throw new Error(`Không có công cụ ${name}`);
  }
}

async function callTool(name, a = {}) {
  if (name && name.startsWith('fb_')) return callPostTool(name, a);
  if (/design_request|request_/.test(name)) return callRequestTool(name, a);
  const id = Math.floor(Number(a.job_id));
  if (name !== 'list_design_jobs' && !(id > 0)) throw new Error('Thiếu job_id');
  switch (name) {
    case 'list_design_jobs': {
      const d = await api('GET', '/api/cowork/jobs');
      return { work_folder: ROOT, ...d };
    }
    case 'get_design_job': {
      const d = await api('GET', `/api/cowork/jobs/${id}`);
      const dir = jobDir(id);
      const prev = [];
      for (const f of d.job.files || []) {
        try { prev.push({ round: f.round, label: f.label, ...(await download(f.full_url, path.join(jobDir(id, `vong-${f.round}`), safeName(`${f.label}-${f.id}`, String(f.id))))) }); } catch (e) { prev.push({ round: f.round, label: f.label, error: e.message }); }
      }
      return { ...d, previous_files_downloaded: prev, job_folder: rel(dir), job_folder_host: dir, sources_folder: rel(jobDir(id, 'nguon')), output_folder: rel(jobDir(id, `ket-qua-vong-${d.job.round}`)) };
    }
    case 'claim_design_job': return api('POST', `/api/cowork/jobs/${id}/claim`);
    case 'download_image': return download(String(a.url || ''), path.join(jobDir(id, 'nguon'), safeName(a.name, `anh-${Date.now()}`)));
    case 'upload_design_file': {
      const file = resolveIn(a.path);
      const type = MIME[path.extname(file).toLowerCase()];
      if (!type) throw new Error('Chỉ tải JPG, PNG, WEBP hoặc MP4');
      const raw = fs.readFileSync(file);
      const q = new URLSearchParams({ name: path.basename(file) });
      if (a.label) q.set('label', String(a.label));
      if (a.note) q.set('note', String(a.note).slice(0, 900));
      return api('POST', `/api/cowork/jobs/${id}/files?${q}`, { raw, type });
    }
    case 'submit_design_job': return api('POST', `/api/cowork/jobs/${id}/submit`, { body: { note: String(a.note || '') } });
    case 'release_design_job': return api('POST', `/api/cowork/jobs/${id}/release`, { body: { reason: String(a.reason || '') } });
    default: throw new Error(`Không có công cụ ${name}`);
  }
}

// ---------- JSON-RPC qua stdio (mỗi dòng một thông điệp) ----------
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
async function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined) return; // thông báo (notifications/initialized...)
  try {
    if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'farmbase-thiet-ke', version: '1.2.0' } } });
    if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
    if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: [...TOOLS, ...POST_TOOLS] } });
    if (method === 'tools/call') {
      try {
        const out = await callTool(params?.name, params?.arguments || {});
        return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] } });
      } catch (e) {
        return send({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: `Lỗi: ${e.message}` }] } });
      }
    }
    return send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Không hỗ trợ ${method}` } });
  } catch (e) {
    return send({ jsonrpc: '2.0', id, error: { code: -32603, message: e.message } });
  }
}
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON không hợp lệ' } }); continue; }
    handle(msg);
  }
});
module.exports = { resolveIn, safeName, callTool, TOOLS, POST_TOOLS };
