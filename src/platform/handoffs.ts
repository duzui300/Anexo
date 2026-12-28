import { browser } from 'wxt/browser';
import { z } from 'zod';
import { PENDING_FOLDER_SESSION_PREFIX, PENDING_JUMP_SESSION_PREFIX } from '@/data/keys';
import { ConversationIdSchema as SchemaConversationId, MessageRoleSchema } from '@/data/schema';

export const PENDING_JUMP_MAX_AGE_MS = 2 * 60_000;
export const PENDING_FOLDER_MAX_AGE_MS = 10 * 60_000;
const CLOCK_SKEW_MS = 60_000;

const idSchema = z.string().min(1).max(128);
const timestampSchema = z.number().int().nonnegative();

export const ConversationIdSchema = SchemaConversationId;

export const PendingJumpInputSchema = z.object({
  conversationId: ConversationIdSchema,
  messageId: z.string().max(256).nullable().optional(),
  messageIndex: z.number().int().nonnegative(),
  preview: z.string().max(2_000),
  role: MessageRoleSchema.nullable().optional(),
  anchorText: z.string().max(2_000).nullable().optional(),
  anchorOccurrence: z.number().int().nonnegative().optional(),
  anchorPrefix: z.string().max(120).optional(),
  anchorSuffix: z.string().max(120).optional(),
});

export type PendingJumpInput = z.infer<typeof PendingJumpInputSchema>;

export const StoredPendingJumpSchema = PendingJumpInputSchema.extend({
  at: timestampSchema,
});

export type StoredPendingJump = z.infer<typeof StoredPendingJumpSchema>;

export const PendingFolderInputSchema = z.object({
  folderId: idSchema,
  knownIds: z.array(ConversationIdSchema).max(2_000),
  fromId: ConversationIdSchema.nullable(),
});

export type PendingFolderInput = z.infer<typeof PendingFolderInputSchema>;

export const StoredPendingFolderSchema = PendingFolderInputSchema.extend({
  at: timestampSchema,
});

export type StoredPendingFolder = z.infer<typeof StoredPendingFolderSchema>;

function jumpKey(tabId: number): string {
  return `${PENDING_JUMP_SESSION_PREFIX}${tabId}`;
}

function folderKey(tabId: number): string {
  return `${PENDING_FOLDER_SESSION_PREFIX}${tabId}`;
}

function isFresh(at: number, now: number, maxAgeMs: number): boolean {
  const age = now - at;
  return age <= maxAgeMs && age >= -CLOCK_SKEW_MS;
}

async function ensureTrustedSessionAccess(): Promise<void> {
  await browser.storage.session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
}

export async function setTabPendingJump(
  tabId: number,
  payload: unknown,
  now = Date.now(),
): Promise<boolean> {
  const validated = PendingJumpInputSchema.parse(payload);
  const stored = StoredPendingJumpSchema.parse({
    ...validated,
    at: Math.trunc(now),
  });
  await ensureTrustedSessionAccess();
  await browser.storage.session.set({ [jumpKey(tabId)]: stored });
  return true;
}

export async function getTabPendingJump(
  tabId: number,
  conversationId: unknown,
  now = Date.now(),
): Promise<StoredPendingJump | null> {
  const targetConversationId = ConversationIdSchema.parse(conversationId);
  const key = jumpKey(tabId);
  const result = await browser.storage.session.get(key);
  const raw = result[key];
  if (raw === undefined) return null;

  const parsed = StoredPendingJumpSchema.safeParse(raw);
  if (!parsed.success || !isFresh(parsed.data.at, now, PENDING_JUMP_MAX_AGE_MS)) {
    await browser.storage.session.remove(key).catch(() => {});
    return null;
  }

  if (parsed.data.conversationId !== targetConversationId) {
    return null;
  }

  return parsed.data;
}

export async function clearTabPendingJump(tabId: number): Promise<boolean> {
  await browser.storage.session.remove(jumpKey(tabId)).catch(() => {});
  return true;
}

export async function takeTabPendingJump(
  tabId: number,
  conversationId: unknown,
  now = Date.now(),
): Promise<StoredPendingJump | null> {
  const pending = await getTabPendingJump(tabId, conversationId, now);
  if (!pending) return null;

  await browser.storage.session.remove(jumpKey(tabId)).catch(() => {});
  return pending;
}

export async function setTabPendingFolder(
  tabId: number,
  payload: unknown,
  now = Date.now(),
): Promise<boolean> {
  const validated = PendingFolderInputSchema.parse(payload);
  const stored = StoredPendingFolderSchema.parse({
    folderId: validated.folderId,
    knownIds: Array.from(new Set(validated.knownIds)).slice(0, 2_000),
    fromId: validated.fromId,
    at: Math.trunc(now),
  });
  await ensureTrustedSessionAccess();
  await browser.storage.session.set({ [folderKey(tabId)]: stored });
  return true;
}

export async function getTabPendingFolder(
  tabId: number,
  now = Date.now(),
): Promise<StoredPendingFolder | null> {
  const key = folderKey(tabId);
  const result = await browser.storage.session.get(key);
  const raw = result[key];
  if (raw === undefined) return null;

  const parsed = StoredPendingFolderSchema.safeParse(raw);
  if (!parsed.success || !isFresh(parsed.data.at, now, PENDING_FOLDER_MAX_AGE_MS)) {
    await browser.storage.session.remove(key).catch(() => {});
    return null;
  }

  return parsed.data;
}

export async function takeTabPendingFolder(
  tabId: number,
  conversationId: unknown,
  now = Date.now(),
): Promise<string | null> {
  const targetConversationId = ConversationIdSchema.parse(conversationId);
  const pending = await getTabPendingFolder(tabId, now);
  if (!pending) return null;

  if (targetConversationId === pending.fromId) return null;
  if (pending.knownIds.includes(targetConversationId)) return null;

  await browser.storage.session.remove(folderKey(tabId)).catch(() => {});
  return pending.folderId;
}

export async function clearTabPendingFolder(tabId: number): Promise<boolean> {
  await browser.storage.session.remove(folderKey(tabId)).catch(() => {});
  return true;
}

export async function clearTabHandoffs(tabId: number): Promise<void> {
  await browser.storage.session.remove([jumpKey(tabId), folderKey(tabId)]).catch(() => {});
}

export async function clearAllTabHandoffs(): Promise<void> {
  const session = browser.storage?.session;
  if (!session?.get || !session?.remove) return;
  try {
    const all = await session.get(null);
    const keys = Object.keys(all).filter(
      (key) =>
        key.startsWith(PENDING_JUMP_SESSION_PREFIX) ||
        key.startsWith(PENDING_FOLDER_SESSION_PREFIX),
    );
    if (keys.length > 0) {
      await session.remove(keys);
    }
  } catch {
    // Non-fatal: session storage may be unavailable in some contexts.
  }
}
