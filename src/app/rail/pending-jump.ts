import {
  ConversationIdSchema,
  PendingJumpInputSchema,
  StoredPendingJumpSchema,
  type PendingJumpInput,
  type StoredPendingJump,
} from '@/platform/handoffs';
import { request } from '@/platform/messaging';

export async function setPendingJump(payload: PendingJumpInput): Promise<void> {
  const validated = PendingJumpInputSchema.parse(payload);
  await request<boolean>({ type: 'handoff:setPendingJump', payload: validated });
}

function parsePendingJump(raw: unknown, conversationId: string): StoredPendingJump | null {
  if (raw === null || raw === undefined) return null;
  const parsed = StoredPendingJumpSchema.safeParse(raw);
  if (!parsed.success) return null;
  if (parsed.data.conversationId !== conversationId) return null;
  return parsed.data;
}

export async function getPendingJump(conversationId: string): Promise<StoredPendingJump | null> {
  const validatedConversationId = ConversationIdSchema.parse(conversationId);
  const raw = await request<unknown>({
    type: 'handoff:getPendingJump',
    conversationId: validatedConversationId,
  });
  return parsePendingJump(raw, validatedConversationId);
}

export async function takePendingJump(conversationId: string): Promise<StoredPendingJump | null> {
  const validatedConversationId = ConversationIdSchema.parse(conversationId);
  const raw = await request<unknown>({
    type: 'handoff:takePendingJump',
    conversationId: validatedConversationId,
  });
  return parsePendingJump(raw, validatedConversationId);
}

export async function clearPendingJump(): Promise<void> {
  await request<boolean>({ type: 'handoff:clearPendingJump' });
}
