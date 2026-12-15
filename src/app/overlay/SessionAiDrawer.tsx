import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowUp,
  Check,
  Eye,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  actionRisk,
  buildLocalUndoCommands,
  buildSessionSnapshot,
  compileLocalActionsToCommands,
  createLocalUndoCheckpoint,
  extractSessionAgentOutput,
  type LocalUndoCheckpoint,
  type SessionAction,
} from '@/ai/session-agent';
import { useAiStream } from '@/ai/use-ai-stream';
import { getConversation, type ConversationPatch } from '@/chatgpt/conversations';
import { t } from '@/i18n';
import { browser } from 'wxt/browser';
import { request } from '@/platform/messaging';
import { dispatchAndCommit } from '@/stores/actions';
import { useDbStore, useSettings } from '@/stores/db-store';
import type { ConversationSummary } from '@/types/chatgpt';
import { Markdown } from '@/ui/Markdown';

const STORAGE_KEY = 'anexo:sessionAiHistory';
const MAX_MESSAGES = 30;

async function readStoredHistory(): Promise<StoredHistory | undefined> {
  try {
    const local = browser?.storage?.local;
    if (local && typeof local.get === 'function') {
      const res = (await local.get(STORAGE_KEY)) as Record<string, unknown> | undefined;
      return res?.[STORAGE_KEY] as StoredHistory | undefined;
    }
  } catch {
    // Fall back to sessionStorage below.
  }
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw) as StoredHistory;
  } catch {
    // Ignore storage access errors.
  }
  return undefined;
}

async function writeStoredHistory(data: StoredHistory): Promise<void> {
  try {
    const local = browser?.storage?.local;
    if (local && typeof local.set === 'function') {
      await local.set({ [STORAGE_KEY]: data });
      return;
    }
  } catch {
    // Fall back to sessionStorage below.
  }
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore quota/access errors.
  }
}

async function removeStoredHistory(): Promise<void> {
  try {
    const local = browser?.storage?.local;
    if (local && typeof local.remove === 'function') {
      await local.remove(STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors.
  }
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage access errors.
  }
}

interface AiTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  actions?: SessionAction[];
  truncated?: boolean;
  appliedSummary?: string | null;
  appliedError?: string | null;
}

interface StoredHistory {
  messages: AiTurn[];
}

const STARTERS = [
  'boardAi.starterOrganize',
  'boardAi.starterCleanup',
  'boardAi.starterTitles',
  'boardAi.starterSummary',
] as const;

function makeId(): string {
  return `turn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function isStoredTurn(value: unknown): value is AiTurn {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.id === 'string' &&
    (rec.role === 'user' || rec.role === 'assistant') &&
    typeof rec.content === 'string'
  );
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

function defaultCheckedMap(actions: readonly SessionAction[]): Record<number, boolean> {
  const checked: Record<number, boolean> = {};
  actions.forEach((action, index) => {
    const risk = actionRisk(action);
    if (risk === 'local' || risk === 'remote') checked[index] = true;
    else if (risk === 'destructive') checked[index] = false;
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

  const [messages, setMessages] = useState<AiTurn[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [input, setInput] = useState('');
  const [checkedByTurn, setCheckedByTurn] = useState<Record<string, Record<number, boolean>>>({});
  const [confirmDeleteTurn, setConfirmDeleteTurn] = useState<string | null>(null);
  const [executingTurn, setExecutingTurn] = useState<string | null>(null);
  const [inspectingTurn, setInspectingTurn] = useState<string | null>(null);
  const [undoSnapshot, setUndoSnapshot] = useState<{
    turnId: string;
    checkpoint: LocalUndoCheckpoint;
  } | null>(null);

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

  useEffect(() => {
    let active = true;
    void readStoredHistory()
      .then((stored) => {
        if (!active) return;
        if (stored && Array.isArray(stored.messages)) {
          const valid = stored.messages.filter(isStoredTurn).slice(-MAX_MESSAGES);
          setMessages(valid);
          const initialChecked: Record<string, Record<number, boolean>> = {};
          for (const turn of valid) {
            if (turn.actions && turn.actions.length > 0) {
              initialChecked[turn.id] = defaultCheckedMap(turn.actions);
            }
          }
          setCheckedByTurn(initialChecked);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setHydrated(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const trimmed = messages.slice(-MAX_MESSAGES);
    void writeStoredHistory({ messages: trimmed });
  }, [hydrated, messages]);

  useEffect(() => {
    if (stream.status !== 'done' || !pendingRef.current) return;
    pendingRef.current = false;
    const parsed = extractSessionAgentOutput(stream.text);
    const turnId = makeId();
    const content = parsed.displayText || (parsed.actions.length > 0 ? t('boardAi.planReady') : '');
    if (content || parsed.actions.length > 0) {
      setMessages((prev) => [
        ...prev,
        {
          id: turnId,
          role: 'assistant',
          content,
          actions: parsed.actions.length > 0 ? parsed.actions : undefined,
          truncated: parsed.truncated,
        },
      ]);
      if (parsed.actions.length > 0) {
        setCheckedByTurn((prev) => ({
          ...prev,
          [turnId]: defaultCheckedMap(parsed.actions),
        }));
      }
    }
  }, [stream.status, stream.text]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length, stream.text]);

  const startTurn = (instruction: string, inspected?: string) => {
    const snapshot = buildSessionSnapshot(conversations, db, { scopeLabel });
    const history = messages.slice(-8).map((m) => ({ role: m.role, content: m.content }));
    lastInstructionRef.current = { instruction, inspected };
    pendingRef.current = true;
    stream.start({
      kind: 'sessionAgent',
      instruction,
      snapshot,
      inspected,
      history,
    });
  };

  const send = (value = input) => {
    const text = value.trim();
    if (!text || stream.status === 'streaming' || Boolean(inspectingTurn)) return;
    setInput('');
    setMessages((prev) => [...prev, { id: makeId(), role: 'user', content: text }]);
    startTurn(text);
  };

  const stop = () => {
    const raw = stream.text;
    stream.cancel();
    pendingRef.current = false;
    const parsed = extractSessionAgentOutput(raw);
    if (parsed.displayText || parsed.actions.length > 0) {
      const turnId = makeId();
      setMessages((prev) => [
        ...prev,
        {
          id: turnId,
          role: 'assistant',
          content: parsed.displayText || t('boardAi.planReady'),
          actions: parsed.actions.length > 0 ? parsed.actions : undefined,
          truncated: parsed.truncated,
        },
      ]);
      if (parsed.actions.length > 0) {
        setCheckedByTurn((prev) => ({ ...prev, [turnId]: defaultCheckedMap(parsed.actions) }));
      }
    }
  };

  const clearHistory = () => {
    stream.cancel();
    pendingRef.current = false;
    setMessages([]);
    setCheckedByTurn({});
    setConfirmDeleteTurn(null);
    setUndoSnapshot(null);
    void removeStoredHistory();
  };

  const inspectChats = async (turnId: string, conversationIds: readonly string[]) => {
    if (inspectingTurn || stream.status === 'streaming') return;
    setInspectingTurn(turnId);
    try {
      const excerpts: string[] = [];
      for (const id of conversationIds.slice(0, 5)) {
        try {
          const detail = await getConversation(id);
          if (!detail) continue;
          const preview = detail.messages
            .filter((msg) => msg.role === 'user' || msg.role === 'assistant')
            .slice(0, 4)
            .map((msg) => `${msg.role}: ${msg.text.replace(/\s+/g, ' ').slice(0, 260)}`)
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

  const toggleAction = (turnId: string, index: number, checked: boolean) => {
    setConfirmDeleteTurn(null);
    setCheckedByTurn((prev) => ({
      ...prev,
      [turnId]: { ...(prev[turnId] ?? {}), [index]: checked },
    }));
  };

  const applyTurnActions = async (turn: AiTurn) => {
    if (busyRef.current) return;
    const actions = turn.actions ?? [];
    const checked = checkedByTurn[turn.id] ?? {};
    const selected = actions.filter((action, index) => {
      const risk = actionRisk(action);
      return risk !== 'read' && Boolean(checked[index]);
    });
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

      setMessages((prev) =>
        prev.map((item) =>
          item.id === turn.id ? { ...item, appliedSummary, appliedError } : item,
        ),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : t('boardAi.applyFailed');
      setMessages((prev) =>
        prev.map((item) => (item.id === turn.id ? { ...item, appliedError: message } : item)),
      );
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
      setMessages((prev) =>
        prev.map((item) =>
          item.id === turnId ? { ...item, appliedSummary: t('boardAi.undone') } : item,
        ),
      );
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
              const actions = turn.actions ?? [];
              const inspectActions = actions.filter(
                (action): action is Extract<SessionAction, { type: 'inspect_conversations' }> =>
                  action.type === 'inspect_conversations',
              );
              const mutatingActions = actions
                .map((action, index) => ({ action, index }))
                .filter(({ action }) => actionRisk(action) !== 'read');
              const checkedMap = checkedByTurn[turn.id] ?? {};
              const selectedCount = mutatingActions.filter(({ index }) =>
                Boolean(checkedMap[index]),
              ).length;
              const isConfirmingDelete = confirmDeleteTurn === turn.id;
              const isTurnBusy = executingTurn === turn.id;
              const anyBusy = executingTurn !== null;

              return (
                <div
                  key={turn.id}
                  className={`ax-sidechat__msg ax-sidechat__msg--${turn.role}`}
                >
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

                  {mutatingActions.length > 0 ? (
                    <div className="ax-board-ai__plan">
                      <div className="ax-board-ai__plan-head">
                        <span>{t('boardAi.planTitle', { count: mutatingActions.length })}</span>
                        {turn.truncated ? (
                          <span className="ax-board-ai__tag ax-board-ai__tag--warn">
                            {t('boardAi.truncated')}
                          </span>
                        ) : null}
                      </div>

                      <ul className="ax-board-ai__plan-list">
                        {mutatingActions.map(({ action, index }) => {
                          const risk = actionRisk(action);
                          const isChecked = Boolean(checkedMap[index]);
                          return (
                            <li key={index} className="ax-board-ai__plan-item">
                              <label className="ax-board-ai__plan-label">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  disabled={anyBusy}
                                  onChange={(event) =>
                                    toggleAction(turn.id, index, event.target.checked)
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
