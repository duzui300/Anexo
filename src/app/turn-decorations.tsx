import { useEffect, useMemo } from 'react';
import { createDebouncedObserver } from '@/chatgpt/observers';
import {
  applyBookmarkBadges,
  applyNoteHighlights,
  clearNoteHighlights,
  removeBookmarkBadges,
} from '@/chatgpt/turn-decorations';
import { useCurrentConversationId } from '@/chatgpt/use-current-conversation';
import { useDbStore, useSettings } from '@/stores/db-store';

/**
 * Inline bookmark badges and CSS Highlight API note anchors for rendered turns.
 * Mirrors `TurnTimestamps`: a single debounced observer re-applies idempotent
 * decorations after ChatGPT rerenders or virtualizes turns, and cleans up on
 * disable, conversation switch, or unmount.
 */
export function TurnDecorations() {
  const settings = useSettings();
  const bookmarksEnabled = settings.features.bookmarks;
  const notesEnabled = settings.features.notes;
  const conversationId = useCurrentConversationId();
  const bookmarksMap = useDbStore((state) => state.db.bookmarks);
  const notesMap = useDbStore((state) => state.db.notes);

  const bookmarks = useMemo(() => {
    if (!bookmarksEnabled || !conversationId) return [];
    return Object.values(bookmarksMap).filter(
      (bookmark) => bookmark.conversationId === conversationId,
    );
  }, [bookmarksEnabled, bookmarksMap, conversationId]);

  const notes = useMemo(() => {
    if (!notesEnabled || !conversationId) return [];
    return Object.values(notesMap).filter((note) => note.conversationId === conversationId);
  }, [notesEnabled, notesMap, conversationId]);

  useEffect(() => {
    if (!conversationId || (!bookmarksEnabled && !notesEnabled)) {
      removeBookmarkBadges(document);
      clearNoteHighlights(document);
      return;
    }

    const apply = () => {
      if (bookmarksEnabled) {
        applyBookmarkBadges(document, bookmarks);
      } else {
        removeBookmarkBadges(document);
      }

      if (notesEnabled) {
        applyNoteHighlights(document, notes);
      } else {
        clearNoteHighlights(document);
      }
    };

    const observer = createDebouncedObserver(document.body, apply, { debounceMs: 250 });

    apply();
    observer.start();
    return () => {
      observer.stop();
      removeBookmarkBadges(document);
      clearNoteHighlights(document);
    };
  }, [conversationId, bookmarksEnabled, notesEnabled, bookmarks, notes]);

  return null;
}
