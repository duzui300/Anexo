# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.8.0] - 2026-12-30

### Added

- **Prompt optimization controls**: the prompt editor gains an enabled **Stop** button while AI
  optimization streams in both create and edit modes, keeping unsaved edits and edit mode intact;
  editing a prompt from a built-in pack detaches it from the pack, and removing a starter pack asks
  for a second confirmation.
- **Follow-up and note recovery**: the follow-ups panel retries without cache, cleans up AI state
  when switching modes, separates its composer notice from errors, and shows an inline settings
  recovery error with an **Open AI settings** action; notes in the same chat no longer trigger
  cross-chat jumps when clicked, while cross-chat jumps keep their anchor fields and conversation
  note labels.
- **Session board dismissal guards**: Escape closes the move menu, then the AI drawer, before the
  board; backdrop clicks, the header Close button, and Escape are blocked while a bulk run is
  running or paused on HTTP 429, and dismissal is restored after stopping or completion.
- **Print export fidelity**: single and bulk print/PDF exports expand tool activity, let long code
  blocks, blockquotes, and tool steps paginate across pages, and preserve read-only GFM task-list
  checkboxes through sanitization while stripping every other input element.
- **Localized bookmark badges**: inline turn bookmark badges follow locale changes live and render
  localized singularity and count labels.

### Changed

- Stopping a bulk run keeps already-fetched export results available for export; move and delete
  selection cleanup is unified, and export buffers clear when a destructive delete is confirmed.
- Modern ChatGPT selector helpers narrow combined turn wrappers to the separate user bubble and
  assistant nodes so message navigation, note highlight scoping, minimap active-turn tracking, and
  selection anchoring resolve against the right message.
- Folder row rename guards keydown handling and disables dragging while renaming, and overlay
  backdrops use guarded mousedown dismissal in OptimizerDialog and PromptPalette.
- Dialog focus traps exclude non-tabbable, disabled, hidden, and inert controls and keep focus on a
  single tabbable field; the hidden prompt import input leaves the Tab order and icon-only prompt
  delete buttons are labeled for screen readers.

### Fixed

- Import commit failures in Options show inline inside the import preview dialog with `role=alert`,
  keeping the preview open for retry or option changes, clearing on mode switch, cancel, or new
  file, and no longer rendering behind the backdrop.
- The Optimizer and prompt variable dialogs preserve composer focus after **Use prompt** and show
  an alert when no composer is available, closing the Command Center when inserting a variable
  prompt.
- The release workflow uploads the hidden `.output` zip artifact so GitHub releases include the
  built extension zip.

## [0.7.0] - 2026-12-26

### Added

- **Conversation details dialog**: the conversation row menu gains `Open in new tab`, `Add note`
  (when notes are enabled), and `Details`. The dialog shows conversation ID, link, created/updated
  timestamps, folder, project, status, and note/bookmark counts, with copy-link and open-in-new-tab
  actions.
- **Precise note anchoring**: notes record the selected passage's occurrence and surrounding
  context so repeated text resolves to the right block; turn-level notes from the minimap, note
  panel, and row menu store a plain-text preview without highlighting the whole turn.
- **Orphaned note tracking**: notes whose anchored passage can no longer be found in the rendered
  message show a localized "Anchor not found" badge; orphan-only updates keep the note's updated
  timestamp.
- **Composer insertion and prompt triggers**: prompt insertion from `//` and Quick Switch respects
  the caret position without clobbering in-progress drafts; `//` opens mid-draft; PromptPalette
  matches Quick Switch behavior.
- **Minimap auto-follow and jump reliability**: the minimap tracks the active turn while scrolling
  long threads, resolves jumps by message ID across DOM re-renders, flashes the message container
  for non-anchored jumps, and reports localized jump feedback.
- **Session board and folder tools**: cascade folder delete reports the number of subfolders,
  bounded auto-pagination pauses after repeated automatic loads with partial-load and manual
  load-more states, Quick Switch exposes export actions, and Ctrl/Cmd/Shift/middle-click on a
  board card opens the chat in a new tab.
- **Options AI readiness**: the AI settings section surfaces readiness checks and guidance before
  launching AI sessions.
- **PDF export isolation**: PDF printing renders in a closed ShadowRoot iframe and shares the
  sanitized Markdown renderer and timestamps with other exports.

### Changed

- Conversation list caches update in place and forward `AbortSignal`; workspace reset broadcasts its
  reason and purges transient tab memory.
- Live-turn detail queries invalidate automatically when the active turn changes.
- Split `SessionBoard`, `src/chatgpt/selectors.ts`, `session-agent.ts`, and `PromptLibrary` into
  focused modules; consolidated shared AI error, preview-text, record, and open-options helpers;
  removed unused CSS and a redundant structured-part parser branch.
- Adopted `useDialogFocus` in OptimizerDialog and PromptPalette and removed the last ESLint
  disable comment.
- Extracted `WelcomePage` and `PopupPage` into feature components; added component suites for
  board/rail/menu/welcome/popup surfaces, per-file branch coverage floors for seven modules, and
  expanded Playwright E2E coverage to 49 tests.

### Fixed

- **All chats count**: the Session board and sidebar total now follow the newest loaded page total
  and never report fewer conversations than are already loaded while auto-pagination scrolls.
- E2E regressions from the note-anchoring wave: message-container jump flash and conversation menu
  folder list overflow.
- Replaced quadratic Markdown-stripping and HTML-tag regexes with linear scanners and bounded rail
  inputs.
- Cleared session handoffs on workspace reset, bounded backup import/merge payloads, and guarded
  merges against prototype pollution.
- Hardened conversation ID validation across schema, handoffs, URL builders, and UI navigation.

### Security

- Restricted `storage.local` access to trusted contexts and gated destructive database commands to
  extension pages.
- Enforced AI request concurrency limits, start-rate limits, and SSE stream size/time bounds;
  neutralized XML delimiters in every AI prompt builder.
- Updated critical dev dependencies and added a critical `npm audit` gate; hardened
  `scan:forbidden` with `--zip` scanning and isolated release workflow permissions.

## [0.6.0] - 2026-12-23

### Added

- **Prompt variable-fill modal**: Prompt Library, Quick Switch, and the `//` prompt palette share a
  variable form with multiline textareas for block variables (`code`, `error`, `text`, `notes`,
  `message`, `proposal`, `source`, or placeholders alone on a line), a newline-preserving preview,
  `Ctrl/Cmd+Enter` submission, and an inline no-composer notice that keeps entered values.
- **Topmost dialog stack**: only the topmost dialog handles `Tab` and `Escape`; Escape during an
  active import no longer dismisses the preview; Quick Switch coordinates focus and closing with
  the Command Center and Session Board.
- **Centralized feature capabilities**: organizer, board, folder, and rail-tab entries respect
  feature toggles consistently; the Command Center shows when rail-hosted tools are inactive while
  the right panel is off; the selection Note action requires the right panel.
- **Queued bulk exports**: bulk ZIP and PDF exports run through the bulk queue with pause/resume on
  HTTP 429, stop, and retry of failed items only; bulk actions lock controls while running and
  propagate `AbortSignal` to in-flight requests.
- **Selection lifecycle guards**: changing scope, filters, search, or disabling bulk mode exits
  selection; hidden items are pruned from the selection.

### Changed

- Decomposed `ConversationSection` and extracted shared `BulkActionBar`, `BulkProgressNotice`,
  `InlineRenameInput`, `ConversationRowMenu`, and `useConversationExport` modules.
- Extracted the Options page and shared `useDataTransfer`, `DataManagementSection`, and
  `useExtensionPageBootstrap`; Welcome now live-syncs database updates; extension version lookup is
  shared.
- Removed dead `computeMoveMenuPosition` and `siblingOrder` helpers plus orphaned i18n keys;
  migrated ESLint config to `defineConfig()`.
- Raised global coverage thresholds to 88% statements, 78% branches, 86% functions, and 90% lines,
  with expanded unit, component, and E2E coverage for PDF export, native Projects, minimap tool
  steps, prompt variables, and runtime adapters.

## [0.5.1] - 2026-12-23

### Fixed

- Upgraded DOMPurify to 3.5.2 to address the SAFE_FOR_TEMPLATES bypass advisories
  (GHSA-qm7q-q8h9-jg8q, GHSA-hrxw-jjj6-2g2j).

## [0.5.0] - 2026-12-23

### Added

- **Inline turn decorations**: bookmark badges on bookmarked turns and note anchors highlighted in
  place through the CSS Custom Highlight API, with graceful no-op when the API is unavailable.
- **PDF export**: print-ready PDF for a single conversation from the row menu, and a combined bulk
  PDF with a table of contents and page breaks from the bulk bar. Bulk ZIP exports now include
  `print-all.html`.
- **Bulk queue runner**: bulk star, unstar, archive, move, and delete show live progress, support
  stop, pause automatically on HTTP 429 with resume, and retry only failed items.
- **Prompt template variables and packs**: prompts support `{{name}}` and `{{name:default}}`
  placeholders, and the prompt library ships built-in local prompt packs.
- **Tool-step grouping and native projects**: assistant tool calls and results collapse into their
  turn across the minimap, notes, bookmarks, selection actions, and Session AI previews; native
  ChatGPT projects appear as badges on sidebar rows and Session board cards.
- **Session Agent hardening and previews**: prompts treat conversation metadata as untrusted data,
  and every proposed action shows an inline preview before it is applied.
- **Merge-first import and backups**: import opens a preview dialog defaulting to `db/merge` with
  conflict strategies, `db/replace` stays an explicit opt-in, automatic backup snapshots can be
  listed and restored, and AI settings and API keys are excluded from exports and preserved across
  imports and restores.
- **Host permission audit**: stale optional host permissions are revoked, and the Options page
  lists the current host-permission state.
- Infinite scroll in the sidebar conversation list and the Session board.

### Changed

- Session board split into rail and card components; shared conversation hooks and UI utilities
  extracted; ChatGPT DOM selectors consolidated in `src/chatgpt/selectors.ts`.
- Production builds attach closed Shadow DOM roots; the E2E build keeps open roots for Playwright.
- Extension pages run under a strict CSP, the `lab` entrypoint is excluded from production builds,
  and the forbidden-string scanner and CI gates fail closed.
- Markdown rendering uses an explicit DOMPurify allowlist instead of a denylist.
- Pending jump and folder handoffs moved to background-owned `chrome.storage.session`; Session AI
  state stays in memory only.
- Vitest runs pure unit tests in Node and scopes jsdom to DOM-dependent tests; `npm run check` now
  runs `test:coverage` and enforces coverage thresholds.
- E2E suite split into feature specs with shared Playwright fixtures; shared test harness and
  behavioral component coverage added.
- Removed dead modules, unused exports, and orphaned i18n keys.

### Fixed

- AI error payloads redact API keys and bearer tokens before reaching any UI or log.
- ChatGPT auth force refresh bypasses stale in-flight token fetches; backend URLs are restricted to
  an explicit origin allowlist; lifecycle teardown aborts in-flight work.
- AI settings mutations and connection tests are accepted only from extension pages, and
  `settings.ai` is preserved recursively for `db/replace` inside batch commands.
- All message consumers route through `groupConversationTurns`, so tool steps no longer shift turn
  indexes or timestamps.
- Session AI drawer tests wrap store updates in `act`, removing React warnings.

## [0.4.2] - 2026-12-15

### Changed

- Prompt imports keep valid rows and report how many malformed rows were skipped. A file with no valid rows still fails.
- Removed the `ai.timeoutMs` setting that Options never exposed. Callers without a per-kind timeout now use fixed 60s total and 30s connect limits. Per-kind AI request timeouts are unchanged.

## [0.4.1] - 2026-12-15

### Fixed

- AI prompt budgets keep the newest conversation context and optimizer, side-chat, and session-agent turns when the input is clipped instead of dropping them from the oldest end.
- ChatGPT DOM handling rejects unrelated hash parameters as conversation IDs, falls back past empty message id and role attributes, indexes user search-unit rows, maps virtualized timestamps to the right turn, and walks conversation branches by mapping keys.
- Session Board local actions reject concurrent Apply/Undo overlap, mark descendants of a folder deleted in the same batch, rebalance sibling orders when midpoint precision is exhausted, and ignore external drags on folder targets.
- Local session undo now emits a semantic folder and assignment diff instead of replacing the whole database, preserving later local edits and metadata for conversations deleted remotely.
- AI transport enforces the documented 30s connect, 45s idle, and per-task total timeouts, suppresses stale duplicate request messages, and keeps reading trailing usage chunks after `finish_reason`.
- Secrets IndexedDB writes resolve only after transaction commit and reject on abort; debounced observers stop scheduling while the document is hidden.
- Session drawer, side chat, prompt palette, follow-ups, composer shortcut, selection toolbar, minimap bookmarks, and conversation count updates no longer leak state between turns, conversations, tabs, or pages.
- Prompt imports validate every row before writing, and the prompt library hides editor controls when the feature is off.

## [0.4.0] - 2026-12-11

### Added

- **AI Organizer in Session Board**: collapsible right-hand AI drawer scoped to the active board
  view, with persisted chat history, quick-intent starters, on-demand conversation inspection
  (`inspect_conversations`, up to 5 chats), and a reviewable **Proposed plan** card.
- **Local & remote AI session actions**: supports local folder creation, renaming, deletion, and
  conversation moves (applied atomically via a new `batch` reducer command with 1-click Undo), plus
  live ChatGPT `rename`, `star`/`unstar`, `archive`/`unarchive`, and permanent `delete` (unchecked
  by default with two-step confirmation).
- **Resilient `<session_actions>` parser**: Zod-validated action allowlist with truncated-JSON
  object salvage so partial outputs never corrupt state.

### Changed

- Raised the default AI `maxOutputTokens` setting from `900` to `4096` and increased per-feature
  prompt output budgets (`sessionAgent`: `4096`, `sideChat`: `2048`, `optimizer` / `followups`:
  `1500`).
- Updated the Session Board screenshot in `README.md` to showcase the AI Organizer drawer.

### Fixed

- Added an error boundary and safe `browser.storage.local` -> `sessionStorage` fallback inside
  `SessionAiDrawer` so storage unavailability cannot unmount the overlay surfaces.
- Returned an `invalid_request` error on unsupported AI port request kinds instead of hanging the
  port indefinitely.

## [0.3.3] - 2026-12-10

### Added

- Session board: a full-screen Sessions workspace with server-backed search, flat full-path folder
  scopes, notes/bookmarks filters, time-grouped cards, drag-to-file, and bulk selection. Open it
  from the organizer header or quick switch.
- Each session card now has a folder move menu. Click the folder pill or the hover move control,
  filter the folder list, and choose a destination without entering select mode.
- The folder palette now has twelve colors. Four new cool hues, teal, indigo, plum, and rose, sit
  beside the existing earth tones, and the board carries folder color through card stripes, folder
  pills, and rail markers.
- Quick switch palette on `Ctrl/Cmd+Shift+K` for chats, folders, prompts, and commands.
- Organizer search now queries ChatGPT across all conversations, with a local title fallback.
- Inline per-turn timestamps, controlled by the existing timestamps setting in the popup and
  Command Center.
- Text selection toolbar with Note, Save prompt, and Copy actions.
- Feature settings now gate their surfaces: the minimap, bookmarks, notes, and follow-up tabs hide
  when disabled, and export actions disappear when export is off.

### Changed

- The organizer search placeholder now says "Search all conversations".
- The extension updates the document language when the locale changes.
- The right rail falls back to the first enabled tool when the saved tab is disabled.
- The README now documents the session board, keyboard shortcuts, permissions, release workflow,
  testing flow, and project docs.

### Removed

- The native tools grouping and replace-native-history settings. Neither had an implementation.

### Fixed

- Import rejects arbitrary JSON instead of replacing the database with defaults, and the previous
  database is copied to a backup key before an import or reset.
- A database write during boot can no longer be overwritten by an older snapshot.
- Closing a conversation row menu with Escape no longer also closes the organizer.
- Side Chat clears its thread when the conversation changes, so history no longer crosses chats.
- The options page watches the database, so Export cannot capture a stale snapshot.
- A closed organizer no longer refetches the full conversation index on every navigation or open.
- Inline timestamp decoration no longer uses the custom element registry, which can be null in the
  content-script context.
- Folder drag-over only updates state when the drop position changes.
- Message jump candidates are deduplicated in linear time.
- The background reads the database once during initialization.
- The three extension shadow roots share one parsed stylesheet.
- Minimap and bookmark/note jumps now resolve `data-message-id` and `data-message-uuid` to the
  visible user bubble or message content, so the outline lands on the right node.
- The right rail no longer fetches conversation detail while it is closed.
- A pending folder assignment is consumed even when the target chat already has a folder, so it
  cannot attach to a later new chat.
- A newer jump cancels an older in-flight jump, and repeated flashes restore the original outline
  styles.
- Side Chat and follow-up requests are cancelled and discarded when the conversation changes; Enter
  during IME composition no longer submits a question.
- AI requests abort a duplicate request id, cancel abandoned SSE readers, preserve CRLF delimiters
  split across chunks, and report pre-aborted requests and timeouts correctly.
- The prompt optimizer extracts a fully fenced `<enhanced>` block without stripping trailing code
  fences from prose.
- Local AI providers can be tested without an API key, and connection tests run even while AI is
  disabled.
- Export file names are sanitized, HTML newlines render as `<br>` without escaping the tag, and
  duplicate names in a bulk ZIP are disambiguated.
- Dialog focus restore traverses shadow roots, Escape closes the session board move menu without
  closing the board, and focus returns to the control that opened a dialog.
- The injected surfaces clean up on WXT invalidation and `pagehide`, recover from a failed boot, and
  remove stale hosts before mounting.
- The options page and popup replace their theme watchers instead of stacking them; resetting the
  options form clears the key fields and test state.
- The session board move menu remounts when the target chat changes and closes when its
  shadow-root region scrolls.
- Minimap bookmark and note actions hide when their feature is off, and the rail stays open when a
  selection action is clicked.
- The popup and options page update their language and theme from the latest database snapshot
  rather than a stale render.

### Security

- Database reads reject arrays and invalid schema versions, and every write is validated against
  the full schema.
- A database created by a newer schema version is preserved instead of being backed up and replaced.
- Deep merge ignores `__proto__`, `constructor`, and `prototype` keys.
- The stored API key is cleared only after a database reset has been written successfully.
- Markdown output strips media tags and inline styles, and external links use
  `noopener noreferrer`.
- Export file names are sanitized and bulk ZIP entry names are de-duplicated.

## [0.3.2] - 2026-10-29

### Added

- The new-folder form now includes an eight-color palette, so a folder's icon color can be chosen
  when it is created instead of always starting with the default bark tone. Subfolders start with
  their parent's color.

## [0.3.1] - 2026-10-25

### Added

- The right rail now closes when you click anywhere outside it with the primary button; clicks
  inside the rail (including its tabs, panel, and footer) keep it open.
- Folder drag-and-drop now supports sibling reordering with before/after insertion indicators,
  in addition to nesting and dropping to the top level.
- Bulk export selected conversations to a ZIP containing Markdown and self-contained HTML files
  plus a README. Individual Markdown/HTML export remains available from each row.

### Changed

- The minimap, bookmark, and note jumps now resolve messages by ChatGPT's message ids on the
  rendered turn, progressively loading older history when needed. A backend message index no longer
  maps onto a DOM turn index, so prompt/answer pairs and partially loaded conversations cannot
  shift the target. When ChatGPT merges consecutive assistant messages into one rendered response,
  a unique text match scrolls to the exact segment and outlines its block.

- The conversation organizer now lives in a floating right-hand drawer. A leaf button sits below
  ChatGPT's Share control; it opens the full organizer, which closes on an outside click or Escape.
  The drawer stays below the right rail's z-index and shifts left while the rail is open. ChatGPT's
  native sidebar and history stay visible. The right rail and its animation are unchanged.
- The composer's Polish prompt chip now appears only while the composer contains text.
- New prompts in the Command Center can be polished with the configured AI provider before saving;
  the rewritten draft lands back in the editor for review. Setup errors link to the AI options.
- Removed the now-obsolete "Replace native history list" setting row; the native list is always
  kept.
- Shortened the popup's quick-access labels and the minimap's prompt-view label so they fit at the
  default widths without wrapping or truncating.

- Redesigned the injected sidebar, right rail, overlay, Command Center, optimizer, prompt palette,
  side chat, and popup/welcome/options/lab pages in a restrained natural-organic style: warm cream
  paper, stone brown ink, sage interaction states, serif headings, organic radii, paper grain, and
  soft 320–480 ms transitions. Class names and behavior are unchanged.
- Restructured the layouts around a "field desk": the sidebar now has a search/new-folder toolbar,
  pinned folder views, a bounded collapsible folder shelf, an independently scrolling conversation
  pane with a sticky head, and a floating conversation menu; the right rail is a floating
  auto-height tool tray with a horizontal tab bar when open and a vertical dock when closed.
- The Command Center now uses horizontal top-level pills and a two-column settings ledger instead
  of a 228 px left nav and Display/Features/Privacy tabs. Options gained a masthead and sticky side
  index, welcome became a split field-guide spread, the popup uses a 2×2 quick-access grid, and the
  prompt palette docks above the composer.
- Removed the composer prompt chip; the palette now opens only from `//`. The bottom-right Anexo
  power button and its popover are gone, the right rail sits at the bottom edge, and the popup's
  minimap switch became a Command Center button. The popup is a full-bleed sheet without the outer
  frame. Removed the minimap and sidebar footer hints.
- Redrew the Anexo mark, logo, and extension icons as a two-tone leaf seal. Folder colors now use a
  warm palette with a display-time mapping for legacy values; jump highlights and stars are warm.

### Removed

- The "Phase 1" badge and its unused copy are gone from the sidebar.

### Fixed

- Starting a new chat from inside a folder now files that chat in the folder. ChatGPT briefly uses
  a temporary `local-chatgpt:<uuid>` URL before the first message; that id is no longer treated as
  a real conversation, so the pending folder survives until the actual conversation id appears.
  Pending assignments also survive DB updates and stale route state on the page they started from.
- Deleting a conversation now calls ChatGPT's real
  `DELETE /backend-api/conversation/id/:id` endpoint instead of a non-existent shorter path, so the
  chat disappears from ChatGPT itself, not only from Anexo. Folder assignments, bookmarks, and
  notes for that chat are removed locally as well.
- Delete no longer immediately refetches the conversation list, which could briefly re-add a chat
  while ChatGPT's list endpoint caught up.
- Dark-mode shadow surfaces were missing the base token block (radii, fonts, texture), which made
  panels and buttons render with square corners and fallback fonts. Base tokens now apply to
  `:root`, `:host`, and `.ax-root`, so dark mode matches the light layout.
- Primary and danger button labels inside shadow roots inherited the body text color instead of
  their variant color; text now stays readable on filled buttons.
- The ChatGPT sidebar can overflow the viewport when the Anexo panel and the native tool rows are
  both tall. The native nav is now scrollable and the Anexo panel body has a visible scrollbar, so
  the mouse wheel reaches everything below the panel.
- The right rail panel now fills its pinned container. Long minimap ("All"), bookmarks, and notes
  lists scroll inside the panel instead of stretching the whole rail past the viewport.

## [0.3.0] - 2026-10-24

### Fixed

- ChatGPT history sync. The backend list/detail endpoints silently return empty pages without the
  bearer token from `/api/auth/session`; Anexo now fetches and caches that token in content-script
  memory (never storage), sends it with backend calls, and refreshes it once on 401.
- Side Chat, the optimizer, and follow-ups now read context from the backend conversation detail,
  which works with the current ChatGPT DOM (no `data-message-author-role` on messages) and
  includes virtualized turns. DOM extraction remains the fallback for unsaved chats.

### Added

- Working minimap sourced from the conversation detail: search, prompts/all/code filters, message
  outline, jump-to-message, and per-message bookmark/note actions.
- Working bookmarks panel (current/all, jump, delete) and notes panel (add, edit, delete, jump,
  anchors), backed by the local database.
- Prompt library in the Command Center: create/edit/delete, search, insert into the composer,
  JSON import/export, plus a `//` and Ctrl/Cmd+Shift+P prompt palette and a composer chip.
- Conversation export to Markdown and self-contained HTML from the sidebar row menu.
- Bulk selection in the sidebar (star/unstar, archive, delete, move) gated by the Bulk feature.
- Drag-and-drop folder nesting and a top-level drop zone.
- E2E coverage for the minimap, bookmarks, notes, prompt library/palette, Markdown download, bulk
  selection, bearer-token auth, and the fixture conversation detail.

### Known gaps

- PDF export is not implemented yet; Markdown and HTML are.

## [0.2.0] - 2026-10-24

### Added

- BYOK AI provider settings for any OpenAI-compatible endpoint: base URL, model, utility model,
  reasoning effort (including `max`), thinking budget, temperature, output limit, streaming, and
  device/session key storage.
- Background-only AI transport with host permissions requested from the options page, an
  extension-origin IndexedDB secret store, SSE streaming, per-task timeouts, and abort support.
  API keys never enter ChatGPT pages, content scripts, or `chrome.storage.local`.
- Prompt optimizer: composer chip, `Ctrl/Cmd+Shift+E`, streaming compare dialog, regenerate, and
  "Use prompt" insertion.
- Side Chat in the right rail: streamed answers grounded in the current conversation, starters,
  stop, retry, clear, and Markdown rendering.
- AI follow-up suggestions with an opt-in provider mode, a local heuristic fallback, an in-session
  cache, and click-to-insert.
- Conversation organizer: nested folders with colors, rename, delete, subfolders, Unfiled and All
  chats views, local search and star filters, time buckets, infinite scroll, row actions, and a
  collapsible sidebar.
- Real-site ChatGPT composer support for the current ProseMirror editor in addition to legacy
  `#prompt-textarea`.
- Connection testing and provider error mapping for 401, 403, 404, 429, context overflow, and
  server failures.
- E2E coverage for BYOK streaming, request payload settings, key isolation, follow-ups, error
  mapping, abort, and the local mock provider; unit tests for prompts, follow-up heuristics, errors,
  SSE, and provider URL handling.

### Changed

- Command Center, popup, and power menu display the configured AI model or a not-configured state.
- Follow-ups, Side Chat, and the optimizer use their own timeouts (60s/180s); utility requests can
  use a separate utility model.

## [0.0.2] - 2026-10-24

### Added

- Reasoning effort and thinking budget fields in the AI provider settings.

### Fixed

- Mount the sidebar in the current ChatGPT layout (`#ds-sidebar`), with fallbacks for legacy
  `#history`, localized history navs, and generic sidebars. The sidebar is no longer appended to
  the bottom of the page when the old selector is missing.
- Render the right rail and power button immediately instead of waiting for the ChatGPT sidebar.
- Keep injected surfaces above host-page stacking contexts by raising their z-index.
- Re-anchor the sidebar on SPA navigation and on a faster retry interval.

## [0.0.1] - 2026-10-24

### Added

- WXT + React + TypeScript project foundation with strict TypeScript, ESLint, Prettier, Vitest,
  Playwright, and GitHub Actions.
- Anexo design tokens, brand assets, popup, welcome, options, and UI lab.
- Three injected surfaces (sidebar, right rail, overlay) with shadow DOM isolation, theme sync,
  and cleanup.
- Background single-writer database with Zod validation, migrations, corrupt-payload backups,
  and serialized semantic commands.
- Working Control Center with display, feature, privacy, library, and about sections; local data
  export/import/reset; and live ChatGPT adapter diagnostics.
- ChatGPT adapter spike: selectors, capability probes, navigation lifecycle, observers, a
  credentials-based backend client, and tolerant normalizers for conversations and projects.
- Mock ChatGPT and mock OpenAI-compatible servers for local development and e2e tests.
- Local-only UI reference capture harness for the original packed extension (gitignored).
- Unit tests for commands, migrations, deep merge, selectors, text utilities, and conversation
  normalization; Playwright smoke tests for surfaces, settings persistence, adapter diagnostics,
  and extension pages.
- Initial scaffold.
