/**
 * 收集箱本地存储（v2：待办 + 想法 + 时间轴 + 文件）。
 *
 *   <dataDir>/todos.json           唯一数据源：事项、状态、时间轴、附件/引用
 *   <dataDir>/files/<事项名称>/    该事项的文件（复制进来的）
 *
 * 数据只在本机；插件不访问任何外部服务（识图除外，走宿主自己的模型服务）。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const STORE_VERSION = 2;

export const STATUSES = ['inbox', 'active', 'archived', 'closed'];
export const STATUS_LABEL = {
  inbox: '想法',
  active: '进行中',
  archived: '已归档',
  closed: '已关闭',
};
export const PRIORITIES = ['high', 'medium', 'low'];
export const PRIORITY_LABEL = { high: '高', medium: '中', low: '低', '': '无' };

export function todosPath(cfg) {
  return path.join(cfg.dataDir, 'todos.json');
}
export function legacyPath(cfg) {
  return path.join(cfg.dataDir, 'inbox.json');
}
export function filesDir(cfg) {
  return path.join(cfg.dataDir, 'files');
}

export function ensureDirs(cfg) {
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  fs.mkdirSync(filesDir(cfg), { recursive: true });
}

export function newId(prefix) {
  return prefix + '_' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
}

function nowIso() {
  return new Date().toISOString();
}

function emptyStore() {
  return { version: STORE_VERSION, items: [], projects: [], updatedAt: nowIso() };
}

/* --------------------------------------------------------------- 项目大类 */

export function listProjects(store) {
  const known = (store.projects || []).filter((name) => typeof name === 'string' && name.trim());
  const names = new Set(known);
  // 事项里出现过、但不在维护列表里的项目，追加在后面，避免“改不了也筛不到”
  const extra = [];
  for (const item of store.items || []) {
    const name = String(item.project || '').trim();
    if (!name || names.has(name)) continue;
    names.add(name);
    extra.push(name);
  }
  const list = [...known, ...extra];
  // 顺手回写：新发现的项目落进维护列表，面板才能稳定维护顺序
  store.projects = list;
  return list;
}

/** 项目 → 图标 key（方案 A：图标挂在项目上，事项跟着项目走）。 */
const DEFAULT_PROJECT_ICONS = {
  出单中心: 'receipt',
  结算付款: 'wallet',
  总对总及模型协议: 'cpu',
  采购相关: 'cart',
  帐外费用统筹: 'ledger',
  结算供应商接入: 'plug',
  车险审计: 'shieldSearch',
  分润付款: 'percent',
  泰康分润付款: 'percent',
  HR: 'user',
  渠道结算能力搭建: 'network',
  承保数据治理: 'database',
  自营电销帐单核对: 'phone',
  合规: 'scale',
  季度会相关: 'presentation',
  CAC专项: 'calculator',
  销售绩效考核: 'chart',
  代理人渠道搭建: 'users',
  保代系统: 'monitor',
};

export function projectIcons(store) {
  const own = store.projectIcons && typeof store.projectIcons === 'object' ? store.projectIcons : {};
  return { ...DEFAULT_PROJECT_ICONS, ...own };
}

export function setProjectIcon(store, name, icon) {
  const value = String(name || '').trim();
  if (!value) throw new Error('缺少项目名');
  const key = String(icon || '').trim().slice(0, 40);
  if (!store.projectIcons || typeof store.projectIcons !== 'object') store.projectIcons = {};
  // 显式空串 = 用户主动清掉图标（不要回退到默认）
  store.projectIcons[value] = key;
  return key;
}

export function addProject(store, name) {
  const value = String(name || '').trim().slice(0, 40);
  if (!value) throw new Error('项目名称不能为空');
  if (listProjects(store).includes(value)) throw new Error('项目已存在：' + value);
  store.projects = [...(store.projects || []), value];
  return value;
}

export function renameProject(store, from, to) {
  const oldName = String(from || '').trim();
  const newName = String(to || '').trim().slice(0, 40);
  if (!newName) throw new Error('新名称不能为空');
  if (!oldName) throw new Error('缺少原项目名');
  if (oldName === newName) return newName;
  const merged = listProjects(store);
  if (merged.includes(newName)) throw new Error('已经有同名项目：' + newName);
  const list = (store.projects || []).slice();
  const index = list.indexOf(oldName);
  if (index >= 0) list[index] = newName;
  else list.push(newName);
  store.projects = list;
  // 图标跟着项目名一起搬，避免改名后丢图标
  if (store.projectIcons && typeof store.projectIcons === 'object' && oldName in store.projectIcons) {
    store.projectIcons[newName] = store.projectIcons[oldName];
    delete store.projectIcons[oldName];
  }
  for (const item of store.items || []) {
    if (String(item.project || '').trim() === oldName) item.project = newName;
  }
  return newName;
}

export function deleteProject(store, name) {
  const value = String(name || '').trim();
  if (!value) throw new Error('缺少项目名');
  store.projects = (store.projects || []).filter((entry) => entry !== value);
  if (store.projectIcons && typeof store.projectIcons === 'object') delete store.projectIcons[value];
  // 事项保留内容，只把项目置空（变未分类），不删事项
  for (const item of store.items || []) {
    if (String(item.project || '').trim() === value) item.project = '';
  }
}

export function moveProject(store, name, direction) {
  const list = listProjects(store);
  const index = list.indexOf(String(name || '').trim());
  if (index < 0) throw new Error('项目不存在');
  const next = direction === 'up' ? index - 1 : index + 1;
  if (next < 0 || next >= list.length) return list;
  const reordered = list.slice();
  [reordered[index], reordered[next]] = [reordered[next], reordered[index]];
  store.projects = reordered;
  return reordered;
}

/* --------------------------------------------------------------- 名称与文件夹 */

const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function folderNameOf(text, fallback = '未命名事项') {
  let base = String(text == null ? '' : text)
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  if (!base) base = fallback;
  if (base.length > 60) base = base.slice(0, 60).trim().replace(/[. ]+$/g, '');
  if (RESERVED_NAMES.test(base)) base = '_' + base;
  return base || fallback;
}

export function ensureItemDir(cfg, item, text) {
  ensureDirs(cfg);
  const root = filesDir(cfg);
  if (item.dir) {
    const abs = path.join(root, item.dir);
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) return item.dir;
  }
  const base = folderNameOf(text == null ? item.title : text);
  let candidate = base;
  let n = 2;
  while (fs.existsSync(path.join(root, candidate)) && candidate !== item.dir) {
    candidate = `${base} (${n})`;
    n += 1;
  }
  fs.mkdirSync(path.join(root, candidate), { recursive: true });
  return candidate;
}

export function renameItemDir(cfg, item, newTitle) {
  if (!item || !item.dir) return '';
  const root = filesDir(cfg);
  const currentAbs = path.join(root, item.dir);
  if (!fs.existsSync(currentAbs)) return '';
  const base = folderNameOf(newTitle);
  if (item.dir === base) return item.dir;
  let candidate = base;
  let n = 2;
  while (fs.existsSync(path.join(root, candidate)) && candidate !== item.dir) {
    candidate = `${base} (${n})`;
    n += 1;
  }
  try {
    fs.renameSync(currentAbs, path.join(root, candidate));
    return candidate;
  } catch {
    return item.dir;
  }
}

/**
 * 清理 files/ 下的空目录（.trash 除外），并把指向已不存在目录的 item.dir 置空。
 * 只删空目录，用户手工放进去的文件不会被碰到。
 */
export function pruneEmptyDirs(cfg, store) {
  const root = filesDir(cfg);
  const result = { removed: 0, kept: 0, cleared: 0 };
  if (!fs.existsSync(root)) return result;
  const used = new Set();
  for (const item of store.items || []) {
    for (const att of item.attachments || []) {
      if (att.kind !== 'ref' && att.dir) used.add(att.dir);
    }
  }
  for (const name of fs.readdirSync(root)) {
    if (name === '.trash') continue;
    const abs = path.join(root, name);
    let stat;
    try {
      stat = fs.statSync(abs);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(abs);
    } catch {
      continue;
    }
    if (entries.length === 0 && !used.has(name)) {
      try {
        fs.rmdirSync(abs);
        result.removed += 1;
      } catch {
        result.kept += 1;
      }
    } else {
      result.kept += 1;
    }
  }
  for (const item of store.items || []) {
    if (item.dir && !fs.existsSync(path.join(root, item.dir))) {
      item.dir = '';
      result.cleared += 1;
    }
  }
  return result;
}

export function removeItemDir(cfg, item) {
  if (!item || !item.dir) return;
  try {
    fs.rmSync(path.join(filesDir(cfg), item.dir), { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

/** 删除事项时先把文件夹移进 files/.trash，避免误删不可恢复。 */
export function trashItemDir(cfg, item) {
  if (!item || !item.dir) return '';
  const src = path.join(filesDir(cfg), item.dir);
  if (!fs.existsSync(src)) return '';
  const trash = path.join(filesDir(cfg), '.trash');
  try {
    fs.mkdirSync(trash, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(trash, `${stamp}_${item.dir}`);
    fs.renameSync(src, dest);
    return dest;
  } catch {
    return '';
  }
}

/* --------------------------------------------------------------- 文件类型 */

const MIME_BY_EXT = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown',
  '.json': 'application/json', '.csv': 'text/csv',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.zip': 'application/zip', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg',
};

export function mimeOfName(name, fallback = '') {
  const ext = path.extname(String(name || '')).toLowerCase();
  return MIME_BY_EXT[ext] || fallback || 'application/octet-stream';
}

export function isImageMime(mime) {
  return /^image\//i.test(String(mime || ''));
}

export function safeFileName(name, fallback = 'file') {
  const base = String(name || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\.{2,}/g, '.')
    .trim();
  return (base.slice(0, 120) || fallback);
}

function uniqueFileName(dirAbs, name) {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let candidate = name;
  let n = 2;
  while (fs.existsSync(path.join(dirAbs, candidate))) {
    candidate = `${stem} (${n})${ext}`;
    n += 1;
  }
  return candidate;
}

/** 把上传的字节复制进该事项自己的文件夹。 */
export function saveAttachment(cfg, { name, mime, buffer, dir }) {
  ensureDirs(cfg);
  const folder = dir || '未归类';
  const dirAbs = path.join(filesDir(cfg), folder);
  fs.mkdirSync(dirAbs, { recursive: true });
  const cleanName = safeFileName(name);
  const fileName = uniqueFileName(dirAbs, cleanName);
  const rel = path.join('files', folder, fileName);
  const abs = path.join(cfg.dataDir, rel);
  fs.writeFileSync(abs, buffer);
  const type = mime || mimeOfName(cleanName);
  return {
    id: newId('att'),
    kind: 'copy',
    name: cleanName,
    storedName: fileName,
    dir: folder,
    rel: rel.split(path.sep).join('/'),
    size: buffer.length,
    mime: type,
    isImage: isImageMime(type),
    createdAt: nowIso(),
    ocr: '',
    ocrAt: '',
    ocrModel: '',
  };
}

/**
 * 大文件：先把请求体流式写到临时文件，再整体挪进事项文件夹。
 * 不经过 base64，也不把整个文件读进内存。
 */
export function saveAttachmentFromPath(cfg, { srcPath, name, mime, dir, size }) {
  ensureDirs(cfg);
  const folder = dir || '未归类';
  const dirAbs = path.join(filesDir(cfg), folder);
  fs.mkdirSync(dirAbs, { recursive: true });
  const cleanName = safeFileName(name);
  const fileName = uniqueFileName(dirAbs, cleanName);
  const rel = path.join('files', folder, fileName);
  const abs = path.join(cfg.dataDir, rel);
  try {
    fs.renameSync(srcPath, abs);
  } catch {
    fs.copyFileSync(srcPath, abs);
    try { fs.rmSync(srcPath, { force: true }); } catch { /* ignore */ }
  }
  const type = mime || mimeOfName(cleanName);
  return {
    id: newId('att'),
    kind: 'copy',
    name: cleanName,
    storedName: fileName,
    dir: folder,
    rel: rel.split(path.sep).join('/'),
    size: Number(size) || fs.statSync(abs).size,
    mime: type,
    isImage: isImageMime(type),
    createdAt: nowIso(),
    ocr: '',
    ocrAt: '',
    ocrModel: '',
  };
}

/** 引用本地文件：只登记绝对路径，不复制。 */
export function referenceAttachment(cfg, { absPath, dir }) {
  const abs = path.resolve(String(absPath || '').replace(/^"(.*)"$/, '$1'));
  const stat = fs.statSync(abs);
  if (!stat.isFile()) throw new Error('不是文件：' + abs);
  const name = path.basename(abs);
  const type = mimeOfName(name);
  return {
    id: newId('ref'),
    kind: 'ref',
    name,
    storedName: name,
    dir: dir || '',
    refPath: abs,
    rel: '',
    size: stat.size,
    mime: type,
    isImage: isImageMime(type),
    createdAt: nowIso(),
    ocr: '',
    ocrAt: '',
    ocrModel: '',
  };
}

/** 附件绝对路径（复制件走 dataDir，引用件走 refPath）。 */
export function attachmentAbs(cfg, att) {
  if (!att) return null;
  if (att.kind === 'ref' && att.refPath) return att.refPath;
  if (!att.rel) return null;
  return absOfRel(cfg, att.rel);
}

export function absOfRel(cfg, rel) {
  const root = path.resolve(cfg.dataDir);
  const abs = path.resolve(root, String(rel || ''));
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  return abs;
}

/* --------------------------------------------------------------- 数据读写 */

let queue = Promise.resolve();
let migratedOnce = false;

function readStoreFile(cfg) {
  try {
    const data = JSON.parse(fs.readFileSync(todosPath(cfg), 'utf8'));
    if (!data || !Array.isArray(data.items)) return null;
    return data;
  } catch {
    return null;
  }
}

function legacyToV2(cfg) {
  let legacy = null;
  try {
    legacy = JSON.parse(fs.readFileSync(legacyPath(cfg), 'utf8'));
  } catch {
    return null;
  }
  if (!legacy || !Array.isArray(legacy.items)) return null;
  const items = legacy.items.map((item) => {
    const title = String(item.text || '').trim() || '未命名事项';
    const created = item.createdAt || nowIso();
    const status = item.status === 'done'
      ? 'archived'
      : item.kind === 'todo' ? 'active' : 'inbox';
    const timeline = [
      { id: newId('tl'), at: created, type: 'created', text: '创建' },
    ];
    for (const att of item.attachments || []) {
      const line = `附件：${att.name}`;
      if (!timeline.some((entry) => entry.text === line)) {
        timeline.push({ id: newId('tl'), at: att.createdAt || created, type: 'file', text: line });
      }
    }
    return {
      id: item.id || newId('td'),
      title,
      project: item.project || '',
      deadline: item.deadline || '',
      status,
      next: '',
      createdAt: created,
      updatedAt: item.updatedAt || created,
      dir: item.dir || '',
      timeline,
      attachments: (item.attachments || []).map((att) => ({
        ...att,
        kind: att.kind || 'copy',
      })),
    };
  });
  return { version: STORE_VERSION, items, updatedAt: nowIso(), migratedFrom: 'inbox.json' };
}

function writeStore(cfg, store) {
  ensureDirs(cfg);
  const file = todosPath(cfg);
  const tmp = file + '.' + process.pid + '.' + crypto.randomBytes(3).toString('hex') + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

export function loadStore(cfg) {
  ensureDirs(cfg);
  const current = readStoreFile(cfg);
  if (current) return current;
  if (!migratedOnce) {
    migratedOnce = true;
    const legacy = legacyToV2(cfg);
    if (legacy) {
      writeStore(cfg, legacy);
      return legacy;
    }
  }
  return emptyStore();
}

/** 串行改数据；fn 返回 false 表示不保存。 */
export function updateStore(cfg, fn) {
  const run = async () => {
    ensureDirs(cfg);
    const store = loadStore(cfg);
    const next = (await fn(store)) || store;
    next.version = STORE_VERSION;
    next.updatedAt = nowIso();
    writeStore(cfg, next);
    return next;
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

/* --------------------------------------------------------------- 事项操作 */

export function itemById(store, id) {
  return store.items.find((item) => item.id === id) || null;
}

export function createItem(patch = {}) {
  const at = nowIso();
  const status = STATUSES.includes(patch.status) ? patch.status : 'inbox';
  const title = String(patch.title || '').trim();
  const priority = PRIORITIES.includes(patch.priority) ? patch.priority : '';
  const item = {
    id: newId('td'),
    title: title || '未命名事项',
    project: String(patch.project || '').trim(),
    deadline: String(patch.deadline || '').trim(),
    status,
    priority,
    next: String(patch.next || '').trim(),
    createdAt: at,
    updatedAt: at,
    dir: '',
    origin: patch.origin || null,
    // 时间轴只放用户手工提交的进展；创建、上传、改状态/优先级都不写进来
    timeline: [],
    attachments: [],
  };
  return item;
}

export function addTimeline(item, { text, at, type = 'progress', source = 'local' }) {
  const entry = {
    id: newId('tl'),
    at: at || nowIso(),
    type,
    source,
    text: String(text || '').trim(),
  };
  if (!entry.text) return null;
  item.timeline.push(entry);
  item.timeline.sort((a, b) => new Date(a.at) - new Date(b.at));
  item.updatedAt = nowIso();
  return entry;
}

export function statusLabel(status) {
  return STATUS_LABEL[status] || status;
}

/* --------------------------------------------------------------- 对外投影 */

export function publicAttachment(att) {
  return {
    id: att.id,
    kind: att.kind || 'copy',
    name: att.name,
    storedName: att.storedName || att.name,
    dir: att.dir || '',
    size: att.size || 0,
    mime: att.mime || '',
    isImage: !!att.isImage,
    refPath: att.kind === 'ref' ? att.refPath || '' : '',
    missing: att.missing === true,
    createdAt: att.createdAt,
    ocr: att.ocr || '',
    ocrAt: att.ocrAt || '',
    ocrDraft: att.ocrDraft || '',
    ocrDraftAt: att.ocrDraftAt || '',
    ocrDraftModel: att.ocrDraftModel || '',
    url: '/dsh-todo-inbox/file?att=' + encodeURIComponent(att.id),
  };
}

export function publicItem(item, cfg) {
  const timeline = (item.timeline || []).slice().sort((a, b) => new Date(b.at) - new Date(a.at));
  const latest = timeline[0] || null;
  // 卡片上只展示进度类的“最新进展”，创建/文件/状态这类系统记录不占位
  const headline = timeline.find((entry) => entry.type === 'progress') || null;
  const attachments = (item.attachments || []).map((att) => {
    const view = publicAttachment(att);
    if (cfg) {
      const abs = attachmentAbs(cfg, att);
      view.missing = !abs || !fs.existsSync(abs);
    }
    return view;
  });
  return {
    id: item.id,
    title: item.title,
    project: item.project || '',
    deadline: item.deadline || '',
    status: item.status,
    priority: PRIORITIES.includes(item.priority) ? item.priority : '',
    next: item.next || '',
    dir: item.dir || '',
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    origin: item.origin || null,
    timeline,
    timelineCount: timeline.length,
    progressCount: timeline.filter((entry) => entry.type === 'progress').length,
    systemCount: timeline.filter((entry) => entry.type !== 'progress').length,
    latest: latest ? { at: latest.at, text: latest.text, type: latest.type, source: latest.source || 'local' } : null,
    headline: headline ? { at: headline.at, text: headline.text, type: headline.type, source: headline.source || 'local' } : null,
    attachments,
  };
}

export function publicStore(cfg, store) {
  const items = store.items
    .slice()
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
    .map((item) => publicItem(item, cfg));
  const counts = { inbox: 0, active: 0, archived: 0, closed: 0 };
  for (const item of store.items) if (counts[item.status] != null) counts[item.status] += 1;
  return {
    items,
    counts,
    projects: listProjects(store),
    projectIcons: projectIcons(store),
    updatedAt: store.updatedAt,
    config: {
      dataDir: cfg.dataDir,
      filesDir: filesDir(cfg),
      model: (cfg.vision && cfg.vision.model) || '',
    },
  };
}

