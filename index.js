/**
 * dsh-todo-inbox — Host 半。
 *
 * 只做两件事：
 *   1. 在宿主 webServer 上开一段同源 API（`/dsh-todo-inbox/api/*`，随机 token 校验）；
 *   2. API 背后是收集箱存储（todos.json + files/）、大模型识图。
 *
 * 面板在 client.js（浏览器半）。没有 webServer 的宿主（CLI）里整段安静跳过，
 * apply 里不抛异常，避免拖住宿主启动。
 *
 * 注意：资源必须挂在 ctx.effect / ctx.inject 的清理函数里。否则插件被禁用/重载时
 * 路由不会被注销，下一次挂载会因 "duplicate prefix route" 静默失败，让旧代码一直占着。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createServer } from './lib/server.mjs';

export const name = 'dsh-todo-inbox';

const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url));

export function apply(ctx) {
  const log = (msg) => {
    try {
      ctx?.logger?.info?.(msg);
    } catch {
      /* ignore */
    }
  };

  const attach = (webCtx) => {
    try {
      const server = createServer({ ctx: webCtx, pluginDir: PLUGIN_DIR, log });
      if (!server) return undefined;
      return () => {
        try {
          server.dispose();
        } catch (e) {
          log('[dsh-todo-inbox] dispose failed: ' + String((e && e.message) || e));
        }
      };
    } catch (e) {
      try {
        webCtx?.logger?.warn?.('[dsh-todo-inbox] attach failed: ' + String((e && e.stack) || e));
      } catch {
        /* ignore */
      }
      return undefined;
    }
  };

  if (typeof ctx.inject === 'function') {
    // callback 的返回值就是依赖卸载（或插件卸载）时的清理函数
    return ctx.inject(['webServer'], (webCtx) => attach(webCtx));
  }

  // 没有动态 inject 的宿主：直接在 apply 内挂，返回清理函数
  return attach(ctx);
}
