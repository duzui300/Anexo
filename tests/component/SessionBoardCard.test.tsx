import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BOARD_DRAG_MIME,
  hasDraggedConversationIds,
  readDraggedIds,
  SessionBoardCard,
  writeDraggedIds,
  type SessionBoardCardProps,
} from '@/app/overlay/SessionBoardCard';
import type { Folder } from '@/data/schema';
import type { ConversationSummary } from '@/types/chatgpt';

function createMockDataTransfer(initial: Record<string, string> = {}): DataTransfer {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    effectAllowed: 'none',
    get types() {
      return [...store.keys()];
    },
    setData(type: string, value: string) {
      store.set(type, value);
    },
    getData(type: string) {
      return store.get(type) ?? '';
    },
  } as unknown as DataTransfer;
}

function makeConversation(overrides: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    id: 'conv-1',
    title: 'Architecture notes',
    createTime: Date.now() - 3600_000,
    updateTime: Date.now() - 60_000,
    isArchived: false,
    isStarred: false,
    gizmoId: null,
    ...overrides,
  };
}

function makeProps(overrides: Partial<SessionBoardCardProps> = {}): SessionBoardCardProps {
  return {
    conversation: makeConversation(),
    folder: null,
    folderPath: null,
    projectName: null,
    noteCount: 0,
    bookmarkCount: 0,
    selected: false,
    selecting: false,
    selectionEnabled: true,
    menuOpen: false,
    dragging: false,
    onToggleSelected: vi.fn(),
    onToggleStar: vi.fn(),
    onOpen: vi.fn(),
    onOpenMoveMenu: vi.fn(),
    onDragStart: vi.fn(),
    onDragEnd: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
});

describe('SessionBoardCard drag helpers', () => {
  it('writes and reads dragged conversation IDs via custom MIME type', () => {
    const dt = createMockDataTransfer();
    expect(hasDraggedConversationIds(dt)).toBe(false);
    expect(readDraggedIds(dt)).toEqual([]);

    writeDraggedIds(dt, 'c1', ['c1', 'c2']);
    expect(dt.effectAllowed).toBe('move');
    expect(hasDraggedConversationIds(dt)).toBe(true);
    expect(readDraggedIds(dt)).toEqual(['c1', 'c2']);
  });

  it('filters non-string entries and falls back to text/plain on malformed or non-array JSON', () => {
    const mixed = createMockDataTransfer({
      [BOARD_DRAG_MIME]: JSON.stringify(['c1', 42, null, 'c2']),
      'text/plain': 'fallback',
    });
    expect(readDraggedIds(mixed)).toEqual(['c1', 'c2']);

    const malformed = createMockDataTransfer({
      [BOARD_DRAG_MIME]: '{not-json',
      'text/plain': 'c-fallback',
    });
    expect(readDraggedIds(malformed)).toEqual(['c-fallback']);

    const nonArray = createMockDataTransfer({
      [BOARD_DRAG_MIME]: JSON.stringify({ id: 'c1' }),
      'text/plain': 'c-single',
    });
    expect(readDraggedIds(nonArray)).toEqual(['c-single']);

    const emptyPayloadNoFallback = createMockDataTransfer({
      [BOARD_DRAG_MIME]: '',
    });
    expect(readDraggedIds(emptyPayloadNoFallback)).toEqual([]);
  });
});

describe('SessionBoardCard interactions and badges', () => {
  it('opens conversation on card or title click when not selecting, and toggles selection when selecting', () => {
    const props = makeProps({ selecting: false, selected: false });
    const { container, rerender } = render(<SessionBoardCard {...props} />);

    const card = container.querySelector('article')!;
    fireEvent.click(card);
    expect(props.onOpen).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('link', { name: 'Architecture notes' }));
    expect(props.onOpen).toHaveBeenCalledTimes(2);

    const selectingProps = makeProps({ selecting: true, selected: false });
    rerender(<SessionBoardCard {...selectingProps} />);

    fireEvent.click(container.querySelector('article')!);
    expect(selectingProps.onToggleSelected).toHaveBeenCalledWith(true);
    expect(selectingProps.onOpen).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('link', { name: 'Architecture notes' }));
    expect(selectingProps.onToggleSelected).toHaveBeenCalledTimes(2);
    expect(selectingProps.onToggleSelected).toHaveBeenLastCalledWith(true);
    expect(selectingProps.onOpen).not.toHaveBeenCalled();
  });

  it('handles checkbox toggling, star toggle, and move menu triggers without triggering card open', () => {
    const folder: Folder = {
      id: 'f1',
      name: 'Backend',
      color: '#4f7c85',
      parentId: null,
      order: 100,
      createdAt: 1,
      updatedAt: 1,
    };
    const props = makeProps({
      conversation: makeConversation({ isStarred: true }),
      folder,
      folderPath: 'Work / Backend',
      menuOpen: true,
    });
    render(<SessionBoardCard {...props} />);

    const checkbox = screen.getByRole('checkbox', { name: 'Architecture notes' });
    fireEvent.click(checkbox);
    expect(props.onToggleSelected).toHaveBeenCalledWith(true);
    expect(props.onOpen).not.toHaveBeenCalled();

    const folderTrigger = screen.getByRole('button', { name: 'Move to folder: Work / Backend' });
    expect(folderTrigger).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(folderTrigger);
    expect(props.onOpenMoveMenu).toHaveBeenCalledWith(folderTrigger);

    const moveBtn = screen.getByRole('button', { name: 'Move to folder' });
    fireEvent.click(moveBtn);
    expect(props.onOpenMoveMenu).toHaveBeenCalledWith(moveBtn);

    const starBtn = screen.getByRole('button', { name: 'Remove star' });
    expect(starBtn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(starBtn);
    expect(props.onToggleStar).toHaveBeenCalledTimes(1);
    expect(props.onOpen).not.toHaveBeenCalled();
  });

  it('renders project badge, note/bookmark counts, unfiled fallback, and omits checkbox/timestamp when disabled or null', () => {
    const props = makeProps({
      conversation: makeConversation({ updateTime: null, isStarred: false }),
      selectionEnabled: false,
      projectName: 'Q4 Launch',
      noteCount: 3,
      bookmarkCount: 2,
    });
    render(<SessionBoardCard {...props} />);

    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Move to folder: Unfiled' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Star' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Q4 Launch')).toBeInTheDocument();
    expect(screen.getByTitle('Notes')).toHaveTextContent('3');
    expect(screen.getByTitle('Bookmarks')).toHaveTextContent('2');
  });

  it('encodes valid conversation IDs in href and omits href for unsafe IDs', () => {
    const validProps = makeProps({
      conversation: makeConversation({ id: 'local-chatgpt:abc-1', title: 'Valid chat' }),
    });
    const { rerender } = render(<SessionBoardCard {...validProps} />);
    expect(screen.getByRole('link', { name: 'Valid chat' })).toHaveAttribute(
      'href',
      '/c/local-chatgpt%3Aabc-1',
    );

    const unsafeProps = makeProps({
      conversation: makeConversation({ id: '../auth/logout', title: 'Crafted chat' }),
    });
    rerender(<SessionBoardCard {...unsafeProps} />);
    const titleEl = screen.getByText('Crafted chat');
    expect(titleEl).not.toHaveAttribute('href');
    expect(titleEl).toHaveAttribute('aria-disabled', 'true');
  });

  it('preserves native navigation without preventDefault on modifier and middle clicks, while Select mode still prevents default', () => {
    const props = makeProps({ selecting: false, selected: false });
    const { rerender } = render(<SessionBoardCard {...props} />);
    const link = screen.getByRole('link', { name: 'Architecture notes' });

    const modifierCases: Array<MouseEventInit> = [
      { button: 0, metaKey: true },
      { button: 0, ctrlKey: true },
      { button: 0, shiftKey: true },
      { button: 0, altKey: true },
      { button: 1 },
    ];

    for (const init of modifierCases) {
      const event = createEvent.click(link, init);
      fireEvent(link, event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(props.onOpen).not.toHaveBeenCalled();

    const plainEvent = createEvent.click(link, { button: 0 });
    fireEvent(link, plainEvent);
    expect(plainEvent.defaultPrevented).toBe(true);
    expect(props.onOpen).toHaveBeenCalledTimes(1);

    const selectingProps = makeProps({ selecting: true, selected: false });
    rerender(<SessionBoardCard {...selectingProps} />);
    const selectingLink = screen.getByRole('link', { name: 'Architecture notes' });

    const metaInSelect = createEvent.click(selectingLink, { button: 0, metaKey: true });
    fireEvent(selectingLink, metaInSelect);
    expect(metaInSelect.defaultPrevented).toBe(true);
    expect(selectingProps.onToggleSelected).toHaveBeenCalledWith(true);
    expect(selectingProps.onOpen).not.toHaveBeenCalled();
  });
});
