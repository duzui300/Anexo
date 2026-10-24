# Anexo

A local-first, open-source companion for ChatGPT: folders, bookmarks, notes, a minimap, exports,
and optional BYOK AI. No account, no subscription, no usage limits, no telemetry.

> Anexo is an independent project. It is not affiliated with OpenAI or any other provider.

## Status

**0.3.1 fixes ChatGPT history sync and ships the organizer, export, prompt library, and BYOK AI
features.**

Working now:

- The interface uses a warm natural-organic paper theme in light and dark, with serif headings,
  sage interaction states, organic shapes, and a local paper texture.
- The extension loads unpacked, injects the sidebar, right rail and overlay, persists settings
  through a background single-writer database, and ships the Control Center, popup, welcome flow and
  options page.
- The sidebar organizer supports nested folders and colors, rename/delete/subfolders, drag-to-nest
  and sibling reordering, Unfiled and All chats views, local search, star filters, time buckets,
  infinite scroll, row actions, a collapsible layout, bulk selection, and Markdown/HTML/ZIP export.
- The native sidebar scrolls when the Anexo panel and ChatGPT's own rows exceed the viewport.
- History and Side Chat use the ChatGPT backend with the session bearer token. The token is kept in
  content-script memory only; it is never written to storage or exposed to the page.
- The right rail provides a working minimap, bookmarks, notes, Side Chat, and AI follow-ups.
- The prompt library stores local prompts, supports the `//` palette and
  `Ctrl/Cmd+Shift+P`, JSON import/export, and click-to-insert.
- BYOK AI runs entirely through the background worker: the prompt optimizer, Side Chat, and
  follow-up suggestions work with any OpenAI-compatible endpoint, including reasoning-effort and
  thinking-budget controls. API keys stay in extension-only storage.

Still missing: PDF export, inline message decorations (timestamps/bookmark buttons on each turn),
CSS-highlight note anchoring, and native ChatGPT tool grouping. See [docs/parity.md](docs/parity.md).

## Features

- **Sidebar organizer** — nested folders, colors, stars, time buckets, local search, row actions,
  drag-to-nest and reorder, bulk actions, and a collapsible layout.
- **Right rail** — minimap with search and jump-to-message, bookmarks, notes with anchors, Side Chat
  grounded in the current conversation, and follow-up suggestions (AI or local heuristic).
- **Prompt library** — local prompts, `//` and keyboard palette, JSON import/export, and insert into
  the composer.
- **Exports** — Markdown and self-contained HTML for any conversation, plus a bulk ZIP with both
  formats for selected conversations.
- **ChatGPT history** — live list, search and actions using the user's own ChatGPT session, with the
  short-lived bearer token kept in memory.
- **BYOK AI** — OpenAI-compatible base URL/model presets, utility model, reasoning effort
  (`none`/`low`/`medium`/`high`/`max`), thinking budget, temperature, output limit, streaming, and
  connection testing. The API key never reaches the ChatGPT page.
- **Planned** — PDF export, inline message decorations, and CSS-highlight note anchoring.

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
