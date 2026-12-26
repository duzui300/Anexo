import type { DbCommand } from '@/data/commands';
import type { AnexoDb } from '@/data/schema';
import type { PendingFolderInput, PendingJumpInput } from '@/platform/handoffs';

export type RuntimeRequest =
  | { type: 'db:snapshot' }
  | { type: 'db:command'; command: DbCommand }
  | { type: 'db:backups:list' }
  | { type: 'db:backups:restore'; key: string }
  | { type: 'db:backups:delete'; key: string }
  | { type: 'db:backups:clear' }
  | { type: 'storage:bytesInUse' }
  | { type: 'ui:openCommandCenter' }
  | { type: 'ui:openOptions' }
  | { type: 'ai:test' }
  | { type: 'handoff:setPendingJump'; payload: PendingJumpInput }
  | { type: 'handoff:getPendingJump'; conversationId: string }
  | { type: 'handoff:takePendingJump'; conversationId: string }
  | { type: 'handoff:clearPendingJump' }
  | { type: 'handoff:setPendingFolder'; payload: PendingFolderInput }
  | { type: 'handoff:getPendingFolder' }
  | { type: 'handoff:takePendingFolder'; conversationId: string }
  | { type: 'handoff:clearPendingFolder' };

export type DbUpdateReason = 'update' | 'reset' | 'resetWorkspace';

export interface DbUpdatedMessage {
  type: 'db:updated';
  db: AnexoDb;
  reason?: DbUpdateReason;
}

export type RuntimeResult<T> = { ok: true; data: T } | { ok: false; error: string };

export interface SenderInfo {
  id?: string;
  url?: string;
  tab?: { id?: number; url?: string };
}
