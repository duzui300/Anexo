# Anexo

A local-first, open-source ChatGPT companion for Chrome and Chromium browsers. Organize
conversations into folders, keep bookmarks and notes, navigate long threads with a minimap, move
between chats with a full-screen Sessions board, export your work, and bring your own AI provider.
No Anexo account, subscription, or telemetry.

> Anexo is an independent project. It is not affiliated with OpenAI or any other provider.
>
> Looking for Gemini Web support? Check out [Anexo for Gemini](https://github.com/duzui300/Anexo-for-Gemini).

## Contents

- [Screenshots](#screenshots)
- [Features](#features)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Privacy and permissions](#privacy-and-permissions)
- [Install](#install)
- [Development](#development)
- [Documentation](#documentation)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [License](#license)

## Screenshots

### Conversation organizer

A leaf button sits below ChatGPT's Share control and opens the organizer as a floating drawer. The
drawer closes on an outside click or Escape, and ChatGPT's own sidebar stays untouched.

![Anexo conversation organizer in light mode](docs/images/organizer-light.png)

### Session board

The full-screen Sessions workspace opens from the organizer header or quick switch. A flat folder
rail shows full paths and chat counts, cards are grouped by Today, Yesterday, Previous 7 days, and
Previous 30 days, and every card carries a folder pill for a direct move. Filter by Starred,
Unfiled, Has notes, or Has bookmarks, search every chat, select cards for bulk actions, or open the
built-in **AI Organizer** drawer to let your BYOK model propose folder organization, title cleanups,
and ChatGPT updates for your approval.

![Anexo Sessions board with folder rail, time-grouped cards, and AI Organizer drawer](docs/images/session-board-light.png)

### Right rail

A floating tool tray keeps the minimap, bookmarks, notes, Side Chat, and follow-ups within reach. It
keeps its vertical dock when closed and expands into a horizontal tab bar when open.

![Anexo minimap in the floating right rail, dark mode](docs/images/right-rail-dark.png)

### Command Center

Workspace, conversation tools, appearance, privacy, AI provider, prompt library, data, shortcuts,
and adapter diagnostics live in one two-column ledger.

<table>
  <tr>
    <td width="50%"><img src="docs/images/command-center-light.png" alt="Anexo Command Center in light mode"></td>
    <td width="50%"><img src="docs/images/command-center-dark.png" alt="Anexo Command Center in dark mode"></td>
  </tr>
  <tr>
    <td align="center">Light</td>
    <td align="center">Dark</td>
  </tr>
</table>

### Popup

Quick access to the organizer, right rail, and timestamps, plus AI status and the Command Center.

<p align="center">
  <img src="docs/images/popup-light.png" width="340" alt="Anexo popup">
</p>

## Features

- **Conversation organizer** — nested folders with a twelve-color palette chosen at creation,
  drag-to-nest and sibling reordering, search across all ChatGPT conversations with a local
  fallback, star filters, time buckets, infinite scroll, bulk selection, and Markdown/HTML/PDF/ZIP
  export. Folder deletion reports how many subfolders it cascades to, and the row menu adds open in
  new tab, add note, and a conversation details dialog with link, timestamps, folder, project,
  status, and note/bookmark counts.
- **Session board & AI Organizer** — open a full-screen workspace for long histories from the
  organizer header or quick switch. Filter by flat folder full paths, starred chats, notes, or
  bookmarks; scan time-grouped cards with folder color pills, accents, and native ChatGPT project
  badges; file chats via drag or bulk selection; or open the collapsible **AI Organizer** drawer to
  have your BYOK model inspect ambiguous chats, create/move folders atomically (with 1-click undo),
  and propose live ChatGPT renames, stars, archives, or permanent deletes behind an explicit review
  card with inline action previews. Rails show the latest loaded totals while auto-pagination
  scrolls, and Ctrl/Cmd/Shift or middle-click on a card opens the chat in a new tab.
- **Bulk queue runner** — bulk star, unstar, archive, move, delete, ZIP export, and PDF export run
  through a queue with live progress, stop, automatic pause on HTTP 429, resume, and retry of
  failed items only. Stopping keeps already-fetched exports available, and the Session board ignores
  Escape and backdrop dismissal while a run is active or paused.
- **Quick switch** — `Ctrl/Cmd+Shift+K` opens a keyboard palette for chats, folders, prompts,
  and commands. It searches the full ChatGPT history, not only the rows already on screen.
- **Command Center** — workspace, conversation tools, appearance, privacy, AI provider, prompt
  library, data import/export/reset, keyboard shortcuts, and live ChatGPT adapter diagnostics in
  one place.
- **Real ChatGPT actions** — deleting a conversation in Anexo deletes it from ChatGPT, then clears
  its local folder assignment, bookmarks, and notes. A new chat started from a folder is filed there
  as soon as ChatGPT assigns the real conversation id.
- **Right rail** — minimap with search, tool-step grouping, active-turn auto-follow while scrolling,
  and jump-to-message, bookmarks, anchored notes that disambiguate repeated passages and flag
  orphaned anchors, Side Chat grounded in the current conversation, and follow-up suggestions
  (local heuristic or BYOK AI) with retry, settings recovery, and a missing-composer notice. Each
  tool hides when its setting is off.
- **Inline turn decorations** — a muted time label on every rendered turn with the full date in its
  tooltip, localized bookmark badges on bookmarked turns, and note anchors highlighted in place
  through the CSS Custom Highlight API. The timestamps setting in the popup and Command Center turns
  the labels off.
- **Selection actions** — selecting text in a reply offers Note, Save prompt, and Copy. Notes keep
  the selected passage as the anchor, track repeated occurrences by surrounding context, and flag
  anchors that can no longer be found; prompts open in the library with the passage prefilled.
- **Prompt library** — local prompts, a `//` composer trigger that also opens mid-draft, template
  variables (`{{name}}` or `{{name:default}}`) with a shared variable-fill form and multiline
  inputs across the library, Quick Switch, and `//` palette, built-in local prompt packs with
  two-step pack removal and edited prompt detachment, JSON import/export, and cursor-aware
  click-to-insert that preserves in-progress drafts. New prompts can be polished by the configured
  AI provider before saving, with a Stop button to cancel an in-flight optimization, and the
  composer's polish chip appears only while you are writing.
- **Exports** — Markdown, self-contained HTML, and print-ready PDF for any conversation (PDF opens
  in an isolated print frame through the browser print dialog, where you choose Save as PDF), plus
  a bulk ZIP with Markdown and HTML files, a combined `print-all.html`, and a bulk PDF that prints
  all selected conversations with a table of contents and page breaks. Exports share one sanitized
  Markdown renderer; print exports expand tool activity, paginate long blocks, and preserve
  read-only task-list checkboxes.
- **BYOK AI** — any OpenAI-compatible endpoint, with presets for OpenAI, Anthropic, OpenRouter,
  Groq, Ollama, and LM Studio. Reasoning effort, thinking budget, temperature, output limit,
  streaming, and connection testing are available. The API key stays in extension-only storage.
- **ChatGPT history** — uses your existing ChatGPT session. The short-lived bearer token is kept in
  content-script memory and never written to storage or exposed to the page.
- **Local-first data** — workspace data lives in `chrome.storage.local` on your device. Imports
  preview a merge-first plan before writing with inline commit errors that keep the preview open
  for retry, automatic backups are listed and restorable, and AI settings and API keys are excluded
  from exports and preserved across imports and restores. Anexo has no server, account system,
  analytics, or remote configuration.

Known gaps: no inbox, account, billing, or telemetry surfaces; PDF export goes through the browser
print dialog rather than generating a file directly. See [docs/parity.md](docs/parity.md).

## Keyboard shortcuts

| Action           | Shortcut                                         |
| ---------------- | ------------------------------------------------ |
| Quick switch     | `Ctrl/Cmd+Shift+K`                               |
| Command Center   | `Ctrl/Cmd+Shift+Comma`                           |
| Prompt optimizer | `Ctrl/Cmd+Shift+E` while writing in the composer |
| Prompt palette   | Type `//` in the composer                        |

On macOS, use `Command` in place of `Ctrl`.

## Privacy and permissions

Workspace data lives in `chrome.storage.local` on your device. AI provider keys live in
extension-origin IndexedDB, or in `chrome.storage.session` when you choose session-only storage.
Anexo has no server, analytics, or telemetry.

ChatGPT requests use your existing ChatGPT session. AI requests go directly from the extension
background to the provider you configure. Content scripts never see API keys. See
[PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md).

Anexo requests only the `storage` permission, host access to ChatGPT, and optional host access to
the AI provider you configure. It does not request `identity`, `cookies`, `tabs`, `webRequest`,
`notifications`, or `unlimitedStorage`. Optional host permissions that are no longer needed are
revoked, and the Options page lists the current host-permission state.

## Install

### From a release

1. Download the latest `anexo-<version>-chrome.zip` from
   [Releases](https://github.com/duzui300/Anexo/releases/latest).
2. Unzip it.
3. Open `chrome://extensions` (or `edge://extensions`), enable **Developer mode**, and choose
   **Load unpacked** for the unzipped folder.
4. Reload any open ChatGPT tabs. The content script injects on page load.

Updating an unpacked install means replacing the folder contents, then reloading the extension and
the ChatGPT tabs.

### From source

```bash
npm install
npm run dev
```

Open `chrome://extensions`, enable Developer mode, and load `.output/chrome-mv3-dev`.

For a production build, run `npm run build` and load `.output/chrome-mv3`. Run `npm run icons` only
after changing `public/logo.svg`.

### Build a release zip

```bash
npm run zip
```

The archive is written to `.output/anexo-<version>-chrome.zip`. Pushing a `v*` tag runs the release
workflow, which builds the zip, writes `SHA256SUMS.txt`, and attaches both to the GitHub release.

## Development

```bash
npm run typecheck
npm run lint
npm run test
npm run test:coverage # enforces the coverage thresholds
npm run check        # format:check + typecheck + lint + coverage + build + forbidden-string scan
npm run format:check
```

Run the browser suite against an E2E build. Playwright starts the mock ChatGPT and OpenAI servers
itself.

```bash
E2E=1 npm run build
npm run test:e2e
```

The E2E build pre-grants the local mock provider origin so Chrome's optional-permission dialog does
not block automation. Production builds request that host permission on demand from the options
page. Use `npm run mock:openai` only when you want a standalone mock provider on port 11435 for
manual testing.

Unit tests live in `tests/unit`; component tests in `tests/component`; the Playwright suite is
split into feature specs under `tests/e2e`. Vitest runs pure unit tests in Node and scopes jsdom to
DOM-dependent tests. See [docs/testing.md](docs/testing.md).

## Documentation

- [Architecture](docs/architecture.md) — the three injected surfaces, shadow DOM, stores, and data
  flow.
- [ChatGPT adapter](docs/chatgpt-adapter.md) — selectors, navigation, session handling, and backend
  endpoints.
- [Data model](docs/data-model.md) — schema, migrations, commands, and backups.
- [BYOK](docs/byok.md) — provider configuration, key storage, streaming, and permissions.
- [UI spec](docs/ui-spec.md) — design tokens, layout, and interaction rules.
- [Testing](docs/testing.md) — unit and end-to-end coverage.
- [Feature parity](docs/parity.md) — what ships and what is intentionally left out.

## Troubleshooting

- **The organizer or rail is missing.** Reload the ChatGPT tab after installing or updating. Check
  that the surface is enabled in the popup or Command Center.
- **AI requests fail.** Open Options, grant host access to the provider, and use Test connection.
  Local providers such as Ollama and LM Studio do not require an API key.
- **History or jumps look wrong.** ChatGPT changes its internal DOM and web API regularly. Run the
  adapter diagnostics in Command Center > About and open an issue with the failing capability.
- **Resetting data.** Export a backup from Options first. Reset removes folders, bookmarks, notes,
  prompts, settings, and the stored API key.

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for setup,
architecture rules, selector-change guidance, and the pre-PR check. Report vulnerabilities through
the process in [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
