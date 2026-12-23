import {
  actionRisk,
  buildLocalUndoCommands,
  buildSessionSnapshot,
  buildSnapshotValidationScope,
  compileLocalActionsToCommands,
  createLocalUndoCheckpoint,
  parseValidSessionActions,
  validateActionsAgainstSnapshot,
  type LocalUndoCheckpoint,
  type SessionAction,
  type SnapshotValidationScope,
} from '@/ai/session-agent';
import { clipSemanticRequest, type AiSemanticRequest } from '@/ai/types';
import type { ConversationPatch } from '@/chatgpt/conversations';
import type { DbCommand } from '@/data/commands';
import type { AnexoDb } from '@/data/schema';
import { groupConversationTurns } from '@/domain/tool-steps';
import { t } from '@/i18n';
import type { SessionAiTurn } from '@/stores/session-ai-store';
import type { ConversationDetail, ConversationSummary } from '@/types/chatgpt';

export function buildSessionAgentRequest(params: {
  conversations: readonly ConversationSummary[];
  db: AnexoDb;
  scopeLabel: string;
  messages: readonly SessionAiTurn[];
  instruction: string;
  inspected?: string;
}): AiSemanticRequest {
  const snapshot = buildSessionSnapshot(params.conversations, params.db, {
    scopeLabel: params.scopeLabel,
  });
  const history = params.messages.slice(-8).map((m) => ({ role: m.role, content: m.content }));
  return clipSemanticRequest({
    kind: 'sessionAgent',
    instruction: params.instruction,
    snapshot,
    inspected: params.inspected,
    history,
  });
}

export function defaultCheckedMap(actions: readonly SessionAction[]): Record<number, boolean> {
  const checked: Record<number, boolean> = {};
  actions.forEach((action, index) => {
    const risk = actionRisk(action);
    if (risk === 'local') checked[index] = true;
    else if (risk === 'remote' || risk === 'destructive') checked[index] = false;
  });
  return checked;
}

export interface InspectChatsDeps {
  getConversation: (id: string) => Promise<ConversationDetail | null>;
  validationScope: SnapshotValidationScope;
  lastInstruction?: string;
  startTurn: (instruction: string, inspected: string) => void;
}

export async function inspectChats(
  conversationIds: readonly string[],
  deps: InspectChatsDeps,
): Promise<boolean> {
  const validIds = Array.from(
    new Set(conversationIds.filter((id) => deps.validationScope.conversationIds.has(id))),
  ).slice(0, 5);
  if (validIds.length === 0) return false;

  const excerpts: string[] = [];
  for (const id of validIds) {
    try {
      const detail = await deps.getConversation(id);
      if (!detail) continue;
      const preview = groupConversationTurns(detail.messages)
        .slice(0, 4)
        .map((turn) => `${turn.role}: ${turn.message.text.replace(/\s+/g, ' ').slice(0, 260)}`)
        .join('\n');
      excerpts.push(`### id="${detail.id}" title=${JSON.stringify(detail.title)}\n${preview}`);
    } catch {
      excerpts.push(`### id="${id}" (failed to fetch)`);
    }
  }
  const followUp = deps.lastInstruction ?? t('boardAi.continueAfterInspect');
  deps.startTurn(followUp, excerpts.join('\n\n'));
  return true;
}

export interface ApplyTurnActionsParams {
  turn: SessionAiTurn;
  checked?: Record<number, boolean>;
  confirmDeleteTurn: string | null;
  conversations: readonly ConversationSummary[];
}

export interface ApplyTurnActionsDeps {
  getDb: () => AnexoDb;
  dispatch: (command: DbCommand) => Promise<AnexoDb>;
  onPatchConversation: (id: string, patch: ConversationPatch) => Promise<void>;
  onDeleteConversation: (id: string) => Promise<void>;
}

export type ApplyTurnActionsResult =
  | { status: 'noop' }
  | { status: 'confirm_delete' }
  | {
      status: 'applied';
      appliedSummary: string;
      appliedError: string | null;
      undoCheckpoint?: LocalUndoCheckpoint;
    }
  | { status: 'error'; appliedError: string };

export async function applyTurnActions(
  params: ApplyTurnActionsParams,
  deps: ApplyTurnActionsDeps,
): Promise<ApplyTurnActionsResult> {
  const validActions = parseValidSessionActions(params.turn.actions);
  const checked = params.checked ?? defaultCheckedMap(validActions);
  const liveScope = buildSnapshotValidationScope(params.conversations, deps.getDb());
  const validated = validateActionsAgainstSnapshot(validActions, liveScope);
  const selected: SessionAction[] = [];
  for (const { action, originalIndex } of validated.entries) {
    if (!checked[originalIndex]) continue;
    if (actionRisk(action) !== 'read') {
      selected.push(action);
    }
  }
  if (selected.length === 0) return { status: 'noop' };

  const hasDelete = selected.some((action) => action.type === 'delete_conversations');
  if (hasDelete && params.confirmDeleteTurn !== params.turn.id) {
    return { status: 'confirm_delete' };
  }

  const summaryParts: string[] = [];
  let failedRemote = 0;
  let undoCheckpoint: LocalUndoCheckpoint | undefined;

  try {
    const localActions = selected.filter((action) => actionRisk(action) === 'local');
    if (localActions.length > 0) {
      const snapshotBefore = structuredClone(deps.getDb());
      const compiled = compileLocalActionsToCommands(localActions, snapshotBefore);
      if (compiled.commands.length > 0) {
        const next = await deps.dispatch({ kind: 'batch', commands: compiled.commands });
        undoCheckpoint = createLocalUndoCheckpoint(snapshotBefore, next);
        const localCount =
          compiled.createdFolders +
          compiled.renamedFolders +
          compiled.deletedFolders +
          compiled.movedConversations;
        if (localCount > 0) {
          summaryParts.push(t('boardAi.appliedLocal', { count: localCount }));
        }
      }
    }

    const remoteActions = selected.filter((action) => {
      const risk = actionRisk(action);
      return risk === 'remote' || risk === 'destructive';
    });
    let remoteOk = 0;
    for (const action of remoteActions) {
      if (action.type === 'rename_conversation') {
        try {
          await deps.onPatchConversation(action.conversationId, { title: action.title });
          remoteOk += 1;
        } catch {
          failedRemote += 1;
        }
      } else if (action.type === 'star_conversations') {
        for (const id of action.conversationIds) {
          try {
            await deps.onPatchConversation(id, { isStarred: action.starred });
            remoteOk += 1;
          } catch {
            failedRemote += 1;
          }
        }
      } else if (action.type === 'archive_conversations') {
        for (const id of action.conversationIds) {
          try {
            await deps.onPatchConversation(id, { isArchived: action.archived });
            remoteOk += 1;
          } catch {
            failedRemote += 1;
          }
        }
      } else if (action.type === 'delete_conversations') {
        for (const id of action.conversationIds) {
          try {
            await deps.onDeleteConversation(id);
            remoteOk += 1;
          } catch {
            failedRemote += 1;
          }
        }
      }
    }

    if (remoteOk > 0) {
      summaryParts.push(t('boardAi.appliedRemote', { count: remoteOk }));
    }

    const appliedSummary =
      summaryParts.length > 0 ? summaryParts.join(' · ') : t('boardAi.nothingChanged');
    const appliedError =
      failedRemote > 0 ? t('boardAi.partialFailure', { count: failedRemote }) : null;

    return { status: 'applied', appliedSummary, appliedError, undoCheckpoint };
  } catch (error) {
    const appliedError = error instanceof Error ? error.message : t('boardAi.applyFailed');
    return { status: 'error', appliedError };
  }
}

export interface UndoLocalBatchDeps {
  getDb: () => AnexoDb;
  dispatch: (command: DbCommand) => Promise<AnexoDb>;
}

export async function undoLocalBatch(
  checkpoint: LocalUndoCheckpoint,
  deps: UndoLocalBatchDeps,
): Promise<{ appliedSummary: string }> {
  const commands = buildLocalUndoCommands(checkpoint, deps.getDb());
  if (commands.length > 0) {
    await deps.dispatch({ kind: 'batch', commands });
  }
  return { appliedSummary: t('boardAi.undone') };
}
