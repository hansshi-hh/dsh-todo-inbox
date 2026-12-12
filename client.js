/**
 * dsh-todo-inbox — 浏览器半（v3）。
 *
 * 视觉方向：档案工作台（editorial workbench）—— 纸感底色、墨蓝强调、等宽数字、
 * 状态色轨、克制的入场与抽屉动效。所有颜色走主题 token / color-mix，深色主题可用。
 *
 * 结构：
 *   左侧栏入口（整行可拖文件） → `main` 整页面板
 *   面板：页签（进行中/已归档/已关闭/想法）+ 项目筛选 + 搜索 + 快速收集 + 卡片网格
 *   卡片点开：抽屉（可编辑标题/项目/截止/下一步、时间轴、下一步、文件引用、AI 识图）
 */
window.__ModuleLoader__.load({
  id: 'dsh-todo-inbox',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } = React;

    const PANEL_ID = 'dsh-todo-inbox';
    const PAGE_TITLE = '收集箱';
    const TABS = [
      { key: 'active', label: '进行中' },
      { key: 'archived', label: '已归档' },
      { key: 'closed', label: '已关闭' },
      { key: 'inbox', label: '想法' },
    ];
    const STATUS_TEXT = { active: '进行中', archived: '已归档', closed: '已关闭', inbox: '想法' };
    const PRIORITY_TEXT = { high: '高', medium: '中', low: '低' };
    const PRIORITIES = ['high', 'medium', 'low'];
    const priorityTone = (priority) => (priority ? `var(--ibx-p-${priority})` : '');

    /* ------------------------------------------------------------------ api */

    function apiBase() {
      try {
        const injected = globalThis.__DSH_TODO_INBOX__;
        if (!injected || typeof injected.url !== 'string' || !injected.url) return null;
        const url = new URL(injected.url, typeof location !== 'undefined' ? location.origin : undefined);
        return { base: url.pathname.replace(/\/api\/state$/, ''), token: url.searchParams.get('token') || '' };
      } catch {
        return null;
      }
    }

    async function apiCall(action, body) {
      const api = apiBase();
      if (!api) throw new Error('收集箱接口未注入（__DSH_TODO_INBOX__ 不存在）→ 刷新页面（Ctrl+R）后重试');
      const url = api.base + '/api' + action + (action.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(api.token);
      const res = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        cache: 'no-store',
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        // 插件重载后 token 可能变化：自动整页刷新一次拿新的注入值；仍失败就明确提示
        let reloaded = false;
        try {
          reloaded = sessionStorage.getItem('dshtix-token-reloaded') === '1';
        } catch { /* ignore */ }
        if (!reloaded) {
          try { sessionStorage.setItem('dshtix-token-reloaded', '1'); } catch { /* ignore */ }
          setTimeout(() => { try { location.reload(); } catch { /* ignore */ } }, 300);
          throw new Error('登录令牌已更新，正在自动刷新页面…');
        }
        throw new Error('token 无效：请强制刷新（Ctrl+Shift+R）一次；如果仍不行，说明插件后端换过 token。');
      }
      if (!res.ok || data.ok === false) {
        const message = data.error || ('HTTP ' + res.status);
        if (/未知操作/.test(message)) {
          throw new Error(message + '（后端还是旧版：请完全退出 DSH 再启动，不是刷新页面）');
        }
        throw new Error(message);
      }
      try { sessionStorage.removeItem('dshtix-token-reloaded'); } catch { /* ignore */ }
      return data;
    }

    async function uploadRaw(file, itemId, note) {
      const api = apiBase();
      if (!api) throw new Error('收集箱接口未注入（__DSH_TODO_INBOX__ 不存在）→ 刷新页面（Ctrl+R）后重试');
      const query = new URLSearchParams({
        token: api.token,
        itemId: itemId || '',
        name: file.name || 'file',
        mime: file.type || '',
        note: note || '',
      });
      const res = await fetch(api.base + '/api/upload-raw?' + query.toString(), {
        method: 'POST',
        body: file,
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) throw new Error('token 失效：请 Ctrl+Shift+R 强制刷新一次');
      if (!res.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + res.status));
      return data;
    }

    function fileUrl(att, extra) {
      const api = apiBase();
      if (!api) return '';
      // att.url 已经是 /dsh-todo-inbox/file?att=… 的根路径，不能再拼 api.base，否则会变成 /dsh-todo-inbox/dsh-todo-inbox/…
      const base = String(att.url || '');
      const join = base.includes('?') ? '&' : '?';
      return base + join + 'token=' + encodeURIComponent(api.token) + (extra ? '&' + extra : '');
    }

    /* -------------------------------------------------------------- format */

    function fmtDate(iso, withTime) {
      if (!iso) return '';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return String(iso);
      const p = (n) => String(n).padStart(2, '0');
      const day = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
      return withTime ? `${day} ${p(d.getHours())}:${p(d.getMinutes())}` : day;
    }

    function fmtShort(iso) {
      if (!iso) return '';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      const now = new Date();
      const p = (n) => String(n).padStart(2, '0');
      return d.getFullYear() === now.getFullYear()
        ? `${p(d.getMonth() + 1)}-${p(d.getDate())}`
        : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }

    function fmtSize(n) {
      const v = Number(n) || 0;
      if (v < 1024) return v + ' B';
      if (v < 1024 * 1024) return (v / 1024).toFixed(0) + ' KB';
      return (v / 1024 / 1024).toFixed(1) + ' MB';
    }

    function isImage(file) {
      return /^image\//i.test(file.type || '') || /\.(png|jpe?g|gif|webp|bmp)$/i.test(file.name || '');
    }

    function extOf(name) {
      const m = String(name || '').match(/\.([a-z0-9]{1,6})$/i);
      return m ? m[1].toUpperCase() : 'FILE';
    }

    function done(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    }

    /** 系统开了「减少动态效果」就跳过庆祝动画，直接到位。 */
    function prefersReducedMotion() {
      try {
        return !!(typeof window !== 'undefined' && window.matchMedia
          && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      } catch {
        return false;
      }
    }

    /* --------------------------------------------------------------- icons */

    // 手绘 24×24 描边图标库：项目图标 + 通用图标，共 48 个（与 _out/inbox-icons/icons.html 对应）
    const ICONS = {
      receipt: ['M6 3h12v18l-3-2-3 2-3-2-3 2z', 'M9 8h6', 'M9 12h6'],
      wallet: ['M4 7h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z', 'M4 7l2-3h10l2 3', 'M16 13h.01'],
      cpu: ['M8 8h8v8H8z', 'M12 4v4', 'M12 16v4', 'M4 12h4', 'M16 12h4', 'M9 3v1', 'M15 3v1', 'M9 20v1', 'M15 20v1'],
      cart: ['M3 4h2l2.5 10h10L20 7H6', 'M9 20a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z', 'M17 20a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z'],
      ledger: ['M5 4h11a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2z', 'M5 8h13', 'M9 12h6', 'M9 16h4'],
      plug: ['M9 3v5', 'M15 3v5', 'M6 8h12v3a6 6 0 0 1-12 0z', 'M12 17v4'],
      shieldSearch: ['M12 3l7 3v6c0 4-3 7-7 8-4-1-7-4-7-8V6z', 'M11 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M13.2 13.2 16 16'],
      percent: ['M6 6l12 12', 'M7.5 9.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M16.5 18.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'],
      user: ['M12 11.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z', 'M5 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5'],
      network: ['M12 7.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z', 'M5 20.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z', 'M19 20.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z', 'M12 7.2 5 15.8', 'M12 7.2 19 15.8', 'M7.2 18h9.6'],
      database: ['M12 9a7 3 0 1 0 0-6 7 3 0 0 0 0 6z', 'M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6', 'M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6'],
      phone: ['M6 3h3l1.5 4-2 1.5a12 12 0 0 0 6 6L16 12.5 20 14v3a2 2 0 0 1-2 2A15 15 0 0 1 4 5a2 2 0 0 1 2-2z'],
      scale: ['M12 4v16', 'M6 7h12', 'M6 7l-3 6h6z', 'M18 7l3 6h-6z', 'M8 20h8'],
      presentation: ['M3 4h18v12H3z', 'M12 16v4', 'M8 20h8', 'M7 8h6', 'M7 12h4'],
      calculator: ['M5 3h14v18H5z', 'M9 7h6', 'M8 12h1', 'M12 12h1', 'M16 12h1', 'M8 16h1', 'M12 16h1', 'M16 16h1'],
      chart: ['M12 20V4', 'M4 20h16', 'M6 16h4', 'M10 12h4', 'M14 8h4'],
      users: ['M9 10.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z', 'M3 20c0-3 2.7-4.8 6-4.8s6 1.8 6 4.8', 'M16 6.6a2.8 2.8 0 0 1 0 5.2', 'M21 20c0-2.6-2-4.2-4.6-4.6'],
      monitor: ['M3 4h18v12H3z', 'M9 20h6', 'M12 16v4'],
      folder: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
      file: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5'],
      image: ['M3 4h18v16H3z', 'M8.5 10.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z', 'M4 17l5-5 4 4 3-2 4 4'],
      link: ['M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1', 'M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1'],
      clock: ['M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M12 8v4.5l3 2'],
      flag: ['M5 21V4', 'M5 5h12l-2 3 2 3H5'],
      inbox: ['M4 13 6.5 5h11L20 13', 'M4 13h5l1 2h4l1-2h5v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z'],
      search: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M20 20l-4-4'],
      trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13', 'M10 11v5', 'M14 11v5'],
      spark: ['M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z'],
      handshake: ['M3 12l3-3 3 3 3-3 3 3 3-3 3 3', 'M6 9l3 2 3-2 3 2 3-2', 'M6 15l3 3 3-2 3 2 3-3'],
      bank: ['M3 9l9-5 9 5', 'M5 10v8', 'M9.5 10v8', 'M14.5 10v8', 'M19 10v8', 'M3 20h18'],
      creditCard: ['M3 6h18v12H3z', 'M3 10h18', 'M7 14h3'],
      pieChart: ['M12 20a8 8 0 1 0-8-8h8z', 'M12 4a8 8 0 0 1 8 8h-8z'],
      target: ['M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z'],
      rocket: ['M12 3c3 2.2 4.8 5.4 4.8 9L12 17l-4.8-5C7.2 8.4 9 5.2 12 3z', 'M7.6 14.4 5 20l5.6-2.4', 'M16.4 14.4 19 20l-5.6-2.4', 'M12 9.6a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6z'],
      bug: ['M8 8h8v5.5a4 4 0 0 1-8 0z', 'M9.5 8V6a2.5 2.5 0 0 1 5 0v2', 'M8 11H4', 'M20 11h-4', 'M7.5 15.5 5 18', 'M16.5 15.5 19 18'],
      book: ['M5 5a2 2 0 0 1 2-2h11v16H7a2 2 0 0 0-2 2z', 'M5 19V5', 'M9 7h6'],
      graduationCap: ['M3 10l9-4 9 4-9 4z', 'M7 12v4.6c0 1.7 2.2 2.9 5 2.9s5-1.2 5-2.9V12'],
      briefcase: ['M3 8h18v11H3z', 'M9 8V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2', 'M3 13h18'],
      mail: ['M3 5h18v14H3z', 'M3 7l9 6 9-6'],
      shieldCheck: ['M12 3l7 3v6c0 4-3 7-7 8-4-1-7-4-7-8V6z', 'm9 11.5 2 2 4-4.5'],
      cycle: ['M4.5 11a7.5 7.5 0 0 1 12.8-5.3', 'M19.5 13a7.5 7.5 0 0 1-12.8 5.3', 'M17.5 3v3.2h-3.2', 'M6.5 21v-3.2h3.2'],
      layers: ['M12 3l9 5-9 5-9-5z', 'M3 12l9 5 9-5', 'M3 16.5l9 5 9-5'],
      puzzle: ['M4 4h6v3a2 2 0 0 0 4 0V4h6v6h-3a2 2 0 0 0 0 4h3v6h-6v-3a2 2 0 0 0-4 0v3H4z'],
      key: ['M8.5 18a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z', 'm11.8 12.2 8.2-8.2', 'M17 6l2 2'],
      globe: ['M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M4 12h16', 'M12 4c2.4 2.2 3.6 5 3.6 8s-1.2 5.8-3.6 8c-2.4-2.2-3.6-5-3.6-8s1.2-5.8 3.6-8z'],
      clipboardCheck: ['M6 5h12v15H6z', 'M9 5V3.6h6V5', 'm9.5 13 2 2 3.5-4'],
      megaphone: ['M4 10v4l12 5V5z', 'M16 8h2a2 2 0 0 1 0 8h-2', 'M7 14v4a1 1 0 0 0 1 1h1'],
      gift: ['M3 9h18v4H3z', 'M5 13h14v8H5z', 'M12 9v12', 'M8.5 9a2.5 2.5 0 1 1 0-5c2 0 3.5 2.5 3.5 5', 'M15.5 9a2.5 2.5 0 1 0 0-5c-2 0-3.5 2.5-3.5 5'],
      plus: ['M12 5v14', 'M5 12h14'],
      calendar: ['M4 5.5h16v14H4z', 'M4 9.5h16', 'M8 3.5v3', 'M16 3.5v3'],
      upload: ['M12 16V4', 'M7 9l5-5 5 5', 'M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3'],
      close: ['m6 6 12 12', 'M18 6 6 18'],
      refresh: ['M20 11a8 8 0 1 0-2.6 6', 'M20 4v7h-7'],
      check: ['m5 12 5 5L20 7'],
      reset: ['M3 12a9 9 0 1 0 3-6.7', 'M3 4v5h5'],
      arrow: ['M5 12h14', 'M13 6l6 6-6 6'],
      download: ['M12 4v12', 'M7 11l5 5 5-5', 'M4 20h16'],
      eye: ['M2.5 12S6 6.5 12 6.5 21.5 12 21.5 12 18 17.5 12 17.5 2.5 12 2.5 12z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
      palette: ['M12 3a9 9 0 0 0 0 18c1.6 0 2.3-.9 2.3-1.8 0-1.7-1.6-1.8-1.6-3 0-1 .8-1.7 1.9-1.7h1.4A4 4 0 0 0 20 10.5C20 6.3 16.4 3 12 3z', 'M7.5 11.5h.01', 'M10.5 7.8h.01', 'M14.8 8.2h.01'],
      pin: ['M12 21s6-5.4 6-10a6 6 0 1 0-12 0c0 4.6 6 10 6 10z', 'M12 13.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z'],
    };

    const ICON_KEYS = Object.keys(ICONS);

    // 主题库：default = 现有默认外观；其余四套来自 _out/inbox-design（r1-B / r2-A / r2-C / r2-D）
    const THEMES = [
      { key: 'default', name: '默认', hint: '当前蓝调工作台', swatch: ['#247bbf', '#f6f7f9'] },
      { key: 'archive', name: '档案卡', hint: '暖纸 + 衬线 + 微倾卡片', swatch: ['#efe9dc', '#a8362a'] },
      { key: 'console', name: '深色仪表', hint: '近黑 + 青绿荧光', swatch: ['#080b10', '#5eead4'] },
      { key: 'soft', name: '浮起纸卡', hint: '奶油底 + 三层阴影', swatch: ['#f8f5ef', '#2f80ed'] },
      { key: 'frame', name: '框卡', hint: '黑框 + 编号块 + 硬投影', swatch: ['#ffffff', '#0c0c0c'] },
    ];
    const THEME_KEY = 'dshibx-theme';
    const THEME_KEYS = new Set(THEMES.map((t) => t.key));

    function readTheme() {
      try {
        const saved = window.localStorage.getItem(THEME_KEY);
        if (saved && THEME_KEYS.has(saved)) return saved;
      } catch { /* 隐私模式拿不到 storage 就用默认 */ }
      return 'default';
    }
    const ICON_LABEL = {
      receipt: '单据 / 小票', wallet: '钱包', cpu: '芯片 / 模型', cart: '采购车', ledger: '账本',
      plug: '接入 / 插头', shieldSearch: '审计盾', percent: '百分比', user: '单人', network: '关系网络',
      database: '数据库', phone: '电话', scale: '天平', presentation: '汇报板', calculator: '计算器',
      chart: '柱状图', users: '多人', monitor: '屏幕 / 系统', folder: '文件夹', file: '文档',
      image: '图片', link: '链接', clock: '时钟', flag: '小旗', inbox: '收件盘',
      search: '放大镜', trash: '垃圾桶', spark: 'AI / 星芒', handshake: '握手', bank: '银行',
      creditCard: '银行卡', pieChart: '饼图', target: '靶心', rocket: '火箭', bug: '缺陷',
      book: '书本', graduationCap: '学士帽', briefcase: '公文包', mail: '邮件', shieldCheck: '风控盾',
      cycle: '循环 / 续签', layers: '分层', puzzle: '拼图 / 对接', key: '钥匙 / 权限', globe: '地球 / 区域',
      clipboardCheck: '稽核板', megaphone: '宣导', gift: '激励 / 礼物', plus: '加号', calendar: '日历',
      upload: '上传', close: '关闭', refresh: '刷新', check: '勾', reset: '重置', arrow: '箭头',
      download: '下载', eye: '预览', pin: '定位',
    };

    function projectIconKey(name, icons) {
      const key = String(name || '').trim();
      if (!key) return 'folder';
      const mapped = icons && icons[key];
      return mapped && ICONS[mapped] ? mapped : 'folder';
    }

    function Icon({ name, size = 16 }) {
      const common = {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true, focusable: false,
      };
      const paths = (ICONS[name] || ICONS.file).map((d, i) => h('path', { key: i, d }));
      return h('svg', common, paths);
    }

    /* ---------------------------------------------------------------- style */

    const CSS = `
.dshibx-root{position:relative;height:100%;display:flex;flex-direction:column;overflow:hidden;
  color:var(--ibx-ink,#191c1f);font-size:13px;line-height:1.55;
  background:
    radial-gradient(1100px 380px at 82% -8%, color-mix(in srgb, var(--dsw-alias-brand-primary,#247bbf) 9%, transparent), transparent 62%),
    radial-gradient(900px 320px at 4% 104%, color-mix(in srgb, var(--dsw-alias-brand-primary,#247bbf) 5%, transparent), transparent 60%),
    var(--dsw-alias-bg-layer-1,#f6f7f9);
  --ibx-active:var(--dsw-alias-brand-primary,#247bbf);
  --ibx-archived:color-mix(in srgb, #1a9365 78%, var(--ibx-ink,#191c1f));
  --ibx-closed:color-mix(in srgb, #78818f 82%, var(--ibx-ink,#191c1f));
  --ibx-inbox:color-mix(in srgb, #b4771a 82%, var(--ibx-ink,#191c1f));
  --ibx-p-high:#b8342a;--ibx-p-medium:#a06a1f;--ibx-p-low:#6b7280;
  /* 文字与表面：优先跟随主题的 --ibx-strong/body/faint，缺省值已经过 AA */
  --ibx-ink:var(--ibx-strong,#191c1f);--ibx-ink2:var(--ibx-body,#565e68);--ibx-ink3:var(--ibx-faint,#6b7280);
  --ibx-line:#e4e5e4;--ibx-line-strong:#d8dbd9;--ibx-line-weak:#eff0ef;--ibx-hover:#eef1f0;
  --ibx-chip:#f1f3f2;--ibx-chip-strong:#e8ebea;--ibx-tabs-bg:#f0f2f1;
  --ibx-accent:color-mix(in srgb, var(--dsw-alias-brand-primary,#2563a8) 86%, #0d1520);
  --ibx-mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.dshibx-scroll{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-gutter:stable}
.dshibx-inner{max-width:1180px;margin:0 auto;padding:0 24px}
@media (max-width:760px){.dshibx-inner{padding:0 18px}}
/* ---------- 页头：只有一段 60px ---------- */
.dshibx-top{position:relative;z-index:6;border-bottom:1px solid var(--ibx-line,#e4e5e4);
  background:var(--dsw-alias-bg-layer-1,#f7f8f8)}
.dshibx-toprow{display:flex;align-items:center;gap:16px;height:60px}
.dshibx-brand{display:flex;align-items:center;gap:8px;min-width:0;flex:none}
.dshibx-brand-icon{display:inline-flex;color:var(--ibx-ink,#191c1f);opacity:.82}
.dshibx-title{font-size:16px;font-weight:650;letter-spacing:-.015em;line-height:1.2;margin:0;white-space:nowrap}
.dshibx-total{font-family:var(--ibx-mono);font-size:11px;font-variant-numeric:tabular-nums;
  color:var(--ibx-ink3,#6b7280);padding-top:1px}
.dshibx-spacer{flex:1 1 auto}
.dshibx-head-r{display:flex;align-items:center;gap:4px;flex:none}
.dshibx-search{display:flex;align-items:center;gap:7px;height:30px;width:190px;padding:0 10px;border-radius:8px;
  border:1px solid var(--ibx-line,#e4e5e4);background:var(--dsw-alias-bg-layer-2,#fff);
  color:var(--ibx-ink3,#6b7280);transition:border-color .16s ease,box-shadow .16s ease}
.dshibx-search:focus-within{border-color:var(--ibx-accent,#2563a8);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--ibx-accent,#2563a8) 14%,transparent)}
.dshibx-search input{border:0;outline:0;background:transparent;color:var(--ibx-ink,#191c1f);
  font:inherit;font-size:12.5px;width:100%;min-width:0}
.dshibx-search input::placeholder{color:var(--ibx-ink3,#6b7280)}
.dshibx-iconbtn{width:30px;height:30px;display:inline-grid;place-items:center;border:1px solid transparent;
  border-radius:8px;background:none;color:var(--ibx-ink2,#565e68);cursor:pointer;
  transition:background .14s ease,color .14s ease}
.dshibx-iconbtn.on{background:var(--ibx-chip-strong,#e8ebea);color:var(--ibx-ink,#191c1f)}
.dshibx-iconbtn:disabled{opacity:.45;cursor:not-allowed}
@media (hover:hover){
  .dshibx-iconbtn:hover:not(:disabled){background:var(--ibx-chip-strong,#e8ebea);color:var(--ibx-ink,#191c1f)}
}
@media (max-width:880px){.dshibx-search{width:132px}}
@media (max-width:720px){.dshibx-search{display:none}.dshibx-total{display:none}.dshibx-tabs{overflow:auto}}
/* 外观弹层：把 5 个主题按钮从页头挪进来 */
.dshibx-themewrap{position:relative;display:inline-flex}
.dshibx-themepop{position:absolute;right:0;top:calc(100% + 6px);z-index:28;width:230px;padding:6px;
  border:1px solid var(--ibx-line,#e4e5e4);border-radius:10px;background:var(--dsw-alias-bg-layer-2,#fff);
  box-shadow:0 14px 34px rgba(16,24,40,.14);animation:dshibx-rise .16s ease backwards}
.dshibx-themepop-h{font-family:var(--ibx-mono);font-size:10px;letter-spacing:.14em;text-transform:uppercase;
  color:var(--ibx-ink3,#6b7280);padding:5px 8px 7px}
.dshibx-themerow{display:flex;align-items:center;gap:9px;width:100%;padding:7px 8px;border:0;border-radius:7px;
  background:none;font:inherit;font-size:12px;color:var(--ibx-ink2,#565e68);cursor:pointer;text-align:left}
.dshibx-themerow-name{flex:1;min-width:0}
@media (hover:hover){.dshibx-themerow:hover{background:var(--ibx-hover,#eef1f0);color:var(--ibx-ink,#191c1f)}}
.dshibx-themerow.on{color:var(--ibx-accent,#2563a8);font-weight:600}
.dshibx-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border-radius:8px;
  border:1px solid var(--dsw-alias-border-l2,#e4e7ec);background:var(--dsw-alias-bg-layer-2,#fff);
  color:var(--ibx-ink,#191c1f);padding:6px 11px;font:inherit;font-size:12px;cursor:pointer;
  text-decoration:none;white-space:nowrap;transition:background .14s ease,border-color .14s ease,color .14s ease,transform .14s ease}
.dshibx-btn.primary{background:var(--dsw-alias-brand-primary,#247bbf);border-color:transparent;color:#fff}
.dshibx-btn.quiet{border-color:transparent;background:transparent;color:var(--ibx-ink2,#565e68);padding:5px 8px}
.dshibx-btn.danger{color:#b3261e}
.dshibx-btn:disabled{opacity:.42;cursor:not-allowed}
.dshibx-btn.sm{padding:3px 8px;font-size:11.5px;border-radius:7px}
@media (hover:hover){
  .dshibx-btn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary,#247bbf);color:var(--dsw-alias-brand-primary,#247bbf)}
  .dshibx-btn.primary:hover:not(:disabled){opacity:.92;color:#fff}
  .dshibx-btn.quiet:hover:not(:disabled){background:color-mix(in srgb, var(--dsw-alias-brand-primary,#247bbf) 9%, transparent)}
  .dshibx-btn.danger:hover:not(:disabled){border-color:#b3261e;color:#b3261e}
}
.dshibx-btn:active:not(:disabled){transform:translateY(1px)}
/* ---------- 页签：胶囊，不再单独占一行 ---------- */
.dshibx-tabs{display:flex;align-items:center;gap:2px;padding:3px;border:1px solid var(--ibx-line,#e4e5e4);
  border-radius:9px;background:var(--ibx-tabs-bg,#f0f2f1);flex:none}
.dshibx-tab{height:26px;padding:0 10px;border:0;border-radius:7px;background:none;
  display:inline-flex;align-items:center;gap:6px;font:inherit;font-size:12.5px;
  color:var(--ibx-ink2,#565e68);cursor:pointer;transition:background .14s ease,color .14s ease}
.dshibx-tab.on{background:var(--dsw-alias-bg-layer-2,#fff);color:var(--ibx-ink,#191c1f);
  font-weight:620;box-shadow:0 1px 2px rgba(16,24,40,.08)}
.dshibx-count{font-family:var(--ibx-mono);font-size:10.5px;font-variant-numeric:tabular-nums;
  color:var(--ibx-ink3,#6b7280);background:none;padding:0;line-height:1}
.dshibx-tab.on .dshibx-count{color:var(--ibx-accent,#2563a8)}
.dshibx-select{height:30px;border:1px solid var(--ibx-line,#e4e5e4);background:var(--dsw-alias-bg-layer-2,#fff);
  color:var(--ibx-ink2,#565e68);border-radius:8px;padding:0 8px;font:inherit;font-size:12px;max-width:170px}
@media (max-width:900px){.dshibx-select{display:none}}
.dshibx-body{padding-top:18px;padding-bottom:88px}
/* ---------- 快速收集：去掉那条只剩加号的空行 ---------- */
.dshibx-capture{position:relative;border:1px solid var(--ibx-line,#e4e5e4);
  background:var(--dsw-alias-bg-layer-2,#fff);border-radius:12px;padding:12px 14px 10px;
  display:flex;flex-direction:column;gap:8px;box-shadow:0 1px 2px rgba(16,24,40,.04)}
.dshibx-capture-row{display:flex;align-items:flex-start;gap:9px}
.dshibx-capture-plus{flex:none;margin-top:3px;color:var(--ibx-ink3,#6b7280)}
.dshibx-capture textarea{flex:1;min-width:0;width:100%;box-sizing:border-box;min-height:46px;max-height:220px;
  resize:vertical;border:0;outline:0;background:transparent;color:var(--ibx-ink,#191c1f);
  font:inherit;font-size:14px;line-height:1.55;padding:2px 0}
.dshibx-capture textarea::placeholder{color:var(--ibx-ink3,#6b7280)}
.dshibx-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dshibx-hint{font-size:11.5px;color:var(--ibx-ink2,#565e68)}
.dshibx-kbd{font-family:var(--ibx-mono);font-size:10.5px;border:1px solid var(--dsw-alias-border-l2,#e4e7ec);
  border-bottom-width:2px;border-radius:4px;padding:0 4px;color:var(--ibx-ink2,#565e68)}
.dshibx-chip{display:inline-flex;align-items:center;gap:5px;border-radius:999px;padding:1px 8px;font-size:11px;
  border:1px solid var(--dsw-alias-border-l2,#e4e7ec);color:var(--ibx-ink2,#565e68);
  background:color-mix(in srgb, var(--ibx-ink3,#6b7280) 8%, transparent);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshibx-chip.project{border-color:color-mix(in srgb, var(--dsw-alias-brand-primary,#247bbf) 22%, transparent);
  background:color-mix(in srgb, var(--dsw-alias-brand-primary,#247bbf) 10%, transparent);
  color:color-mix(in srgb, var(--dsw-alias-brand-primary,#247bbf) 82%, var(--ibx-ink,#191c1f));max-width:190px}
.dshibx-chip.deadline{border-color:color-mix(in srgb, var(--ibx-inbox) 26%, transparent);
  background:color-mix(in srgb, var(--ibx-inbox) 12%, transparent);color:color-mix(in srgb, var(--ibx-inbox) 84%, var(--ibx-ink,#191c1f))}
.dshibx-chip.deadline.overdue{border-color:color-mix(in srgb,#d33b2f 34%, transparent);
  background:color-mix(in srgb,#d33b2f 14%, transparent);color:color-mix(in srgb,#d33b2f 88%, var(--ibx-ink,#191c1f));font-weight:620}
.dshibx-chip.deadline.soon{border-color:color-mix(in srgb,#cf8a12 34%, transparent);
  background:color-mix(in srgb,#cf8a12 14%, transparent);color:color-mix(in srgb,#cf8a12 88%, var(--ibx-ink,#191c1f));font-weight:620}
.dshibx-chip.deadline.week{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary,#247bbf) 26%, transparent);
  background:color-mix(in srgb,var(--dsw-alias-brand-primary,#247bbf) 10%, transparent);
  color:color-mix(in srgb,var(--dsw-alias-brand-primary,#247bbf) 86%, var(--ibx-ink,#191c1f))}
.dshibx-chip.priority{border-color:color-mix(in srgb, var(--ibx-p) 32%, transparent);
  background:color-mix(in srgb, var(--ibx-p) 12%, transparent);color:color-mix(in srgb, var(--ibx-p) 88%, var(--ibx-ink,#191c1f));
  font-weight:600}
.dshibx-chip.priority.high{--ibx-p:var(--ibx-p-high)}
.dshibx-chip.priority.medium{--ibx-p:var(--ibx-p-medium)}
.dshibx-chip.priority.low{--ibx-p:var(--ibx-p-low)}
.dshibx-prio-dot{width:6px;height:6px;border-radius:50%;background:var(--ibx-p);flex:none}
.dshibx-staged{display:flex;flex-wrap:wrap;gap:7px}
.dshibx-staged-item{display:flex;align-items:center;gap:7px;border:1px dashed var(--dsw-alias-border-l2,#e4e7ec);
  border-radius:9px;padding:4px 7px;background:color-mix(in srgb, var(--ibx-ink3,#6b7280) 6%, transparent)}
.dshibx-staged-item img{width:34px;height:28px;object-fit:cover;border-radius:5px}
.dshibx-staged-name{max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px}
/* ---------- 卡片台：一张卡只说四件事 ---------- */
.dshibx-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px;
  margin-top:16px}
@media (max-width:640px){.dshibx-grid{grid-template-columns:1fr}}
.dshibx-card{position:relative;display:flex;flex-direction:column;gap:7px;padding:14px 15px 12px;
  border:1px solid var(--ibx-line,#e4e5e4);border-radius:12px;background:var(--dsw-alias-bg-layer-2,#fff);
  box-shadow:0 1px 2px rgba(16,24,40,.03);cursor:pointer;text-align:left;font:inherit;
  color:var(--ibx-ink,#191c1f);transition:transform .16s ease,box-shadow .16s ease,border-color .16s ease;
  animation:dshibx-rise .24s cubic-bezier(.2,.8,.25,1) backwards}
@media (hover:hover){
  .dshibx-card:hover{transform:translateY(-2px);box-shadow:0 6px 18px rgba(16,24,40,.08);
    border-color:var(--ibx-line-strong,#d8dbd9)}
}
.dshibx-card:focus-visible{outline:2px solid var(--ibx-accent,#2563a8);outline-offset:2px}
/* 优先级只留一条 2px 竖线，位置固定 */
.dshibx-card.p-high,.dshibx-card.p-medium{--ibx-p:var(--ibx-p-medium,#a06a1f)}
.dshibx-card.p-high{--ibx-p:var(--ibx-p-high,#b8342a)}
.dshibx-card.p-medium{--ibx-p:#c99a4e}
.dshibx-card.p-high::before,.dshibx-card.p-medium::before{content:'';position:absolute;inset:-1px;
  border-radius:inherit;pointer-events:none;box-shadow:inset 2px 0 0 var(--ibx-p)}
.dshibx-card.dragover{border-color:var(--ibx-accent,#2563a8);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--ibx-accent,#2563a8) 16%,transparent)}
.dshibx-card-top{display:flex;align-items:center;gap:7px;min-width:0;font-size:11.5px;
  color:var(--ibx-ink2,#565e68)}
.dshibx-card .dshibx-chip.project{border:0;background:none;border-radius:0;padding:0;
  color:var(--ibx-ink2,#565e68);font-size:11.5px;max-width:190px}
.dshibx-chip.project svg{color:var(--ibx-ink3,#6b7280);opacity:.9}
.dshibx-card-title{font-size:14.5px;font-weight:600;line-height:1.45;color:var(--ibx-ink,#191c1f);
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}
.dshibx-card-latest{font-size:12px;line-height:1.6;color:var(--ibx-ink2,#565e68);
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.dshibx-card-foot{display:flex;align-items:center;gap:10px;margin-top:auto;padding-top:9px;
  border-top:1px solid var(--ibx-line-weak,#eff0ef);font-family:var(--ibx-mono);font-size:11px;
  font-variant-numeric:tabular-nums;color:var(--ibx-ink3,#6b7280)}
.dshibx-created{margin-left:auto;display:inline-flex;align-items:center;gap:4px}
.dshibx-created svg{opacity:.6}
/* ---------- 双击改状态：完成 = 落一枚绿章 + 撒花；退回 = 落一枚蓝章（不撒花） ---------- */
.dshibx-cardwrap{position:relative;display:flex;min-width:0;min-height:0;--ibx-seal:var(--ibx-archived)}
.dshibx-cardwrap.restoring{--ibx-seal:var(--ibx-active)}
.dshibx-cardwrap>.dshibx-card{flex:1 1 auto;width:100%}
/* 章：从卡片右上角落下来（跟 demo 一个位置），图标 180ms 画上，然后随卡片一起淡出 */
.dshibx-stamp{position:absolute;right:12px;top:10px;width:34px;height:34px;border-radius:50%;
  display:grid;place-items:center;pointer-events:none;opacity:0;transform:scale(.6);z-index:2;
  border:1.5px solid var(--ibx-seal);color:var(--ibx-seal);
  background:color-mix(in srgb,var(--ibx-seal) 12%,var(--dsw-alias-bg-layer-2,#fff))}
.dshibx-stamp svg{width:20px;height:20px;stroke-width:2.6}
.dshibx-stamp svg path{stroke-dasharray:24;stroke-dashoffset:24}
.dshibx-cardwrap.stamping .dshibx-stamp{
  animation:ibx-stamp-in .2s cubic-bezier(.34,1.56,.64,1) .04s forwards,
            ibx-stamp-out .14s ease .34s forwards}
.dshibx-cardwrap.stamping .dshibx-stamp svg path{animation:ibx-stamp-draw .2s ease .08s forwards}
.dshibx-cardwrap.stamping>.dshibx-card{animation:ibx-card-out .16s ease .22s forwards}
@keyframes ibx-stamp-in{
  0%{opacity:0;transform:scale(.6) rotate(-9deg)}
  62%{opacity:1;transform:scale(1.1) rotate(-4deg)}
  100%{opacity:1;transform:scale(1) rotate(-5deg)}}
@keyframes ibx-stamp-out{to{opacity:0}}
@keyframes ibx-stamp-draw{to{stroke-dashoffset:0}}
@keyframes ibx-card-out{to{opacity:0;transform:scale(.975)}}
/* 单击后的「等第二击」状态：卡片压一下、描一圈（颜色跟这张卡的双击语义走：完成=绿、退回=蓝） */
.dshibx-card.picked{transform:scale(.985);border-color:var(--ibx-seal,var(--ibx-archived));
  box-shadow:0 0 0 2px color-mix(in srgb,var(--ibx-seal,var(--ibx-archived)) 18%,transparent)}
/* 纸屑：挂在面板根节点里（这样 --ibx-* 变量能解析），落完自毁。
   用 absolute + 相对根节点的坐标：宿主给面板加 transform 时 fixed 会跑偏。 */
.dshibx-confetti{position:absolute;z-index:55;pointer-events:none;border-radius:1px;
  will-change:transform,opacity}
/* 页签计数：值变了在 1em 窗口里滚一位 */
.dshibx-count.roll{display:inline-block;overflow:hidden;height:1em;line-height:1;vertical-align:-.08em;
  animation:ibx-count-up .34s cubic-bezier(.2,.8,.25,1) forwards}
.dshibx-count.roll.down{animation-name:ibx-count-down}
.dshibx-count.roll i{display:block;height:1em;font-style:normal}
@keyframes ibx-count-up{from{transform:translateY(0)}to{transform:translateY(-1em)}}
@keyframes ibx-count-down{from{transform:translateY(-1em)}to{transform:translateY(0)}}
/* 截止：今天/逾期给文字，其余给点阵；离得越远点越多（1 / 2 / 3 点） */
.dshibx-due{margin-left:auto;display:inline-flex;align-items:center;gap:4px;font-size:11px;
  color:var(--ibx-ink3,#6b7280);font-variant-numeric:tabular-nums;white-space:nowrap}
.dshibx-due svg{opacity:.7}
.dshibx-due-text{font-weight:600}
.dshibx-due-dots{display:inline-flex;gap:3px;margin-left:1px}
.dshibx-due-dots i{display:block;width:4px;height:4px;border-radius:50%;background:currentColor;opacity:.55}
.dshibx-due.soon{color:var(--ibx-p-medium,#a06a1f)}
.dshibx-due.soon .dshibx-due-dots i{opacity:.85}
.dshibx-due.overdue{color:var(--ibx-p-high,#b8342a)}
.dshibx-due.overdue .dshibx-due-text{font-weight:650}
.dshibx-due.week{color:var(--ibx-accent,#2563a8)}
.dshibx-due.far{color:var(--ibx-ink3,#6b7280)}
.dshibx-status{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;
  color:var(--ibx-status,var(--ibx-active))}
.dshibx-dot{width:7px;height:7px;border-radius:50%;background:var(--ibx-status,var(--ibx-active));flex:none}
.dshibx-empty{padding:44px 0;text-align:center;color:var(--ibx-ink3,#6b7280);font-size:12.5px}
.dshibx-empty strong{display:block;font-size:13.5px;color:var(--ibx-ink,#191c1f);margin-bottom:5px;
  font-weight:620}
.dshibx-overlay{position:absolute;inset:0;z-index:20;background:rgba(12,15,20,.4);
  opacity:0;visibility:hidden;transition:opacity .18s ease,visibility .18s ease}
.dshibx-overlay.on{opacity:1;visibility:visible}
.dshibx-modal-mask{position:absolute;inset:0;z-index:24;background:rgba(12,15,20,.42);
  display:flex;align-items:center;justify-content:center;padding:24px}
.dshibx-modal{width:min(560px,100%);max-height:82%;display:flex;flex-direction:column;
  background:var(--dsw-alias-bg-layer-2,#fff);border:1px solid var(--dsw-alias-border-l2,#e4e7ec);
  border-radius:14px;box-shadow:0 24px 64px rgba(12,15,20,.22);overflow:hidden;
  animation:dshibx-rise .22s cubic-bezier(.2,.8,.25,1) backwards}
.dshibx-modal-head{position:relative;padding:16px 20px 12px;border-bottom:1px solid var(--dsw-alias-border-l2,#e4e7ec)}
.dshibx-modal-title{font-size:15px;font-weight:650}
.dshibx-modal-head .dshibx-hint{margin-top:4px;padding-right:28px}
.dshibx-modal-close{position:absolute;top:10px;right:10px}
.dshibx-modal-body{padding:14px 20px 18px;overflow-y:auto}
.dshibx-projlist{display:flex;flex-direction:column;gap:2px}
.dshibx-projrow{display:flex;align-items:center;gap:8px;padding:7px 8px;border-radius:9px}
.dshibx-projrow:hover{background:color-mix(in srgb, var(--ibx-ink3,#6b7280) 7%, transparent)}
.dshibx-projname{flex:1;min-width:0;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshibx-projcount{font-family:var(--ibx-mono);font-size:10.5px;color:var(--ibx-ink3,#6b7280);
  background:color-mix(in srgb, var(--ibx-ink3,#6b7280) 14%, transparent);
  border-radius:999px;padding:0 6px;line-height:17px}
.dshibx-projrow .dshibx-input{flex:1}
.dshibx-projicon{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;flex:none;
  border:1px solid var(--dsw-alias-border-l2,#e4e7ec);border-radius:7px;background:var(--dsw-alias-bg-l1,#fff);
  color:var(--ibx-ink2,#565e68);cursor:pointer;transition:.15s}
.dshibx-projicon:hover{color:var(--dsw-alias-brand-primary,#247bbf);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary,#247bbf) 45%,transparent)}
.dshibx-projicon.on{color:var(--dsw-alias-brand-primary,#247bbf);border-color:var(--dsw-alias-brand-primary,#247bbf);
  background:color-mix(in srgb,var(--dsw-alias-brand-primary,#247bbf) 10%,transparent)}
.dshibx-iconpick{flex-basis:100%;margin:2px 0 4px 34px;padding:9px 10px 10px;border:1px solid var(--dsw-alias-border-l2,#e4e7ec);
  border-radius:10px;background:var(--dsw-alias-bg-l1,#fff)}
.dshibx-iconpick-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;
  font-size:11.5px;color:var(--ibx-ink3,#6b7280)}
.dshibx-iconpick-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(34px,1fr));gap:5px;max-height:210px;overflow:auto}
.dshibx-iconcell{display:inline-flex;align-items:center;justify-content:center;width:100%;aspect-ratio:1;border-radius:7px;
  border:1px solid transparent;background:color-mix(in srgb,var(--ibx-ink3,#6b7280) 6%,transparent);
  color:var(--ibx-ink2,#565e68);cursor:pointer;transition:.14s}
.dshibx-iconcell:hover{color:var(--ibx-ink,#191c1f);background:color-mix(in srgb,var(--ibx-ink3,#6b7280) 13%,transparent)}
.dshibx-iconcell.on{color:var(--dsw-alias-brand-primary,#247bbf);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary,#247bbf) 55%,transparent);
  background:color-mix(in srgb,var(--dsw-alias-brand-primary,#247bbf) 12%,transparent)}
.dshibx-chip.project svg{color:var(--dsw-alias-brand-primary,#247bbf);flex:none;opacity:.9}
.dshibx-drawer{position:absolute;top:0;right:0;bottom:0;z-index:21;width:min(700px,96%);
  display:flex;flex-direction:column;background:var(--dsw-alias-bg-layer-2,#fff);
  border-left:1px solid var(--dsw-alias-border-l2,#e4e7ec);box-shadow:-22px 0 52px rgba(12,15,20,.18);
  transform:translateX(26px);opacity:0;visibility:hidden;
  transition:transform .26s cubic-bezier(.2,.8,.25,1),opacity .2s ease,visibility .26s ease}
.dshibx-drawer.on{transform:translateX(0);opacity:1;visibility:visible}
.dshibx-drawer-head{padding:18px 24px 12px;border-bottom:1px solid var(--dsw-alias-border-l2,#e4e7ec);display:flex;flex-direction:column;gap:9px}
.dshibx-drawer-meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:11.5px;color:var(--ibx-ink3,#6b7280)}
.dshibx-titleinput{width:100%;box-sizing:border-box;border:0;outline:0;background:transparent;color:inherit;
  font:inherit;font-size:20px;font-weight:660;line-height:1.4;padding:2px 0;border-bottom:1px solid transparent;
  transition:border-color .15s ease}
.dshibx-titleinput:focus{border-bottom-color:var(--dsw-alias-brand-primary,#247bbf)}
.dshibx-fieldrow{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.dshibx-field{display:flex;align-items:center;gap:6px;height:27px;border:1px solid var(--dsw-alias-border-l2,#e4e7ec);
  border-radius:8px;background:color-mix(in srgb, var(--ibx-ink3,#6b7280) 6%, transparent);
  padding:0 9px;font-size:11.5px;color:var(--ibx-ink2,#565e68);min-width:0}
.dshibx-field input{border:0;outline:0;background:transparent;color:inherit;font:inherit;font-size:11.5px;
  min-width:60px;width:100%}
.dshibx-field-select{border:0;outline:0;background:transparent;color:inherit;font:inherit;font-size:11.5px;
  width:100%;min-width:90px;max-width:200px;cursor:pointer}
.dshibx-field-date{border:0;outline:0;background:transparent;color:inherit;font:inherit;font-size:11.5px;
  width:118px;color-scheme:light dark}
.dshibx-field-note{font-size:10.5px;color:var(--ibx-ink3,#6b7280);text-decoration:line-through;
  max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshibx-field span{font-family:var(--ibx-mono);font-size:10px;letter-spacing:.06em;text-transform:uppercase;
  color:var(--ibx-ink3,#6b7280);flex:none}
.dshibx-drawer-close{position:absolute;top:14px;right:16px}
.dshibx-drawer-actions{display:flex;align-items:center;gap:7px;flex-wrap:wrap;padding:10px 24px;
  border-bottom:1px solid var(--dsw-alias-border-l2,#e4e7ec)}
.dshibx-seg{display:flex;gap:2px;padding:2px;border-radius:9px;
  border:1px solid var(--dsw-alias-border-l2,#e4e7ec);background:color-mix(in srgb, var(--ibx-ink3,#6b7280) 6%, transparent)}
.dshibx-seg button{border:0;background:transparent;color:var(--ibx-ink2,#565e68);font:inherit;
  font-size:11.5px;padding:4px 10px;border-radius:7px;cursor:pointer;transition:background .15s ease,color .15s ease}
.dshibx-seg button.on{background:color-mix(in srgb, var(--dsw-alias-brand-primary,#247bbf) 14%, transparent);
  color:var(--dsw-alias-brand-primary,#247bbf);font-weight:620}
.dshibx-seg.prio{padding-left:7px;gap:4px}
.dshibx-seg-label{font-family:var(--ibx-mono);font-size:9.5px;letter-spacing:.12em;text-transform:uppercase;
  color:var(--ibx-ink3,#6b7280);padding:0 2px}
.dshibx-seg.prio button{display:inline-flex;align-items:center;gap:4px}
.dshibx-seg.prio button.on{background:color-mix(in srgb, var(--ibx-p,var(--dsw-alias-brand-primary,#247bbf)) 16%, transparent);
  color:color-mix(in srgb, var(--ibx-p,var(--dsw-alias-brand-primary,#247bbf)) 88%, var(--ibx-ink,#191c1f))}
.dshibx-boundary{padding:40px 24px;max-width:640px}
.dshibx-boundary-title{font-size:15px;font-weight:600;color:var(--ibx-ink,#191c1f);margin-bottom:8px}
.dshibx-boundary-msg{white-space:pre-wrap;word-break:break-word;font-family:var(--ibx-mono);font-size:11.5px;
  color:#d33b2f;background:color-mix(in srgb,#d33b2f 7%,transparent);border:1px solid color-mix(in srgb,#d33b2f 22%,transparent);
  border-radius:8px;padding:10px 12px;margin:0 0 14px}
.dshibx-prio-mark{display:inline-flex;align-items:flex-end;gap:2px;height:12px;flex:none;color:var(--ibx-ink3,#6b7280)}
.dshibx-prio-mark i{display:block;width:3px;border-radius:1px;background:currentColor;opacity:.9}
.dshibx-prio-mark i:nth-child(1){height:5px}
.dshibx-prio-mark i:nth-child(2){height:8px}
.dshibx-prio-mark i:nth-child(3){height:11px}
.dshibx-prio-mark.high{color:#d33b2f}
.dshibx-prio-mark.medium{color:#cf8a12}
.dshibx-prio-mark.low{color:#78818f}
.dshibx-prio-mark.medium i:nth-child(3),
.dshibx-prio-mark.low i:nth-child(2),
.dshibx-prio-mark.low i:nth-child(3){opacity:.18}
.dshibx-seg.prio button .dshibx-prio-mark{height:11px}
.dshibx-seg.prio button.on .dshibx-prio-mark{color:currentColor}
.dshibx-seg.prio button.p-high{--ibx-p:var(--ibx-p-high)}
.dshibx-seg.prio button.p-medium{--ibx-p:var(--ibx-p-medium)}
.dshibx-seg.prio button.p-low{--ibx-p:var(--ibx-p-low)}
.dshibx-seg.prio .dshibx-prio-dot{background:var(--ibx-p,var(--ibx-ink3,#6b7280))}
.dshibx-prio-none{display:block;width:11px;height:2px;border-radius:1px;
  background:color-mix(in srgb,var(--ibx-ink3,#6b7280) 55%, transparent)}
.dshibx-drawer-body{flex:1;min-height:0;overflow-y:auto;padding:16px 24px 44px;display:flex;flex-direction:column;gap:20px}
.dshibx-section-h{display:flex;align-items:center;gap:8px;margin-bottom:9px}
.dshibx-section-t{font-family:var(--ibx-mono);font-size:11px;font-weight:600;letter-spacing:.1em;text-transform:uppercase;
  color:var(--ibx-ink3,#6b7280)}
.dshibx-section-line{flex:1;height:1px;background:var(--dsw-alias-border-l2,#e4e7ec)}
.dshibx-next{border:1px solid var(--dsw-alias-border-l2,#e4e7ec);border-radius:10px;padding:8px 11px;
  background:color-mix(in srgb, var(--ibx-inbox) 7%, transparent);display:flex;gap:8px;align-items:center}
.dshibx-next span{font-family:var(--ibx-mono);font-size:9.5px;letter-spacing:.12em;text-transform:uppercase;color:var(--ibx-inbox);flex:none}
.dshibx-next input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:inherit;font:inherit;font-size:12px}
.dshibx-add{display:flex;flex-direction:column;gap:8px;border:1px solid var(--dsw-alias-border-l2,#e4e7ec);
  border-radius:11px;padding:10px 11px;background:color-mix(in srgb, var(--ibx-ink3,#6b7280) 5%, transparent)}
.dshibx-add textarea{width:100%;box-sizing:border-box;min-height:52px;max-height:180px;resize:vertical;border:0;
  outline:0;background:transparent;color:inherit;font:inherit;font-size:12.8px;line-height:1.6}
.dshibx-tl{position:relative;padding-left:18px}
.dshibx-tl::before{content:'';position:absolute;left:4px;top:6px;bottom:10px;width:1.5px;
  background:linear-gradient(to bottom,var(--dsw-alias-border-l2,#e4e7ec),transparent)}
.dshibx-tl-item{position:relative;padding-bottom:15px;animation:dshibx-rise .3s cubic-bezier(.2,.8,.25,1) backwards}
.dshibx-tl-item::before{content:'';position:absolute;left:-18px;top:5px;width:7px;height:7px;border-radius:50%;
  background:var(--dsw-alias-bg-layer-2,#fff);border:2px solid var(--ibx-tl,var(--ibx-active))}
.dshibx-tl-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.dshibx-tl-date{font-family:var(--ibx-mono);font-size:11px;color:var(--ibx-ink3,#6b7280)}
.dshibx-tl-type{font-family:var(--ibx-mono);font-size:10px;letter-spacing:.1em;text-transform:uppercase;
  color:var(--ibx-tl,var(--ibx-active));border:1px solid currentColor;border-radius:4px;padding:0 4px;opacity:.9}
.dshibx-tl-del{margin-left:auto;opacity:0;transition:opacity .14s ease}
.dshibx-tl-item:hover .dshibx-tl-del,.dshibx-tl-item:focus-within .dshibx-tl-del{opacity:.75}
.dshibx-tl-text{font-size:13px;line-height:1.72;white-space:pre-wrap;word-break:break-word;margin-top:3px;max-width:62ch}
.dshibx-tl-text.clamp{max-height:126px;overflow:hidden;position:relative}
.dshibx-tl-text.clamp::after{content:'';position:absolute;left:0;right:0;bottom:0;height:34px;
  background:linear-gradient(to bottom,transparent,var(--dsw-alias-bg-layer-2,#fff))}
.dshibx-more{align-self:flex-start;margin-top:2px}
.dshibx-files{display:grid;grid-template-columns:repeat(auto-fill,minmax(152px,1fr));gap:8px}
.dshibx-file{border:1px solid var(--dsw-alias-border-l2,#e4e7ec);border-radius:9px;overflow:hidden;
  background:color-mix(in srgb, var(--ibx-ink3,#6b7280) 5%, transparent);display:flex;flex-direction:column}
@media (hover:hover){.dshibx-file:hover{border-color:color-mix(in srgb, var(--dsw-alias-brand-primary,#247bbf) 40%, transparent)}}
.dshibx-file-thumb{height:88px;background:rgba(0,0,0,.04);display:flex;align-items:center;justify-content:center;overflow:hidden}
.dshibx-file-thumb img{width:100%;height:100%;object-fit:cover;display:block}
.dshibx-file-thumb.zoomable{cursor:zoom-in}
.dshibx-preview{position:absolute;inset:0;z-index:30;background:rgba(8,10,14,.86);
  display:flex;align-items:center;justify-content:center;padding:52px 32px 68px;animation:dshibx-preview .18s ease backwards}
.dshibx-preview-img{max-width:100%;max-height:100%;object-fit:contain;border-radius:6px;
  box-shadow:0 18px 60px rgba(0,0,0,.45);background:#fff;cursor:default}
.dshibx-preview-bar{position:absolute;left:50%;bottom:16px;transform:translateX(-50%);display:flex;
  align-items:center;gap:10px;background:rgba(20,24,30,.9);border-radius:10px;padding:6px 10px;color:#fff;max-width:92%}
.dshibx-preview-name{font-size:12px;max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshibx-preview-meta{font-family:var(--ibx-mono);font-size:10.5px;color:rgba(255,255,255,.65)}
.dshibx-preview-bar .dshibx-btn{background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.22);color:#fff}
.dshibx-preview-bar .dshibx-btn.quiet{background:transparent;border-color:transparent;color:rgba(255,255,255,.8)}
@keyframes dshibx-preview{from{opacity:0}to{opacity:1}}
.dshibx-file-ext{font-family:var(--ibx-mono);font-size:12px;font-weight:600;letter-spacing:.06em;
  color:var(--ibx-ink2,#565e68)}
.dshibx-file-name{padding:6px 8px 2px;font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshibx-file-meta{padding:0 8px 6px;font-size:11px;color:var(--ibx-ink2,#565e68);
  display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.dshibx-file-meta .ref{color:color-mix(in srgb, var(--ibx-inbox) 88%, var(--ibx-ink,#191c1f))}
.dshibx-file-ocr{margin:0 8px 8px;padding:5px 6px;border-radius:6px;background:var(--dsw-alias-bg-layer-2,#fff);
  border:1px dashed var(--dsw-alias-border-l2,#e4e7ec);font-size:10.5px;max-height:96px;overflow:auto;white-space:pre-wrap;
  color:var(--ibx-ink2,#565e68)}
.dshibx-ocr-edit,.dshibx-ocr-saved{padding:0 8px 8px;display:flex;flex-direction:column;gap:5px}
.dshibx-ocr-label{font-family:var(--ibx-mono);font-size:9px;letter-spacing:.1em;text-transform:uppercase;
  color:var(--ibx-ink3,#6b7280)}
.dshibx-ocr-ta{width:100%;box-sizing:border-box;resize:vertical;border:1px solid var(--dsw-alias-border-l2,#e4e7ec);
  border-radius:6px;background:var(--dsw-alias-bg-layer-2,#fff);color:inherit;font:inherit;font-size:11.5px;
  line-height:1.55;padding:6px 7px;outline:0}
.dshibx-ocr-ta:focus{border-color:var(--dsw-alias-brand-primary,#247bbf)}
.dshibx-refrow{display:flex;gap:7px;margin-top:9px}
.dshibx-refrow input{flex:1;min-width:0;border:1px solid var(--dsw-alias-border-l2,#e4e7ec);border-radius:8px;
  background:color-mix(in srgb, var(--ibx-ink3,#6b7280) 6%, transparent);color:inherit;font:inherit;
  font-size:11.5px;padding:6px 9px;outline:0}
.dshibx-refrow input:focus{border-color:var(--dsw-alias-brand-primary,#247bbf)}
.dshibx-input{width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,#e4e7ec);border-radius:8px;
  background:transparent;color:inherit;font:inherit;font-size:11.5px;padding:6px 9px;outline:0}
.dshibx-input:focus{border-color:var(--dsw-alias-brand-primary,#247bbf)}
.dshibx-err{color:#b3261e;background:color-mix(in srgb,#b3261e 8%, transparent);
  border:1px solid color-mix(in srgb,#b3261e 24%, transparent);border-radius:9px;padding:7px 11px;font-size:12px;
  white-space:pre-wrap;display:flex;gap:8px;align-items:flex-start}
.dshibx-err button{margin-left:auto;flex:none}
.dshibx-toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);background:rgba(20,24,30,.94);
  color:#fff;padding:8px 16px;border-radius:999px;font-size:12px;z-index:60;max-width:74vw;
  animation:dshibx-toast .22s ease backwards}
.dshibx-dropring{position:absolute;inset:0;z-index:15;border:2px dashed var(--dsw-alias-brand-primary,#247bbf);
  background:color-mix(in srgb, var(--dsw-alias-brand-primary,#247bbf) 7%, transparent);
  display:flex;align-items:center;justify-content:center;pointer-events:none}
.dshibx-dropring span{background:var(--dsw-alias-bg-layer-2,#fff);border-radius:999px;padding:8px 16px;
  font-size:12.5px;color:var(--dsw-alias-brand-primary,#247bbf);box-shadow:0 6px 20px rgba(16,24,40,.12)}
@keyframes dshibx-rise{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@keyframes dshibx-breathe{
  0%,100%{box-shadow:0 0 0 0 rgba(211,59,47,0),0 1px 2px rgba(16,24,40,.05);border-color:rgba(211,59,47,.28)}
  50%{box-shadow:0 0 0 4px rgba(211,59,47,.18),0 1px 2px rgba(16,24,40,.05);border-color:rgba(211,59,47,.55)}
}

@media (prefers-reduced-motion:reduce){
  
}
@keyframes dshibx-toast{from{opacity:0;transform:translate(-50%,6px)}to{opacity:1;transform:translate(-50%,0)}}
@media (prefers-reduced-motion:reduce){
  .dshibx-card,.dshibx-tl-item,.dshibx-toast,.dshibx-preview{animation:none}
  .dshibx-drawer,.dshibx-overlay,.dshibx-card,.dshibx-btn,.dshibx-search,.dshibx-file{transition:none}
  .dshibx-card:hover{transform:none}
  .dshibx-stamp,.dshibx-count.roll{animation:none}
  .dshibx-cardwrap.stamping .dshibx-stamp{opacity:0}
  .dshibx-cardwrap.stamping>.dshibx-card{opacity:0}
}

/* ============================ 主题库 ============================ */
/* 每套主题只改：容器底色、卡片材质、头部排版、强调色。其余沿用基础样式。 */

/* ---- 主题 1：档案卡（A2） ---- */
.dshibx-root[data-theme="archive"]{
  /* 覆盖 DSH 设计令牌，让基础组件一起换肤 */
  --dsw-alias-label-primary:#1f1c17;--dsw-alias-label-secondary:#59544a;--dsw-alias-label-tertiary:#918876;
  --dsw-alias-bg-layer-1:#efe9dc;--dsw-alias-bg-layer-2:#fffdf7;--dsw-alias-bg-layer-3:#fdf8ee;
  --dsw-alias-border-l1:#e3dbca;--dsw-alias-border-l2:#d6cdb9;--dsw-alias-brand-primary:#2f4a63;

  --ibx-paper:#efe9dc;--ibx-card-bg:#fffdf7;--ibx-card-bg-2:#fdf8ee;--ibx-rule:#d6cdb9;
  --ibx-seal:#a8362a;--ibx-strong:#1f1c17;--ibx-body:#59544a;--ibx-faint:#918876;
  --ibx-active:#2f4a63;--ibx-p-high:#a8362a;--ibx-p-medium:#b4771a;--ibx-p-low:#918876;
  --ibx-serif:"Songti SC","Source Han Serif SC","Noto Serif SC",Georgia,serif;
  background:radial-gradient(rgba(110,96,72,.06) 1px,transparent 1px),var(--ibx-paper);
  background-size:3px 3px;color:var(--ibx-strong)}
.dshibx-root[data-theme="archive"] .dshibx-top{border-bottom:2px solid var(--ibx-strong)}
.dshibx-root[data-theme="archive"] .dshibx-overline{color:var(--ibx-faint);letter-spacing:.16em}
.dshibx-root[data-theme="archive"] .dshibx-title{font-family:var(--ibx-serif);font-weight:600;letter-spacing:.06em;font-size:28px}
.dshibx-root[data-theme="archive"] .dshibx-tabs{border-color:var(--ibx-rule);background:transparent}
.dshibx-root[data-theme="archive"] .dshibx-capture{background:var(--ibx-card-bg);border-color:var(--ibx-rule);
  border-radius:2px;box-shadow:0 1px 0 var(--ibx-rule),0 10px 22px rgba(80,66,40,.06)}
.dshibx-root[data-theme="archive"] .dshibx-card{background:linear-gradient(168deg,var(--ibx-card-bg),var(--ibx-card-bg-2));
  border:1px solid var(--ibx-rule);border-radius:3px;
  box-shadow:0 1px 0 rgba(255,255,255,.9) inset,0 2px 3px rgba(80,66,40,.09),0 14px 26px -12px rgba(80,66,40,.28);
  transform:rotate(var(--ibx-tilt,-.14deg));
  transition:transform .24s cubic-bezier(.2,.8,.25,1),box-shadow .24s ease}
.dshibx-root[data-theme="archive"] .dshibx-card:nth-child(3n+2){--ibx-tilt:.11deg}
.dshibx-root[data-theme="archive"] .dshibx-card:hover{transform:rotate(0deg) translateY(-5px)}
.dshibx-root[data-theme="archive"] .dshibx-card::after{content:'';position:absolute;inset:5px;border:1px dashed rgba(120,104,78,.22);pointer-events:none}
.dshibx-root[data-theme="archive"] .dshibx-card-title{font-family:var(--ibx-serif);font-weight:600;font-size:16.5px}
.dshibx-root[data-theme="archive"] .dshibx-card-latest,
.dshibx-root[data-theme="archive"] .dshibx-card-next{color:var(--ibx-body);font-size:12.5px}
.dshibx-root[data-theme="archive"] .dshibx-card-foot{border-top:1px dotted var(--ibx-rule);color:var(--ibx-faint)}
.dshibx-root[data-theme="archive"] .dshibx-card-date{color:var(--ibx-faint)}
.dshibx-root[data-theme="archive"] .dshibx-chip{background:transparent;border-color:var(--ibx-rule);color:var(--ibx-body);border-radius:2px}
.dshibx-root[data-theme="archive"] .dshibx-drawer{background:var(--ibx-card-bg);border-color:var(--ibx-rule);box-shadow:-14px 0 40px rgba(60,50,30,.16)}

/* ---- 主题 2：深色仪表（B） ---- */
.dshibx-root[data-theme="console"]{
  --dsw-alias-label-primary:#e4ecf6;--dsw-alias-label-secondary:#94a3b8;--dsw-alias-label-tertiary:#5b6b80;
  --dsw-alias-bg-layer-1:#080b10;--dsw-alias-bg-layer-2:#10161f;--dsw-alias-bg-layer-3:#141c27;
  --dsw-alias-border-l1:#1e2836;--dsw-alias-border-l2:#243144;--dsw-alias-brand-primary:#5eead4;
  color-scheme:dark;

  --ibx-bg:#080b10;--ibx-panel:#10161f;--ibx-panel-2:#141c27;--ibx-line:#1e2836;
  --ibx-strong:#e4ecf6;--ibx-body:#94a3b8;--ibx-faint:#5b6b80;
  --ibx-active:#5eead4;--ibx-p-high:#fb7185;--ibx-p-medium:#fbbf24;--ibx-p-low:#64748b;
  --ibx-archived:#34d399;--ibx-closed:#64748b;--ibx-inbox:#fbbf24;
  background:linear-gradient(rgba(94,234,212,.03) 1px,transparent 1px),
    linear-gradient(90deg,rgba(94,234,212,.03) 1px,transparent 1px),
    radial-gradient(900px 500px at 12% -10%,rgba(94,234,212,.07),transparent 70%),
    radial-gradient(700px 400px at 92% 8%,rgba(96,165,250,.06),transparent 70%),var(--ibx-bg);
  background-size:32px 32px,32px 32px,100% 100%,100% 100%,100% 100%;
  color:var(--ibx-strong)}
.dshibx-root[data-theme="console"] .dshibx-top{border-bottom:1px solid var(--ibx-line)}
.dshibx-root[data-theme="console"] .dshibx-overline{color:var(--ibx-faint);letter-spacing:.2em}
.dshibx-root[data-theme="console"] .dshibx-title{font-weight:600;letter-spacing:.02em;font-size:22px}

.dshibx-root[data-theme="console"] .dshibx-capture{background:linear-gradient(180deg,var(--ibx-panel-2),var(--ibx-panel));
  border-color:var(--ibx-line);border-radius:4px}
.dshibx-root[data-theme="console"] .dshibx-card{background:linear-gradient(180deg,rgba(20,28,39,.9),rgba(13,19,26,.94));
  border:1px solid var(--ibx-line);border-radius:4px;box-shadow:0 10px 30px rgba(0,0,0,.35)}
.dshibx-root[data-theme="console"] .dshibx-card:hover{border-color:rgba(94,234,212,.4);transform:translateY(-2px)}
.dshibx-root[data-theme="console"] .dshibx-card.due-overdue{border-color:rgba(251,113,133,.32)}
.dshibx-root[data-theme="console"] .dshibx-card.due-soon{border-color:rgba(251,191,36,.3)}
.dshibx-root[data-theme="console"] .dshibx-card-title{color:var(--ibx-strong);font-weight:600}
.dshibx-root[data-theme="console"] .dshibx-card-latest,
.dshibx-root[data-theme="console"] .dshibx-card-next{color:var(--ibx-body)}
.dshibx-root[data-theme="console"] .dshibx-card-foot{border-top:1px solid var(--ibx-line);color:var(--ibx-faint)}
.dshibx-root[data-theme="console"] .dshibx-chip{background:transparent;border-color:var(--ibx-line);color:var(--ibx-body)}
.dshibx-root[data-theme="console"] .dshibx-chip.project svg{color:var(--ibx-active)}
.dshibx-root[data-theme="console"] .dshibx-drawer{background:var(--ibx-panel);border-color:var(--ibx-line);
  box-shadow:-20px 0 50px rgba(0,0,0,.55)}

/* ---- 主题 3：浮起纸卡（C2） ---- */
.dshibx-root[data-theme="soft"]{
  --dsw-alias-label-primary:#221e19;--dsw-alias-label-secondary:#675f55;--dsw-alias-label-tertiary:#a2988b;
  --dsw-alias-bg-layer-1:#f8f5ef;--dsw-alias-bg-layer-2:#ffffff;--dsw-alias-bg-layer-3:#fffdf9;
  --dsw-alias-border-l1:#f2ece2;--dsw-alias-border-l2:#ece5da;--dsw-alias-brand-primary:#2f80ed;

  --ibx-bg:#f8f5ef;--ibx-card-bg:#ffffff;--ibx-line:#ece5da;
  --ibx-strong:#221e19;--ibx-body:#675f55;--ibx-faint:#a2988b;
  --ibx-amber:#d98324;--ibx-red:#d1493c;--ibx-active:#2f80ed;
  --ibx-p-high:#d1493c;--ibx-p-medium:#d98324;--ibx-p-low:#a2988b;
  background:radial-gradient(1000px 520px at 6% -10%,rgba(246,222,190,.75),transparent 62%),
    radial-gradient(820px 460px at 98% 2%,rgba(208,231,241,.6),transparent 60%),var(--ibx-bg);
  color:var(--ibx-strong)}
.dshibx-root[data-theme="soft"] .dshibx-top{border-bottom:1px solid var(--ibx-line)}
.dshibx-root[data-theme="soft"] .dshibx-overline{color:var(--ibx-faint)}
.dshibx-root[data-theme="soft"] .dshibx-title{font-weight:700;letter-spacing:-.02em}
.dshibx-root[data-theme="soft"] .dshibx-capture{background:var(--ibx-card-bg);border-color:var(--ibx-line);border-radius:18px;
  box-shadow:0 2px 4px rgba(84,68,46,.05),0 14px 30px -18px rgba(84,68,46,.32)}
.dshibx-root[data-theme="soft"] .dshibx-card{background:var(--ibx-card-bg);border:1px solid var(--ibx-line);
  border-radius:20px;padding:16px 17px 14px;
  box-shadow:0 1px 1px rgba(84,68,46,.04),0 3px 6px rgba(84,68,46,.05),0 18px 34px -18px rgba(84,68,46,.35);
  transition:transform .22s cubic-bezier(.2,.8,.25,1),box-shadow .22s ease}
.dshibx-root[data-theme="soft"] .dshibx-card::after{content:'';position:absolute;left:20px;right:20px;bottom:-9px;
  height:18px;border-radius:50%;background:rgba(84,68,46,.14);filter:blur(11px);z-index:-1}
.dshibx-root[data-theme="soft"] .dshibx-card:hover{transform:translateY(-6px);
  box-shadow:0 1px 1px rgba(84,68,46,.04),0 8px 16px rgba(84,68,46,.08),0 28px 48px -20px rgba(84,68,46,.44)}
.dshibx-root[data-theme="soft"] .dshibx-card.due-overdue{border-color:rgba(209,73,60,.3)}
.dshibx-root[data-theme="soft"] .dshibx-card.due-soon{border-color:rgba(217,131,36,.32)}
.dshibx-root[data-theme="soft"] .dshibx-card-title{font-weight:600;font-size:15.5px}
.dshibx-root[data-theme="soft"] .dshibx-chip{background:#faf7f2;border-color:var(--ibx-line);color:var(--ibx-body);border-radius:999px}
.dshibx-root[data-theme="soft"] .dshibx-drawer{background:var(--ibx-card-bg);border-color:var(--ibx-line);border-radius:20px}

/* ---- 主题 4：框卡（D2） ---- */
.dshibx-root[data-theme="frame"]{
  --dsw-alias-label-primary:#0c0c0c;--dsw-alias-label-secondary:#444444;--dsw-alias-label-tertiary:#8a8a8a;
  --dsw-alias-bg-layer-1:#ffffff;--dsw-alias-bg-layer-2:#ffffff;--dsw-alias-bg-layer-3:#fafafa;
  --dsw-alias-border-l1:#dcdcdc;--dsw-alias-border-l2:#dcdcdc;--dsw-alias-brand-primary:#0c0c0c;

  --ibx-bg:#ffffff;--ibx-line:#dcdcdc;--ibx-strong:#0c0c0c;--ibx-body:#444;
  --ibx-faint:#8a8a8a;--ibx-red:#e33b2e;--ibx-active:#0c0c0c;
  --ibx-p-high:#e33b2e;--ibx-p-medium:#0c0c0c;--ibx-p-low:#8a8a8a;
  background:var(--ibx-bg);color:var(--ibx-strong)}
.dshibx-root[data-theme="frame"] .dshibx-top{border-top:6px solid var(--ibx-strong);border-bottom:1px solid var(--ibx-line)}
.dshibx-root[data-theme="frame"] .dshibx-overline{color:var(--ibx-faint);letter-spacing:.2em}
.dshibx-root[data-theme="frame"] .dshibx-title{font-weight:700;letter-spacing:-.03em;font-size:30px}

.dshibx-root[data-theme="frame"] .dshibx-capture{background:#fff;border:1px solid var(--ibx-strong);border-radius:0}
.dshibx-root[data-theme="frame"] .dshibx-card{background:#fff;border:1.5px solid var(--ibx-strong);border-radius:0;
  transition:transform .16s ease,box-shadow .16s ease}
.dshibx-root[data-theme="frame"] .dshibx-card:hover{transform:translate(-3px,-3px);box-shadow:6px 6px 0 var(--ibx-strong)}
.dshibx-root[data-theme="frame"] .dshibx-card.due-overdue{border-color:var(--ibx-red)}
.dshibx-root[data-theme="frame"] .dshibx-card.due-overdue:hover{box-shadow:6px 6px 0 var(--ibx-red)}
.dshibx-root[data-theme="frame"] .dshibx-card-title{font-weight:700;font-size:17px;letter-spacing:-.015em}
.dshibx-root[data-theme="frame"] .dshibx-card-foot{border-top:1px solid var(--ibx-line);color:var(--ibx-faint)}
.dshibx-root[data-theme="frame"] .dshibx-chip{background:transparent;border-radius:0;border-color:var(--ibx-line);color:var(--ibx-body)}
.dshibx-root[data-theme="frame"] .dshibx-drawer{background:#fff;border:1.5px solid var(--ibx-strong);border-radius:0}

/* ---- 弹窗 / 表单控件跟随主题 ---- */
.dshibx-root[data-theme="console"] .dshibx-modal{background:var(--ibx-panel);border-color:var(--ibx-line);color:var(--ibx-strong)}
.dshibx-root[data-theme="console"] .dshibx-modal-mask{background:rgba(0,0,0,.62)}
.dshibx-root[data-theme="console"] .dshibx-input,
.dshibx-root[data-theme="console"] .dshibx-select,
.dshibx-root[data-theme="console"] .dshibx-capture textarea{background:var(--ibx-panel-2);border-color:var(--ibx-line);color:var(--ibx-strong)}
.dshibx-root[data-theme="console"] .dshibx-seg button{background:var(--ibx-panel);border-color:var(--ibx-line);color:var(--ibx-body)}
.dshibx-root[data-theme="console"] .dshibx-btn{background:var(--ibx-panel-2);border-color:var(--ibx-line);color:var(--ibx-body)}
.dshibx-root[data-theme="console"] .dshibx-btn.primary{background:var(--ibx-active);border-color:var(--ibx-active);color:#04231f}

.dshibx-root[data-theme="archive"] .dshibx-modal{background:var(--ibx-card-bg);border-color:var(--ibx-rule);border-radius:3px;color:var(--ibx-strong)}
.dshibx-root[data-theme="archive"] .dshibx-input,
.dshibx-root[data-theme="archive"] .dshibx-select{background:var(--ibx-card-bg);border-color:var(--ibx-rule);border-radius:2px;color:var(--ibx-strong)}
.dshibx-root[data-theme="archive"] .dshibx-btn{border-radius:2px;border-color:var(--ibx-rule);color:var(--ibx-body);background:transparent}
.dshibx-root[data-theme="archive"] .dshibx-btn.primary{background:var(--ibx-strong);border-color:var(--ibx-strong);color:#fdfbf6}

.dshibx-root[data-theme="soft"] .dshibx-modal{background:#fff;border-color:var(--ibx-line);border-radius:20px;color:var(--ibx-strong)}
.dshibx-root[data-theme="soft"] .dshibx-input,
.dshibx-root[data-theme="soft"] .dshibx-select{background:#fff;border-color:var(--ibx-line);border-radius:12px;color:var(--ibx-strong)}
.dshibx-root[data-theme="soft"] .dshibx-btn{border-radius:12px;border-color:var(--ibx-line);color:var(--ibx-body);background:#fff}
.dshibx-root[data-theme="soft"] .dshibx-btn.primary{background:var(--ibx-strong);border-color:var(--ibx-strong);color:#fff8ee}

.dshibx-root[data-theme="frame"] .dshibx-modal{background:#fff;border:1.5px solid var(--ibx-strong);border-radius:0;color:var(--ibx-strong)}
.dshibx-root[data-theme="frame"] .dshibx-input,
.dshibx-root[data-theme="frame"] .dshibx-select{background:#fff;border:1px solid var(--ibx-strong);border-radius:0;color:var(--ibx-strong)}
.dshibx-root[data-theme="frame"] .dshibx-btn{border-radius:0;border-color:var(--ibx-strong);color:var(--ibx-strong);background:transparent}
.dshibx-root[data-theme="frame"] .dshibx-btn.primary{background:var(--ibx-strong);border-color:var(--ibx-strong);color:#fff}
/* ---- 主题切换器 ---- */
.dshibx-theme{display:inline-flex;align-items:center;gap:6px;margin-left:auto}
.dshibx-theme-label{font-family:var(--ibx-mono);font-size:10px;letter-spacing:.12em;color:var(--ibx-ink3,#6b7280);
  text-transform:uppercase}
.dshibx-theme-btn{appearance:none;display:inline-flex;align-items:center;gap:5px;border:1px solid var(--dsw-alias-border-l2,#e4e7ec);
  background:var(--dsw-alias-bg-layer-2,#fff);border-radius:8px;padding:4px 9px 4px 7px;cursor:pointer;
  font:11.5px var(--dsw-alias-font-family,sans-serif);color:var(--ibx-ink2,#565e68);transition:.15s}
.dshibx-theme-btn:hover{color:var(--ibx-ink,#191c1f);border-color:color-mix(in srgb,var(--ibx-active) 50%,transparent)}
.dshibx-theme-btn.on{border-color:var(--ibx-active);color:var(--ibx-active);
  box-shadow:0 0 0 2px color-mix(in srgb,var(--ibx-active) 14%,transparent)}
.dshibx-theme-swatch{width:10px;height:10px;border-radius:3px;border:1px solid rgba(0,0,0,.12);flex:none}
`;

    function readError(e) {
      return String((e && e.message) || e);
    }

    /* --------------------------------------------------------------- bits */

    function StatusChip({ status }) {
      return h('span', { className: 'dshibx-status', style: { '--ibx-status': `var(--ibx-${status})` } },
        h('span', { className: 'dshibx-dot' }), STATUS_TEXT[status] || status);
    }

    function ErrorBox({ error, onDismiss }) {
      if (!error) return null;
      return h('div', { className: 'dshibx-err', role: 'alert' },
        h(Icon, { name: 'close', size: 13 }),
        h('span', { style: { flex: 1, minWidth: 0 } }, error),
        onDismiss ? h('button', { className: 'dshibx-btn sm quiet', onClick: onDismiss }, '知道了') : null,
      );
    }

    /** 页签计数：值变了在 1em 的窗口里滚一位（不再是数字直接跳）。 */
    function RollCount({ value }) {
      const n = Number(value) || 0;
      const prev = useRef(n);
      const [pair, setPair] = useState(null);
      useEffect(() => {
        if (prev.current === n) return undefined;
        const from = prev.current;
        prev.current = n;
        setPair({ from, to: n });
        const t = window.setTimeout(() => setPair(null), 380);
        return () => window.clearTimeout(t);
      }, [n]);
      if (!pair) return h('span', { className: 'dshibx-count' }, String(n));
      const up = pair.to > pair.from;
      const above = up ? pair.from : pair.to;
      const below = up ? pair.to : pair.from;
      return h('span', { className: 'dshibx-count roll' + (up ? '' : ' down') },
        h('i', { key: 'a' }, String(above)), h('i', { key: 'b' }, String(below)));
    }

    function TabBar({ tab, counts, onTab }) {
      return h('div', { className: 'dshibx-tabs', role: 'tablist', 'aria-label': '分类' },
        TABS.map((entry) =>
          h('button', {
            key: entry.key,
            role: 'tab',
            'aria-selected': tab === entry.key,
            className: 'dshibx-tab' + (tab === entry.key ? ' on' : ''),
            onClick: () => onTab(entry.key),
          }, entry.label, h(RollCount, { value: counts[entry.key] || 0 })),
        ),
      );
    }

    function latestLabel(latest) {
      if (!latest) return '';
      const text = latest.text || '';
      if (latest.type === 'file') return text;
      if (latest.type === 'status') return text;
      return text;
    }

    /**
     * 截止提示：今天/逾期给文字，其余给点阵；离得越远点越多（1 / 2 / 3 点）。
     * tone: overdue(红) / soon(琥珀) / week(蓝) / far(灰)
     */
    function deadlineInfo(item) {
      const raw = String(item.deadline || '').trim();
      if (!raw || raw === '-' || raw === '—' || raw === '无') return null;
      const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (!m) return { tone: 'far', text: raw, dots: 0, days: null, title: '截止 ' + raw };
      const due = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const days = Math.round((due.getTime() - today.getTime()) / 86400000);
      if (days < 0) {
        const n = Math.abs(days);
        return { tone: 'overdue', text: '逾期 ' + n + ' 天', dots: 0, days, title: '截止 ' + raw + '（已逾期 ' + n + ' 天）' };
      }
      if (days === 0) return { tone: 'soon', text: '今天截止', dots: 0, days, title: '截止 ' + raw + '（今天）' };
      const dots = days <= 1 ? 1 : days <= 4 ? 2 : 3;
      const tone = days <= 1 ? 'soon' : days <= 4 ? 'week' : 'far';
      return { tone, text: '', dots, days, title: '截止 ' + raw + '（还剩 ' + days + ' 天）' };
    }

    /** 外观弹层：五套主题，选择写入 localStorage。 */
    function ThemeMenu({ theme, onPick }) {
      return h('div', { className: 'dshibx-themepop', role: 'menu', 'aria-label': '界面主题' },
        h('div', { className: 'dshibx-themepop-h' }, '外观'),
        THEMES.map((t) =>
          h('button', {
            key: t.key,
            type: 'button',
            role: 'menuitemradio',
            'aria-checked': theme === t.key ? 'true' : 'false',
            className: 'dshibx-themerow' + (theme === t.key ? ' on' : ''),
            title: t.name + '：' + t.hint,
            onClick: () => onPick(t.key),
          },
            h('span', {
              className: 'dshibx-theme-swatch',
              style: { background: 'linear-gradient(135deg,' + t.swatch[0] + ' 0 52%,' + t.swatch[1] + ' 52% 100%)' },
            }),
            h('span', { className: 'dshibx-themerow-name' }, t.name),
            theme === t.key ? h(Icon, { name: 'check', size: 13 }) : null,
          )),
      );
    }

    /** 截止徽标：日历图标 + （今天/逾期才有）文字 + 点阵；越远点越多。 */
    function DueBadge({ info }) {
      if (!info) return null;
      return h('span', {
        className: 'dshibx-due ' + (info.tone || 'far'),
        title: info.title,
        'aria-label': info.title,
      },
        h(Icon, { name: 'calendar', size: 11 }),
        info.text ? h('span', { className: 'dshibx-due-text' }, info.text) : null,
        info.dots
          ? h('span', { className: 'dshibx-due-dots', 'aria-hidden': 'true' },
              Array.from({ length: info.dots }, (_, i) => h('i', { key: i })))
          : null,
      );
    }

    /** 创建时间：优先 createdAt，缺了退到最早一条时间轴（老数据只有时间轴）。 */
    function createdOf(item) {
      if (item.createdAt) return item.createdAt;
      const tl = item.timeline || [];
      let earliest = '';
      for (const entry of tl) {
        if (!entry || !entry.at) continue;
        if (!earliest || new Date(entry.at) < new Date(earliest)) earliest = entry.at;
      }
      return earliest || item.updatedAt || '';
    }

    function TodoCard({ item, index, icons, onOpen, onDropFiles, onMove, moving }) {
      const [over, setOver] = useState(false);
      const depth = useRef(0);
      const status = item.status;
      const createdAt = createdOf(item);
      // 只有进行中的任务才按截止紧迫度提示；归档/关闭的过期日是历史事实
      const due = status === 'active' ? deadlineInfo(item) : null;
      const prio = item.priority === 'high' ? ' p-high' : item.priority === 'medium' ? ' p-medium' : '';
      // 双击的语义跟着状态走：进行中/想法 → 完成（归档）；已归档/已关闭 → 退回进行中
      const mode = status === 'active' || status === 'inbox' ? 'archive' : 'restore';
      const canMove = typeof onMove === 'function';
      const hint = mode === 'archive' ? '单击打开 · 双击完成（移到「已归档」）' : '单击打开 · 双击退回「进行中」';
      // 单击开抽屉 / 双击改状态：单击先给一下选中反馈，等 200ms 没等来第二击就开抽屉，
      // 这样双击不会先闪一下抽屉（200ms 兼顾手速与响应；点开不会觉得卡）。
      const clickTimer = useRef(0);
      const pickTimer = useRef(0);
      const [pick, setPick] = useState(false);
      useEffect(() => () => {
        window.clearTimeout(clickTimer.current);
        window.clearTimeout(pickTimer.current);
      }, []);
      const onClickCard = (e) => {
        // 键盘/辅助技术触发（detail===0）没有「第二击」的概念，直接开抽屉
        if (!canMove || (e && e.detail === 0)) { onOpen(item.id); return; }
        setPick(true);
        window.clearTimeout(pickTimer.current);
        pickTimer.current = window.setTimeout(() => setPick(false), 280);
        window.clearTimeout(clickTimer.current);
        clickTimer.current = window.setTimeout(() => { setPick(false); onOpen(item.id); }, 200);
      };
      const onDoubleClickCard = (e) => {
        e.preventDefault(); e.stopPropagation();
        window.clearTimeout(clickTimer.current);
        window.clearTimeout(pickTimer.current);
        setPick(false);
        onMove(item, mode);
      };
      return h('div', {
        className: 'dshibx-cardwrap' + (moving ? ' stamping' : '') + (mode === 'restore' ? ' restoring' : ''),
        'data-card-id': item.id,
      },
        h('button', {
          type: 'button',
          className: 'dshibx-card' + prio + (over ? ' dragover' : '') + (pick ? ' picked' : ''),
          style: { animationDelay: Math.min(index * 10, 80) + 'ms' },
          title: canMove ? hint : undefined,
          onClick: onClickCard,
          onDoubleClick: canMove ? onDoubleClickCard : undefined,
          onDragEnter: (e) => {
            e.preventDefault(); e.stopPropagation();
            depth.current += 1; setOver(true);
          },
          onDragOver: (e) => { e.preventDefault(); e.stopPropagation(); },
          onDragLeave: (e) => {
            e.stopPropagation();
            depth.current = Math.max(0, depth.current - 1);
            if (depth.current === 0) setOver(false);
          },
          onDrop: (e) => {
            e.preventDefault(); e.stopPropagation();
            depth.current = 0; setOver(false);
            const files = Array.from(e.dataTransfer?.files || []);
            if (files.length) onDropFiles(item, files);
            try { window.dispatchEvent(new CustomEvent('dsh-todo-inbox:drop')); } catch { /* ignore */ }
          },
        },
          item.project || due
            ? h('div', { className: 'dshibx-card-top' },
                item.project
                  ? h('span', { className: 'dshibx-chip project', title: item.project },
                      h(Icon, { name: projectIconKey(item.project, icons), size: 13 }),
                      item.project)
                  : null,
                due ? h(DueBadge, { info: due }) : null,
              )
            : null,
          h('div', { className: 'dshibx-card-title' }, item.title),
          h('div', { className: 'dshibx-card-latest' }, latestLabel(item.headline || item.latest) || '还没有进展'),
          h('div', { className: 'dshibx-card-foot' },
            h('span', null, '进展 ' + (item.progressCount != null ? item.progressCount : item.timelineCount)),
            item.attachments.length ? h('span', null, '文件 ' + item.attachments.length) : null,
            createdAt
              ? h('span', { className: 'dshibx-created', title: '创建于 ' + fmtDate(createdAt) },
                  '创建 ' + fmtShort(createdAt))
              : null,
          ),
        ),
        h('span', { className: 'dshibx-stamp', 'aria-hidden': 'true' },
          h(Icon, { name: mode === 'restore' ? 'cycle' : 'check', size: 20 })),
      );
    }

    function TimelineEntry({ entry, index, onDelete }) {
      const [expanded, setExpanded] = useState(false);
      const tone = entry.type === 'status' ? 'var(--ibx-inbox)' : entry.type === 'file' ? 'var(--ibx-closed)'
        : entry.type === 'created' ? '#8a909a' : entry.type === 'note' ? '#7b5bd6' : 'var(--ibx-active)';
      const label = { progress: '进展', status: '状态', file: '文件', created: '创建', note: '记录' }[entry.type] || '进展';
      const long = String(entry.text || '').length > 220;
      return h('div', { className: 'dshibx-tl-item', style: { '--ibx-tl': tone, animationDelay: Math.min(index * 20, 140) + 'ms' } },
        h('div', { className: 'dshibx-tl-head' },
          h('span', { className: 'dshibx-tl-date' }, fmtDate(entry.at, true)),
          h('span', { className: 'dshibx-tl-type' }, label),
          entry.type === 'created' ? null : h('button', {
            className: 'dshibx-btn sm quiet danger dshibx-tl-del',
            title: '删除这条记录',
            onClick: () => onDelete(entry),
          }, h(Icon, { name: 'close', size: 12 })),
        ),
        h('div', { className: 'dshibx-tl-text' + (long && !expanded ? ' clamp' : '') }, entry.text),
        long ? h('button', { className: 'dshibx-btn sm quiet dshibx-more', onClick: () => setExpanded((v) => !v) }, expanded ? '收起' : '展开全部') : null,
      );
    }

    function FileTile({ att, busy, onVision, onReveal, onPreview, onOpenFile, onDelete }) {
      const [broken, setBroken] = useState(false);
      const canPreview = att.isImage && !broken && !att.missing;
      return h('div', { className: 'dshibx-file' },
        h('div', { className: 'dshibx-file-thumb' + (canPreview ? ' zoomable' : ''), onClick: canPreview ? () => onPreview(att) : undefined },
          canPreview
            ? h('img', { src: fileUrl(att), alt: att.name, loading: 'lazy', onError: () => setBroken(true) })
            : h('span', { className: 'dshibx-file-ext' }, att.missing || broken ? '缺失' : extOf(att.name)),
        ),
        h('div', { className: 'dshibx-file-name', title: att.kind === 'ref' ? att.refPath : att.name }, att.name),
        h('div', { className: 'dshibx-file-meta' },
          h('span', null, fmtSize(att.size)),
          att.kind === 'ref' ? h('span', { className: 'ref' }, '引用') : null,
          canPreview ? h('button', { className: 'dshibx-btn sm quiet', onClick: () => onPreview(att) }, '预览') : null,
          !att.missing
            ? h('button', { className: 'dshibx-btn sm quiet', onClick: () => onOpenFile(att) }, '打开')
            : null,
          att.isImage
            ? h('button', { className: 'dshibx-btn sm quiet', disabled: busy || att.missing, onClick: () => onVision(att) },
                busy ? '识别中…' : 'AI 识别')
            : null,
          h('button', { className: 'dshibx-btn sm quiet', onClick: () => onReveal(att) }, '定位'),
          h('button', { className: 'dshibx-btn sm quiet danger', onClick: () => onDelete(att) }, '删除'),
        ),
      );
    }

    /* -------------------------------------------------------------- drawer */

    function Drawer({ item, projects, busy, visionBusy, error, dirtyRef, visible, onClose, onUpdate, onStatus, onTimeline, onUpload, onReference, onVision, onReveal, onOpenFile, onDelete, onOpenFolder, onDeleteAttachment, onDeleteEntry }) {
      const [text, setText] = useState('');      const [showNext, setShowNext] = useState(false);
      const [nextDraft, setNextDraft] = useState(item.next || '');
      const [titleDraft, setTitleDraft] = useState(item.title);
      const [projectDraft, setProjectDraft] = useState(item.project || '');
      const [deadlineDraft, setDeadlineDraft] = useState(item.deadline || '');
      const [refPath, setRefPath] = useState('');
      const [over, setOver] = useState(false);
      const [preview, setPreview] = useState(null);
      const [showSystem, setShowSystem] = useState(false);
      const fileRef = useRef(null);
      const taRef = useRef(null);

      useEffect(() => {
        setText('');
        setRefPath('');
        setNextDraft(item.next || '');
        setTitleDraft(item.title);
        setProjectDraft(item.project || '');
        setDeadlineDraft(item.deadline || '');
        setShowNext(false);
        setPreview(null);
        const timer = setTimeout(() => taRef.current?.focus(), 120);
        return () => clearTimeout(timer);
      }, [item.id]);

      useEffect(() => {
        dirtyRef.current = !!text.trim()
          || titleDraft.trim() !== item.title
          || projectDraft.trim() !== (item.project || '')
          || deadlineDraft.trim() !== (item.deadline || '');
      }, [text, titleDraft, projectDraft, deadlineDraft, item, dirtyRef]);

      const submit = async () => {
        const value = text.trim();
        if (!value) return;
        await onTimeline(item, value, { next: showNext ? nextDraft : undefined });
        setText('');
      };

      const saveField = (patch) => {
        if (busy) return;
        if ('title' in patch && !String(patch.title || '').trim()) {
          setTitleDraft(item.title);
          return;
        }
        const entries = Object.entries(patch);
        const changed = entries.some(([key, value]) => String(value || '') !== String(item[key] || ''));
        if (changed) onUpdate(item, patch);
      };

      useEffect(() => {
        if (!preview) return undefined;
        const onKey = (e) => { if (e.key === 'Escape') setPreview(null); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [preview]);

      const drop = (e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const files = Array.from(e.dataTransfer?.files || []);
        if (files.length) onUpload(item, files);
        try { window.dispatchEvent(new CustomEvent('dsh-todo-inbox:drop')); } catch { /* ignore */ }
      };

      // AI 识图的结果直接进主输入框，用户改完再点「记录进展」
      const runVision = async (att) => {
        const value = await onVision(item, att);
        if (!value) return;
        setText((prev) => (prev.trim() ? prev.trimEnd() + '\n\n' : '') + value);
        setTimeout(() => taRef.current?.focus(), 0);
      };

      // 时间轴只展示用户手工提交的进展；历史里的自动记录（创建/文件/状态）默认折叠
      const progressEntries = item.timeline.filter((entry) => entry.type === 'progress');
      const systemEntries = item.timeline.filter((entry) => entry.type !== 'progress');
      const visibleEntries = showSystem ? item.timeline : progressEntries;

      return h('div', {
        className: 'dshibx-drawer' + (visible ? ' on' : ''),
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': item.title,
        onDragEnter: (e) => { if (Array.from(e.dataTransfer?.types || []).includes('Files')) { e.preventDefault(); setOver(true); } },
        onDragOver: (e) => { e.preventDefault(); e.stopPropagation(); },
        onDragLeave: (e) => { e.stopPropagation(); if (e.target === e.currentTarget) setOver(false); },
        onDrop: drop,
      },
        over ? h('div', { className: 'dshibx-dropring' }, h('span', null, '松开 → 收进这个事项的文件夹')) : null,
        h('div', { className: 'dshibx-drawer-head' },
          h('div', { className: 'dshibx-drawer-meta' },
            StatusChip({ status: item.status }),
            item.updatedAt ? h('span', null, '更新 ' + fmtDate(item.updatedAt)) : null,
          ),
          h('input', {
            className: 'dshibx-titleinput',
            value: titleDraft,
            'aria-label': '事项标题',
            onChange: (e) => setTitleDraft(e.target.value),
            onBlur: () => saveField({ title: titleDraft.trim() }),
            onKeyDown: (e) => { if (e.key === 'Enter') e.currentTarget.blur(); },
          }),
          h('div', { className: 'dshibx-fieldrow' },
            h('label', { className: 'dshibx-field' }, h('span', null, '项目'),
              h('select', {
                className: 'dshibx-field-select',
                value: projectDraft,
                onChange: (e) => { setProjectDraft(e.target.value); saveField({ project: e.target.value }); },
              },
                h('option', { value: '' }, '未分类'),
                (projects || []).map((name) => h('option', { key: name, value: name }, name)),
                projectDraft && !(projects || []).includes(projectDraft)
                  ? h('option', { value: projectDraft }, projectDraft + '（未在列表）')
                  : null,
              )),
            h('label', { className: 'dshibx-field' }, h('span', null, '截止'),
              h('input', {
                type: 'date',
                className: 'dshibx-field-date',
                value: /^\d{4}-\d{2}-\d{2}$/.test(deadlineDraft) ? deadlineDraft : '',
                onChange: (e) => { setDeadlineDraft(e.target.value); saveField({ deadline: e.target.value }); },
              }),
              !/^\d{4}-\d{2}-\d{2}$/.test(deadlineDraft) && deadlineDraft
                ? h('span', { className: 'dshibx-field-note', title: '原值不是标准日期' }, deadlineDraft)
                : null,
              deadlineDraft
                ? h('button', { className: 'dshibx-btn sm quiet', onClick: () => { setDeadlineDraft(''); saveField({ deadline: '' }); } }, '清除')
                : null,
            ),
            item.dir ? h('span', { className: 'dshibx-chip', title: '本地文件夹：' + item.dir }, 'files\\' + item.dir) : null,
          ),
          h('button', { className: 'dshibx-btn quiet dshibx-drawer-close', onClick: onClose, 'aria-label': '关闭' }, h(Icon, { name: 'close', size: 18 })),
        ),
        h('div', { className: 'dshibx-drawer-actions' },
          h('div', { className: 'dshibx-seg', role: 'group', 'aria-label': '状态' },
            TABS.map((entry) =>
              h('button', {
                key: entry.key,
                className: item.status === entry.key ? 'on' : '',
                disabled: busy || item.status === entry.key,
                onClick: () => onStatus(item, entry.key),
              }, entry.label)),
          ),
          h('div', { className: 'dshibx-seg prio', role: 'group', 'aria-label': '优先级' },
            h('span', { className: 'dshibx-seg-label' }, '优先级'),
            PRIORITIES.map((key) =>
              h('button', {
                key,
                className: 'p-' + key + (item.priority === key ? ' on' : ''),
                disabled: busy,
                title: '优先级：' + PRIORITY_TEXT[key],
                'aria-label': '优先级：' + PRIORITY_TEXT[key],
                onClick: () => onUpdate(item, { priority: key }, '优先级已更新'),
              },
                h('span', { className: 'dshibx-prio-mark ' + key, 'aria-hidden': 'true' },
                  h('i', { key: 'a' }), h('i', { key: 'b' }), h('i', { key: 'c' })))),
            h('button', {
              className: item.priority ? '' : 'on',
              disabled: busy,
              title: '无优先级',
              'aria-label': '无优先级',
              onClick: () => onUpdate(item, { priority: '' }, '已清空优先级'),
            }, h('span', { className: 'dshibx-prio-none', 'aria-hidden': 'true' })),
          ),
          h('span', { className: 'dshibx-spacer' }),
          h('button', { className: 'dshibx-btn sm quiet', onClick: () => onOpenFolder(item) }, h(Icon, { name: 'folder', size: 14 }), '文件夹'),
          h('button', { className: 'dshibx-btn sm quiet danger', disabled: busy, onClick: () => onDelete(item) }, h(Icon, { name: 'trash', size: 14 }), '删除'),
        ),
        h('div', { className: 'dshibx-drawer-body' },
          error ? h(ErrorBox, { error }) : null,
          h('section', null,
            h('div', { className: 'dshibx-section-h' },
              h('span', { className: 'dshibx-section-t' }, '下一步'),
              h('span', { className: 'dshibx-section-line' }),
            ),
            h('div', { className: 'dshibx-next' },
              h('span', null, 'NEXT'),
              h('input', {
                value: nextDraft,
                placeholder: '这件事接下来要做什么（可空）',
                onChange: (e) => setNextDraft(e.target.value),
                onBlur: () => { if (nextDraft.trim() !== (item.next || '')) onUpdate(item, { next: nextDraft.trim() }); },
                onKeyDown: (e) => { if (e.key === 'Enter') e.currentTarget.blur(); },
              }),
              nextDraft.trim() && nextDraft.trim() !== (item.next || '')
                ? h('button', { className: 'dshibx-btn sm', disabled: busy, onClick: () => onUpdate(item, { next: nextDraft.trim() }) }, '保存')
                : null,
            ),
          ),
          h('section', null,
            h('div', { className: 'dshibx-section-h' },
              h('span', { className: 'dshibx-section-t' }, '进展时间轴'),
              h('span', { className: 'dshibx-chip' }, progressEntries.length + ' 条'),
              h('span', { className: 'dshibx-section-line' }),
              systemEntries.length
                ? h('button', { className: 'dshibx-btn sm quiet', onClick: () => setShowSystem((v) => !v) },
                    showSystem ? '只看手工记录' : '系统记录 ' + systemEntries.length)
                : null,
            ),
            h('div', { className: 'dshibx-add' },
              h('textarea', {
                ref: taRef,
                placeholder: '记一条进展或想法，Ctrl+Enter 提交',
                value: text,
                onChange: (e) => setText(e.target.value),
                onKeyDown: (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); submit(); } },
              }),
              showNext
                ? h('input', {
                    className: 'dshibx-input',
                    placeholder: '同时更新「下一步」（可空）',
                    value: nextDraft,
                    onChange: (e) => setNextDraft(e.target.value),
                  })
                : null,
              h('div', { className: 'dshibx-tools' },
                h('button', { className: 'dshibx-btn primary', disabled: busy || !text.trim(), onClick: submit }, busy ? '写入中…' : '记录进展'),
                h('button', { className: 'dshibx-btn quiet', onClick: () => setShowNext((v) => !v) }, showNext ? '收起下一步' : '同时改下一步'),
                h('span', { className: 'dshibx-hint' }, h('span', { className: 'dshibx-kbd' }, 'Ctrl'), ' + ', h('span', { className: 'dshibx-kbd' }, 'Enter')),
              ),
            ),
            visibleEntries.length
              ? h('div', { className: 'dshibx-tl', style: { marginTop: 12 } },
                  visibleEntries.map((entry, i) =>
                    h(TimelineEntry, { key: entry.id, entry, index: i, onDelete: (e) => onDeleteEntry(item, e) })))
              : h('div', { className: 'dshibx-empty' },
                  showSystem || !systemEntries.length ? '还没有手工提交的进展' : '还没有手工提交的进展（可点右上「系统记录」看历史自动记录）'),
          ),
          h('section', null,
            h('div', { className: 'dshibx-section-h' },
              h('span', { className: 'dshibx-section-t' }, '文件与引用'),
              h('span', { className: 'dshibx-chip' }, item.attachments.length + ' 个'),
              h('span', { className: 'dshibx-section-line' }),
            ),
            item.attachments.length
              ? h('div', { className: 'dshibx-files' },
                  item.attachments.map((att) =>
                    h(FileTile, {
                      key: att.id,
                      att,
                      busy: visionBusy === att.id,
                      onVision: (a) => runVision(a),
                      onReveal: (a) => onReveal(item, a),
                      onPreview: (a) => setPreview(a),
                      onOpenFile: (a) => onOpenFile(item, a),
                      onDelete: (a) => onDeleteAttachment(item, a),
                    })))
              : h('div', { className: 'dshibx-empty' }, '还没有文件。上传会复制进事项文件夹，引用只登记本地路径。'),
            h('div', { className: 'dshibx-tools', style: { marginTop: 10 } },
              h('button', { className: 'dshibx-btn', onClick: () => fileRef.current?.click() }, h(Icon, { name: 'upload', size: 14 }), '上传文件'),
              h('input', {
                ref: fileRef, type: 'file', multiple: true, style: { display: 'none' },
                onChange: async (e) => {
                  const files = Array.from(e.target.files || []);
                  e.target.value = '';
                  if (files.length) await onUpload(item, files);
                },
              }),
              h('span', { className: 'dshibx-hint' }, '也可以把文件拖进这个抽屉'),
            ),
            h('div', { className: 'dshibx-refrow' },
              h('input', {
                placeholder: '引用本地文件：粘贴完整路径，如 D:\\DSH\\xxx.xlsx',
                value: refPath,
                onChange: (e) => setRefPath(e.target.value),
                onKeyDown: (e) => { if (e.key === 'Enter') onReference(item, refPath).then(() => setRefPath('')); },
              }),
              h('button', { className: 'dshibx-btn', disabled: busy || !refPath.trim(), onClick: async () => { await onReference(item, refPath); setRefPath(''); } }, h(Icon, { name: 'link', size: 14 }), '引用'),
            ),
          ),
        ),
        preview
          ? h('div', { className: 'dshibx-preview', onClick: () => setPreview(null) },
              h('img', {
                className: 'dshibx-preview-img',
                src: fileUrl(preview),
                alt: preview.name,
                onClick: (e) => e.stopPropagation(),
              }),
              h('div', { className: 'dshibx-preview-bar', onClick: (e) => e.stopPropagation() },
                h('span', { className: 'dshibx-preview-name' }, preview.name),
                h('span', { className: 'dshibx-preview-meta' }, fmtSize(preview.size)),
                h('button', { className: 'dshibx-btn sm quiet', onClick: () => setPreview(null) }, '关闭'),
              ),
            )
          : null,
      );
    }

    /* ------------------------------------------------------- project manager */

    function ProjectManager({ projects, counts, icons, busy, onAdd, onRename, onDelete, onMove, onIcon, onPrune, onClose }) {
      const [draft, setDraft] = useState('');
      const [editing, setEditing] = useState('');
      const [editValue, setEditValue] = useState('');
      const [iconPicking, setIconPicking] = useState('');
      return h('div', { className: 'dshibx-modal-mask', onClick: onClose },
        h('div', { className: 'dshibx-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '项目大类维护', onClick: (e) => e.stopPropagation() },
          h('div', { className: 'dshibx-modal-head' },
            h('div', { className: 'dshibx-modal-title' }, '项目大类'),
            h('div', { className: 'dshibx-hint' }, '改名会把已归到这个项目的事项一起改；删除只把事项变回未分类，不删事项。'),
            h('div', { className: 'dshibx-tools', style: { marginTop: 8 } },
              h('button', { className: 'dshibx-btn sm', disabled: busy, onClick: onPrune },
                h(Icon, { name: 'trash', size: 13 }), '清理空文件夹'),
              h('span', { className: 'dshibx-hint' }, '没有附件的任务不会再建文件夹；这里清掉 files 下的空目录'),
            ),
            h('button', { className: 'dshibx-btn quiet dshibx-modal-close', onClick: onClose, 'aria-label': '关闭' }, h(Icon, { name: 'close', size: 16 })),
          ),
          h('div', { className: 'dshibx-modal-body' },
            projects.length
              ? h('div', { className: 'dshibx-projlist' },
                  projects.map((name, index) =>
                    h('div', { className: 'dshibx-projrow', key: name },
                      h('button', {
                        className: 'dshibx-projicon' + (iconPicking === name ? ' on' : ''),
                        title: '选图标',
                        'aria-label': '给「' + name + '」选图标',
                        onClick: () => setIconPicking(iconPicking === name ? '' : name),
                      }, h(Icon, { name: projectIconKey(name, icons), size: 15 })),
                      editing === name
                        ? h('input', {
                            className: 'dshibx-input',
                            value: editValue,
                            autoFocus: true,
                            onChange: (e) => setEditValue(e.target.value),
                            onKeyDown: (e) => {
                              if (e.key === 'Enter') { onRename(name, editValue); setEditing(''); }
                              if (e.key === 'Escape') setEditing('');
                            },
                          })
                        : h('span', { className: 'dshibx-projname', title: name }, name),
                      h('span', { className: 'dshibx-projcount' }, counts.get(name) || 0),
                      editing === name
                        ? h('div', { className: 'dshibx-tools' },
                            h('button', { className: 'dshibx-btn sm primary', disabled: busy || !editValue.trim(), onClick: () => { onRename(name, editValue); setEditing(''); } }, '保存'),
                            h('button', { className: 'dshibx-btn sm quiet', onClick: () => setEditing('') }, '取消'))
                        : h('div', { className: 'dshibx-tools' },
                            h('button', { className: 'dshibx-btn sm quiet', disabled: busy || index === 0, title: '上移', onClick: () => onMove(name, 'up') }, '↑'),
                            h('button', { className: 'dshibx-btn sm quiet', disabled: busy || index === projects.length - 1, title: '下移', onClick: () => onMove(name, 'down') }, '↓'),
                            h('button', { className: 'dshibx-btn sm quiet', disabled: busy, onClick: () => { setEditing(name); setEditValue(name); } }, '改名'),
                            h('button', { className: 'dshibx-btn sm quiet danger', disabled: busy, onClick: () => onDelete(name) }, '删除')),
                      iconPicking === name
                        ? h('div', { className: 'dshibx-iconpick' },
                            h('div', { className: 'dshibx-iconpick-head' },
                              h('span', null, '给「' + name + '」选一个图标'),
                              h('button', { className: 'dshibx-btn sm quiet', onClick: () => onIcon(name, '') }, '用默认')),
                            h('div', { className: 'dshibx-iconpick-grid' },
                              ICON_KEYS.map((key) =>
                                h('button', {
                                  key,
                                  className: 'dshibx-iconcell' + (projectIconKey(name, icons) === key ? ' on' : ''),
                                  title: ICON_LABEL[key] || key,
                                  'aria-label': ICON_LABEL[key] || key,
                                  disabled: busy,
                                  onClick: () => { onIcon(name, key); setIconPicking(''); },
                                }, h(Icon, { name: key, size: 17 })))))
                        : null,
                    )))
              : h('div', { className: 'dshibx-empty' }, '还没有项目大类。在下面加一个，或在卡片里填项目名后自动出现。'),
            h('div', { className: 'dshibx-refrow', style: { marginTop: 14 } },
              h('input', {
                placeholder: '新项目名称，例如：渠道结算能力搭建',
                value: draft,
                onChange: (e) => setDraft(e.target.value),
                onKeyDown: (e) => { if (e.key === 'Enter') { onAdd(draft); setDraft(''); } },
              }),
              h('button', { className: 'dshibx-btn primary', disabled: busy || !draft.trim(), onClick: () => { onAdd(draft); setDraft(''); } },
                h(Icon, { name: 'plus', size: 14 }), '添加'),
            ),
          ),
        ),
      );
    }

    /* ---------------------------------------------------------------- page */

    function InboxPage(props) {
      const [loading, setLoading] = useState(true);
      const [items, setItems] = useState([]);
      const [counts, setCounts] = useState({ active: 0, archived: 0, closed: 0, inbox: 0 });
      const [projects, setProjects] = useState([]);
      const [projectIcons, setProjectIcons] = useState({});
      const [projectModal, setProjectModal] = useState(false);
      const [projectBusy, setProjectBusy] = useState(false);
      const [theme, setTheme] = useState(readTheme);
      const [themeMenu, setThemeMenu] = useState(false);
      const [config, setConfig] = useState(null);
      const [tab, setTab] = useState('active');
      const [query, setQuery] = useState('');
      const deferredQuery = useDeferredValue(query);
      const [projectFilter, setProjectFilter] = useState('');
      const [selectedId, setSelectedId] = useState('');
      const [drawerOn, setDrawerOn] = useState(false);
      const [error, setError] = useState('');
      const [needsRestart, setNeedsRestart] = useState(false);
      const [toast, setToast] = useState('');
      const toastTimer = useRef(0);

      const [text, setText] = useState('');
      const [staged, setStaged] = useState([]);
      const [saving, setSaving] = useState(false);
      const [busy, setBusy] = useState('');
      const [visionBusy, setVisionBusy] = useState('');

      const [over, setOver] = useState(false);
      const dragDepth = useRef(0);
      const fileRef = useRef(null);
      const dirtyRef = useRef(false);

      useEffect(() => {
        if (!themeMenu) return undefined;
        const onDown = (e) => {
          const wrap = document.querySelector('.dshibx-root .dshibx-themewrap');
          if (wrap && !wrap.contains(e.target)) setThemeMenu(false);
        };
        const onKey = (e) => { if (e.key === 'Escape') setThemeMenu(false); };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => {
          document.removeEventListener('mousedown', onDown);
          document.removeEventListener('keydown', onKey);
        };
      }, [themeMenu]);

      const changeTheme = useCallback((next) => {
        const value = THEME_KEYS.has(next) ? next : 'default';
        setTheme(value);
        try { window.localStorage.setItem(THEME_KEY, value); } catch { /* 存不了也不影响当次 */ }
      }, []);
      const flash = useCallback((msg) => {
        setToast(msg);
        window.clearTimeout(toastTimer.current);
        toastTimer.current = window.setTimeout(() => setToast(''), 3200);
      }, []);
      useEffect(() => () => window.clearTimeout(toastTimer.current), []);

      const refresh = useCallback(async () => {
        const data = await apiCall('/state');
        if (!data.counts) {
          setNeedsRestart(true);
          throw new Error('后端还是旧版（/api/state 没有 counts 字段）。Host 代码不会热更新：请完全退出 DSH 再启动。');
        }
        setNeedsRestart(false);
        setItems(data.items || []);
        setCounts(data.counts || { active: 0, archived: 0, closed: 0, inbox: 0 });
        setProjects(Array.isArray(data.projects) ? data.projects : []);
        setProjectIcons(data.projectIcons && typeof data.projectIcons === 'object' ? data.projectIcons : {});
        // v2 Host 没有 projects 字段；出现即说明后端还是旧版，需要重启 DSH
        if (!Array.isArray(data.projects)) setNeedsRestart(true);
        setConfig(data.config || null);
      }, []);

      useEffect(() => {
        let alive = true;
        (async () => {
          try { await refresh(); } catch (e) { if (alive) setError(readError(e)); }
          finally { if (alive) setLoading(false); }
        })();
        return () => { alive = false; };
      }, [refresh]);

      const selected = useMemo(() => items.find((item) => item.id === selectedId) || null, [items, selectedId]);
      const closeTimer = useRef(0);
      const lastFocus = useRef(null);

      useEffect(() => {
        if (!selectedId) return undefined;
        const raf = window.requestAnimationFrame(() => setDrawerOn(true));
        return () => window.cancelAnimationFrame(raf);
      }, [selectedId]);

      const openItem = useCallback((id) => {
        lastFocus.current = document.activeElement;
        window.clearTimeout(closeTimer.current);
        setDrawerOn(false);
        setSelectedId(id);
      }, []);

      const closeDrawer = useCallback(() => {
        if (dirtyRef.current && !window.confirm('还有没保存的输入，关闭会丢掉。确定关闭？')) return;
        dirtyRef.current = false;
        setDrawerOn(false);
        window.clearTimeout(closeTimer.current);
        closeTimer.current = window.setTimeout(() => {
          setSelectedId('');
          try { lastFocus.current?.focus?.(); } catch { /* ignore */ }
        }, 220);
      }, []);

      useEffect(() => {
        if (!selectedId) return undefined;
        const onKey = (e) => { if (e.key === 'Escape') closeDrawer(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [selectedId, closeDrawer]);

      const projectCounts = useMemo(() => {
        const map = new Map();
        for (const item of items) {
          const name = String(item.project || '').trim();
          if (name) map.set(name, (map.get(name) || 0) + 1);
        }
        return map;
      }, [items]);

      const projectOptions = useMemo(() => {
        const names = Array.isArray(projects) ? projects.slice() : [];
        for (const name of projectCounts.keys()) if (!names.includes(name)) names.push(name);
        return names;
      }, [projects, projectCounts]);

      const haystack = useMemo(() => {
        const map = new Map();
        for (const item of items) {
          map.set(item.id, [item.title, item.project, item.next, item.latest && item.latest.text,
            ...(item.timeline || []).map((entry) => entry.text)].join('\n').toLowerCase());
        }
        return map;
      }, [items]);

      const filtered = useMemo(() => {
        const q = deferredQuery.trim().toLowerCase();
        return items.filter((item) => {
          if (item.status !== tab) return false;
          if (projectFilter && item.project !== projectFilter) return false;
          if (!q) return true;
          return (haystack.get(item.id) || '').includes(q);
        });
      }, [items, tab, deferredQuery, projectFilter, haystack]);

      /* -------- files -------- */

      const stageFiles = useCallback((files) => {
        const list = Array.from(files || []).filter(Boolean);
        if (!list.length) return;
        const next = list.map((file) => ({
          key: Math.random().toString(36).slice(2),
          file,
          name: file.name || (isImage(file) ? '截图-' + Date.now() + '.png' : 'file'),
          size: file.size,
          isImage: isImage(file),
          previewUrl: isImage(file) ? URL.createObjectURL(file) : '',
        }));
        setStaged((prev) => prev.concat(next));
        flash('暂存 ' + list.length + ' 个文件，保存时一起收进事项文件夹');
      }, [flash]);

      const clearStaged = useCallback(() => {
        setStaged((prev) => {
          for (const entry of prev) if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
          return [];
        });
      }, []);

      useEffect(() => {
        const drain = () => {
          const pending = globalThis.__DSH_INBOX_WAIT__;
          if (!Array.isArray(pending) || !pending.length) return;
          globalThis.__DSH_INBOX_WAIT__ = [];
          stageFiles(pending);
        };
        const onFiles = () => drain();
        window.addEventListener('dsh-todo-inbox:files', onFiles);
        drain();
        return () => window.removeEventListener('dsh-todo-inbox:files', onFiles);
      }, [stageFiles]);

      // 拖拽态兜底：拖到窗口外松手、按 Esc 取消、拖完落在卡片/抽屉里，都要把灰色遮罩收掉
      useEffect(() => {
        const reset = () => {
          dragDepth.current = 0;
          setOver(false);
        };
        const onWindowDragLeave = (e) => {
          if (!e.relatedTarget) reset();
        };
        const onOwnDrop = () => reset();
        window.addEventListener('drop', reset);
        window.addEventListener('dragend', reset);
        window.addEventListener('blur', reset);
        window.addEventListener('dragleave', onWindowDragLeave);
        window.addEventListener('dsh-todo-inbox:drop', onOwnDrop);
        return () => {
          window.removeEventListener('drop', reset);
          window.removeEventListener('dragend', reset);
          window.removeEventListener('blur', reset);
          window.removeEventListener('dragleave', onWindowDragLeave);
          window.removeEventListener('dsh-todo-inbox:drop', onOwnDrop);
        };
      }, []);

      const uploadFiles = useCallback(async (item, files) => {
        setBusy('upload');
        setError('');
        try {
          let last = item;
          let failed = 0;
          let done = 0;
          for (const file of Array.from(files || [])) {
            try {
              const res = await uploadRaw(file, last.id, '');
              if (res.item) last = res.item;
              done += 1;
            } catch (e) {
              failed += 1;
              setError('「' + file.name + '」上传失败：' + readError(e));
            }
          }
          await refresh();
          if (!failed) flash('已收进「' + (item.title || '').slice(0, 12) + '…」的文件夹（' + done + ' 个）');
        } catch (e) {
          setError(readError(e));
        } finally {
          setBusy('');
        }
      }, [refresh, flash]);

      /* -------- projects -------- */

      const projectAction = useCallback(async (op, payload, successText) => {
        setProjectBusy(true);
        setError('');
        try {
          const data = await apiCall('/projects', { op, ...payload });
          setProjects(Array.isArray(data.projects) ? data.projects : []);
        setProjectIcons(data.projectIcons && typeof data.projectIcons === 'object' ? data.projectIcons : {});
          await refresh();
          if (successText) flash(successText);
        } catch (e) {
          setError(readError(e));
        } finally {
          setProjectBusy(false);
        }
      }, [refresh, flash]);

      const addProject = useCallback((name) => projectAction('add', { name }, '已添加项目'),
        [projectAction]);
      const renameProject = useCallback((from, to) => projectAction('rename', { from, to }, '项目已改名'),
        [projectAction]);
      const deleteProject = useCallback((name) => {
        if (!window.confirm('删除项目「' + name + '」？\n\n归到这个项目的事项不会被删除，只会变成「未分类」。')) return;
        projectAction('delete', { name }, '已删除项目（事项变未分类）');
      }, [projectAction]);
      const moveProject = useCallback((name, direction) => projectAction('move', { name, direction }),
        [projectAction]);

      const setProjectIcon = useCallback((name, icon) =>
        projectAction('icon', { name, icon }, icon ? '图标已更新' : '已改用默认图标'),
        [projectAction]);

      const pruneDirs = useCallback(async () => {
        setProjectBusy(true);
        setError('');
        try {
          const data = await apiCall('/prune-empty-dirs', {});
          await refresh();
          flash('已清理 ' + (data.removed || 0) + ' 个空文件夹' + (data.cleared ? '，' + data.cleared + ' 个事项的文件夹引用已重置' : ''));
        } catch (e) {
          setError(readError(e));
        } finally {
          setProjectBusy(false);
        }
      }, [refresh, flash]);

      /* -------- create -------- */

      const create = useCallback(async (status) => {
        const title = text.trim();
        if (!title) { setError(status === 'inbox' ? '先写一句想法' : '待办需要一个标题'); return; }
        setSaving(true);
        setError('');
        try {
          const data = await apiCall('/items', { title, status });
          let item = data.item;
          let failed = 0;
          for (const entry of staged) {
            try {
              const res = await uploadRaw(entry.file, item.id, '');
              if (res.item) item = res.item;
            } catch (e) {
              failed += 1;
              setError('「' + entry.name + '」上传失败：' + readError(e));
            }
          }
          setText('');
          clearStaged();
          await refresh();
          setTab(status === 'inbox' ? 'inbox' : 'active');
          if (failed) flash('已建事项，但有 ' + failed + ' 个文件没上传成功（可在抽屉里重试）');
          else flash(status === 'inbox' ? '已收进想法' : '已建待办');
        } catch (e) {
          setError(readError(e));
        } finally {
          setSaving(false);
        }
      }, [text, staged, clearStaged, refresh, flash]);

      /* -------- updates -------- */

      const updateItem = useCallback(async (item, patch, successText) => {
        setBusy('item');
        setError('');
        try {
          await apiCall('/item-update', { id: item.id, ...patch });
          await refresh();
          if (successText) flash(successText);
        } catch (e) {
          setError(readError(e));
        } finally {
          setBusy('');
        }
      }, [refresh, flash]);

      /* -------- 卡片上直接完成任务（方案 A：盖章 → 收拢 → 补位） -------- */

      const [movingIds, setCompletingIds] = useState([]);
      const movingRef = useRef(new Set());
      const closingRef = useRef(new Set());
      const completeTimers = useRef(new Map());
      const flipRef = useRef(null);
      const gridRef = useRef(null);
      const rootRef = useRef(null);
      const burstRef = useRef({ at: 0, n: 0 });

      const markMoving = useCallback((id, on) => {
        if (on) movingRef.current.add(id);
        else movingRef.current.delete(id);
        setCompletingIds(Array.from(movingRef.current));
      }, []);

      /** 记下当前卡片网格的位置，改完数据后用来做 FLIP 补位。 */
      const captureCardRects = useCallback(() => {
        const map = new Map();
        const root = gridRef.current;
        if (!root) return map;
        root.querySelectorAll('[data-card-id]').forEach((el) => {
          map.set(el.getAttribute('data-card-id'), el.getBoundingClientRect());
        });
        return map;
      }, []);

      // 面板被关掉时不丢单：还没演完的完成动作直接补落到后端
      useEffect(() => () => {
        completeTimers.current.forEach((entry) => {
          window.clearTimeout(entry.timer);
          try { entry.close(); } catch { /* 面板已卸，忽略 */ }
        });
        completeTimers.current.clear();
      }, []);

      /** 撒一把纸屑（方案 B 的那一幕）：从卡片右上角抛出来，带重力散落，700ms 内自毁。 */
      const confetti = useCallback((wrapEl, strength) => {
        const root = rootRef.current;
        if (!root || typeof root.appendChild !== 'function') return;
        const n = strength >= 2 ? 4 : strength === 1 ? 9 : 14;
        const rect = wrapEl.getBoundingClientRect();
        const rootRect = root.getBoundingClientRect();
        // 换算成相对面板根节点的坐标（根节点是 position:relative 的滚动容器）
        const originX = rect.right - rootRect.left - 26;
        const originY = rect.top - rootRect.top + 22;
        const palette = [
          'var(--ibx-archived)', 'var(--ibx-accent,#2563a8)', 'var(--ibx-inbox)',
          'var(--ibx-p-medium,#a06a1f)', 'var(--ibx-archived)',
        ];
        for (let i = 0; i < n; i++) {
          const dot = document.createElement('i');
          dot.className = 'dshibx-confetti';
          const size = 3 + Math.random() * 3;
          dot.style.width = size.toFixed(1) + 'px';
          dot.style.height = (size * (0.6 + Math.random() * 0.9)).toFixed(1) + 'px';
          dot.style.left = originX.toFixed(1) + 'px';
          dot.style.top = originY.toFixed(1) + 'px';
          dot.style.background = palette[i % palette.length];
          root.appendChild(dot);
          const angle = (-Math.PI / 2) + (Math.random() - 0.5) * 2.1;   // 主要往上抛
          const speed = 40 + Math.random() * 70;
          const dx = Math.cos(angle) * speed;
          const dy = Math.sin(angle) * speed;
          const spin = Math.round(Math.random() * 540 - 270);
          if (typeof dot.animate !== 'function') { dot.remove(); continue; }
          dot.animate([
            { transform: 'translate(-50%,-50%) rotate(0deg) scale(1)', opacity: 1 },
            { transform: 'translate(calc(-50% + ' + (dx * 0.55).toFixed(1) + 'px), calc(-50% + '
                + (dy * 0.55).toFixed(1) + 'px)) rotate(' + Math.round(spin / 2) + 'deg) scale(1)', opacity: 1, offset: 0.45 },
            { transform: 'translate(calc(-50% + ' + dx.toFixed(1) + 'px), calc(-50% + '
                + (dy + 46).toFixed(1) + 'px)) rotate(' + spin + 'deg) scale(.7)', opacity: 0 },
          ], { duration: 560 + Math.random() * 180, easing: 'cubic-bezier(.2,.7,.3,1)' })
            .onfinish = () => dot.remove();
        }
      }, []);

      /**
       * 双击改状态：mode = 'archive'（→ 已归档）| 'restore'（→ 进行中）。
       * 先演 340ms 盖章（归档还撒花），再落库；后端失败就把卡片放回来。
       */
      const moveItem = useCallback((item, mode) => {
        if (closingRef.current.has(item.id)) return;
        closingRef.current.add(item.id);
        // 单击阈值只有 150ms，第一下可能已经把抽屉打开了；这次双击的意图是改状态，把抽屉收掉
        // （有没保存的输入时不动它，免得弹出确认框打断双击）
        if (selectedId === item.id && !dirtyRef.current) closeDrawer();
        const restore = mode === 'restore';
        const nextStatus = restore ? 'active' : 'archived';
        const close = async () => {
          flipRef.current = captureCardRects();
          try {
            await apiCall('/item-update', { id: item.id, status: nextStatus });
            await refresh();
            flash((restore ? '已退回「进行中」：' : '已完成，已归档：') + String(item.title || '').slice(0, 16));
          } catch (e) {
            flipRef.current = null;
            setError(readError(e));
          } finally {
            closingRef.current.delete(item.id);
            markMoving(item.id, false);
          }
        };
        if (prefersReducedMotion()) { close(); return; }
        if (!restore) {
          // 连击衰减：3 秒内第 2 次起纸屑减半，第 4 次起只落章不撒花（每次都是爽点，但不能每次都炸）
          const now = Date.now();
          if (now - burstRef.current.at > 3000) burstRef.current.n = 0;
          burstRef.current.at = now;
          burstRef.current.n += 1;
          const wrapEl = gridRef.current
            ? Array.prototype.find.call(
                gridRef.current.querySelectorAll('[data-card-id]'),
                (el) => el.getAttribute('data-card-id') === item.id,
              )
            : null;
          if (wrapEl) confetti(wrapEl, burstRef.current.n >= 4 ? 2 : burstRef.current.n >= 2 ? 1 : 0);
        }
        markMoving(item.id, true);
        const timer = window.setTimeout(() => {
          completeTimers.current.delete(item.id);
          close();
        }, 340);
        completeTimers.current.set(item.id, { timer, close });
      }, [refresh, flash, captureCardRects, markMoving, confetti, selectedId, closeDrawer]);

      // 数据落定后，让被影响的卡片从旧位置滑到新位置（而不是瞬移）
      useLayoutEffect(() => {
        const before = flipRef.current;
        if (!before) return;
        flipRef.current = null;
        const root = gridRef.current;
        if (!root || prefersReducedMotion()) return;
        root.querySelectorAll('[data-card-id]').forEach((el) => {
          const from = before.get(el.getAttribute('data-card-id'));
          if (!from || typeof el.animate !== 'function') return;
          const now = el.getBoundingClientRect();
          const dx = from.left - now.left;
          const dy = from.top - now.top;
          if (!dx && !dy) return;
          el.animate(
            [{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }],
            { duration: 220, easing: 'cubic-bezier(.2,.8,.25,1)' },
          );
        });
      }, [items]);

      const addTimeline = useCallback(async (item, value, extra) => {
        setBusy('timeline');
        setError('');
        try {
          const res = await apiCall('/timeline', { id: item.id, text: value, ...(extra || {}) });
          await refresh();
          const promoted = res.item && item.status === 'inbox' && res.item.status === 'active';
          flash(promoted ? '已记录进展，并从「想法」升级为「进行中」' : '已记录');
        } catch (e) {
          setError(readError(e));
        } finally {
          setBusy('');
        }
      }, [refresh, flash]);

      const referenceFile = useCallback(async (item, path) => {
        if (!path.trim()) return;
        setBusy('ref');
        setError('');
        try {
          await apiCall('/reference', { itemId: item.id, path });
          await refresh();
          flash('已引用本地文件');
        } catch (e) {
          setError(readError(e));
        } finally {
          setBusy('');
        }
      }, [refresh, flash]);

      const vision = useCallback(async (item, att) => {
        setVisionBusy(att.id);
        setError('');
        try {
          const data = await apiCall('/vision', { itemId: item.id, attachmentId: att.id });
          flash('识图完成，结果已放进进展输入框');
          return data.text || '';
        } catch (e) {
          setError(readError(e));
          return '';
        } finally {
          setVisionBusy('');
        }
      }, [flash]);

      const reveal = useCallback(async (item, att) => {
        try { await apiCall('/reveal', att ? { itemId: item.id, attachmentId: att.id } : { itemId: item.id }); }
        catch (e) { setError(readError(e)); }
      }, []);

      const openFile = useCallback(async (item, att) => {
        setError('');
        try { await apiCall('/open-file', { itemId: item.id, attachmentId: att.id }); }
        catch (e) { setError(readError(e)); }
      }, []);

      const deleteAttachment = useCallback(async (item, att) => {
        const tip = att.kind === 'ref'
          ? '只删掉这条引用，不会动你原来的文件。'
          : '会从事项文件夹 files\\' + (item.dir || '') + ' 里删掉这个副本。';
        if (!window.confirm('删除文件「' + att.name + '」？\n\n' + tip)) return;
        setBusy('att');
        setError('');
        try {
          await apiCall('/attachment-delete', { itemId: item.id, attachmentId: att.id });
          await refresh();
          flash('已删除文件');
        } catch (e) {
          setError(readError(e));
        } finally {
          setBusy('');
        }
      }, [refresh, flash]);

      const deleteEntry = useCallback(async (item, entry) => {
        setBusy('entry');
        setError('');
        try {
          await apiCall('/timeline-delete', { id: item.id, entryId: entry.id });
          await refresh();
          flash('已删除这条记录');
        } catch (e) {
          setError(readError(e));
        } finally {
          setBusy('');
        }
      }, [refresh, flash]);

      const openFolder = useCallback(async (item) => {
        try { await apiCall('/reveal', { itemId: item.id }); } catch (e) { setError(readError(e)); }
      }, []);

      const deleteItem = useCallback(async (item) => {
        if (!window.confirm('删除「' + (item.title || '').slice(0, 24) + '」？\n\n事项会从界面删除；它的文件夹会移到 files\\.trash\\ 里（可手动找回），不会直接清空。')) return;
        setBusy('item');
        try {
          await apiCall('/item-delete', { id: item.id });
          dirtyRef.current = false;
          closeDrawer();
          await refresh();
          flash('已删除（文件夹在 files\\.trash）');
        } catch (e) {
          setError(readError(e));
        } finally {
          setBusy('');
        }
      }, [refresh, flash, closeDrawer]);

      /* -------- drag & drop -------- */

      const onPageDrop = useCallback((e) => {
        e.preventDefault();
        dragDepth.current = 0;
        setOver(false);
        const files = Array.from(e.dataTransfer?.files || []);
        if (files.length) stageFiles(files);
      }, [stageFiles]);

      const onPaste = useCallback((e) => {
        const files = [];
        for (const entry of Array.from(e.clipboardData?.items || [])) {
          if (entry.kind !== 'file') continue;
          const file = entry.getAsFile();
          if (file) files.push(file);
        }
        if (files.length) { e.preventDefault(); stageFiles(files); }
      }, [stageFiles]);

      if (!apiBase()) {
        return h('div', { className: 'dshibx-root', 'data-theme': theme }, h('style', null, CSS),
          h('div', { className: 'dshibx-inner' },
            h('div', { className: 'dshibx-body' },
              h(ErrorBox, { error: '收集箱接口还没注入（__DSH_TODO_INBOX__ 不存在）。插件安装后请刷新页面（Ctrl+R）一次；仍不行看 DSH 日志里 [dsh-todo-inbox] 的报错。' }),
              h('div', { className: 'dshibx-hint', style: { marginTop: 10 } }, '数据目录：D:\\DSH\\inbox'),
            )));
      }

      const shownError = error;
      const drawerItem = selected;

      return h('div', {
        className: 'dshibx-root',
        'data-theme': theme,
        ref: rootRef,
        onDragEnter: (e) => {
          dragDepth.current += 1;
          if (Array.from(e.dataTransfer?.types || []).includes('Files')) { e.preventDefault(); setOver(true); }
        },
        onDragOver: (e) => { if (Array.from(e.dataTransfer?.types || []).includes('Files')) { e.preventDefault(); setOver(true); } },
        onDragLeave: () => {
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setOver(false);
        },
        onDrop: onPageDrop,
      },
        h('style', null, CSS),
        over ? h('div', { className: 'dshibx-dropring' }, h('span', null, '松开 → 暂存到输入框，再保存到事项')) : null,
        h('div', { className: 'dshibx-top' },
          h('div', { className: 'dshibx-inner' },
            h('div', { className: 'dshibx-toprow' },
              h('div', { className: 'dshibx-brand' },
                h('span', { className: 'dshibx-brand-icon' }, h(Icon, { name: 'inbox', size: 17 })),
                h('div', { className: 'dshibx-title' }, PAGE_TITLE),
                h('span', { className: 'dshibx-total' }, String(items.length) + ' 条'),
              ),
              h(TabBar, { tab, counts, onTab: setTab }),
              projectOptions.length
                ? h('select', {
                    className: 'dshibx-select', value: projectFilter, 'aria-label': '按项目筛选',
                    onChange: (e) => setProjectFilter(e.target.value),
                  },
                    h('option', { value: '' }, '全部项目'),
                    projectOptions.map((name) => h('option', { key: name, value: name },
                      name + '（' + (projectCounts.get(name) || 0) + '）')),
                  )
                : null,
              h('span', { className: 'dshibx-spacer' }),
              h('div', { className: 'dshibx-head-r' },
                h('label', { className: 'dshibx-search' },
                  h(Icon, { name: 'search', size: 14 }),
                  h('input', {
                    placeholder: '搜索标题、进展、文件',
                    value: query,
                    'aria-label': '搜索事项',
                    onChange: (e) => setQuery(e.target.value),
                  }),
                ),
                h('button', {
                  className: 'dshibx-iconbtn', title: '项目：维护与图标', 'aria-label': '项目',
                  onClick: () => setProjectModal(true),
                }, h(Icon, { name: 'folder', size: 16 })),
                h('button', {
                  className: 'dshibx-iconbtn', title: '刷新', 'aria-label': '刷新', disabled: loading,
                  onClick: async () => {
                    setLoading(true); setError('');
                    try { await refresh(); } catch (e) { setError(readError(e)); } finally { setLoading(false); }
                  },
                }, h(Icon, { name: 'refresh', size: 16 })),
                h('div', { className: 'dshibx-themewrap' },
                  h('button', {
                    className: 'dshibx-iconbtn' + (themeMenu ? ' on' : ''),
                    title: '外观', 'aria-label': '外观',
                    'aria-expanded': themeMenu ? 'true' : 'false',
                    onClick: () => setThemeMenu((v) => !v),
                  }, h(Icon, { name: 'palette', size: 16 })),
                  themeMenu
                    ? h(ThemeMenu, { theme, onPick: (key) => { changeTheme(key); setThemeMenu(false); } })
                    : null,
                ),
              ),
            ),
          ),
        ),
        h('div', { className: 'dshibx-scroll' },
          h('div', { className: 'dshibx-inner dshibx-body' },
            needsRestart
              ? h('div', { className: 'dshibx-err', role: 'alert', style: { marginBottom: 12 } },
                  h('span', null,
                    '后端还是旧版（Host 代码不会热更新）。请完全退出 DSH 再启动（关掉整个窗口/托盘图标），' +
                    '重启后按 Ctrl+R 刷新页面，再试一次。数据不会丢：旧版只是拒绝新请求。'))
              : null,
            h(ErrorBox, { error: shownError, onDismiss: () => setError('') }),
            h('div', { className: 'dshibx-capture' },
              h('div', { className: 'dshibx-capture-row' },
                h('span', { className: 'dshibx-capture-plus' }, h(Icon, { name: 'plus', size: 15 })),
                h('textarea', {
                  placeholder: '记一句想法或待办；Ctrl+V 粘贴截图，拖文件到页面也行。',
                  value: text,
                  onChange: (e) => setText(e.target.value),
                  onPaste,
                  onKeyDown: (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); create('active'); } },
                }),
              ),
              staged.length
                ? h('div', { className: 'dshibx-staged' },
                    staged.map((entry) =>
                      h('div', { className: 'dshibx-staged-item', key: entry.key },
                        entry.isImage ? h('img', { src: entry.previewUrl, alt: entry.name }) : h(Icon, { name: 'file', size: 16 }),
                        h('span', { className: 'dshibx-staged-name', title: entry.name }, entry.name),
                        h('span', { className: 'dshibx-hint' }, fmtSize(entry.size)),
                        h('button', { className: 'dshibx-btn sm quiet', 'aria-label': '移除', onClick: () => setStaged((prev) => prev.filter((p) => p.key !== entry.key)) }, h(Icon, { name: 'close', size: 12 })),
                      )))
                : null,
              h('div', { className: 'dshibx-tools' },
                h('button', { className: 'dshibx-btn', disabled: saving, onClick: () => create('inbox') }, h(Icon, { name: 'inbox', size: 14 }), '存为想法'),
                h('button', { className: 'dshibx-btn primary', disabled: saving, onClick: () => create('active') }, h(Icon, { name: 'check', size: 14 }), saving ? '保存中…' : '建待办'),
                h('button', { className: 'dshibx-btn quiet', onClick: () => fileRef.current?.click() }, h(Icon, { name: 'upload', size: 14 }), '选文件'),
                h('input', {
                  ref: fileRef, type: 'file', multiple: true, style: { display: 'none' },
                  onChange: (e) => { stageFiles(e.target.files); e.target.value = ''; },
                }),
                h('span', { className: 'dshibx-spacer' }),
                h('span', { className: 'dshibx-hint' }, h('span', { className: 'dshibx-kbd' }, 'Ctrl'), ' + ', h('span', { className: 'dshibx-kbd' }, 'Enter'), ' 建待办'),
              ),
            ),
            h('div', { className: 'dshibx-grid', key: tab, ref: gridRef },
              filtered.map((item, index) =>
                h(TodoCard, {
                  key: item.id,
                  item,
                  index,
                  icons: projectIcons,
                  onOpen: openItem,
                  onDropFiles: uploadFiles,
                  onMove: moveItem,
                  moving: movingIds.indexOf(item.id) >= 0,
                })),
            ),
            !loading && !shownError && filtered.length === 0
              ? h('div', { className: 'dshibx-empty' },
                  h('strong', null, '这里还没有' + (STATUS_TEXT[tab] || '') + '事项'),
                  query || projectFilter ? '试试清空搜索或项目筛选' : '在上面写一句，或把文件拖进来')
              : null,
            !loading && filtered.length > 0
              ? h('div', { className: 'dshibx-hint', style: { marginTop: 12 } },
                  '当前筛选 ' + filtered.length + ' 条 · 共 ' + items.length + ' 条'
                  + (tab === 'active' || tab === 'inbox' ? ' · 双击卡片 = 完成（移到「已归档」）' : ''))
              : null,
          ),
        ),
        drawerItem
          ? h('div', { className: 'dshibx-overlay' + (drawerOn ? ' on' : ''), onClick: closeDrawer },
              h('div', { onClick: (e) => e.stopPropagation() },
                h(Drawer, {
                  item: drawerItem,
                  projects,
                  busy: busy === 'item' || busy === 'timeline' || busy === 'upload' || busy === 'ref' || busy === 'ocr' || busy === 'att' || busy === 'entry',
                  visionBusy,
                  error: shownError,
                  dirtyRef,
                  visible: drawerOn,
                  onClose: closeDrawer,
                  onUpdate: updateItem,
                  onStatus: (item, status) => updateItem(item, { status }, '已改为「' + STATUS_TEXT[status] + '」'),
                  onTimeline: addTimeline,
                  onUpload: uploadFiles,
                  onReference: referenceFile,
                  onVision: vision,
                  onReveal: reveal,
                  onOpenFile: openFile,
                  onDelete: deleteItem,
                  onOpenFolder: openFolder,
                  onDeleteAttachment: deleteAttachment,
                  onDeleteEntry: deleteEntry,
                })))
          : null,
        toast ? h('div', { className: 'dshibx-toast', role: 'status' }, toast) : null,
        projectModal
          ? h(ProjectManager, {
              projects: projectOptions,
              counts: projectCounts,
              busy: projectBusy,
              onAdd: addProject,
              onRename: renameProject,
              onDelete: deleteProject,
              onMove: moveProject,
              icons: projectIcons,
              onIcon: setProjectIcon,
              onPrune: pruneDirs,
              onClose: () => setProjectModal(false),
            })
          : null,
      );
    }

    /* ----------------------------------------------------------- sidebar icon */

    function InboxIcon({ size }) {
      const [dragging, setDragging] = useState(false);
      const ref = useRef(null);

      useEffect(() => {
        const node = ref.current;
        if (!node) return undefined;
        // 侧栏行可能是 button，也可能只是带 panelRow/panelEntry 类的容器：尽量挂到整行
        const row = node.closest('button') || node.closest('[class*="panelRow"]') || node.closest('[class*="panelEntry"]') || node.parentElement || node;
        const prevent = (e) => {
          e.preventDefault();
          e.stopPropagation();
          try { e.dataTransfer.dropEffect = 'copy'; } catch { /* ignore */ }
        };
        const enter = (e) => {
          if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
          prevent(e);
          setDragging(true);
        };
        const leave = () => setDragging(false);
        const drop = (e) => {
          const files = Array.from(e.dataTransfer?.files || []);
          if (!files.length) return;
          prevent(e);
          setDragging(false);
          try { globalThis.__DSH_INBOX_CTX__?.selectPanel?.(PANEL_ID); } catch { /* ignore */ }
          const pending = globalThis.__DSH_INBOX_WAIT__ || (globalThis.__DSH_INBOX_WAIT__ = []);
          pending.push(...files);
          try { window.dispatchEvent(new CustomEvent('dsh-todo-inbox:files')); } catch { /* ignore */ }
        };
        row.addEventListener('dragenter', enter);
        row.addEventListener('dragover', prevent);
        row.addEventListener('dragleave', leave);
        row.addEventListener('drop', drop);
        return () => {
          row.removeEventListener('dragenter', enter);
          row.removeEventListener('dragover', prevent);
          row.removeEventListener('dragleave', leave);
          row.removeEventListener('drop', drop);
        };
      }, []);

      return h('span', { ref, style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center' } },
        h('svg', {
          width: size || 16, height: size || 16, viewBox: '0 0 24 24', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
          style: { color: dragging ? 'var(--dsw-alias-brand-primary,#247bbf)' : 'currentColor' },
        },
          h('path', { d: 'M4 8.5 12 4l8 4.5v9L12 22l-8-4.5z' }),
          h('path', { d: 'M4 8.5 12 13l8-4.5M12 13v9' }),
          dragging ? h('circle', { cx: 19, cy: 5, r: 3.2, fill: '#1a9365', stroke: 'none' }) : null,
        ),
      );
    }

    /* --------------------------------------------------------------- plugin */

    /** 渲染兜底：面板自身异常时显示原因，而不是整块空白。 */
    function InboxPanel() {
      try {
        return InboxPage();
      } catch (error) {
        const msg = String((error && error.message) || error || '未知错误');
        try { console.error('[dsh-todo-inbox] render error', error); } catch { /* ignore */ }
        return h('div', { className: 'dshibx-boundary' },
          h('div', { className: 'dshibx-boundary-title' }, '收集箱渲染出错'),
          h('pre', { className: 'dshibx-boundary-msg' }, msg),
          h('div', { className: 'dshibx-tools' },
            h('button', { className: 'dshibx-btn quiet', onClick: () => { try { location.reload(); } catch { /* ignore */ } } }, '刷新页面'),
          ),
        );
      }
    }

    return {
      inject: ['slots', 'layout'],
      apply(ctx) {
        ctx.effect(() => {
          const offs = [];
          offs.push(ctx.slots.inject('sidebar.panellist', () =>
            ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 25, label: () => PAGE_TITLE }, InboxIcon)));
          offs.push(ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, InboxPanel)));
          return () => { for (const off of offs.reverse()) { try { off?.(); } catch { /* ignore */ } } };
        }, 'dsh-todo-inbox: panel and entry');

        ctx.effect(() => {
          globalThis.__DSH_INBOX_CTX__ = { selectPanel: (id) => ctx.layout.selectPanel(id) };
          return () => { try { delete globalThis.__DSH_INBOX_CTX__; } catch { /* ignore */ } };
        }, 'dsh-todo-inbox: panel opener');

        ctx.effect(() => {
          if (typeof ctx.inject !== 'function') return undefined;
          return ctx.inject(['commandUi'], (scope) => {
            const commandUi = scope.commandUi || (scope.get ? scope.get('commandUi') : null);
            if (!commandUi || typeof commandUi.register !== 'function') return undefined;
            return commandUi.register({
              name: 'inbox',
              label: () => '收集箱',
              description: () => '打开收集箱面板（待办 / 想法 / 文件）',
              available: () => true,
              ui: { kind: 'action', run: () => ctx.layout.selectPanel(PANEL_ID) },
            });
          });
        }, 'dsh-todo-inbox: /inbox command');
      },
    };
  },
});




































