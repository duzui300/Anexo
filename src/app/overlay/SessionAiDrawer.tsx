import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Sparkles, Square, Trash2, X } from 'lucide-react';
import {
  extractSessionAgentOutput,
  type LocalUndoCheckpoint,
  type SessionAction,
} from '@/ai/session-agent';
import { useAiStream } from '@/ai/use-ai-stream';
import {
  applyTurnActions as executeApplyTurnActions,
  buildSessionAgentRequest,
  defaultCheckedMap,
  inspectChats as executeInspectChats,
  undoLocalBatch as executeUndoLocalBatch,
} from '@/app/overlay/session-ai-executor';
import { SessionAiErrorBoundary } from '@/app/overlay/SessionAiErrorBoundary';
import {
  buildSessionAiTurnLookup,
  SessionAiStreamStatus,
  SessionAiTurnCard,
} from '@/app/overlay/SessionAiTurnCard';
import { getConversation, type ConversationPatch } from '@/chatgpt/conversations';
import { t } from '@/i18n';
import { request } from '@/platform/messaging';
import { dispatchAndCommit } from '@/stores/actions';
import { useDbStore, useSettings } from '@/stores/db-store';
import { useSessionAiStore, type SessionAiTurn } from '@/stores/session-ai-store';
import type { ConversationSummary } from '@/types/chatgpt';

export { defaultCheckedMap };

const STARTERS = [
  'boardAi.starterOrganize',
  'boardAi.starterCleanup',
  'boardAi.starterTitles',
  'boardAi.starterSummary',
] as const;

function makeId(): string {
  return `turn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export interface SessionAiDrawerProps {
  conversations: readonly ConversationSummary[];
  scopeLabel: string;
  onPatchConversation: (id: string, patch: ConversationPatch) => Promise<void>;
  onDeleteConversation: (id: string) => Promise<void>;
  onClose: () => void;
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
  const aiEnabled = settings.ai.enabled;
  const stream = useAiStream();
  const cancel = stream.cancel;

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

  const lookup = useMemo(() => buildSessionAiTurnLookup(conversations, db), [conversations, db]);

  const appendAssistantOutput = useCallback(
    (rawText: string) => {
      const parsed = extractSessionAgentOutput(rawText);
      const content =
        parsed.displayText || (parsed.actions.length > 0 ? t('boardAi.planReady') : '');
      if (!content && parsed.actions.length === 0) return;
      appendTurn(
        {
          id: makeId(),
          role: 'assistant',
          content,
          actions: parsed.actions.length > 0 ? parsed.actions : undefined,
          truncated: parsed.truncated,
        },
        parsed.actions.length > 0 ? defaultCheckedMap(parsed.actions) : undefined,
      );
    },
    [appendTurn],
  );

  useEffect(() => {
    if (aiEnabled) return;
    cancel();
    pendingRef.current = false;
    lastInstructionRef.current = null;
    clearSessionAi();
    setInput('');
    setConfirmDeleteTurn(null);
    setUndoSnapshot(null);
    setExpandedPreviews({});
  }, [aiEnabled, cancel, clearSessionAi]);

  useEffect(() => {
    if (stream.status !== 'done' || !pendingRef.current) return;
    pendingRef.current = false;
    appendAssistantOutput(stream.text);
  }, [stream.status, stream.text, appendAssistantOutput]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length, stream.text]);

  const openSettings = () => void request({ type: 'ui:openOptions' }).catch(() => {});

  const startTurn = (instruction: string, inspected?: string) => {
    lastInstructionRef.current = { instruction, inspected };
    pendingRef.current = true;
    stream.start(
      buildSessionAgentRequest({
        conversations,
        db,
        scopeLabel,
        messages,
        instruction,
        inspected,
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
    appendAssistantOutput(raw);
  };

  const clearHistory = () => {
    stream.cancel();
    pendingRef.current = false;
    lastInstructionRef.current = null;
    clearSessionAi();
    setConfirmDeleteTurn(null);
    setUndoSnapshot(null);
    setExpandedPreviews({});
  };

  const inspectChats = async (turnId: string, conversationIds: readonly string[]) => {
    if (inspectingTurn || stream.status === 'streaming') return;
    setInspectingTurn(turnId);
    try {
      await executeInspectChats(conversationIds, {
        getConversation,
        validationScope: lookup.validationScope,
        lastInstruction: lastInstructionRef.current?.instruction,
        startTurn,
      });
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
    busyRef.current = true;
    setExecutingTurn(turn.id);
    try {
      const result = await executeApplyTurnActions(
        { turn, checked: checkedByTurn[turn.id], confirmDeleteTurn, conversations },
        {
          getDb: () => useDbStore.getState().db,
          dispatch: dispatchAndCommit,
          onPatchConversation,
          onDeleteConversation,
        },
      );
      if (result.status === 'confirm_delete') return setConfirmDeleteTurn(turn.id);
      if (result.status === 'noop') return;
      setConfirmDeleteTurn(null);
      if (result.status === 'applied') {
        if (result.undoCheckpoint) {
          setUndoSnapshot({ turnId: turn.id, checkpoint: result.undoCheckpoint });
        }
        updateTurn(turn.id, {
          appliedSummary: result.appliedSummary,
          appliedError: result.appliedError,
        });
      } else {
        updateTurn(turn.id, { appliedError: result.appliedError });
      }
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
      const result = await executeUndoLocalBatch(checkpoint, {
        getDb: () => useDbStore.getState().db,
        dispatch: dispatchAndCommit,
      });
      setUndoSnapshot(null);
      updateTurn(turnId, { appliedSummary: result.appliedSummary });
    } finally {
      busyRef.current = false;
      setExecutingTurn(null);
    }
  };

  const streaming = stream.status === 'streaming';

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
          <button type="button" className="ax-btn" onClick={openSettings}>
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

            {messages.map((turn) => (
              <SessionAiTurnCard
                key={turn.id}
                turn={turn}
                lookup={lookup}
                checkedMap={checkedByTurn[turn.id]}
                confirmDeleteTurn={confirmDeleteTurn}
                executingTurn={executingTurn}
                inspectingTurn={inspectingTurn}
                streaming={streaming}
                canUndo={undoSnapshot?.turnId === turn.id}
                expandedPreviews={expandedPreviews}
                onTogglePreview={(key) =>
                  setExpandedPreviews((prev) => ({ ...prev, [key]: !prev[key] }))
                }
                onToggleAction={toggleAction}
                onInspectChats={(turnId, ids) => void inspectChats(turnId, ids)}
                onApplyTurn={(nextTurn) => void applyTurnActions(nextTurn)}
                onUndoLocal={() => void undoLocalBatch()}
              />
            ))}

            <SessionAiStreamStatus
              streaming={streaming}
              streamText={stream.text}
              error={stream.error}
              onRetry={() => {
                const last = lastInstructionRef.current;
                if (last) startTurn(last.instruction, last.inspected);
              }}
              onOpenSettings={openSettings}
            />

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
