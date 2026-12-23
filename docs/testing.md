# Testing

## Commands

```bash
npm run format:check
npm run typecheck
npm run lint
npm run test
npm run test:coverage
npm run test:e2e
npm run mock:openai     # http://127.0.0.1:11435/v1
npm run build
npm run scan:forbidden
npm run check           # format, typecheck, lint, coverage, build, and scan (no e2e)
```

`npm run check` runs `test:coverage`, which enforces the thresholds in `vitest.config.ts`
(statements 77, branches 66, functions 74, lines 80). `npm run test` skips coverage for a faster
local loop.

## Unit tests (Vitest)

Vitest uses two projects. Pure unit tests run in Node; DOM-dependent unit tests opt in with a
`// @vitest-environment jsdom` header, and `tests/unit/conversations.test.ts` runs in the jsdom
project because the ChatGPT client touches `window.setTimeout`. Component tests always run in
jsdom with `tests/setup.ts`.

Pure logic coverage includes:

- folder tree: cycle validation, ordering, rebalance, recursive delete, unfiled behavior
- time bucket boundaries in local timezone
- message reference fallback and jump keys
- minimap outline extraction and filters
- tool-step grouping and labels
- prompt variable parsing and replacement, built-in prompt packs
- optimizer output parsing, no-op detection, code-fence stripping, clipping
- side chat context budgeting
- follow-up JSON parsing and heuristics
- SSE parser: CRLF, multiple `data:`, `[DONE]`, content arrays, usage, malformed frames, abort
- provider URL normalization and error mapping
- export builders (Markdown, HTML, PDF print document, bulk printable HTML) and ZIP filenames
- bulk queue runner: progress, stop, 429 pause, resume, retry
- database merge, backup restore, schema validation, migrations, corrupt-payload salvage
- import parsing: wrapper marker, raw database documents, rejected arbitrary JSON
- host permission reconciliation and handoff storage
- palette ranking and conversation-list merging
- inline timestamp formatting, bookmark badges, note highlights, idempotent decoration, stale cleanup
- forbidden-string scanner

## Component tests

Testing Library + jsdom + MSW for menus, settings persistence, dialog focus, provider form masking,
bookmark/note editors, toast undo, prompt palette, Session board, conversation section bulk and
export actions, import preview, host permissions, and empty/loading/error states.

## End-to-end tests (Playwright)

Build a test extension with `E2E=1 npm run build`; localhost mock hosts are added to the content
script matches and localhost is allowed for the mock AI provider. The suite is split into feature
specs under `tests/e2e` with shared fixtures in `tests/e2e/fixtures.ts`.

Fixtures:

- `tests/fixtures/chatgpt/page.html` — mock ChatGPT UI with old and new selectors
- `scripts/mock-chatgpt-server.mjs` — mock `/backend-api/*`
- `scripts/mock-openai-server.mjs` — SSE provider with `mock-ok`, `mock-optimizer`,
  `mock-followups`, `mock-401`, `mock-429`, `mock-slow`, `mock-abort`

Scenarios: sidebar CRUD and drag-drop, search across chats outside the loaded page, quick switch
commands and navigation, inline timestamps and their toggle, selection actions, feature-gated rail
tabs and export, bookmarks/notes/highlights, minimap, bulk 429 pause/stop/retry, prompt palette,
exports, backup and reset, settings persistence, onboarding, BYOK configuration and streaming,
network allowlist, and secret non-exposure.

## Mock provider

```bash
npm run mock:openai
```

Configure in Anexo options:

- Base URL: `http://127.0.0.1:11435/v1`
- API key: `test-key`
- Model: `mock-ok` (or `mock-optimizer`, `mock-followups`)

## Manual QA

Fresh Chrome profile; load `.output/chrome-mv3` unpacked. Check:

- signed-out and signed-in ChatGPT; new chat, existing chat, SPA navigation
- light/dark/system; 80/100/125% zoom; 1280/1440/1920 widths
- long conversation with code, headings, images, math, links, streaming, regeneration
- every surface and setting; data export/import/reset
- exports in an editor/browser/print dialog
- AI: valid/invalid key, wrong base URL, denied permission, 401, 429, timeout, abort
- keyboard-only traversal, focus return, Escape, reduced motion
- multi-tab storage sync, corrupt storage recovery, disable/re-enable cleanup
- network audit: only ChatGPT and the configured provider; no key in DOM, storage, or console
