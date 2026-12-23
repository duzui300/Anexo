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

export async function takePendingJump(conversationId: string): Promise<StoredPendingJump | null> {
  const validatedConversationId = ConversationIdSchema.parse(conversationId);
  const raw = await request<unknown>({
    type: 'handoff:takePendingJump',
    conversationId: validatedConversationId,
  });
  if (raw === null || raw === undefined) return null;
  const parsed = StoredPendingJumpSchema.safeParse(raw);
  if (!parsed.success) return null;
  if (parsed.data.conversationId !== validatedConversationId) return null;
  return parsed.data;
}
