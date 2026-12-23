import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowUp, Check, Eye, RotateCcw, Sparkles, Square, Trash2, Undo2, X } from 'lucide-react';
import {
  actionRisk,
  buildLocalUndoCommands,
  buildSessionSnapshot,
  buildSnapshotValidationScope,
  compileLocalActionsToCommands,
  createLocalUndoCheckpoint,
  extractSessionAgentOutput,
  SessionActionSchema,
  validateActionsAgainstSnapshot,
  type LocalUndoCheckpoint,
  type SessionAction,
} from '@/ai/session-agent';
import { clipSemanticRequest } from '@/ai/types';
import { useAiStream } from '@/ai/use-ai-stream';
import { getConversation, type ConversationPatch } from '@/chatgpt/conversations';
import { groupConversationTurns } from '@/domain/tool-steps';
import { getLocale, t } from '@/i18n';
import { request } from '@/platform/messaging';
import { dispatchAndCommit } from '@/stores/actions';
import { useDbStore, useSettings } from '@/stores/db-store';
import { useSessionAiStore, type SessionAiTurn } from '@/stores/session-ai-store';
import type { ConversationSummary } from '@/types/chatgpt';
import { Markdown } from '@/ui/Markdown';

const STARTERS = [
  'boardAi.starterOrganize',
  'boardAi.starterCleanup',
  'boardAi.starterTitles',
  'boardAi.starterSummary',
] as const;

function makeId(): string {
  return `turn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function parseValidActions(actions: readonly unknown[] | undefined): SessionAction[] {
  if (!Array.isArray(actions)) return [];
  const valid: SessionAction[] = [];
  for (const item of actions) {
    const parsed = SessionActionSchema.safeParse(item);
    if (parsed.success) valid.push(parsed.data);
  }
  return valid;
}

function formatActionLabel(
  action: SessionAction,
  titleById: Map<string, string>,
  folderNameById: Map<string, string>,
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

const PREVIEW_TITLE_LIMIT = 3;

function getMultiConversationIds(action: SessionAction): readonly string[] | null {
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

function formatExcludedNotice(convCount: number, folderCount: number): string | null {
  if (convCount === 0 && folderCount === 0) return null;
  const zh = getLocale() === 'zh-CN';
  if (convCount > 0 && folderCount === 0) {
    return zh
      ? `已排除 ${convCount} 个未知对话 ID`
      : `${convCount} unknown chat ID${convCount === 1 ? '' : 's'} excluded`;
  }
  if (convCount === 0 && folderCount > 0) {
    return zh
      ? `已排除 ${folderCount} 个未知文件夹 ID`
      : `${folderCount} unknown folder ID${folderCount === 1 ? '' : 's'} excluded`;
  }
  const total = convCount + folderCount;
  return zh ? `已排除 ${total} 个未知 ID` : `${total} unknown IDs excluded`;
}

function formatMoreLabel(remaining: number, expanded: boolean): string {
  const zh = getLocale() === 'zh-CN';
  if (expanded) return zh ? '收起' : 'Show less';
  return zh ? `还有 ${remaining} 项` : `+${remaining} more`;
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

export interface SessionAiDrawerProps {
  conversations: readonly ConversationSummary[];
  scopeLabel: string;
  onPatchConversation: (id: string, patch: ConversationPatch) => Promise<void>;
  onDeleteConversation: (id: string) => Promise<void>;
  onClose: () => void;
}

class SessionAiErrorBoundary extends Component<
  { onClose: () => void; children: ReactNode },
  { hasError: boolean }
> {
  override state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <aside className="ax-board-ai" aria-label={t('boardAi.title')}>
          <div className="ax-board-ai__header">
            <div className="ax-board-ai__title">
              <Sparkles size={15} />
              <span>{t('boardAi.title')}</span>
            </div>
            <button
              type="button"
              className="ax-icon-btn"
              title={t('common.close')}
              aria-label={t('common.close')}
              onClick={this.props.onClose}
            >
              <X size={15} />
            </button>
          </div>
          <div className="ax-board-ai__disabled">
            <div className="ax-error">{t('boardAi.applyFailed')}</div>
            <button
              type="button"
              className="ax-btn"
              onClick={() => this.setState({ hasError: false })}
            >
              <RotateCcw size={13} />
              {t('sidechat.retry')}
            </button>
          </div>
        </aside>
      );
    }
    return this.props.children;
  }
}

export function SessionAiDrawer(props: SessionAiDrawerProps) {
  return (
    <SessionAiErrorBoundary onClose={props.onClose}>
      <SessionAiDrawerInner {...props} />
    </SessionAiErrorBoundary>
  );
}

function SessionAiDrawerInner({
  conversations,
  scopeLabel,
  onPatchConversation,
  onDeleteConversation,
  onClose,
}: SessionAiDrawerProps) {
  const db = useDbStore((state) => state.db);
  const settings = useSettings();
  const stream = useAiStream();

  const messages = useSessionAiStore((state) => state.messages);
  const checkedByTurn = useSessionAiStore((state) => state.checkedByTurn);
  const appendTurn = useSessionAiStore((state) => state.appendTurn);
  const updateTurn = useSessionAiStore((state) => state.updateTurn);
  const setChecked = useSessionAiStore((state) => state.setChecked);
  const clearSessionAi = useSessionAiStore((state) => state.clear);
  const [input, setInput] = useState('');
  const [confirmDeleteTurn, setConfirmDeleteTurn] = useState<string | null>(null);
  const [executingTurn, setExecutingTurn] = useState<string | null>(null);
  const [inspectingTurn, setInspectingTurn] = useState<string | null>(null);
  const [undoSnapshot, setUndoSnapshot] = useState<{
    turnId: string;
    checkpoint: LocalUndoCheckpoint;
  } | null>(null);
  const [expandedPreviews, setExpandedPreviews] = useState<Record<string, boolean>>({});

  const pendingRef = useRef(false);
  const busyRef = useRef(false);
  const lastInstructionRef = useRef<{ instruction: string; inspected?: string } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const titleById = useMemo(
    () => new Map(conversations.map((item) => [item.id, item.title])),
    [conversations],
  );
  const folderNameById = useMemo(
    () => new Map(Object.values(db.folders).map((folder) => [folder.id, folder.name])),
    [db.folders],
  );
  const validationScope = useMemo(
    () => buildSnapshotValidationScope(conversations, db),
    [conversations, db],
  );

  useEffect(() => {
    if (stream.status !== 'done' || !pendingRef.current) return;
    pendingRef.current = false;
    const parsed = extractSessionAgentOutput(stream.text);
    const turnId = makeId();
    const content = parsed.displayText || (parsed.actions.length > 0 ? t('boardAi.planReady') : '');
    if (content || parsed.actions.length > 0) {
      appendTurn(
        {
          id: turnId,
          role: 'assistant',
          content,
          actions: parsed.actions.length > 0 ? parsed.actions : undefined,
          truncated: parsed.truncated,
        },
        parsed.actions.length > 0 ? defaultCheckedMap(parsed.actions) : undefined,
      );
    }
  }, [stream.status, stream.text, appendTurn]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length, stream.text]);

  const startTurn = (instruction: string, inspected?: string) => {
    const snapshot = buildSessionSnapshot(conversations, db, { scopeLabel });
    const history = messages.slice(-8).map((m) => ({ role: m.role, content: m.content }));
    lastInstructionRef.current = { instruction, inspected };
    pendingRef.current = true;
    stream.start(
      clipSemanticRequest({
        kind: 'sessionAgent',
        instruction,
        snapshot,
        inspected,
        history,
      }),
    );
  };

  const send = (value = input) => {
    const text = value.trim();
    if (!text || stream.status === 'streaming' || Boolean(inspectingTurn)) return;
    setInput('');
    appendTurn({ id: makeId(), role: 'user', content: text });
    startTurn(text);
  };

  const stop = () => {
    const raw = stream.text;
    stream.cancel();
    pendingRef.current = false;
    const parsed = extractSessionAgentOutput(raw);
    if (parsed.displayText || parsed.actions.length > 0) {
      const turnId = makeId();
      appendTurn(
        {
          id: turnId,
          role: 'assistant',
          content: parsed.displayText || t('boardAi.planReady'),
          actions: parsed.actions.length > 0 ? parsed.actions : undefined,
          truncated: parsed.truncated,
        },
        parsed.actions.length > 0 ? defaultCheckedMap(parsed.actions) : undefined,
      );
    }
  };

  const clearHistory = () => {
    stream.cancel();
    pendingRef.current = false;
    clearSessionAi();
    setConfirmDeleteTurn(null);
    setUndoSnapshot(null);
    setExpandedPreviews({});
  };

  const inspectChats = async (turnId: string, conversationIds: readonly string[]) => {
    if (inspectingTurn || stream.status === 'streaming') return;
    const validIds = Array.from(
      new Set(conversationIds.filter((id) => validationScope.conversationIds.has(id))),
    ).slice(0, 5);
    if (validIds.length === 0) return;

    setInspectingTurn(turnId);
    try {
      const excerpts: string[] = [];
      for (const id of validIds) {
        try {
          const detail = await getConversation(id);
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
      const followUp = lastInstructionRef.current?.instruction ?? t('boardAi.continueAfterInspect');
      startTurn(followUp, excerpts.join('\n\n'));
    } finally {
      setInspectingTurn(null);
    }
  };

  const toggleAction = (
    turnId: string,
    actions: readonly SessionAction[],
    index: number,
    checked: boolean,
  ) => {
    setConfirmDeleteTurn(null);
    const base = checkedByTurn[turnId] ?? defaultCheckedMap(actions);
    setChecked(turnId, { ...base, [index]: checked });
  };

  const applyTurnActions = async (turn: SessionAiTurn) => {
    if (busyRef.current) return;
    const validActions = parseValidActions(turn.actions);
    const checked = checkedByTurn[turn.id] ?? defaultCheckedMap(validActions);
    const liveScope = buildSnapshotValidationScope(conversations, useDbStore.getState().db);
    const validated = validateActionsAgainstSnapshot(validActions, liveScope);
    const selected: SessionAction[] = [];
    for (const { action, originalIndex } of validated.entries) {
      if (!checked[originalIndex]) continue;
      if (actionRisk(action) !== 'read') {
        selected.push(action);
      }
    }
    if (selected.length === 0) return;

    const hasDelete = selected.some((action) => action.type === 'delete_conversations');
    if (hasDelete && confirmDeleteTurn !== turn.id) {
      setConfirmDeleteTurn(turn.id);
      return;
    }

    setConfirmDeleteTurn(null);
    busyRef.current = true;
    setExecutingTurn(turn.id);
    const summaryParts: string[] = [];
    let failedRemote = 0;

    try {
      const localActions = selected.filter((action) => actionRisk(action) === 'local');
      if (localActions.length > 0) {
        const snapshotBefore = structuredClone(useDbStore.getState().db);
        const compiled = compileLocalActionsToCommands(localActions, snapshotBefore);
        if (compiled.commands.length > 0) {
          const next = await dispatchAndCommit({ kind: 'batch', commands: compiled.commands });
          setUndoSnapshot({
            turnId: turn.id,
            checkpoint: createLocalUndoCheckpoint(snapshotBefore, next),
          });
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
            await onPatchConversation(action.conversationId, { title: action.title });
            remoteOk += 1;
          } catch {
            failedRemote += 1;
          }
        } else if (action.type === 'star_conversations') {
          for (const id of action.conversationIds) {
            try {
              await onPatchConversation(id, { isStarred: action.starred });
              remoteOk += 1;
            } catch {
              failedRemote += 1;
            }
          }
        } else if (action.type === 'archive_conversations') {
          for (const id of action.conversationIds) {
            try {
              await onPatchConversation(id, { isArchived: action.archived });
              remoteOk += 1;
            } catch {
              failedRemote += 1;
            }
          }
        } else if (action.type === 'delete_conversations') {
          for (const id of action.conversationIds) {
            try {
              await onDeleteConversation(id);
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

      updateTurn(turn.id, { appliedSummary, appliedError });
    } catch (error) {
      const message = error instanceof Error ? error.message : t('boardAi.applyFailed');
      updateTurn(turn.id, { appliedError: message });
    } finally {
      busyRef.current = false;
      setExecutingTurn(null);
    }
  };

  const undoLocalBatch = async () => {
    if (!undoSnapshot || busyRef.current) return;
    const { turnId, checkpoint } = undoSnapshot;
    busyRef.current = true;
    setExecutingTurn(turnId);
    try {
      const commands = buildLocalUndoCommands(checkpoint, useDbStore.getState().db);
      if (commands.length > 0) {
        await dispatchAndCommit({ kind: 'batch', commands });
      }
      setUndoSnapshot(null);
      updateTurn(turnId, { appliedSummary: t('boardAi.undone') });
    } finally {
      busyRef.current = false;
      setExecutingTurn(null);
    }
  };

  const streaming = stream.status === 'streaming';
  const liveDisplayText = streaming ? extractSessionAgentOutput(stream.text).displayText : '';

  return (
    <aside className="ax-board-ai" aria-label={t('boardAi.title')}>
      <div className="ax-board-ai__header">
        <div className="ax-board-ai__title">
          <Sparkles size={15} />
          <span>{t('boardAi.title')}</span>
        </div>
        <div className="ax-board-ai__header-actions">
          {messages.length > 0 ? (
            <button
              type="button"
              className="ax-icon-btn"
              title={t('boardAi.clear')}
              aria-label={t('boardAi.clear')}
              onClick={clearHistory}
            >
              <Trash2 size={14} />
            </button>
          ) : null}
          <button
            type="button"
            className="ax-icon-btn"
            title={t('common.close')}
            aria-label={t('common.close')}
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {!settings.ai.enabled ? (
        <div className="ax-board-ai__disabled">
          <div className="ax-empty">{t('sidechat.configure')}</div>
          <button
            type="button"
            className="ax-btn"
            onClick={() => void request({ type: 'ui:openOptions' }).catch(() => {})}
          >
            {t('sidechat.openSettings')}
          </button>
        </div>
      ) : (
        <>
          <div className="ax-board-ai__scope">
            {t('boardAi.scopeInfo', { scope: scopeLabel, count: conversations.length })}
          </div>

          <div className="ax-board-ai__thread">
            {messages.length === 0 && !streaming ? (
              <div className="ax-board-ai__welcome">
                <p className="ax-empty">{t('boardAi.empty')}</p>
                <div className="ax-board-ai__starters">
                  {STARTERS.map((key) => (
                    <button
                      key={key}
                      type="button"
                      className="ax-board-ai__starter"
                      onClick={() => send(t(key))}
                    >
                      {t(key)}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {messages.map((turn) => {
              const actions = parseValidActions(turn.actions);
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
              const checkedMap = checkedByTurn[turn.id] ?? defaultCheckedMap(actions);
              const selectedCount = mutatingActions.filter(({ index }) =>
                Boolean(checkedMap[index]),
              ).length;
              const isConfirmingDelete = confirmDeleteTurn === turn.id;
              const isTurnBusy = executingTurn === turn.id;
              const anyBusy = executingTurn !== null;

              return (
                <div key={turn.id} className={`ax-sidechat__msg ax-sidechat__msg--${turn.role}`}>
                  {turn.role === 'assistant' ? (
                    <Markdown text={turn.content} />
                  ) : (
                    <p>{turn.content}</p>
                  )}

                  {inspectActions.map((action, idx) => (
                    <div key={`inspect-${idx}`} className="ax-board-ai__inspect">
                      <button
                        type="button"
                        className="ax-btn"
                        disabled={Boolean(inspectingTurn) || streaming}
                        onClick={() => void inspectChats(turn.id, action.conversationIds)}
                      >
                        <Eye size={13} />
                        {inspectingTurn === turn.id
                          ? t('boardAi.inspecting')
                          : t('boardAi.actionInspect', { count: action.conversationIds.length })}
                      </button>
                    </div>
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
                                    toggleAction(turn.id, actions, index, event.target.checked)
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
                                      <li
                                        key={id}
                                        className="ax-board-ai__plan-preview-item"
                                        title={chatTitle}
                                      >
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
                                        onClick={() =>
                                          setExpandedPreviews((prev) => ({
                                            ...prev,
                                            [previewKey]: !isExpanded,
                                          }))
                                        }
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
                          onClick={() => void applyTurnActions(turn)}
                        >
                          <Check size={13} />
                          {isTurnBusy
                            ? t('boardAi.applying')
                            : isConfirmingDelete
                              ? t('boardAi.confirmDelete')
                              : t('boardAi.applySelected', { count: selectedCount })}
                        </button>
                        {undoSnapshot?.turnId === turn.id ? (
                          <button
                            type="button"
                            className="ax-btn"
                            disabled={anyBusy}
                            onClick={() => void undoLocalBatch()}
                          >
                            <Undo2 size={13} />
                            {t('boardAi.undoLocal')}
                          </button>
                        ) : null}
                      </div>

                      {turn.appliedSummary ? (
                        <div className="ax-board-ai__status">{turn.appliedSummary}</div>
                      ) : null}
                      {turn.appliedError ? (
                        <div className="ax-error">{turn.appliedError}</div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}

            {streaming ? (
              <div className="ax-sidechat__msg ax-sidechat__msg--assistant">
                {liveDisplayText ? (
                  <Markdown text={liveDisplayText} />
                ) : (
                  <span className="ax-sidechat__typing">{t('sidechat.thinking')}</span>
                )}
              </div>
            ) : null}

            {stream.error ? (
              <div className="ax-stack">
                <div className="ax-error">{stream.error.message}</div>
                <div className="ax-inline">
                  <button
                    type="button"
                    className="ax-btn"
                    onClick={() => {
                      const last = lastInstructionRef.current;
                      if (last) startTurn(last.instruction, last.inspected);
                    }}
                  >
                    <RotateCcw size={13} />
                    {t('sidechat.retry')}
                  </button>
                  {stream.error.code === 'not_configured' ||
                  stream.error.code === 'host_permission_required' ? (
                    <button
                      type="button"
                      className="ax-btn"
                      onClick={() => void request({ type: 'ui:openOptions' }).catch(() => {})}
                    >
                      {t('sidechat.openSettings')}
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div ref={endRef} />
          </div>

          <form
            className="ax-board-ai__composer"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            <textarea
              className="ax-input ax-board-ai__input"
              rows={2}
              value={input}
              placeholder={t('boardAi.placeholder')}
              aria-label={t('boardAi.placeholder')}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  send();
                }
              }}
            />
            {streaming ? (
              <button
                type="button"
                className="ax-icon-btn ax-board-ai__send"
                aria-label={t('common.stop')}
                title={t('common.stop')}
                onClick={stop}
              >
                <Square size={14} />
              </button>
            ) : (
              <button
                type="submit"
                className="ax-icon-btn ax-board-ai__send"
                disabled={!input.trim() || Boolean(inspectingTurn)}
                aria-label={t('boardAi.send')}
                title={t('boardAi.send')}
              >
                <ArrowUp size={15} />
              </button>
            )}
          </form>
        </>
      )}
    </aside>
  );
}
