/**
 * 收集箱同源 API（/dsh-todo-inbox/api/*）。
 *
 * 本地存储：todos.json + files/<事项名称>/。
 *
 * 安全边界（与 dsh-quote-console 同一套）：
 *   - 只在宿主有 webServer 时注册；
 *   - 32 字节随机 token，通过 `webserver/index-inject` 注入页面全局；
 *   - 请求必须带 token；
 *   - 只收 JSON、限制 body；
 *   - 复制件只从 <dataDir>/files 下读；引用件只读「用户显式登记过」的绝对路径。
 */
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { loadConfig } from './config.mjs';
import {
  addProject, addTimeline, attachmentAbs, createItem, deleteProject, ensureDirs, ensureItemDir,
  filesDir, itemById, listProjects, loadStore, mimeOfName, moveProject, publicItem, publicStore,
  referenceAttachment, pruneEmptyDirs, projectIcons, renameItemDir, renameProject, safeFileName, setProjectIcon,
  saveAttachment, saveAttachmentFromPath, STATUSES, trashItemDir, updateStore,
} from './store.mjs';
import { describeImage } from './vision.mjs';

export const BASE_PATH = '/dsh-todo-inbox';
const API = BASE_PATH + '/api';
const INDEX_GLOBAL = '__DSH_TODO_INBOX__';
const MAX_BODY = 64 * 1024 * 1024;

/**
 * 同源 API 的 CSRF token。
 * 必须**跨插件重载保持稳定**：页面里的 token 是 index.html 注入的，插件一重载就会换新，
 * 旧页面所有请求立刻 401（表现为「token 无效 / 没有任务卡片」）。所以落盘复用。
 */
function loadOrCreateToken(cfg) {
  const file = path.join(cfg.dataDir, '.inbox-token');
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (/^[a-f0-9]{64}$/i.test(existing)) return existing;
  } catch {
    /* 没有就新建 */
  }
  const token = randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(cfg.dataDir, { recursive: true });
    fs.writeFileSync(file, token, { encoding: 'utf8', mode: 0o600 });
  } catch {
    /* 写不了就只在本实例内有效 */
  }
  return token;
}

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sameToken(actual, expected) {
  if (typeof actual !== 'string' || actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error(`请求体太大（上限 ${Math.round(limit / 1024 / 1024)}MB）`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new Error('请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

function decodeBase64(input) {
  let text = String(input || '').trim();
  const m = text.match(/^data:[^;,]*;base64,(.*)$/s);
  if (m) text = m[1];
  return Buffer.from(text, 'base64');
}

/** 把请求体流式写到临时文件，边收边写盘（不经过 base64、不整块读进内存）。 */
function streamRequestToFile(req, destPath, maxBytes, onProgress) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const out = fs.createWriteStream(destPath);
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      try { out.destroy(); } catch { /* ignore */ }
      try { fs.rmSync(destPath, { force: true }); } catch { /* ignore */ }
      reject(error);
    };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (maxBytes && size > maxBytes) {
        try { req.destroy(); } catch { /* ignore */ }
        fail(new Error(`文件太大（上限 ${Math.round(maxBytes / 1024 / 1024 / 1024 * 10) / 10}GB）`));
        return;
      }
      if (onProgress) onProgress(size);
    });
    req.on('error', fail);
    req.on('aborted', () => fail(new Error('上传被中断')));
    out.on('error', fail);
    out.on('finish', () => {
      if (settled) return;
      settled = true;
      resolve(size);
    });
    req.pipe(out);
  });
}

function findAttachment(store, itemId, attId) {
  const item = itemById(store, itemId);
  if (!item) throw new Error('事项不存在：' + itemId);
  const att = (item.attachments || []).find((a) => a.id === attId);
  if (!att) throw new Error('附件不存在：' + attId);
  return { item, att };
}

function findAttachmentAnywhere(store, attId) {
  for (const item of store.items) {
    const att = (item.attachments || []).find((a) => a.id === attId);
    if (att) return { item, att };
  }
  return null;
}

export function createServer({ ctx, pluginDir, log = () => {} }) {
  const webServer = ctx?.get ? ctx.get('webServer') : null;
  if (!webServer || typeof webServer.register !== 'function') return null;

  // 识图借用宿主自己的服务：模型（ctx.llm）、默认模型选择、附件托管。
  // 用 ctx.get 取是为了这些服务缺席时插件照样能起（只是识图按钮给一句人话）。
  const host = {
    get llm() { return ctx?.get ? ctx.get('llm') : null; },
    get attachments() { return ctx?.get ? ctx.get('attachments') : null; },
    get agentDefaultModel() { return ctx?.get ? ctx.get('agentDefaultModel') : null; },
  };

  const cfg = () => loadConfig();
  const token = loadOrCreateToken(cfg());
  const disposers = [];

  const handler = async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname;

    if (req.method === 'GET' && pathname === BASE_PATH + '/health') {
      return json(res, 200, { ok: true, name: 'dsh-todo-inbox', version: 9 });
    }

    // 图片/文件回显：<img src> 带不了自定义 header，所以认 query token
    if (req.method === 'GET' && pathname === BASE_PATH + '/file') {
      const queryToken = url.searchParams.get('token');
      if (!sameToken(queryToken, token)) return json(res, 401, { ok: false, error: 'token 无效（刷新页面重试）' });
      try {
        const c = cfg();
        const store = loadStore(c);
        const found = findAttachmentAnywhere(store, url.searchParams.get('att') || '');
        if (!found) return json(res, 404, { ok: false, error: '附件不存在' });
        const abs = attachmentAbs(c, found.att);
        if (!abs || !fs.existsSync(abs)) return json(res, 404, { ok: false, error: '文件已不存在：' + (abs || '') });
        const data = fs.readFileSync(abs);
        const download = url.searchParams.get('download') === '1';
        res.writeHead(200, {
          'content-type': found.att.mime || mimeOfName(found.att.name),
          'content-length': data.length,
          'cache-control': 'private, max-age=3600',
          'content-disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(found.att.name || 'file')}`,
        });
        res.end(data);
        return undefined;
      } catch (e) {
        return json(res, 500, { ok: false, error: String((e && e.message) || e) });
      }
    }

    if (!pathname.startsWith(API)) return json(res, 404, { ok: false, error: 'not found' });

    const headerToken = req.headers['x-inbox-token'];
    const queryToken = url.searchParams.get('token');
    if (!sameToken(headerToken, token) && !sameToken(queryToken, token)) {
      return json(res, 401, { ok: false, error: 'token 无效（刷新页面重试）' });
    }

    const action = pathname.slice(API.length);
    const c = cfg();

    try {
      if (req.method === 'GET' && action === '/state') {
        const store = loadStore(c);
        return json(res, 200, { ok: true, ...publicStore(c, store) });
      }

      // 二进制直传：请求体就是文件本身，边收边写盘；不受 JSON/base64 体积限制
      if (req.method === 'POST' && action === '/upload-raw') {
        const name = safeFileName(url.searchParams.get('name') || 'file');
        const mime = String(url.searchParams.get('mime') || '') || mimeOfName(name);
        const itemId = String(url.searchParams.get('itemId') || '');
        const note = String(url.searchParams.get('note') || '');
        const maxBytes = Number(c.upload.maxBytes) || 0;
        const tmpDir = path.join(c.dataDir, '.tmp');
        fs.mkdirSync(tmpDir, { recursive: true });
        const tmpPath = path.join(tmpDir, 'up-' + Date.now().toString(36) + '-' + randomBytes(4).toString('hex') + '.part');
        let size = 0;
        try {
          size = await streamRequestToFile(req, tmpPath, maxBytes);
        } catch (e) {
          return json(res, 413, { ok: false, error: String((e && e.message) || e) });
        }
        try {
          if (!size) {
            fs.rmSync(tmpPath, { force: true });
            return json(res, 400, { ok: false, error: '文件是空的' });
          }
          const store = loadStore(c);
          let item = itemId ? itemById(store, itemId) : null;
          if (itemId && !item) throw new Error('事项不存在：' + itemId);
          const created = !item;
          if (!item) {
            item = createItem({ title: note.trim() || name, status: 'inbox' });
            item.dir = ensureItemDir(c, item);
          } else if (!item.dir || !fs.existsSync(path.join(c.dataDir, 'files', item.dir))) {
            item.dir = ensureItemDir(c, item);
          }
          const att = saveAttachmentFromPath(c, { srcPath: tmpPath, name, mime, dir: item.dir, size });
          const saved = await updateStore(c, (s) => {
            const target = created ? null : itemById(s, item.id);
            if (target) {
              target.dir = item.dir;
              target.attachments.push(att);
              target.updatedAt = new Date().toISOString();
            } else {
              item.attachments = [att];
              s.items.push(item);
            }
          });
          const result = created ? item : itemById(saved, item.id);
          return json(res, 200, { ok: true, created, item: publicItem(result, c), attachmentId: att.id, size, dir: item.dir });
        } catch (e) {
          try { fs.rmSync(tmpPath, { force: true }); } catch { /* ignore */ }
          throw e;
        }
      }

      if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'method not allowed' });
      const body = await readBody(req);

      /* ---------------- 项目大类维护 ---------------- */

      if (action === '/projects') {
        const store = loadStore(c);
        const op = String(body.op || 'list');
        if (op === 'list') return json(res, 200, { ok: true, projects: listProjects(store) });
        if (op === 'add') {
          const next = await updateStore(c, (s) => { addProject(s, body.name); });
          return json(res, 200, { ok: true, projects: listProjects(next) });
        }
        if (op === 'rename') {
          const next = await updateStore(c, (s) => { renameProject(s, body.from, body.to); });
          return json(res, 200, { ok: true, projects: listProjects(next) });
        }
        if (op === 'delete') {
          const next = await updateStore(c, (s) => { deleteProject(s, body.name); });
          return json(res, 200, { ok: true, projects: listProjects(next) });
        }
        if (op === 'move') {
          const next = await updateStore(c, (s) => { moveProject(s, body.name, body.direction === 'up' ? 'up' : 'down'); });
          return json(res, 200, { ok: true, projects: listProjects(next) });
        }
        if (op === 'icon') {
          const next = await updateStore(c, (s) => { setProjectIcon(s, body.name, body.icon); });
          return json(res, 200, { ok: true, projects: listProjects(next), projectIcons: projectIcons(next) });
        }
        return json(res, 400, { ok: false, error: '未知项目操作：' + op });
      }

      if (action === '/prune-empty-dirs') {
        let stats = null;
        const store = await updateStore(c, (s) => {
          stats = pruneEmptyDirs(c, s);
        });
        return json(res, 200, { ok: true, ...stats, itemCount: store.items.length });
      }

      if (action === '/items') {
        const title = String(body.title || body.text || '').trim();
        if (!title) return json(res, 400, { ok: false, error: '标题不能为空' });
        const status = STATUSES.includes(body.status) ? body.status : 'inbox';
        const item = createItem({
          title,
          project: body.project,
          deadline: body.deadline,
          status,
          next: body.next,
          priority: body.priority,
        });
        // 不在建事项时建文件夹：只有真正保存文件时才创建（见 /upload）
        const store = await updateStore(c, (s) => {
          s.items.push(item);
        });
        return json(res, 200, { ok: true, item: publicItem(itemById(store, item.id), c) });
      }

      if (action === '/item-update') {
        const id = String(body.id || '');
        const store = await updateStore(c, (s) => {
          const item = itemById(s, id);
          if (!item) throw new Error('事项不存在');
          const nextTitle = typeof body.title === 'string' ? body.title.trim() : null;
          if (nextTitle && nextTitle !== item.title) {
            item.title = nextTitle;
            // 有文件夹才改名；没有文件夹不新建
            if (item.dir) item.dir = renameItemDir(c, item, nextTitle) || '';
          }
          if (typeof body.project === 'string') item.project = body.project.trim();
          if (typeof body.deadline === 'string') item.deadline = body.deadline.trim();
          if (typeof body.next === 'string') item.next = body.next.trim();
          if (typeof body.priority === 'string') {
            const nextPriority = body.priority.trim();
            const allowed = ['', 'high', 'medium', 'low'];
            if (!allowed.includes(nextPriority)) throw new Error('优先级不合法：' + nextPriority);
            if (nextPriority !== (item.priority || '')) {
              item.priority = nextPriority;
            }
          }
          if (STATUSES.includes(body.status) && body.status !== item.status) {
            item.status = body.status;
          }
          item.updatedAt = new Date().toISOString();
        });
        return json(res, 200, { ok: true, item: publicItem(itemById(store, id), c) });
      }

      if (action === '/item-delete') {
        const id = String(body.id || '');
        await updateStore(c, (s) => {
          const index = s.items.findIndex((item) => item.id === id);
          if (index >= 0) {
            const [removed] = s.items.splice(index, 1);
            // 文件夹先移进 files/.trash（可手动找回），不直接 rm
            const trashPath = trashItemDir(c, removed);
            if (trashPath) log('[dsh-todo-inbox] item folder moved to trash: ' + trashPath);
          }
        });
        return json(res, 200, { ok: true });
      }

      if (action === '/timeline') {
        const id = String(body.id || '');
        const text = String(body.text || '').trim();
        if (!text) return json(res, 400, { ok: false, error: '进展内容不能为空' });
        const store = await updateStore(c, (s) => {
          const item = itemById(s, id);
          if (!item) throw new Error('事项不存在');
          addTimeline(item, { text, type: body.type === 'note' ? 'note' : 'progress', at: body.at });
          if (body.next !== undefined) item.next = String(body.next || '').trim();
          item.updatedAt = new Date().toISOString();
          if (item.status === 'inbox' && body.promote !== false) {
            item.status = 'active';
          }
        });
        return json(res, 200, { ok: true, item: publicItem(itemById(store, id), c) });
      }

      if (action === '/upload') {
        const name = safeFileName(body.name || 'file');
        const buffer = decodeBase64(body.dataBase64);
        if (!buffer.length) return json(res, 400, { ok: false, error: '文件是空的' });
        if (buffer.length > Number(c.upload.maxBytes || 0)) {
          return json(res, 413, { ok: false, error: `文件太大（上限 ${Math.round(Number(c.upload.maxBytes) / 1024 / 1024)}MB）` });
        }
        const mime = String(body.mime || '') || mimeOfName(name);
        ensureDirs(c);
        const store = loadStore(c);
        const itemId = String(body.itemId || '');
        let item = itemId ? itemById(store, itemId) : null;
        if (itemId && !item) throw new Error('事项不存在：' + itemId);
        const created = !item;
        if (!item) {
          item = createItem({
            title: String(body.note || '').trim() || name,
            status: 'inbox',
          });
          item.dir = ensureItemDir(c, item);
        } else if (!item.dir || !fs.existsSync(path.join(c.dataDir, 'files', item.dir))) {
          item.dir = ensureItemDir(c, item);
        }
        const att = saveAttachment(c, { name, mime, buffer, dir: item.dir });
        const result = await updateStore(c, (s) => {
          const target = created ? null : itemById(s, item.id);
          if (target) {
            target.dir = item.dir;
            target.attachments.push(att);
            target.updatedAt = new Date().toISOString();
          } else {
            item.attachments = [att];
            s.items.push(item);
          }
        });
        const saved = created ? item : itemById(result, item.id);
        return json(res, 200, { ok: true, created, item: publicItem(saved, c), attachmentId: att.id, dir: item.dir });
      }

      if (action === '/reference') {
        const itemId = String(body.itemId || '');
        const targetPath = String(body.path || '').trim();
        if (!itemId) return json(res, 400, { ok: false, error: '先选一个事项' });
        if (!targetPath) return json(res, 400, { ok: false, error: '请填写本地文件的完整路径' });
        const store0 = loadStore(c);
        const item0 = itemById(store0, itemId);
        if (!item0) throw new Error('事项不存在');
        const att = referenceAttachment(c, { absPath: targetPath, dir: item0.dir || '' });
        const store = await updateStore(c, (s) => {
          const item = itemById(s, itemId);
          if (!item) throw new Error('事项不存在');
          item.attachments.push(att);
          item.updatedAt = new Date().toISOString();
        });
        return json(res, 200, { ok: true, item: publicItem(itemById(store, itemId), c), attachmentId: att.id });
      }

      if (action === '/vision') {
        const store0 = loadStore(c);
        const { item, att } = findAttachment(store0, body.itemId, body.attachmentId);
        if (!att.isImage) throw new Error('只有图片能识图（' + att.name + '）');
        const abs = attachmentAbs(c, att);
        if (!abs) throw new Error('找不到图片文件');
        const result = await describeImage(host, c, { absPath: abs, mime: att.mime, fileName: att.name, prompt: body.prompt });
        // 识别结果只回给面板，由用户在主输入框里改完再「记录进展」；不落盘、不写时间轴
        return json(res, 200, { ok: true, text: result.text, model: result.model, itemId: item.id, attachmentId: att.id });
      }

      if (action === '/ocr-save') {
        const itemId = String(body.itemId || '');
        const attId = String(body.attachmentId || '');
        const text = String(body.text == null ? '' : body.text).trim();
        const store = await updateStore(c, (s) => {
          const item = itemById(s, itemId);
          if (!item) throw new Error('事项不存在');
          const att = (item.attachments || []).find((a) => a.id === attId);
          if (!att) throw new Error('附件不存在');
          att.ocr = text;
          att.ocrAt = new Date().toISOString();
          att.ocrModel = att.ocrDraftModel || att.ocrModel || '';
          att.ocrDraft = '';
          att.ocrDraftAt = '';
          att.ocrDraftModel = '';
          item.updatedAt = new Date().toISOString();
        });
        return json(res, 200, { ok: true, item: publicItem(itemById(store, itemId), c) });
      }

      if (action === '/attachment-delete') {
        const itemId = String(body.itemId || '');
        const attId = String(body.attachmentId || '');
        let detail = '';
        const store = await updateStore(c, (s) => {
          const item = itemById(s, itemId);
          if (!item) throw new Error('事项不存在');
          const index = (item.attachments || []).findIndex((a) => a.id === attId);
          if (index < 0) throw new Error('附件不存在');
          const [removed] = item.attachments.splice(index, 1);
          detail = removed.name;
          // 只删复制进事项文件夹的副本；引用的原文件不动
          if (removed.kind !== 'ref') {
            const abs = attachmentAbs(c, removed);
            if (abs) {
              try {
                fs.rmSync(abs, { force: true });
              } catch {
                /* 文件被占用也不阻塞记录删除 */
              }
            }
          }
          item.updatedAt = new Date().toISOString();
        });
        return json(res, 200, { ok: true, item: publicItem(itemById(store, itemId), c), name: detail });
      }

      if (action === '/timeline-delete') {
        const itemId = String(body.id || '');
        const entryId = String(body.entryId || '');
        const store = await updateStore(c, (s) => {
          const item = itemById(s, itemId);
          if (!item) throw new Error('事项不存在');
          const index = (item.timeline || []).findIndex((e) => e.id === entryId);
          if (index < 0) throw new Error('这条进展不存在');
          item.timeline.splice(index, 1);
          item.updatedAt = new Date().toISOString();
        });
        return json(res, 200, { ok: true, item: publicItem(itemById(store, itemId), c) });
      }

      if (action === '/reveal') {
        const store = loadStore(c);
        let folder = filesDir(c);
        let file = '';
        if (body.itemId) {
          const item = itemById(store, String(body.itemId));
          if (!item) throw new Error('事项不存在');
          if (body.attachmentId) {
            const { att } = findAttachment(store, item.id, body.attachmentId);
            const abs = attachmentAbs(c, att);
            if (!abs || !fs.existsSync(abs)) throw new Error('文件已不在原位置：' + (att.refPath || att.rel || att.name));
            file = abs;
            // 只打开所在文件夹；/select 在不同 Windows 版本上参数解析不一致，容易跑成“文档”
            folder = path.dirname(abs);
          } else if (item.dir && fs.existsSync(path.join(c.dataDir, 'files', item.dir))) {
            folder = path.join(c.dataDir, 'files', item.dir);
          }
        }
        if (!fs.existsSync(folder)) throw new Error('目录不存在：' + folder);
        try {
          const child = spawn('explorer.exe', [folder], { detached: true, stdio: 'ignore', windowsHide: false });
          child.on('error', (e) => log('[dsh-todo-inbox] explorer spawn error: ' + String(e && e.message)));
          child.unref();
        } catch (e) {
          throw new Error('无法打开资源管理器：' + String((e && e.message) || e));
        }
        return json(res, 200, { ok: true, path: folder, file });
      }

      if (action === '/open-file') {
        const store = loadStore(c);
        const { att } = findAttachment(store, String(body.itemId || ''), String(body.attachmentId || ''));
        const abs = attachmentAbs(c, att);
        if (!abs || !fs.existsSync(abs)) throw new Error('文件已不在原位置：' + (att.refPath || att.rel || att.name));
        try {
          // 用系统默认程序打开（zip/pdf/xlsx 都能起对应应用）
          const child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', abs], {
            detached: true,
            stdio: 'ignore',
            windowsHide: false,
          });
          child.on('error', (e) => log('[dsh-todo-inbox] open-file error: ' + String(e && e.message)));
          child.unref();
        } catch (e) {
          throw new Error('无法打开文件：' + String((e && e.message) || e));
        }
        return json(res, 200, { ok: true, path: abs });
      }

      return json(res, 404, { ok: false, error: '未知操作：' + action });
    } catch (e) {
      const message = String((e && e.message) || e);
      log('[dsh-todo-inbox] ' + action + ' failed: ' + message);
      return json(res, 400, { ok: false, error: message });
    }
  };

  try {
    const off = webServer.register({ kind: 'prefix', path: BASE_PATH, handler });
    if (typeof off === 'function') disposers.push(off);
  } catch (e) {
    log('[dsh-todo-inbox] register route failed: ' + String((e && e.message) || e));
    return null;
  }

  const origin = (typeof webServer.getOrigin === 'function' ? webServer.getOrigin() : '')
    || ('http://127.0.0.1:' + (webServer.port || 0));

  try {
    const offIndex = ctx.on('webserver/index-inject', (table) => {
      try {
        const url = new URL(API + '/state', origin || 'http://127.0.0.1');
        url.searchParams.set('token', token);
        table.push({
          kind: 'global',
          name: INDEX_GLOBAL,
          value: { url: url.toString(), dir: cfg().dataDir },
        });
      } catch {
        /* 注入失败就靠面板提示刷新 */
      }
    });
    if (typeof offIndex === 'function') disposers.push(offIndex);
  } catch (e) {
    log('[dsh-todo-inbox] index inject failed: ' + String((e && e.message) || e));
  }

  return {
    token,
    dispose() {
      for (const dispose of disposers.reverse()) {
        try {
          dispose?.();
        } catch {
          /* ignore */
        }
      }
    },
  };
}













