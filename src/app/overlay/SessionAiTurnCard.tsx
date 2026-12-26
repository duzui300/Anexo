import { useState } from 'react';
import { Check, Eye, RotateCcw, Undo2 } from 'lucide-react';
import { isAiSettingsError } from '@/ai/errors';
import {
  actionRisk,
  buildSnapshotValidationScope,
  extractSessionAgentOutput,
  parseValidSessionActions,
  validateActionsAgainstSnapshot,
  type SessionAction,
  type SnapshotValidationScope,
} from '@/ai/session-agent';
import type { AiStreamState } from '@/ai/use-ai-stream';
import { defaultCheckedMap } from '@/app/overlay/session-ai-executor';
import type { AnexoDb } from '@/data/schema';
import { listFolderPaths } from '@/domain/session-board';
import { t } from '@/i18n';
import type { SessionAiTurn } from '@/stores/session-ai-store';
import type { ConversationSummary } from '@/types/chatgpt';
import { Markdown } from '@/ui/Markdown';

export interface SessionAiTurnLookup {
  titleById: ReadonlyMap<string, string>;
  folderNameById: ReadonlyMap<string, string>;
  folderPathById: ReadonlyMap<string, string>;
  conversationFolders: Readonly<Record<string, string>>;
  validationScope: SnapshotValidationScope;
}

export function buildSessionAiTurnLookup(
  conversations: readonly ConversationSummary[],
  db: AnexoDb,
): SessionAiTurnLookup {
  return {
    titleById: new Map(conversations.map((item) => [item.id, item.title])),
    folderNameById: new Map(Object.values(db.folders).map((folder) => [folder.id, folder.name])),
    folderPathById: new Map(
      listFolderPaths(db.folders).map((row) => [row.folder.id, row.fullPath]),
    ),
    conversationFolders: db.conversationFolders,
    validationScope: buildSnapshotValidationScope(conversations, db),
  };
}

const PREVIEW_TITLE_LIMIT = 3;

export function formatActionLabel(
  action: SessionAction,
  titleById: ReadonlyMap<string, string>,
  folderNameById: ReadonlyMap<string, string>,
): string {
  const nameOf = (id: string) => titleById.get(id) ?? id.slice(0, 8);
  const folderOf = (id: string) => folderNameById.get(id) ?? id.slice(0, 8);

  switch (action.type) {
    case 'inspect_conversations':
      return t('boardAi.actionInspect', { count: action.conversationIds.length });
    case 'create_folder':
      return action.parentFolderName
        ? t('boardAi.actionCreateSubfolder', {
            name: action.name,
            parent: action.parentFolderName,
          })
        : t('boardAi.actionCreateFolder', { name: action.name });
    case 'rename_folder':
      return t('boardAi.actionRenameFolder', {
        from: folderOf(action.folderId),
        to: action.name,
      });
    case 'delete_folder':
      return t('boardAi.actionDeleteFolder', { name: folderOf(action.folderId) });
    case 'move_conversations': {
      const target = action.folderId
        ? folderOf(action.folderId)
        : action.folderName
          ? action.folderName
          : t('sidebar.unfiled');
      return t('boardAi.actionMove', { count: action.conversationIds.length, folder: target });
    }
    case 'rename_conversation':
      return t('boardAi.actionRenameChat', {
        from: nameOf(action.conversationId),
        to: action.title,
      });
    case 'star_conversations':
      return t(action.starred ? 'boardAi.actionStar' : 'boardAi.actionUnstar', {
        count: action.conversationIds.length,
      });
    case 'archive_conversations':
      return t(action.archived ? 'boardAi.actionArchive' : 'boardAi.actionUnarchive', {
        count: action.conversationIds.length,
      });
    case 'delete_conversations':
      return t('boardAi.actionDeleteChats', { count: action.conversationIds.length });
  }
}

export function getMultiConversationIds(action: SessionAction): readonly string[] | null {
  switch (action.type) {
    case 'move_conversations':
    case 'star_conversations':
    case 'archive_conversations':
    case 'delete_conversations':
      return action.conversationIds;
    default:
      return null;
  }
}

export function formatExcludedNotice(convCount: number, folderCount: number): string | null {
  if (convCount === 0 && folderCount === 0) return null;
  if (convCount > 0 && folderCount === 0) {
    return convCount === 1
      ? t('boardAi.excludedChatOne')
      : t('boardAi.excludedChatMany', { count: convCount });
  }
  if (convCount === 0 && folderCount > 0) {
    return folderCount === 1
      ? t('boardAi.excludedFolderOne')
      : t('boardAi.excludedFolderMany', { count: folderCount });
  }
  return t('boardAi.excludedMixed', { count: convCount + folderCount });
}

export function formatMoreLabel(remaining: number, expanded: boolean): string {
  return expanded ? t('boardAi.showLess') : t('boardAi.more', { count: remaining });
}

interface InspectConsentCardProps {
  turnId: string;
  action: Extract<SessionAction, { type: 'inspect_conversations' }>;
  titleById: ReadonlyMap<string, string>;
  folderPathById: ReadonlyMap<string, string>;
  conversationFolders: Readonly<Record<string, string>>;
  excludedNotice?: string | null;
  inspectingTurn: string | null;
  streaming: boolean;
  onInspectChats: (turnId: string, conversationIds: readonly string[]) => void;
}

function InspectConsentCard({
  turnId,
  action,
  titleById,
  folderPathById,
  conversationFolders,
  excludedNotice,
  inspectingTurn,
  streaming,
  onInspectChats,
}: InspectConsentCardProps) {
  const [excludedIds, setExcludedIds] = useState<ReadonlySet<string>>(() => new Set());
  const selectedIds = action.conversationIds.filter((id) => !excludedIds.has(id));
  const disabled = Boolean(inspectingTurn) || streaming;

  return (
    <div className="ax-board-ai__plan ax-board-ai__inspect-card">
      <div className="ax-board-ai__plan-head">
        <span>{t('boardAi.inspectTitle', { count: action.conversationIds.length })}</span>
        <div className="ax-board-ai__plan-meta">
          {excludedNotice ? (
            <span className="ax-board-ai__plan-excluded">{excludedNotice}</span>
          ) : null}
          <span className="ax-board-ai__tag ax-board-ai__tag--read">{t('boardAi.inspectTag')}</span>
        </div>
      </div>

      {action.reason ? <p className="ax-board-ai__inspect-reason">{action.reason}</p> : null}

      <p className="ax-board-ai__inspect-notice">{t('boardAi.inspectNotice')}</p>

      <ul className="ax-board-ai__plan-list">
        {action.conversationIds.map((id) => {
          const chatTitle = titleById.get(id) ?? id.slice(0, 8);
          const folderId = conversationFolders[id] ?? null;
          const folderLabel = folderId
            ? (folderPathById.get(folderId) ?? t('sidebar.unfiled'))
            : t('sidebar.unfiled');
          const isChecked = !excludedIds.has(id);

          return (
            <li key={id} className="ax-board-ai__plan-item">
              <label className="ax-board-ai__plan-label">
                <input
                  type="checkbox"
                  checked={isChecked}
                  disabled={disabled}
                  onChange={(event) => {
                    const nextChecked = event.target.checked;
                    setExcludedIds((prev) => {
                      const next = new Set(prev);
                      if (nextChecked) next.delete(id);
                      else next.add(id);
                      return next;
                    });
                  }}
                />
                <span className="ax-board-ai__plan-text">{chatTitle}</span>
                <span className="ax-board-ai__inspect-folder" title={folderLabel}>
                  {folderLabel}
                </span>
              </label>
            </li>
          );
        })}
      </ul>

      <div className="ax-board-ai__plan-foot">
        <button
          type="button"
          className="ax-btn"
          disabled={selectedIds.length === 0 || disabled}
          onClick={() => onInspectChats(turnId, selectedIds)}
        >
          <Eye size={13} />
          {inspectingTurn === turnId
            ? t('boardAi.inspecting')
            : t('boardAi.inspectApprove', { count: selectedIds.length })}
        </button>
      </div>
    </div>
  );
}

export interface SessionAiTurnCardProps {
  turn: SessionAiTurn;
  lookup: SessionAiTurnLookup;
  checkedMap?: Record<number, boolean>;
  confirmDeleteTurn: string | null;
  executingTurn: string | null;
  inspectingTurn: string | null;
  streaming: boolean;
  canUndo: boolean;
  expandedPreviews: Readonly<Record<string, boolean>>;
  onTogglePreview: (previewKey: string) => void;
  onToggleAction: (
    turnId: string,
    actions: readonly SessionAction[],
    index: number,
    checked: boolean,
  ) => void;
  onInspectChats: (turnId: string, conversationIds: readonly string[]) => void;
  onApplyTurn: (turn: SessionAiTurn) => void;
  onUndoLocal: () => void;
}

export function SessionAiTurnCard({
  turn,
  lookup,
  checkedMap: storedCheckedMap,
  confirmDeleteTurn,
  executingTurn,
  inspectingTurn,
  streaming,
  canUndo,
  expandedPreviews,
  onTogglePreview,
  onToggleAction,
  onInspectChats,
  onApplyTurn,
  onUndoLocal,
}: SessionAiTurnCardProps) {
  const { titleById, folderNameById, folderPathById, conversationFolders, validationScope } =
    lookup;
  const actions = parseValidSessionActions(turn.actions);
  const validated = validateActionsAgainstSnapshot(actions, validationScope);
  const inspectActions = validated.entries
    .map(({ action }) => action)
    .filter(
      (action): action is Extract<SessionAction, { type: 'inspect_conversations' }> =>
        action.type === 'inspect_conversations',
    );
  const mutatingActions = validated.entries
    .filter(({ action }) => actionRisk(action) !== 'read')
    .map(({ action, originalIndex }) => ({ action, index: originalIndex }));
  const excludedNotice = formatExcludedNotice(
    validated.excludedConversationIds.length,
    validated.excludedFolderIds.length,
  );
  const checkedMap = storedCheckedMap ?? defaultCheckedMap(actions);
  const selectedCount = mutatingActions.filter(({ index }) => Boolean(checkedMap[index])).length;
  const isConfirmingDelete = confirmDeleteTurn === turn.id;
  const isTurnBusy = executingTurn === turn.id;
  const anyBusy = executingTurn !== null;

  return (
    <div className={`ax-sidechat__msg ax-sidechat__msg--${turn.role}`}>
      {turn.role === 'assistant' ? <Markdown text={turn.content} /> : <p>{turn.content}</p>}

      {inspectActions.map((action, idx) => (
        <InspectConsentCard
          key={`inspect-${idx}`}
          turnId={turn.id}
          action={action}
          titleById={titleById}
          folderPathById={folderPathById}
          conversationFolders={conversationFolders}
          excludedNotice={mutatingActions.length === 0 && idx === 0 ? excludedNotice : null}
          inspectingTurn={inspectingTurn}
          streaming={streaming}
          onInspectChats={onInspectChats}
        />
      ))}

      {mutatingActions.length === 0 && inspectActions.length === 0 && excludedNotice ? (
        <div className="ax-board-ai__plan-excluded">{excludedNotice}</div>
      ) : null}

      {mutatingActions.length > 0 ? (
        <div className="ax-board-ai__plan">
          <div className="ax-board-ai__plan-head">
            <span>{t('boardAi.planTitle', { count: mutatingActions.length })}</span>
            {excludedNotice || turn.truncated ? (
              <div className="ax-board-ai__plan-meta">
                {excludedNotice ? (
                  <span className="ax-board-ai__plan-excluded">{excludedNotice}</span>
                ) : null}
                {turn.truncated ? (
                  <span className="ax-board-ai__tag ax-board-ai__tag--warn">
                    {t('boardAi.truncated')}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>

          <ul className="ax-board-ai__plan-list">
            {mutatingActions.map(({ action, index }) => {
              const risk = actionRisk(action);
              const isChecked = Boolean(checkedMap[index]);
              const previewIds = getMultiConversationIds(action);
              const previewKey = `${turn.id}:${index}`;
              const isExpanded = Boolean(expandedPreviews[previewKey]);
              const visiblePreviewIds = previewIds
                ? isExpanded
                  ? previewIds
                  : previewIds.slice(0, PREVIEW_TITLE_LIMIT)
                : null;
              const hiddenCount = previewIds
                ? Math.max(0, previewIds.length - PREVIEW_TITLE_LIMIT)
                : 0;

              return (
                <li key={index} className="ax-board-ai__plan-item">
                  <label className="ax-board-ai__plan-label">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      disabled={anyBusy}
                      onChange={(event) =>
                        onToggleAction(turn.id, actions, index, event.target.checked)
                      }
                    />
                    <span className="ax-board-ai__plan-text">
                      {formatActionLabel(action, titleById, folderNameById)}
                    </span>
                    <span className={`ax-board-ai__tag ax-board-ai__tag--${risk}`}>
                      {t(
                        risk === 'local'
                          ? 'boardAi.riskLocal'
                          : risk === 'remote'
                            ? 'boardAi.riskRemote'
                            : 'boardAi.riskDestructive',
                      )}
                    </span>
                  </label>
                  {visiblePreviewIds && visiblePreviewIds.length > 0 ? (
                    <ul className="ax-board-ai__plan-previews">
                      {visiblePreviewIds.map((id) => {
                        const chatTitle = titleById.get(id) ?? id.slice(0, 8);
                        return (
                          <li key={id} className="ax-board-ai__plan-preview-item" title={chatTitle}>
                            {chatTitle}
                          </li>
                        );
                      })}
                      {hiddenCount > 0 ? (
                        <li>
                          <button
                            type="button"
                            className="ax-board-ai__plan-more"
                            aria-expanded={isExpanded}
                            onClick={() => onTogglePreview(previewKey)}
                          >
                            {formatMoreLabel(hiddenCount, isExpanded)}
                          </button>
                        </li>
                      ) : null}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>

          <div className="ax-board-ai__plan-foot">
            <button
              type="button"
              className={`ax-btn${isConfirmingDelete ? ' ax-btn--danger' : ' ax-btn--primary'}`}
              disabled={selectedCount === 0 || anyBusy}
              onClick={() => onApplyTurn(turn)}
            >
              <Check size={13} />
              {isTurnBusy
                ? t('boardAi.applying')
                : isConfirmingDelete
                  ? t('boardAi.confirmDelete')
                  : t('boardAi.applySelected', { count: selectedCount })}
            </button>
            {canUndo ? (
              <button type="button" className="ax-btn" disabled={anyBusy} onClick={onUndoLocal}>
                <Undo2 size={13} />
                {t('boardAi.undoLocal')}
              </button>
            ) : null}
          </div>

          {turn.appliedSummary ? (
            <div className="ax-board-ai__status">{turn.appliedSummary}</div>
          ) : null}
          {turn.appliedError ? <div className="ax-error">{turn.appliedError}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

export interface SessionAiStreamStatusProps {
  streaming: boolean;
  streamText: string;
  error: AiStreamState['error'];
  onRetry: () => void;
  onOpenSettings: () => void;
}

export function SessionAiStreamStatus({
  streaming,
  streamText,
  error,
  onRetry,
  onOpenSettings,
}: SessionAiStreamStatusProps) {
  const liveDisplayText = streaming ? extractSessionAgentOutput(streamText).displayText : '';
  return (
    <>
      {streaming ? (
        <div className="ax-sidechat__msg ax-sidechat__msg--assistant">
          {liveDisplayText ? (
            <Markdown text={liveDisplayText} />
          ) : (
            <span className="ax-sidechat__typing">{t('sidechat.thinking')}</span>
          )}
        </div>
      ) : null}

      {error ? (
        <div className="ax-stack">
          <div className="ax-error">{error.message}</div>
          <div className="ax-inline">
            <button type="button" className="ax-btn" onClick={onRetry}>
              <RotateCcw size={13} />
              {t('sidechat.retry')}
            </button>
            {isAiSettingsError(error.code) ? (
              <button type="button" className="ax-btn" onClick={onOpenSettings}>
                {t('sidechat.openSettings')}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
