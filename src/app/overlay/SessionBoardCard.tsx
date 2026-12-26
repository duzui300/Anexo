import type { CSSProperties, DragEvent } from 'react';
import { Bookmark, ChevronDown, Clock3, FolderInput, Star, StickyNote } from 'lucide-react';
import { buildConversationPath } from '@/chatgpt/origin';
import type { Folder as FolderRecord } from '@/data/schema';
import { folderColor } from '@/domain/folder-colors';
import { formatRelativeTimestamp } from '@/domain/session-board';
import { getLocale, t } from '@/i18n';
import type { ConversationSummary } from '@/types/chatgpt';

export const BOARD_DRAG_MIME = 'application/x-anexo-conversation-ids';

export interface MoveMenuState {
  conversationId: string;
  top: number;
  left: number;
  up: boolean;
  maxHeight: number;
}

export function hasDraggedConversationIds(data: DataTransfer): boolean {
  return data.types.includes(BOARD_DRAG_MIME);
}

export function writeDraggedIds(data: DataTransfer, primaryId: string, ids: string[]): void {
  data.effectAllowed = 'move';
  data.setData('text/plain', primaryId);
  data.setData(BOARD_DRAG_MIME, JSON.stringify(ids));
}

export function readDraggedIds(data: DataTransfer): string[] {
  if (!hasDraggedConversationIds(data)) return [];
  const serialized = data.getData(BOARD_DRAG_MIME);
  if (serialized) {
    try {
      const parsed: unknown = JSON.parse(serialized);
      if (Array.isArray(parsed)) {
        return parsed.filter((value): value is string => typeof value === 'string');
      }
    } catch {
      // Fall back to the single id below.
    }
  }
  const single = data.getData('text/plain');
  return single ? [single] : [];
}

export interface SessionBoardCardProps {
  conversation: ConversationSummary;
  folder: FolderRecord | null;
  folderPath: string | null;
  projectName?: string | null;
  noteCount: number;
  bookmarkCount: number;
  selected: boolean;
  selecting: boolean;
  selectionEnabled: boolean;
  menuOpen: boolean;
  dragging: boolean;
  onToggleSelected: (checked: boolean) => void;
  onToggleStar: () => void;
  onOpen: () => void;
  onOpenMoveMenu: (anchor: HTMLElement) => void;
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
}

export function SessionBoardCard({
  conversation,
  folder,
  folderPath,
  projectName,
  noteCount,
  bookmarkCount,
  selected,
  selecting,
  selectionEnabled,
  menuOpen,
  dragging,
  onToggleSelected,
  onToggleStar,
  onOpen,
  onOpenMoveMenu,
  onDragStart,
  onDragEnd,
}: SessionBoardCardProps) {
  const relative = formatRelativeTimestamp(conversation.updateTime, getLocale());
  const absolute =
    conversation.updateTime === null
      ? null
      : new Intl.DateTimeFormat(getLocale(), {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(conversation.updateTime);
  const chipLabel = folder ? (folderPath ?? folder.name) : t('sidebar.unfiled');
  const accent = folder ? folderColor(folder.color) : 'var(--ax-border-strong)';
  let conversationHref: string | undefined;
  try {
    conversationHref = buildConversationPath(conversation.id);
  } catch {
    conversationHref = undefined;
  }

  return (
    <article
      className="ax-board-card"
      data-selected={selected}
      data-selecting={selecting}
      data-dragging={dragging}
      style={{ '--ax-board-accent': accent } as CSSProperties}
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('a, button, input, label, select')
        ) {
          return;
        }
        if (selecting) {
          onToggleSelected(!selected);
          return;
        }
        onOpen();
      }}
    >
      <div className="ax-board-card__top">
        {selectionEnabled ? (
          <label className="ax-board-card__check" onClick={(event) => event.stopPropagation()}>
            <input
              type="checkbox"
              checked={selected}
              aria-label={conversation.title}
              onChange={(event) => onToggleSelected(event.target.checked)}
            />
          </label>
        ) : null}
        <button
          type="button"
          className="ax-board-card__folder"
          data-board-move-trigger
          aria-expanded={menuOpen}
          aria-controls="ax-board-move-menu"
          aria-label={`${t('sidebar.moveTo')}: ${chipLabel}`}
          title={chipLabel}
          onClick={(event) => {
            event.stopPropagation();
            onOpenMoveMenu(event.currentTarget);
          }}
        >
          <span
            className="ax-folder-dot ax-folder-dot--small"
            style={{ background: folder ? folderColor(folder.color) : 'var(--ax-border-strong)' }}
          />
          <span className="ax-board-card__folder-path">{chipLabel}</span>
          <ChevronDown className="ax-board-card__folder-chevron" size={10} />
        </button>
        <span className="ax-spacer" />
        <button
          type="button"
          className="ax-board-card__move"
          data-board-move-trigger
          aria-expanded={menuOpen}
          aria-controls="ax-board-move-menu"
          aria-label={t('sidebar.moveTo')}
          title={t('sidebar.moveTo')}
          onClick={(event) => {
            event.stopPropagation();
            onOpenMoveMenu(event.currentTarget);
          }}
        >
          <FolderInput size={14} />
        </button>
        <button
          type="button"
          className="ax-board-card__star"
          data-starred={conversation.isStarred}
          aria-pressed={conversation.isStarred}
          aria-label={conversation.isStarred ? t('sidebar.unstar') : t('sidebar.star')}
          title={conversation.isStarred ? t('sidebar.unstar') : t('sidebar.star')}
          onClick={(event) => {
            event.stopPropagation();
            onToggleStar();
          }}
        >
          <Star size={14} fill={conversation.isStarred ? 'currentColor' : 'none'} />
        </button>
      </div>

      <a
        className="ax-board-card__title"
        href={conversationHref}
        aria-disabled={conversationHref === undefined ? true : undefined}
        title={conversation.title}
        onClick={(event) => {
          if (selecting) {
            event.preventDefault();
            onToggleSelected(!selected);
            return;
          }
          if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          ) {
            return;
          }
          event.preventDefault();
          onOpen();
        }}
      >
        {conversation.title}
      </a>

      <div className="ax-board-card__meta">
        {projectName ? (
          <span className="ax-project-badge ax-board-card__project" title={projectName}>
            {projectName}
          </span>
        ) : null}
        {relative ? (
          <span title={absolute ?? undefined}>
            <Clock3 size={12} />
            {relative}
          </span>
        ) : null}
        {noteCount > 0 ? (
          <span title={t('rail.notes')}>
            <StickyNote size={12} />
            {noteCount}
          </span>
        ) : null}
        {bookmarkCount > 0 ? (
          <span title={t('rail.bookmarks')}>
            <Bookmark size={12} />
            {bookmarkCount}
          </span>
        ) : null}
      </div>
    </article>
  );
}
