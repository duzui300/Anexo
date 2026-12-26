import { useEffect, useMemo, useState } from 'react';
import { Bookmark, BookmarkCheck, Trash2 } from 'lucide-react';
import { buildConversationPath } from '@/chatgpt/origin';
import { useCurrentConversationId } from '@/chatgpt/use-current-conversation';
import { newId } from '@/domain/id';
import { groupConversationTurns } from '@/domain/tool-steps';
import { useConversationDetail } from '@/features/conversations/hooks';
import { t } from '@/i18n';
import { dispatchAndCommit } from '@/stores/actions';
import { useDbStore, useSettings } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import { runRailJump } from './jump-controller';
import { setPendingJump } from './pending-jump';

function dateLabel(value: number): string {
  try {
    return new Date(value).toLocaleString();
  } catch {
    return '';
  }
}

function preview(text: string, length = 180): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, length);
}

function bookmarkKey(messageId: string | null, index: number): string {
  return messageId || `index:${index}`;
}

export function BookmarksPanel() {
  const conversationId = useCurrentConversationId();
  const detail = useConversationDetail(conversationId);
  const settings = useSettings();
  const db = useDbStore((state) => state.db);
  const jumpFeedback = useUiStore((state) => state.jumpFeedback);
  const clearJumpFeedback = useUiStore((state) => state.clearJumpFeedback);
  const [scope, setScope] = useState<'current' | 'all'>('current');
  const [selectedTurnKey, setSelectedTurnKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedTurnKey(null);
    setError(null);
    clearJumpFeedback();
  }, [conversationId, clearJumpFeedback]);

  const turns = useMemo(() => groupConversationTurns(detail.data?.messages ?? []), [detail.data]);

  const selectedTurn = useMemo(() => {
    if (!conversationId || turns.length === 0) return null;
    if (selectedTurnKey) {
      const matched = turns.find(
        (turn) => bookmarkKey(turn.message.id || null, turn.index) === selectedTurnKey,
      );
      if (matched) return matched;
    }
    return turns[turns.length - 1] ?? null;
  }, [conversationId, turns, selectedTurnKey]);

  const bookmarks = useMemo(() => {
    return Object.values(db.bookmarks)
      .filter((bookmark) => scope === 'all' || bookmark.conversationId === conversationId)
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [db.bookmarks, scope, conversationId]);

  const bookmarksByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const bookmark of Object.values(db.bookmarks)) {
      if (bookmark.conversationId !== conversationId) continue;
      map.set(bookmark.messageId ?? `index:${bookmark.messageIndex}`, bookmark.id);
    }
    return map;
  }, [db.bookmarks, conversationId]);

  const selectedBookmarkId = useMemo(() => {
    if (!selectedTurn) return undefined;
    const key = bookmarkKey(selectedTurn.message.id || null, selectedTurn.index);
    const direct = bookmarksByKey.get(key) ?? bookmarksByKey.get(`index:${selectedTurn.index}`);
    if (direct) return direct;
    if (!selectedTurn.message.id) {
      const byIndex = Object.values(db.bookmarks).find(
        (bookmark) =>
          bookmark.conversationId === conversationId &&
          bookmark.messageIndex === selectedTurn.index,
      );
      return byIndex?.id;
    }
    return undefined;
  }, [selectedTurn, bookmarksByKey, db.bookmarks, conversationId]);

  const visibleCount = turns.length;

  const toggleSelectedBookmark = async () => {
    if (!conversationId || !selectedTurn) return;
    try {
      setError(null);
      if (selectedBookmarkId) {
        await dispatchAndCommit({ kind: 'bookmark/remove', id: selectedBookmarkId });
        return;
      }
      await dispatchAndCommit({
        kind: 'bookmark/add',
        bookmark: {
          id: newId('bookmark'),
          conversationId,
          messageId: selectedTurn.message.id ? selectedTurn.message.id.slice(0, 256) : null,
          messageIndex: selectedTurn.index,
          role: selectedTurn.role,
          preview: selectedTurn.message.text.slice(0, 500),
          conversationTitle: detail.data?.title ? detail.data.title.slice(0, 300) : null,
          createdAt: Date.now(),
        },
      });
    } catch (bookmarkError) {
      setError(bookmarkError instanceof Error ? bookmarkError.message : String(bookmarkError));
    }
  };

  const open = async (bookmarkId: string) => {
    const bookmark = db.bookmarks[bookmarkId];
    if (!bookmark) return;
    if (bookmark.conversationId === conversationId) {
      setError(null);
      await runRailJump({
        target: {
          messageId: bookmark.messageId,
          index: bookmark.messageIndex,
          total: visibleCount || bookmark.messageIndex + 1,
          preview: bookmark.preview,
          role: bookmark.role,
        },
        conversationId,
        source: 'bookmarks',
      });
      return;
    }
    let targetPath: string;
    try {
      targetPath = buildConversationPath(bookmark.conversationId);
    } catch (pathError) {
      setError(pathError instanceof Error ? pathError.message : String(pathError));
      return;
    }
    setError(null);
    try {
      await setPendingJump({
        conversationId: bookmark.conversationId,
        messageId: bookmark.messageId,
        messageIndex: bookmark.messageIndex,
        preview: bookmark.preview,
        role: bookmark.role,
      });
    } catch {
      // Handoff failure should not prevent opening the target conversation.
    }
    window.location.assign(targetPath);
  };

  const remove = async (id: string) => {
    try {
      setError(null);
      await dispatchAndCommit({ kind: 'bookmark/remove', id });
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : String(removeError));
    }
  };

  const jumpError =
    jumpFeedback &&
    jumpFeedback.conversationId === conversationId &&
    (jumpFeedback.source === 'bookmarks' || jumpFeedback.source === 'handoff')
      ? jumpFeedback.message
      : null;
  const visibleError = error ?? jumpError;

  return (
    <div className="ax-bookmarks">
      <div className="ax-inline ax-rail__toolbar">
        <button
          type="button"
          className="ax-subtab"
          data-active={scope === 'current'}
          onClick={() => setScope('current')}
        >
          {t('rail.currentChat')}
        </button>
        <button
          type="button"
          className="ax-subtab"
          data-active={scope === 'all'}
          onClick={() => setScope('all')}
        >
          {t('rail.all')}
        </button>
      </div>

      {visibleError ? (
        <div className="ax-error" role="alert">
          {visibleError}
        </div>
      ) : null}

      {selectedTurn ? (
        <div className="ax-note-editor">
          <select
            className="ax-select"
            aria-label={t('rail.bookmarkTarget')}
            value={bookmarkKey(selectedTurn.message.id || null, selectedTurn.index)}
            onChange={(event) => setSelectedTurnKey(event.target.value)}
          >
            {turns.map((turn) => {
              const key = bookmarkKey(turn.message.id || null, turn.index);
              const roleLabel = turn.role === 'user' ? t('rail.roleUser') : t('rail.roleAssistant');
              const snippet = preview(turn.message.text, 60);
              const label = snippet
                ? `#${turn.index + 1} · ${roleLabel} · ${snippet}`
                : `#${turn.index + 1} · ${roleLabel}`;
              return (
                <option key={key} value={key}>
                  {label}
                </option>
              );
            })}
          </select>
          <div className="ax-inline">
            <button
              type="button"
              className={selectedBookmarkId ? 'ax-btn' : 'ax-btn ax-btn--primary'}
              onClick={() => void toggleSelectedBookmark()}
            >
              {selectedBookmarkId ? <BookmarkCheck size={13} /> : <Bookmark size={13} />}
              {selectedBookmarkId ? t('rail.removeBookmark') : t('rail.addBookmark')}
            </button>
          </div>
        </div>
      ) : (
        <div className="ax-empty">{t('rail.bookmarksNoTarget')}</div>
      )}

      {bookmarks.length === 0 ? (
        <div className="ax-empty">
          {scope === 'all' ? t('rail.bookmarksAllEmpty') : t('rail.bookmarksEmpty')}
          {selectedTurn ? (
            <>
              <br />
              {settings.features.minimap ? t('rail.bookmarksHow') : t('rail.bookmarksHowDirect')}
            </>
          ) : null}
        </div>
      ) : null}

      <div className="ax-outline">
        {bookmarks.map((bookmark) => (
          <div key={bookmark.id} className="ax-outline-row" data-role={bookmark.role}>
            <button
              type="button"
              className="ax-outline-row__main ax-outline-row__main--stacked"
              onClick={() => void open(bookmark.id)}
            >
              <span className="ax-outline-row__text">{preview(bookmark.preview)}</span>
              <span className="ax-outline-row__meta">
                {bookmark.conversationTitle || t('rail.untitled')} · {dateLabel(bookmark.createdAt)}
              </span>
            </button>
            <div className="ax-outline-row__actions">
              <button
                type="button"
                className="ax-icon-btn"
                title={t('common.delete')}
                aria-label={t('common.delete')}
                onClick={() => void remove(bookmark.id)}
              >
                <Trash2 size={13} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
