import { useState, type DragEvent } from 'react';
import { hasDraggedConversationIds, readDraggedIds, writeDraggedIds } from './SessionBoardCard';

export interface UseSessionBoardDndOptions {
  selectedIds: ReadonlySet<string>;
  onMoveConversations: (ids: string[], folderId: string | null) => Promise<unknown> | void;
}

export function useSessionBoardDnd({
  selectedIds,
  onMoveConversations,
}: UseSessionBoardDndOptions) {
  const [draggingIds, setDraggingIds] = useState<Set<string>>(() => new Set());
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const startDrag = (event: DragEvent<HTMLElement>, id: string) => {
    const ids = selectedIds.has(id) ? [...selectedIds] : [id];
    writeDraggedIds(event.dataTransfer, id, ids);
    setDraggingIds(new Set(ids));
  };

  const endDrag = () => {
    setDraggingIds(new Set());
    setDropTarget(null);
  };

  const dragOverTarget = (event: DragEvent<HTMLElement>, target: string) => {
    if (!hasDraggedConversationIds(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setDropTarget(target);
  };

  const dragLeaveTarget = (event: DragEvent<HTMLElement>, target: string) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDropTarget((current) => (current === target ? null : current));
  };

  const dropOnTarget = (event: DragEvent<HTMLElement>, folderId: string | null) => {
    event.preventDefault();
    const ids = readDraggedIds(event.dataTransfer);
    setDropTarget(null);
    setDraggingIds(new Set());
    void onMoveConversations(ids, folderId);
  };

  const clearDropTarget = () => {
    setDropTarget(null);
  };

  return {
    draggingIds,
    dropTarget,
    startDrag,
    endDrag,
    dragOverTarget,
    dragLeaveTarget,
    dropOnTarget,
    clearDropTarget,
  };
}
