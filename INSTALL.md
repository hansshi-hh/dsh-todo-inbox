# 安装 / Install

## 一分钟装上

1. 解压或 `git clone` 到一个固定目录，例如 `D:\DSH\plugins\dsh-todo-inbox`（路径别带空格）。
2. 在 DSH 里让 agent 执行 `plugin_manager` → `action: install_bundle`，`target` 填
   `file:D:/DSH/plugins/dsh-todo-inbox`。
3. 重启 DSH（或刷新页面），左侧栏出现「收集箱」。

也可以走 CLI：

```bash
dsh plugin add github:hansshi-hh/dsh-todo-inbox
```

## 数据放在哪

| 位置 | 是什么 |
| --- | --- |
| `%DSH_HOME%\inbox\`（默认 `C:\Users\<你>\.dsh\inbox`） | `todos.json` + `files\<事项名>\` |
| 同目录 `config.json` | 可选：固定识图模型、上传上限、提示词 |

- 换位置：设环境变量 `DSH_INBOX_DIR`。
- 卸载插件**不会**删数据，要清空自己删目录。
- 旧版默认位置 `D:\DSH\inbox` 还在的话会继续沿用；新装则落在 `%DSH_HOME%\inbox`。两边都不做自动迁移。

## 双击的手感

- 进行中 / 想法：双击 → 绿章落下 + 撒花 → 进「已归档」；
- 已归档 / 已关闭：双击 → 蓝章 → 回「进行中」；
- 单击 = 打开抽屉（等 0.2 秒看有没有第二下）；
- 连击衰减：3 秒内第 2 次纸屑减半，第 4 次起只落章。

## 识图

走宿主自己的模型服务，插件里没有任何密钥：

1. 读当前会话的默认模型（`agentDefaultModel`）；
2. 确认它支持图片输入，不支持就直接告诉你换模型；
3. 图片交给宿主附件服务托管，再用 `ctx.llm` 请求一次。

想固定模型：`config.json` 里写 `{"vision": {"provider": "...", "model": "..."}}`。

## 已知限制

- 改 `client.js` 需要刷新页面；改 `lib/*.mjs` 需要重启 DSH。
- 附件只存在本机，不跨机器同步。
