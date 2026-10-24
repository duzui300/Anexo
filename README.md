# Anexo

A local-first, open-source companion for ChatGPT: folders, bookmarks, notes, a minimap, exports,
and optional BYOK AI. No account, no subscription, no usage limits, no telemetry.

> Anexo is an independent project. It is not affiliated with OpenAI or any other provider.

## Status

**0.2.0 ships the organizer core and the BYOK AI milestone.**

Working now:

- The extension loads unpacked, injects the sidebar, right rail and overlay, persists settings
  through a background single-writer database, and ships the Control Center, popup, welcome flow and
  options page.
- The sidebar organizer supports nested folders and colors, rename/delete/subfolders, Unfiled and
  All chats views, local search, star filters, time buckets, infinite scroll, row actions, and a
  collapsible layout.
- BYOK AI runs entirely through the background worker: the prompt optimizer, Side Chat, and
  follow-up suggestions work with any OpenAI-compatible endpoint, including reasoning-effort and
  thinking-budget controls. API keys stay in extension-only storage.

Still placeholders (wired into settings and the right rail, but returning empty states): bookmarks,
notes/highlights, the minimap, the prompt library and `//` palette, exports (Markdown/HTML/PDF/ZIP),
and bulk multi-select actions. See [docs/parity.md](docs/parity.md) for the roadmap.

## Features

- **Sidebar organizer** — nested folders, colors, stars, time buckets, local search, row actions,
  and a collapsible layout. Drag-and-drop and multi-select are next.
- **BYOK AI** — prompt optimizer, Side Chat grounded in the current conversation, and follow-up
  suggestions (AI or local heuristic). The API key never reaches the ChatGPT page.
- **AI controls** — OpenAI-compatible base URL/model presets, utility model, reasoning effort
  (`none`/`low`/`medium`/`high`/`max`), thinking budget, temperature, output limit, streaming, and
  connection testing.
- **Planned** — bookmarks, notes with highlights, minimap, prompt library, exports, and bulk
  actions are scaffolded but not implemented yet.

## Privacy

Everything Anexo stores lives in `chrome.storage.local` on your device. Anexo has no server and
sends no analytics. Requests to ChatGPT use your existing ChatGPT session. AI requests go directly
from the extension background to the provider you configure. See [PRIVACY.md](PRIVACY.md).

## Install (development)

```bash
npm install
npm run icons        # regenerate PNG icons from public/logo.svg
npm run dev          # WXT dev mode
```

Then open `chrome://extensions`, enable Developer mode, and load the unpacked build from
`.output/chrome-mv3-dev` (or run `npm run build` and load `.output/chrome-mv3`).

## Development

```bash
npm run typecheck
npm run lint
npm run test
npm run test:e2e
npm run check        # typecheck + lint + unit tests + build + forbidden-string scan
npm run mock:openai  # local OpenAI-compatible mock on :11435
```

Architecture and design notes live in [`docs/`](docs/). The test build (`E2E=1 npm run build`)
pre-grants the local mock provider origin so Playwright can skip Chrome's native optional-permission
prompt; production builds request that host permission on demand from the options page.

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
