# dsh-todo-inbox · 收集箱

A local todo / idea inbox for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).
Everything stays on your machine: DSH's left sidebar grows a 「收集箱」 entry, and the panel keeps
tasks, ideas, attachments and screenshots in one place.

## What it does

- **Four status tabs** — 进行中 / 已归档 / 已关闭 / 想法, each with a live count; filter by project, full-text search.
- **Cards say four things** — project, due badge (overdue / today / dot scale), title, latest progress, creation date.
- **Double-click a card to change status** —
  active / idea → 已归档 (a green seal drops, confetti flies);
  archived / closed → 进行中 (a blue seal, no confetti).
  A single click still opens the drawer (it waits 200 ms for a second click).
- **Drawer** — edit title / project / due / priority / next step, progress timeline, attachments,
  local file references, and image recognition.
- **Five themes** — 默认 / 档案卡 / 深色仪表 / 浮起纸卡 / 框卡, chosen in the palette menu.
- **Files** — binary streaming upload (8 GB default cap), or reference a local path without copying it.
- **Image recognition** goes through the host's own model service: the panel asks DSH for the session's
  default model, sends the image through `ctx.llm`, and stores it with `ctx.attachments`.
  No API key is stored by the plugin and no endpoint is hardcoded.

## Install

```bash
dsh plugin add github:hansshi-hh/dsh-todo-inbox
```

Or, from a checkout:

```text
plugin_manager → install_bundle → file:<path to this directory> → restart DSH
```

## Data

| Path | What |
| --- | --- |
| `%DSH_HOME%/inbox/todos.json` | every task, status, timeline, attachment record |
| `%DSH_HOME%/inbox/files/<task>/` | files uploaded into that task |
| `%DSH_HOME%/inbox/config.json` | optional overrides (see below) |

- `DSH_INBOX_DIR` moves the whole data directory elsewhere.
- Uninstalling the plugin **does not** delete data.
- Legacy default location `D:\DSH\inbox` is still honored when it exists, so an older install keeps its data;
  new installs get `%DSH_HOME%/inbox`. Nothing is migrated automatically.

## Config (`config.json`, all optional)

```json
{
  "vision": { "provider": "", "model": "", "maxTokens": 2000, "prompt": "…" },
  "upload": { "maxBytes": 8589934592 }
}
```

`vision.provider` / `vision.model` empty means "follow the session's default model".
A model that does not accept images fails with a readable message instead of sending the image.

## Known limits

- The panel is a Host + Web-client bundle: editing `client.js` needs a page refresh, `lib/*.mjs` a DSH restart.
- Image recognition needs a model with image input; text-only routes are refused up front.
- Attachments are stored per machine; nothing syncs between machines.

## License

MIT — see [LICENSE](LICENSE).
