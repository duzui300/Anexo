import {
  PENDING_FOLDER_MAX_AGE_MS,
  PendingFolderInputSchema,
  StoredPendingFolderSchema,
  type StoredPendingFolder,
} from '@/platform/handoffs';
import { request } from '@/platform/messaging';

let cachedPendingFolder: StoredPendingFolder | null = null;

function isFresh(at: number, now: number): boolean {
  const age = now - at;
  return age <= PENDING_FOLDER_MAX_AGE_MS && age >= -60_000;
}

export async function hydratePendingFolderAssignment(now = Date.now()): Promise<void> {
  try {
    const raw = await request<unknown>({ type: 'handoff:getPendingFolder' });
    if (raw === null || raw === undefined) {
      cachedPendingFolder = null;
      return;
    }
    const parsed = StoredPendingFolderSchema.safeParse(raw);
    if (!parsed.success || !isFresh(parsed.data.at, now)) {
      cachedPendingFolder = null;
      void request<boolean>({ type: 'handoff:clearPendingFolder' }).catch(() => {});
      return;
    }
    cachedPendingFolder = parsed.data;
  } catch {
    cachedPendingFolder = null;
  }
}

export async function rememberFolderForNewChat(
  folderId: string,
  knownIds: Iterable<string>,
  fromId: string | null,
): Promise<void> {
  const normalizedKnownIds = Array.from(new Set(knownIds))
    .filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 128)
    .slice(0, 2_000);
  const parsed = PendingFolderInputSchema.safeParse({
    folderId,
    knownIds: normalizedKnownIds,
    fromId,
  });
  if (!parsed.success) return;

  cachedPendingFolder = {
    ...parsed.data,
    at: Date.now(),
  };

  try {
    await request<boolean>({
      type: 'handoff:setPendingFolder',
      payload: parsed.data,
    });
  } catch {
    // Background messaging can be unavailable in restricted contexts; the chat still opens.
  }
}

export async function clearPendingFolderForNewChat(): Promise<void> {
  cachedPendingFolder = null;
  try {
    await request<boolean>({ type: 'handoff:clearPendingFolder' });
  } catch {
    // Ignore background messaging failures.
  }
}

/**
 * Consume the pending folder for a conversation URL. The pending record survives the
 * current conversation and other DB updates: it is only consumed by a different
 * conversation that was not already in the list when the new-chat link was clicked.
 */
export function takePendingFolderAssignment(
  conversationId: string,
  now = Date.now(),
): string | null {
  if (!cachedPendingFolder) return null;

  const parsed = StoredPendingFolderSchema.safeParse(cachedPendingFolder);
  if (!parsed.success || !isFresh(parsed.data.at, now)) {
    cachedPendingFolder = null;
    void request<boolean>({ type: 'handoff:clearPendingFolder' }).catch(() => {});
    return null;
  }

  // Folder creation or a settings update can fire this effect while the user is
  // still on the conversation they started from. Keep the pending marker.
  if (conversationId === parsed.data.fromId) return null;
  if (parsed.data.knownIds.includes(conversationId)) return null;

  cachedPendingFolder = null;
  void request<boolean>({ type: 'handoff:clearPendingFolder' }).catch(() => {});
  return parsed.data.folderId;
}

/** Test-only: reset the module-local pending folder cache. */
export function resetPendingFolderCache(): void {
  cachedPendingFolder = null;
}
