/**
 * 收集箱配置：默认值 + <dataDir>/config.json 覆盖 + 环境变量。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULTS = {
  dataDir: 'D:\\DSH\\inbox',
  // 识图默认借会话里的模型（ctx.llm + 默认模型选择），这里只留提示词和上限；
  // provider/model 留空 = 跟当前会话的默认模型走。
  vision: {
    provider: '',
    model: '',
    maxTokens: 2000,
    prompt: '请识别这张图片里的内容，用中文给出：1）图片是什么（截图/照片/文档/表格等）；2）关键文字（逐条列出，保留原文）；3）可执行的信息（金额、日期、人名、编号、待办等）。不要编造，看不清就写“看不清”。',
  },
  upload: {
    // 文件是浏览器→本机 Host 的本地传输，二进制直写磁盘，不占内存；默认放到 8GB
    maxBytes: 8 * 1024 * 1024 * 1024,
  },
};

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function deepMerge(base, patch) {
  if (patch === null || patch === undefined) return base;
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return patch;
  if (typeof patch !== 'object' || Array.isArray(patch)) return patch;
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    out[k] = k in base ? deepMerge(base[k], v) : v;
  }
  return out;
}

export function resolveDataDir() {
  const fromEnv = String(process.env.DSH_INBOX_DIR || '').trim();
  if (fromEnv) return fromEnv;
  // 本机历史位置还在就继续用（老数据不搬家）；换到新机器则落在 <DSH_HOME>/inbox
  try {
    if (fs.existsSync(DEFAULTS.dataDir)) return DEFAULTS.dataDir;
  } catch {
    /* 盘符不存在之类，直接走兜底 */
  }
  return path.join(dshHome(), 'inbox');
}

export function configPath() {
  return path.join(resolveDataDir(), 'config.json');
}

export function loadConfig() {
  const dataDir = resolveDataDir();
  const patch = readJson(path.join(dataDir, 'config.json')) || {};
  const merged = deepMerge(DEFAULTS, patch);
  merged.dataDir = dataDir;
  if (!merged.vision || typeof merged.vision !== 'object') merged.vision = { ...DEFAULTS.vision };
  return merged;
}

export function dshHome() {
  const env = String(process.env.DSH_HOME || '').trim();
  if (env) return env;
  return path.join(os.homedir(), '.dsh');
}
