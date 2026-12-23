# Data model

## Storage keys

| Key                         | Contents                                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------------------------- |
| `anexo:db`                  | Single user database document                                                                           |
| `anexo:backup:<timestamp>`  | Sanitized snapshots preserved before recovery, import, or workspace reset (max 3; purged on full reset) |
| `anexo:sessionKey`          | Session-only AI key when the user chooses that storage mode                                             |
| `anexo-secrets` (IndexedDB) | AI keys stored by the extension origin, not chrome.storage                                              |

No user data or secrets in `chrome.storage.sync`.

Pending jump and pending folder handoffs live in `chrome.storage.session` under per-tab keys
written by the background worker with `TRUSTED_CONTEXTS` access. They expire after 2 minutes
(jump) or 10 minutes (folder) and are cleared on navigation and extension teardown.

## Database document

```ts
type AnexoDb = {
  schemaVersion: number;
  revision: number;
  updatedAt: number;
  folders: Record<FolderId, Folder>;
  conversationFolders: Record<ConversationId, FolderId>;
  bookmarks: Record<BookmarkId, Bookmark>;
  notes: Record<NoteId, Note>;
  prompts: Record<PromptId, Prompt>;
  installedPacks: Record<PackId, InstalledPack>;
  settings: Settings;
  flags: LocalFlags;
};
```

- `Folder`: `{ id, name, color, parentId, order, createdAt, updatedAt }`
- `Bookmark`: `{ id, conversationId, messageId?, messageIndex, role, preview, conversationTitle?, createdAt }`
- `Note`: `{ id, conversationId, messageId?, messageIndex, role, anchorText?, text, conversationTitle?, createdAt, updatedAt, orphaned? }`
- `Prompt`: `{ id, label, content, source, sourceMessageId?, createdAt, updatedAt }`
- `InstalledPack`: `{ id, name, slug, version, installedAt }`

There are no tier, plan, quota, or usage-counter fields anywhere.

## Folder tree

- Orders are spaced by 100; insertion uses midpoints and rebalances siblings when exhausted.
- A folder cannot move into itself or a descendant.
- Deleting a folder is recursive; its conversations move to the chosen target or to the virtual
  Unfiled root.
- Collapsed state is UI state stored in settings, not on folder records.
- The UI exposes a virtual Unfiled root; no default folder is auto-created.

## Concurrency

- Background owns a serialized command queue and is the only writer of `anexo:db`.
- Content sends semantic commands (`folder/rename`, `bookmark/add`, ...), not whole documents.
- Background applies the command, increments `revision`, persists, and broadcasts.
- Content updates optimistically and reconciles against the new snapshot.
- Text edits commit on blur/save; navigation flushes pending edits.

## Migrations, import/export, and recovery

- Pure migration map keyed by `schemaVersion`.
- Strict validation for our own DB; tolerant parsing for external ChatGPT responses.
- Unreadable payloads are preserved in `anexo:backup:<timestamp>` (max 3) before defaults are used.
- **AI settings isolation**: `serializeDb` strips `settings.ai` to `DEFAULT_SETTINGS.ai` before exporting, `parseDbFile` resets imported `settings.ai` to defaults, automatic backups sanitize `settings.ai` to `DEFAULT_SETTINGS.ai`, and `db/replace`, `db/merge`, `db/resetWorkspace`, and automatic backup restores all preserve the local `settings.ai` configuration and never export, import, or overwrite stored BYOK API keys.
- **Workspace reset (`db/resetWorkspace`) vs. full reset (`db/reset`)**: Command Center invokes non-privileged `db/resetWorkspace`, which saves a sanitized backup, resets workspace entities, flags, and non-AI settings to defaults, preserves `settings.ai`, and skips clearing API keys or revoking optional host permissions. Full `db/reset` is restricted to extension-origin pages (such as Options) — the background router rejects `db/reset` (including nested inside `batch`) from non-extension senders — and resets `settings.ai`, deletes all `anexo:backup:*` snapshots without writing a pre-reset backup, clears stored API keys (propagating deletion errors if either secret store fails), and revokes all optional host permissions. Both `db/resetWorkspace` and `db/reset` are rejected inside `batch` commands.
- **Merge-first import (`db/merge`)**: Import requires an Anexo export marker or a database-shaped document with a numeric schema version. Both Command Center and Options open a preview dialog defaulting to `db/merge` (with conflict strategies `keep-local`, `prefer-incoming`, and `newest`, folder cycle/orphan cleanup, valid `conversationFolders` filtering, and opt-in non-AI settings merging) while keeping `db/replace` as an explicit opt-in with a destructive warning. `db/merge` is rejected inside `batch` commands.
- **Automatic backup restoration & deletion**: Before applying `db/merge`, `db/replace`, `db/resetWorkspace`, or restoring a snapshot (as well as on corrupted-storage recovery), the background service worker writes a sanitized copy (`settings.ai` reset to `DEFAULT_SETTINGS.ai`) to `anexo:backup:<timestamp>` (capped at `MAX_BACKUPS = 3`). Both Command Center and Options can list, restore, delete individual snapshots, or clear all snapshots via `db:backups:list`, `db:backups:restore`, `db:backups:delete`, and `db:backups:clear`; restores are reversible, preserve local `settings.ai`, and pass `DbSchema.parse` before persisting.

## Caches

Conversation details and minimap rows load through React Query, which keeps an in-memory cache
with a five-minute garbage-collection window. There are no separate chrome.storage cache keys.
Snapshot and outline caches described in earlier drafts were never implemented.

When storage is full: prune caches, warn with a specific message, offer export/cleanup. The
extension does not request `unlimitedStorage`.
