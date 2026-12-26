import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useCurrentConversationId } from '@/chatgpt/use-current-conversation';
import { createLiveTurnWatcher } from '@/features/conversations/live-turn-watcher';

/**
 * Runs one centralized live-turn DOM watcher per active ChatGPT conversation
 * so detail-backed surfaces (Minimap, Bookmarks, Notes, TurnTimestamps, and
 * SelectionActions) stay synchronized as new turns stream and finish.
 */
export function LiveTurnWatcher() {
  const conversationId = useCurrentConversationId();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!conversationId || !document.body) return;
    const watcher = createLiveTurnWatcher({
      conversationId,
      queryClient,
      target: document.body,
    });
    watcher.start();
    return () => watcher.stop();
  }, [conversationId, queryClient]);

  return null;
}
