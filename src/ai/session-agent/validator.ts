import type { AnexoDb } from '@/data/schema';
import type { ConversationSummary } from '@/types/chatgpt';
import type { SessionAction } from './schema';

export interface SnapshotValidationScope {
  conversationIds: ReadonlySet<string>;
  folderIds: ReadonlySet<string>;
}

export interface ValidatedActionEntry {
  action: SessionAction;
  originalIndex: number;
}

export interface ValidatedSessionActions {
  actions: SessionAction[];
  entries: ValidatedActionEntry[];
  excludedConversationIds: string[];
  excludedFolderIds: string[];
}

export function buildSnapshotValidationScope(
  conversations: readonly Pick<ConversationSummary, 'id'>[],
  db: Pick<AnexoDb, 'folders'>,
): SnapshotValidationScope {
  return {
    conversationIds: new Set(conversations.map((conversation) => conversation.id)),
    folderIds: new Set(Object.keys(db.folders)),
  };
}

function filterConversationIds(
  ids: readonly string[],
  knownIds: ReadonlySet<string>,
  excluded: Set<string>,
): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const id of ids) {
    if (!knownIds.has(id)) {
      excluded.add(id);
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    kept.push(id);
  }
  return kept;
}

export function validateActionsAgainstSnapshot(
  actions: readonly SessionAction[],
  scope: SnapshotValidationScope,
): ValidatedSessionActions {
  const entries: ValidatedActionEntry[] = [];
  const excludedConversationIds = new Set<string>();
  const excludedFolderIds = new Set<string>();

  actions.forEach((action, originalIndex) => {
    switch (action.type) {
      case 'inspect_conversations': {
        const kept = filterConversationIds(
          action.conversationIds,
          scope.conversationIds,
          excludedConversationIds,
        );
        if (kept.length > 0) {
          entries.push({ action: { ...action, conversationIds: kept }, originalIndex });
        }
        break;
      }
      case 'create_folder': {
        entries.push({ action, originalIndex });
        break;
      }
      case 'rename_folder': {
        if (scope.folderIds.has(action.folderId)) {
          entries.push({ action, originalIndex });
        } else {
          excludedFolderIds.add(action.folderId);
        }
        break;
      }
      case 'delete_folder': {
        if (!scope.folderIds.has(action.folderId)) {
          excludedFolderIds.add(action.folderId);
          break;
        }
        let reassignToFolderId = action.reassignToFolderId;
        if (reassignToFolderId && !scope.folderIds.has(reassignToFolderId)) {
          excludedFolderIds.add(reassignToFolderId);
          reassignToFolderId = null;
        }
        entries.push({ action: { ...action, reassignToFolderId }, originalIndex });
        break;
      }
      case 'move_conversations': {
        const kept = filterConversationIds(
          action.conversationIds,
          scope.conversationIds,
          excludedConversationIds,
        );
        if (action.folderId && !scope.folderIds.has(action.folderId)) {
          excludedFolderIds.add(action.folderId);
          break;
        }
        if (kept.length > 0) {
          entries.push({ action: { ...action, conversationIds: kept }, originalIndex });
        }
        break;
      }
      case 'rename_conversation': {
        if (scope.conversationIds.has(action.conversationId)) {
          entries.push({ action, originalIndex });
        } else {
          excludedConversationIds.add(action.conversationId);
        }
        break;
      }
      case 'star_conversations':
      case 'archive_conversations':
      case 'delete_conversations': {
        const kept = filterConversationIds(
          action.conversationIds,
          scope.conversationIds,
          excludedConversationIds,
        );
        if (kept.length > 0) {
          entries.push({ action: { ...action, conversationIds: kept }, originalIndex });
        }
        break;
      }
    }
  });

  return {
    actions: entries.map((entry) => entry.action),
    entries,
    excludedConversationIds: Array.from(excludedConversationIds),
    excludedFolderIds: Array.from(excludedFolderIds),
  };
}
