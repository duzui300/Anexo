# Architecture

## Overview

Anexo is a Manifest V3 extension built with WXT, React, and TypeScript. It injects three
long-lived React surfaces into ChatGPT pages plus small custom elements for repeated per-message
UI. All user data is local; AI is optional and proxied through the background worker.

## Entrypoints

| Entrypoint                  | Purpose                                                                   |
| --------------------------- | ------------------------------------------------------------------------- |
| `background.ts`             | Database single writer, AI transport, commands, first-install welcome tab |
| `chatgpt.content/index.tsx` | Content bootstrap: lifecycle, observers, surface mounting                 |
| `chatgpt-auth.content.ts`   | Optional MAIN-world auth bridge (memory only), enabled only if needed     |
| `popup`                     | Quick access toggles, Command Center and status                           |
| `welcome`                   | Onboarding                                                                |
| `options`                   | Settings and the only AI API-key input                                    |
| `lab`                       | Internal UI gallery, not linked from production UI                        |

## Module boundaries

```
src/chatgpt/   ChatGPT DOM selectors, navigation, observers, backend adapter, turn decorations
src/data/      Schema, defaults, migrations, commands, background writer, caches
src/domain/    Pure logic: folder tree, buckets, message refs, outline, tool steps, exports,
               prompt variables and packs, bulk queue runner, database merge
src/ai/        Provider config, SSE, errors, budgets, secrets, prompt builders
src/stores/    Zustand stores for settings, directory, library, side chat, session AI, toasts
src/features/  Vertical feature UI and orchestration
src/ui/        Tokens, primitives, icons, z-index
src/platform/  Typed wrappers for runtime, storage, permissions, handoffs, logging
src/i18n/      Typed catalogs (en, zh-CN)
```

Dependency rule: `features -> stores/domain -> data/platform`, and only `src/chatgpt` may know
ChatGPT selectors or endpoints. `src/domain` is pure and must not import Chrome APIs or React.

## Surfaces

1. **Sidebar** — a fixed right-hand conversation-organizer drawer with a leaf launcher; it never
   mounts inside ChatGPT's sidebar, so the native history stays visible. The panel is hidden with
   `display:none` when closed but stays mounted for pending folder work. Its conversation query is
   disabled while the drawer is closed.
2. **Right rail** — floating fixed tray with a whisker tab strip. Tabs are derived from the enabled
   feature settings, so turning off the minimap, bookmarks, notes, or follow-ups removes the tab.
3. **Overlay** — toasts, context menus, dialogs, the quick-switch palette, the Command Center,
   inline turn timestamps, and selection actions. It owns the `QueryClientProvider` needed by the
   timestamp and selection observers.
4. **Inline DOM decorations** — timestamps, bookmark badges, note highlights, and selection
   actions read ChatGPT's rendered turns directly. They do not use custom elements: in this
   content-script context the `customElements` registry can be null, so the timestamp label is a
   plain div with its own shadow root. Note anchors use the CSS Custom Highlight API and no-op when
   it is unavailable.

Each surface host gets an `--ax-*` token set and `data-ax-theme`. Dialogs and menus always render
in the overlay root; React portals never cross shadow boundaries. Production builds attach closed
shadow roots; the E2E build uses open roots so Playwright can inspect them. The three shadow roots
adopt one shared constructed `CSSStyleSheet` instead of parsing three copies of the stylesheet.

## Messaging

Typed runtime messages and ports:

- `db:snapshot`, `db:command` — content reads and semantic mutations; background is the sole writer.
  `db:backups:list` and `db:backups:restore` expose automatic backup snapshots.
- `ai:stream` (port), `ai:cancel`, `ai:configure`, `ai:testConnection`, `ai:clearKey` — AI is
  configured in options and executed in background. Content never receives the API key. AI settings
  mutations and `ai:testConnection` are accepted only from extension pages.
- `ui:openCommandCenter`, `ui:openOptions`, `ui:openPalette` — cross-context navigation.
- Pending jump and pending folder handoffs are stored per tab in `chrome.storage.session` by the
  background worker with `TRUSTED_CONTEXTS` access, never in page-accessible storage.

The background validates the sender tab/origin and payload shape for every message class. There is
no `externally_connectable`. Extension pages run under a strict CSP (`script-src 'self'`,
`object-src 'none'`, `frame-ancestors 'none'`), and the production build excludes the `lab`
entrypoint. `npm run scan:forbidden` fails closed on forbidden strings in source and bundle output.

## Lifecycle

- Content script runs at `document_start` in the top frame only.
- URL changes are detected with `popstate` plus a bounded URL poll (optionally WXT's
  `wxt:locationchange` when available).
- The database watcher is registered before the initial snapshot request, and an older snapshot is
  ignored, so a write during boot cannot be overwritten.
- One debounced `MutationObserver` reconciles inline turn decorations (timestamps, bookmark badges,
  note highlights). Theme uses its own filtered observer. Neither touches Anexo hosts.
- On navigation, conversation-scoped services reset and in-flight requests abort. Side Chat clears
  its thread when the conversation id changes, and Session AI state stays in memory only.
- On extension invalidation or removal, hosts are removed, native sidebar rows restored, and
  pending handoffs cleared.
