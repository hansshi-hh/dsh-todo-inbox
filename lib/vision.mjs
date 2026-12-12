/**
 * 大模型识图：走宿主自己的模型服务（`ctx.llm` + 当前会话的默认模型），
 * 不再自己拼 OpenAI 兼容端点、也不再读 LLM_API_KEY。
 *
 * 步骤：
 *   1. 拿默认模型选择（`ctx.agentDefaultModel.currentSelection()`），cfg.vision 里的 provider/model 可覆盖；
 *   2. 确认这个模型吃图片（`resolveModelInfo().inputModalities` 含 image），不然给一句人话报错；
 *   3. 图片交给 `ctx.attachments.saveImage()` 变成会话可用的附件引用；
 *   4. 用 `ctx.llm.stream()` 发一次，把 text-delta 拼起来。
 */
import fs from 'node:fs';

const MEDIA_ALIAS = {
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
};

function mediaOf(mime, name) {
  const raw = String(mime || '').toLowerCase();
  const normalized = MEDIA_ALIAS[raw] || raw;
  if (/^image\/(png|jpeg|webp)$/.test(normalized)) return normalized;
  // 不认识就按扩展名猜一次；GIF/BMP 之类的老格式交给附件服务拒绝，并在 catch 里翻译成人话
  if (/\.png$/i.test(String(name || ''))) return 'image/png';
  if (/\.jpe?g$/i.test(String(name || ''))) return 'image/jpeg';
  if (/\.webp$/i.test(String(name || ''))) return 'image/webp';
  return normalized || 'image/png';
}

function pickRoute(host, cfg) {
  const override = {
    provider: String((cfg && cfg.vision && cfg.vision.provider) || '').trim(),
    model: String((cfg && cfg.vision && cfg.vision.model) || '').trim(),
  };
  if (override.provider && override.model) return override;
  const service = host && host.agentDefaultModel;
  if (service && typeof service.currentSelection === 'function') {
    const selection = service.currentSelection();
    if (selection && selection.provider && selection.model) {
      return { provider: selection.provider, model: selection.model, reasoningEffort: selection.reasoningEffort };
    }
  }
  return null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function describeImage(host, cfg, { absPath, mime, fileName, prompt }) {
  const llm = host && host.llm;
  const attachments = host && host.attachments;
  if (!llm || typeof llm.stream !== 'function') {
    throw new Error('宿主没有模型服务（ctx.llm），这个面板拿不到模型；请确认 DSH 版本带 llm 服务');
  }
  if (!attachments || typeof attachments.saveImage !== 'function') {
    throw new Error('宿主没有附件服务（ctx.attachments），识图需要它来托管图片');
  }

  const route = pickRoute(host, cfg);
  if (!route) {
    throw new Error('还没有默认模型：请在「设置 → 模型」里选一个，或设置里给会话指定模型后再识图');
  }

  let stat;
  try {
    stat = fs.statSync(absPath);
  } catch {
    throw new Error('图片文件不存在：' + absPath);
  }
  if (!stat.isFile()) throw new Error('不是文件：' + absPath);

  // 模型吃不吃图片：先问一次，省得把图发出去才被拒
  try {
    if (typeof llm.resolveModelInfo === 'function') {
      const info = await llm.resolveModelInfo(route.provider, route.model);
      const modalities = info && info.inputModalities;
      if (Array.isArray(modalities) && modalities.length && !modalities.includes('image')) {
        throw new Error(
          '当前模型 ' + route.provider + '/' + route.model + ' 只吃文字，不能识图。'
          + '请在「设置 → 模型」换成支持图片输入的模型（或在 config.json 的 vision 里指定 provider/model）。',
        );
      }
    }
  } catch (e) {
    if (e && /只吃文字/.test(String(e.message))) throw e;
    // resolve 失败不阻断：真不支持的话 stream 会给稳定错误码
  }

  const bytes = new Uint8Array(fs.readFileSync(absPath));
  let ref;
  try {
    ref = await attachments.saveImage({ data: bytes, mediaType: mediaOf(mime, fileName), name: fileName || 'image' });
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (/UNSUPPORTED_IMAGE_TYPE/i.test(msg)) {
      throw new Error('这个图片格式附件服务不收（支持 PNG / JPEG / WebP）：' + (fileName || ''));
    }
    throw new Error('图片收不进去：' + msg);
  }

  const ask = String(prompt || (cfg && cfg.vision && cfg.vision.prompt) || '').replace(/\{fileName\}/g, fileName || '图片');
  const options = {
    provider: route.provider,
    model: route.model,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: ask },
        { type: 'image', attachment: ref },
      ],
    }],
    maxTokens: Number(cfg && cfg.vision && cfg.vision.maxTokens) || 2000,
  };
  if (route.reasoningEffort) options.reasoningEffort = route.reasoningEffort;

  let text = '';
  let reasoning = '';
  let usage = null;
  let failure = null;

  for await (const chunk of llm.stream(options)) {
    if (!chunk || typeof chunk !== 'object') continue;
    if (chunk.type === 'text-delta') text += chunk.text;
    else if (chunk.type === 'reasoning-delta') reasoning += chunk.text;
    else if (chunk.type === 'usage') usage = chunk.usage || null;
    else if (chunk.type === 'finish') {
      const reason = chunk.reason || {};
      if (reason.kind === 'error' || reason.kind === 'aborted') failure = reason.failure || { code: reason.kind };
    }
  }

  if (failure) {
    const code = String(failure.code || '');
    if (code === 'MISSING_CREDENTIAL' || code === 'AUTH' || code === 'INVALID_CREDENTIAL') {
      throw new Error('模型凭证没配好（' + code + '）：请在「设置 → 模型」里补一次密钥');
    }
    if (code === 'NO_ADAPTER') {
      throw new Error('默认模型的路由没挂上（NO_ADAPTER）：' + route.provider);
    }
    throw new Error('识图请求失败：' + (code || '未知错误') + (failure.message ? ' · ' + failure.message : ''));
  }

  const answer = String(text || '').trim() || String(reasoning || '').trim();
  if (!answer) throw new Error('模型没有返回内容（可能被截断，请重试）');
  return { text: answer, model: route.model, provider: route.provider, usage };
}

export { pickRoute, mediaOf, sleep };
