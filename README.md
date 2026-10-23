# Anexo

A local-first, open-source companion for ChatGPT: folders, bookmarks, notes, a minimap, exports,
and optional BYOK AI. No account, no subscription, no usage limits, no telemetry.

> Anexo is an independent project. It is not affiliated with OpenAI or any other provider.

## Status

**Phase 0 is complete.** The extension loads unpacked, injects the sidebar, right rail and overlay,
persists settings through a background single-writer database, and ships a working Control Center,
popup, welcome flow and options page. The ChatGPT adapter (selectors, capability probes, navigation
lifecycle, backend client) is in place with a diagnostics check. See [docs/parity.md](docs/parity.md)
for the feature roadmap.

Phase 1 (next) implements the local product: folders, search, stars, bulk actions, timestamps,
bookmarks, notes, minimap, prompt library and exports.

## Features

- **Sidebar organizer** — nested folders, drag-and-drop, stars, time buckets, search, multi-select.
- **Bulk actions** — archive, delete, star, move to folder/project, and export.
- **Message tools** — timestamps, bookmarks, notes with highlights, and jump-to-message.
- **Minimap** — outline of the current conversation with search and keyboard navigation.
- **Prompt library** — local prompts, `//` palette, `{{variable}}` fill, packs import/export.
- **Exports** — Markdown, sanitized HTML, PDF, and bulk ZIP exports.
- **BYOK AI (Phase 2)** — prompt optimizer, side chat, and follow-ups using your own
  OpenAI-compatible endpoint. The API key never reaches the ChatGPT page.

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
adds localhost mock hosts to the content-script matches.

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
