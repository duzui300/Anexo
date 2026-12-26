import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  ChevronUp,
  Code2,
  Globe,
  StickyNote,
  Terminal,
  Wrench,
} from 'lucide-react';
import type { ConversationMessage } from '@/types/chatgpt';
import { stripMarkdownToPlainText } from '@/chatgpt/text-range';
import { useCurrentConversationId } from '@/chatgpt/use-current-conversation';
import { useConversationDetail } from '@/features/conversations/hooks';
import { newId } from '@/domain/id';
import { groupConversationTurns, type ToolStep } from '@/domain/tool-steps';
import { t } from '@/i18n';
import { dispatchAndCommit, updateSettings } from '@/stores/actions';
import { useDbStore, useSettings } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import { runRailJump } from './jump-controller';
import { useActiveTurn } from './use-active-turn';

const MANUAL_SCROLL_COOLDOWN_MS = 1_500;
const PROGRAMMATIC_SCROLL_GUARD_MS = 400;
const MAX_ANCHOR_RAW_LENGTH = 8_000;

function preview(text: string, length = 140): string {
  return text
    .slice(0, Math.max(length * 4, 1_000))
    .replace(/```[a-z]*\n?/gi, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, length);
}

function roleOf(message: ConversationMessage): 'user' | 'assistant' {
  return message.role === 'user' ? 'user' : 'assistant';
}

function ToolStepIcon({ step }: { step: ToolStep }) {
  const normalized = step.toolName.toLowerCase();
  if (
    normalized.includes('web') ||
    normalized.includes('browser') ||
    normalized.includes('search')
  ) {
    return <Globe size={11} className="ax-tool-step__icon" />;
  }
  if (normalized.includes('python') || normalized.includes('code')) {
    return <Terminal size={11} className="ax-tool-step__icon" />;
  }
  return <Wrench size={11} className="ax-tool-step__icon" />;
}

export function MinimapPanel() {
  const conversationId = useCurrentConversationId();
  const detail = useConversationDetail(conversationId);
  const settings = useSettings();
  const db = useDbStore((state) => state.db);
  const openNoteTarget = useUiStore((state) => state.openNoteTarget);
  const jumpFeedback = useUiStore((state) => state.jumpFeedback);
  const clearJumpFeedback = useUiStore((state) => state.clearJumpFeedback);
  const [query, setQuery] = useState('');
  const [toolsOnly, setToolsOnly] = useState(false);
  const [expandedTurns, setExpandedTurns] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const minimapRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const isHoveredRef = useRef(false);
  const isFocusedRef = useRef(false);
  const manualScrollUntilRef = useRef(0);
  const programmaticScrollUntilRef = useRef(0);

  useEffect(() => {
    setQuery('');
    setToolsOnly(false);
    setExpandedTurns(new Set());
    setError(null);
    isHoveredRef.current = false;
    isFocusedRef.current = false;
    manualScrollUntilRef.current = 0;
    clearJumpFeedback();
  }, [conversationId, clearJumpFeedback]);

  useEffect(() => {
    const railBody = minimapRef.current?.closest<HTMLElement>('.ax-rail__body');
    if (!railBody) return;

    const handleRailBodyScroll = () => {
      if (Date.now() >= programmaticScrollUntilRef.current) {
        manualScrollUntilRef.current = Date.now() + MANUAL_SCROLL_COOLDOWN_MS;
      }
    };

    railBody.addEventListener('scroll', handleRailBodyScroll, { passive: true });
    return () => {
      railBody.removeEventListener('scroll', handleRailBodyScroll);
    };
  }, [conversationId]);

  const turns = useMemo(() => groupConversationTurns(detail.data?.messages ?? []), [detail.data]);
  const previews = useMemo(
    () =>
      turns.map(({ message }) => ({
        short: preview(message.text),
        title: preview(message.text, 300),
      })),
    [turns],
  );
  const title = detail.data?.title ?? null;

  const bookmarksByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const bookmark of Object.values(db.bookmarks)) {
      if (bookmark.conversationId !== conversationId) continue;
      map.set(bookmark.messageId ?? `index:${bookmark.messageIndex}`, bookmark.id);
    }
    return map;
  }, [db.bookmarks, conversationId]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return turns.filter((turn) => {
      if (settings.ui.minimapDepth === 'prompts' && turn.role !== 'user') return false;
      if (settings.ui.minimapCodeOnly && !/```|\bcode\b/i.test(turn.message.text)) return false;
      if (toolsOnly && turn.toolSteps.length === 0) return false;
      if (!needle) return true;
      const toolHaystack = turn.toolSteps
        .map((step) => `${step.label} ${step.toolName} ${step.summary} ${step.text}`)
        .join(' ');
      return `${turn.index + 1} ${turn.message.text} ${toolHaystack}`
        .toLowerCase()
        .includes(needle);
    });
  }, [turns, query, settings.ui.minimapDepth, settings.ui.minimapCodeOnly, toolsOnly]);

  const { activeTurnIndex, isJumpingRef, notifyJumpStart, notifyJumpEnd } = useActiveTurn(
    conversationId,
    turns,
  );

  const activeRowKey = useMemo(() => {
    if (activeTurnIndex === null || filtered.length === 0) return null;
    let candidate: (typeof filtered)[number] | null = null;
    for (const turn of filtered) {
      if (turn.index === activeTurnIndex) {
        candidate = turn;
        break;
      }
      if (turn.index < activeTurnIndex) {
        candidate = turn;
      } else {
        break;
      }
    }
    return candidate ? `${candidate.message.id || candidate.index}` : null;
  }, [activeTurnIndex, filtered]);

  useEffect(() => {
    if (!activeRowKey) return;
    if (isHoveredRef.current || isFocusedRef.current || isJumpingRef.current) return;
    if (Date.now() < manualScrollUntilRef.current) return;

    const row = rowRefs.current.get(activeRowKey);
    if (!row || typeof row.scrollIntoView !== 'function') return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    programmaticScrollUntilRef.current = Date.now() + PROGRAMMATIC_SCROLL_GUARD_MS;
    row.scrollIntoView({
      block: 'nearest',
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });
  }, [activeRowKey, isJumpingRef]);

  const toggleExpanded = (key: string) => {
    setExpandedTurns((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const bookmarkKey = (message: ConversationMessage, index: number): string =>
    message.id || `index:${index}`;

  const toggleBookmark = async (message: ConversationMessage, index: number) => {
    if (!conversationId) return;
    const key = bookmarkKey(message, index);
    const existing = bookmarksByKey.get(key) ?? bookmarksByKey.get(`index:${index}`);
    try {
      setError(null);
      if (existing) {
        await dispatchAndCommit({ kind: 'bookmark/remove', id: existing });
        return;
      }
      await dispatchAndCommit({
        kind: 'bookmark/add',
        bookmark: {
          id: newId('bookmark'),
          conversationId,
          messageId: message.id || null,
          messageIndex: index,
          role: roleOf(message),
          preview: message.text.slice(0, 500),
          conversationTitle: title ? title.slice(0, 300) : null,
          createdAt: Date.now(),
        },
      });
    } catch (bookmarkError) {
      setError(bookmarkError instanceof Error ? bookmarkError.message : String(bookmarkError));
    }
  };

  const addNote = (message: ConversationMessage, index: number) => {
    if (!conversationId) return;
    openNoteTarget({
      conversationId,
      conversationTitle: title,
      messageId: message.id || null,
      messageIndex: index,
      role: roleOf(message),
      anchorText: null,
      previewText: stripMarkdownToPlainText(message.text.slice(0, MAX_ANCHOR_RAW_LENGTH)).slice(
        0,
        300,
      ),
    });
    void updateSettings({ ui: { railTab: 'notes', railOpen: true } }).catch(() => {});
  };

  const handleJump = (message: ConversationMessage, index: number, role: 'user' | 'assistant') => {
    setError(null);
    notifyJumpStart(index);
    void runRailJump({
      target: {
        messageId: message.id,
        index,
        total: turns.length,
        preview: message.text,
        role,
      },
      conversationId,
      source: 'minimap',
    }).then((outcome) => {
      notifyJumpEnd(outcome);
    });
  };

  const jumpError =
    jumpFeedback &&
    jumpFeedback.conversationId === conversationId &&
    (jumpFeedback.source === 'minimap' || jumpFeedback.source === 'handoff')
      ? jumpFeedback.message
      : null;
  const visibleError = error ?? jumpError;

  if (!conversationId) {
    return <div className="ax-empty">{t('rail.minimapEmpty')}</div>;
  }

  return (
    <div ref={minimapRef} className="ax-minimap">
      <div className="ax-inline ax-rail__toolbar">
        <input
          className="ax-input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('rail.filter')}
          aria-label={t('rail.filter')}
        />
      </div>

      <div className="ax-inline ax-rail__toolbar">
        <button
          type="button"
          className="ax-subtab"
          data-active={settings.ui.minimapDepth === 'prompts'}
          onClick={() => void updateSettings({ ui: { minimapDepth: 'prompts' } })}
        >
          {t('rail.viewPrompts')}
        </button>
        <button
          type="button"
          className="ax-subtab"
          data-active={settings.ui.minimapDepth === 'all'}
          onClick={() => void updateSettings({ ui: { minimapDepth: 'all' } })}
        >
          {t('rail.all')}
        </button>
        <button
          type="button"
          className="ax-subtab"
          data-active={settings.ui.minimapCodeOnly}
          onClick={() =>
            void updateSettings({ ui: { minimapCodeOnly: !settings.ui.minimapCodeOnly } })
          }
        >
          <Code2 size={12} />
          {t('rail.code')}
        </button>
        <button
          type="button"
          className="ax-subtab"
          data-active={toolsOnly}
          aria-pressed={toolsOnly}
          onClick={() => setToolsOnly((value) => !value)}
        >
          <Wrench size={12} />
          {t('rail.tools')}
        </button>
      </div>

      {detail.isLoading ? <div className="ax-empty">{t('rail.minimapLoading')}</div> : null}
      {detail.error ? (
        <div className="ax-error">
          {detail.error instanceof Error ? detail.error.message : String(detail.error)}
        </div>
      ) : null}
      {visibleError ? (
        <div className="ax-error" role="alert">
          {visibleError}
        </div>
      ) : null}

      {!detail.isLoading && !detail.error && filtered.length === 0 ? (
        <div className="ax-empty">{t('rail.minimapHint')}</div>
      ) : null}

      <div
        className="ax-outline"
        onMouseEnter={() => {
          isHoveredRef.current = true;
        }}
        onMouseLeave={() => {
          isHoveredRef.current = false;
        }}
        onFocus={() => {
          isFocusedRef.current = true;
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            isFocusedRef.current = false;
          }
        }}
        onWheel={() => {
          manualScrollUntilRef.current = Date.now() + MANUAL_SCROLL_COOLDOWN_MS;
        }}
      >
        {filtered.map(({ message, index, role, toolSteps }) => {
          const rowKey = `${message.id || index}`;
          const isActive = rowKey === activeRowKey;
          const bookmarked =
            bookmarksByKey.has(bookmarkKey(message, index)) || bookmarksByKey.has(`index:${index}`);
          const hasTools = toolSteps.length > 0;
          const expanded = hasTools && expandedTurns.has(rowKey);
          const toolCountLabel =
            toolSteps.length === 1
              ? t('rail.toolStepSingular', { count: toolSteps.length })
              : t('rail.toolStepPlural', { count: toolSteps.length });
          return (
            <div
              key={rowKey}
              ref={(node) => {
                if (node) rowRefs.current.set(rowKey, node);
                else rowRefs.current.delete(rowKey);
              }}
              className="ax-outline-row ax-outline-row--turn"
              data-role={role}
              data-expanded={expanded}
              data-active={isActive ? 'true' : undefined}
              aria-current={isActive ? 'location' : undefined}
            >
              <div className="ax-outline-row__top">
                <button
                  type="button"
                  className="ax-outline-row__main"
                  title={previews[index]?.title ?? ''}
                  onClick={() => handleJump(message, index, role)}
                >
                  <span className="ax-outline-row__index">{index + 1}</span>
                  <span className="ax-outline-row__text">{previews[index]?.short ?? ''}</span>
                </button>
                {settings.features.bookmarks || settings.features.notes ? (
                  <div className="ax-outline-row__actions">
                    {settings.features.bookmarks ? (
                      <button
                        type="button"
                        className="ax-icon-btn"
                        title={bookmarked ? t('rail.removeBookmark') : t('rail.addBookmark')}
                        aria-label={bookmarked ? t('rail.removeBookmark') : t('rail.addBookmark')}
                        onClick={() => void toggleBookmark(message, index)}
                      >
                        {bookmarked ? <BookmarkCheck size={13} /> : <Bookmark size={13} />}
                      </button>
                    ) : null}
                    {settings.features.notes ? (
                      <button
                        type="button"
                        className="ax-icon-btn"
                        title={t('rail.addNote')}
                        aria-label={t('rail.addNote')}
                        onClick={() => addNote(message, index)}
                      >
                        <StickyNote size={13} />
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {hasTools ? (
                <div className="ax-outline-row__tools">
                  <button
                    type="button"
                    className="ax-tool-pill"
                    data-expanded={expanded}
                    aria-expanded={expanded}
                    aria-label={`${expanded ? t('rail.collapseTools') : t('rail.expandTools')}: ${toolCountLabel}`}
                    onClick={() => toggleExpanded(rowKey)}
                  >
                    {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                    <span>{toolCountLabel}</span>
                  </button>
                  {expanded ? (
                    <ul className="ax-tool-steps" aria-label={toolCountLabel}>
                      {toolSteps.map((step) => (
                        <li
                          key={step.id}
                          className="ax-tool-step"
                          title={`${step.label} · ${step.summary}`}
                        >
                          <ToolStepIcon step={step} />
                          <span className="ax-tool-step__label">
                            <strong>{step.label}</strong>
                            {step.summary ? ` · ${step.summary}` : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
