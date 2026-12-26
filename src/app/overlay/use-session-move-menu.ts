import { useEffect, useRef, useState } from 'react';
import { computeFloatingMenuPlacement } from '@/ui/floating-menu-placement';
import type { MoveMenuState } from './SessionBoardCard';

export interface UseSessionMoveMenuOptions {
  resetKey: string;
  conversationFolders: Record<string, string>;
  onMoveConversation: (conversationId: string, folderId: string | null) => Promise<unknown> | void;
}

export function useSessionMoveMenu({
  resetKey,
  conversationFolders,
  onMoveConversation,
}: UseSessionMoveMenuOptions) {
  const moveTriggerRef = useRef<HTMLElement | null>(null);
  const [moveMenu, setMoveMenu] = useState<MoveMenuState | null>(null);

  useEffect(() => {
    setMoveMenu(null);
  }, [resetKey]);

  const closeMoveMenu = (restoreFocus: boolean) => {
    setMoveMenu(null);
    if (!restoreFocus) return;
    window.requestAnimationFrame(() => {
      if (moveTriggerRef.current?.isConnected) moveTriggerRef.current.focus();
    });
  };

  const openMoveMenu = (conversationId: string, anchor: HTMLElement) => {
    if (moveMenu?.conversationId === conversationId) {
      setMoveMenu(null);
      return;
    }

    moveTriggerRef.current = anchor;
    setMoveMenu({
      conversationId,
      ...computeFloatingMenuPlacement(
        anchor.getBoundingClientRect(),
        { width: window.innerWidth, height: window.innerHeight },
        { width: 280, flipThreshold: 260, maxHeightCap: 420, align: 'start' },
      ),
    });
  };

  const chooseMoveTarget = (folderId: string | null) => {
    if (!moveMenu) return;
    const conversationId = moveMenu.conversationId;
    closeMoveMenu(true);
    if ((conversationFolders[conversationId] ?? null) === folderId) return;
    void onMoveConversation(conversationId, folderId);
  };

  return {
    moveMenu,
    openMoveMenu,
    closeMoveMenu,
    chooseMoveTarget,
  };
}
