import { useEffect, useRef, useState } from 'react';
import { Bookmark, BookmarkCheck, Copy, Sparkles, StickyNote } from 'lucide-react';
import {
  findMessageHost,
  getMessageId,
  getMessageNodes,
  getMessageRole,
  getTurnIndex,
} from '@/chatgpt/selectors';
import { captureAnchorContext } from '@/chatgpt/text-range';
import { useCurrentConversationId } from '@/chatgpt/use-current-conversation';
import type { MessageRole } from '@/data/schema';
import { isNotesInteractive } from '@/domain/feature-capabilities';
import { newId } from '@/domain/id';
import { groupConversationTurns } from '@/domain/tool-steps';
import { useConversationDetail } from '@/features/conversations/hooks';
import { t } from '@/i18n';
import { dispatchAndCommit, updateSettings } from '@/stores/actions';
import { useDbStore, useSettings } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';

interface SelectionSnapshot {
  text: string;
  top: number;
  left: number;
  messageId: string | null;
  messageIndex: number;
  role: MessageRole;
  anchorOccurrence?: number;
  anchorPrefix?: string;
  anchorSuffix?: string;
}

function elementFor(node: Node): Element | null {
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

function roleFrom(value: string | null): MessageRole {
  return value === 'user' || value === 'assistant' || value === 'system' || value === 'tool'
    ? value
    : 'unknown';
}

function resolveDomTurnIndex(
  element: Element,
  host: HTMLElement,
  messageId: string | null,
): number | null {
  const nodes = getMessageNodes();
  if (nodes.length === 0) return null;

  const matchIndex = nodes.findIndex(
    (node) => node === host || node.contains(host) || node.contains(element),
  );
  if (matchIndex !== -1) return matchIndex;

  if (messageId) {
    const byIdIndex = nodes.findIndex((node) => getMessageId(node) === messageId);
    if (byIdIndex !== -1) return byIdIndex;
  }

  const descendantIndex = nodes.findIndex((node) => host.contains(node));
  return descendantIndex !== -1 ? descendantIndex : null;
}

/**
 * A small toolbar for a text selection inside a ChatGPT message. The selection
 * is captured on pointer or keyboard release and the coordinates are frozen so
 * clicking a button cannot lose the anchor text.
 */
export function SelectionActions() {
  const settings = useSettings();
  const db = useDbStore((state) => state.db);
  const enabled = settings.features.selectionActions;
  const conversationId = useCurrentConversationId();
  const detail = useConversationDetail(enabled ? conversationId : null);
  const openNoteTarget = useUiStore((state) => state.openNoteTarget);
  const openPromptDraft = useUiStore((state) => state.openPromptDraft);
  const modalOpen = useUiStore(
    (state) =>
      state.commandCenterOpen ||
      state.boardOpen ||
      state.paletteOpen ||
      state.optimizerOpen ||
      state.promptPaletteOpen ||
      Boolean(state.detailsConversation) ||
      Boolean(state.pendingPrompt),
  );
  const [snapshot, setSnapshot] = useState<SelectionSnapshot | null>(null);
  const detailRef = useRef(detail.data);
  detailRef.current = detail.data;

  useEffect(() => {
    if (!enabled || modalOpen) {
      setSnapshot(null);
      return;
    }
    setSnapshot(null);

    let timer = 0;
    const update = () => {
      timer = 0;
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        setSnapshot(null);
        return;
      }

      const text = selection.toString().trim();
      if (text.length < 2 || !conversationId) {
        setSnapshot(null);
        return;
      }

      const range = selection.getRangeAt(0);
      const element = elementFor(range.commonAncestorContainer);
      if (!element) {
        setSnapshot(null);
        return;
      }

      const host = findMessageHost(element);
      if (!host) {
        setSnapshot(null);
        return;
      }

      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setSnapshot(null);
        return;
      }

      const messageId = getMessageId(host);
      const turns = groupConversationTurns(detailRef.current?.messages ?? []);
      const found = messageId ? turns.find((turn) => turn.message.id === messageId) : undefined;
      const messageIndex = found
        ? found.index
        : (getTurnIndex(element) ?? resolveDomTurnIndex(element, host, messageId) ?? 0);
      const maxLeft = Math.max(90, window.innerWidth - 90);

      const anchorContext = captureAnchorContext(document, host, range, text);

      setSnapshot({
        text,
        top: Math.max(8, rect.top - 46),
        left: Math.min(Math.max(rect.left + rect.width / 2, 90), maxLeft),
        messageId,
        messageIndex,
        role: roleFrom(getMessageRole(host)),
        ...(anchorContext ?? {}),
      });
    };

    const schedule = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(update, 120);
    };
    const hide = () => setSnapshot(null);

    document.addEventListener('selectionchange', schedule);
    document.addEventListener('pointerup', schedule, true);
    document.addEventListener('keyup', schedule, true);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);

    return () => {
      if (timer) window.clearTimeout(timer);
      document.removeEventListener('selectionchange', schedule);
      document.removeEventListener('pointerup', schedule, true);
      document.removeEventListener('keyup', schedule, true);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [conversationId, enabled, modalOpen]);

  useEffect(() => {
    if (!snapshot) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Dismiss only the toolbar. Without this the organizer behind it would
      // also close on the same Escape.
      event.preventDefault();
      event.stopPropagation();
      window.getSelection()?.removeAllRanges();
      setSnapshot(null);
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [snapshot]);

  if (!enabled || !snapshot) return null;

  const clearSelection = () => {
    window.getSelection()?.removeAllRanges();
    setSnapshot(null);
  };

  const existingBookmarkId = (() => {
    if (!conversationId) return null;
    const targetKey = snapshot.messageId || `index:${snapshot.messageIndex}`;
    for (const bookmark of Object.values(db.bookmarks)) {
      if (bookmark.conversationId !== conversationId) continue;
      const key = bookmark.messageId ?? `index:${bookmark.messageIndex}`;
      if (
        key === targetKey ||
        key === `index:${snapshot.messageIndex}` ||
        (snapshot.messageId === null && bookmark.messageIndex === snapshot.messageIndex)
      ) {
        return bookmark.id;
      }
    }
    return null;
  })();

  const toggleBookmark = () => {
    if (!conversationId) return;
    if (existingBookmarkId) {
      void dispatchAndCommit({ kind: 'bookmark/remove', id: existingBookmarkId }).catch(() => {});
    } else {
      void dispatchAndCommit({
        kind: 'bookmark/add',
        bookmark: {
          id: newId('bookmark'),
          conversationId,
          messageId: snapshot.messageId ? snapshot.messageId.slice(0, 256) : null,
          messageIndex: snapshot.messageIndex,
          role: snapshot.role,
          preview: snapshot.text.slice(0, 500),
          conversationTitle: detail.data?.title ? detail.data.title.slice(0, 300) : null,
          createdAt: Date.now(),
        },
      }).catch(() => {});
    }
    clearSelection();
  };

  const notesInteractive = isNotesInteractive(settings.features);

  const addNote = () => {
    if (!conversationId || !notesInteractive) return;
    openNoteTarget({
      conversationId,
      conversationTitle: detail.data?.title ?? null,
      messageId: snapshot.messageId,
      messageIndex: snapshot.messageIndex,
      role: snapshot.role,
      anchorText: snapshot.text.slice(0, 2_000),
      ...(snapshot.anchorOccurrence !== undefined
        ? { anchorOccurrence: snapshot.anchorOccurrence }
        : {}),
      ...(snapshot.anchorPrefix !== undefined ? { anchorPrefix: snapshot.anchorPrefix } : {}),
      ...(snapshot.anchorSuffix !== undefined ? { anchorSuffix: snapshot.anchorSuffix } : {}),
    });
    void updateSettings({ ui: { railTab: 'notes', railOpen: true } }).catch(() => {});
    clearSelection();
  };

  const savePrompt = () => {
    const label =
      snapshot.text.replace(/\s+/g, ' ').trim().slice(0, 60) || t('selection.promptLabel');
    openPromptDraft({ label, content: snapshot.text });
    clearSelection();
  };

  const copy = () => {
    void navigator.clipboard.writeText(snapshot.text).catch(() => {});
    clearSelection();
  };

  return (
    <div
      className="ax-selection-actions"
      style={{ top: snapshot.top, left: snapshot.left }}
      role="toolbar"
      aria-label={t('selection.title')}
      onMouseDown={(event) => event.preventDefault()}
    >
      {settings.features.bookmarks ? (
        <button type="button" aria-pressed={Boolean(existingBookmarkId)} onClick={toggleBookmark}>
          {existingBookmarkId ? <BookmarkCheck size={13} /> : <Bookmark size={13} />}
          {existingBookmarkId ? t('selection.removeBookmark') : t('selection.bookmark')}
        </button>
      ) : null}
      {notesInteractive ? (
        <button type="button" onClick={addNote}>
          <StickyNote size={13} />
          {t('selection.note')}
        </button>
      ) : null}
      {settings.features.promptLibrary ? (
        <button type="button" onClick={savePrompt}>
          <Sparkles size={13} />
          {t('selection.prompt')}
        </button>
      ) : null}
      <button type="button" onClick={copy}>
        <Copy size={13} />
        {t('selection.copy')}
      </button>
    </div>
  );
}
