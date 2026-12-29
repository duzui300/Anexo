import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionBoard } from '@/app/overlay/SessionBoard';
import { ChatGptApiError } from '@/chatgpt/client';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';
import type { ConversationDetail, ConversationSummary, ProjectSummary } from '@/types/chatgpt';
import type * as ExportBulk from '@/domain/export-bulk';

const mocks = vi.hoisted(() => ({
  items: [] as ConversationSummary[],
  projects: [] as ProjectSummary[],
  total: null as number | null,
  isPending: false,
  error: null as unknown,
  hasNextPage: false,
  isFetchingNextPage: false,
  fetchNextPage: vi.fn(),
  refetch: vi.fn(),
  patchMutate: vi.fn(),
  patchMutateAsync: vi.fn(async () => {}),
  deleteMutateAsync: vi.fn(async () => {}),
  dispatch: vi.fn(async (command: unknown) => command),
  getConversation: vi.fn(),
  downloadBlob: vi.fn(),
  printBulkConversationsAsPdf: vi.fn(),
  lastEscapeHandler: null as (() => boolean) | null,
}));

vi.mock('@/chatgpt/conversations', () => ({
  getConversation: (...args: unknown[]) => mocks.getConversation(...args),
}));

vi.mock('@/data/import-export', () => ({
  downloadBlob: (...args: unknown[]) => mocks.downloadBlob(...args),
}));

vi.mock('@/domain/export-bulk', async (importOriginal) => {
  const actual = await importOriginal<typeof ExportBulk>();
  return {
    ...actual,
    printBulkConversationsAsPdf: (...args: unknown[]) => mocks.printBulkConversationsAsPdf(...args),
  };
});

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => 'conv-1',
}));

vi.mock('@/features/conversations/hooks', () => ({
  conversationItems: (data: { pages?: { items?: ConversationSummary[] }[] } | undefined) =>
    data?.pages?.flatMap((page) => page.items ?? []) ?? [],
  useConversationIndex: () => ({
    data: { pages: [{ items: mocks.items, total: mocks.total ?? mocks.items.length }] },
    isPending: mocks.isPending,
    error: mocks.error,
    hasNextPage: mocks.hasNextPage,
    isFetchingNextPage: mocks.isFetchingNextPage,
    fetchNextPage: mocks.fetchNextPage,
    refetch: mocks.refetch,
  }),
  useConversationSearch: () => ({
    data: { pages: [{ items: [], total: 0 }] },
    isPending: false,
    error: null,
    hasNextPage: false,
    isFetchingNextPage: false,
    isFetching: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  }),
  useConversationPatch: () => ({
    mutate: mocks.patchMutate,
    mutateAsync: mocks.patchMutateAsync,
  }),
  useConversationDelete: () => ({ mutateAsync: mocks.deleteMutateAsync }),
  useProjects: () => ({ data: mocks.projects, isPending: false, error: null }),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: (command: unknown) => mocks.dispatch(command),
}));

vi.mock('@/ui/use-dialog-focus', () => ({
  useDialogFocus: (
    _dialogRef: unknown,
    _onClose: unknown,
    _initialFocusRef?: unknown,
    onEscape?: () => boolean,
  ) => {
    mocks.lastEscapeHandler = onEscape ?? null;
  },
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      id: 'test-extension',
      sendMessage: vi.fn(),
      getURL: vi.fn(() => 'chrome-extension://test-extension/'),
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    storage: {
      local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
      session: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}));

function fireDrag(element: Element, type: 'dragover' | 'drop', types: string[]) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const dataTransfer = {
    types,
    getData: () => '',
    setData: vi.fn(),
    dropEffect: 'none',
    effectAllowed: 'all',
  };
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  fireEvent(element, event);
}

beforeEach(() => {
  mocks.dispatch.mockClear();
  mocks.total = null;
  mocks.isPending = false;
  mocks.error = null;
  mocks.hasNextPage = false;
  mocks.isFetchingNextPage = false;
  mocks.fetchNextPage.mockReset();
  mocks.refetch.mockReset();
  mocks.patchMutate.mockReset();
  mocks.patchMutateAsync.mockReset();
  mocks.patchMutateAsync.mockResolvedValue(undefined);
  mocks.deleteMutateAsync.mockReset();
  mocks.deleteMutateAsync.mockResolvedValue(undefined);
  mocks.lastEscapeHandler = null;
  mocks.getConversation.mockReset();
  mocks.downloadBlob.mockReset();
  mocks.printBulkConversationsAsPdf.mockReset();
  mocks.printBulkConversationsAsPdf.mockResolvedValue(true);
  mocks.projects = [];
  mocks.items = [
    {
      id: 'conv-1',
      title: 'Chat 1',
      createTime: 1,
      updateTime: Date.now(),
      isArchived: false,
      isStarred: false,
      gizmoId: null,
    },
  ];
  const db = createDefaultDb(1000);
  db.folders.f1 = {
    id: 'f1',
    name: 'Work',
    color: '#8b9d77',
    parentId: null,
    order: 100,
    createdAt: 1,
    updatedAt: 1,
  };
  useDbStore.setState({ db, hydrated: true, error: null });
});

afterEach(() => {
  cleanup();
});

describe('SessionBoard external drag targets', () => {
  it('does not highlight folder targets for drags without Anexo conversation ids', () => {
    const { container } = render(<SessionBoard onClose={vi.fn()} />);
    const folder = container.querySelector<HTMLElement>('.ax-board-rail__folder')!;
    expect(folder).toBeTruthy();

    fireDrag(folder, 'dragover', ['text/plain']);
    expect(folder.getAttribute('data-drop-active')).not.toBe('true');

    fireDrag(folder, 'dragover', ['application/x-anexo-conversation-ids', 'text/plain']);
    expect(folder).toHaveAttribute('data-drop-active', 'true');
  });

  it('ignores a drop from external text/plain data', () => {
    const { container } = render(<SessionBoard onClose={vi.fn()} />);
    const folder = container.querySelector<HTMLElement>('.ax-board-rail__folder')!;

    fireDrag(folder, 'dragover', ['text/plain']);
    fireDrag(folder, 'drop', ['text/plain']);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });
});

describe('SessionBoard rail and card parity', () => {
  it('filters folders in the rail and switches active folder scope', () => {
    const db = useDbStore.getState().db;
    useDbStore.setState({
      db: {
        ...db,
        folders: {
          ...db.folders,
          f2: {
            id: 'f2',
            name: 'Personal',
            color: '#c27c5c',
            parentId: null,
            order: 200,
            createdAt: 2,
            updatedAt: 2,
          },
        },
      },
    });

    const { container } = render(<SessionBoard onClose={vi.fn()} />);
    const filterInput = container.querySelector<HTMLInputElement>('.ax-board-rail__filter')!;
    expect(container.querySelectorAll('.ax-board-rail__folder')).toHaveLength(2);

    fireEvent.change(filterInput, { target: { value: 'pers' } });
    const visibleFolders = container.querySelectorAll<HTMLElement>('.ax-board-rail__folder');
    expect(visibleFolders).toHaveLength(1);
    const personalFolder = visibleFolders[0]!;
    expect(personalFolder.textContent).toContain('Personal');

    fireEvent.click(personalFolder);
    expect(personalFolder).toHaveAttribute('data-active', 'true');
    expect(container.querySelector('.ax-board-main__title')?.textContent).toBe('Personal');
  });

  it('moves a dragged card when dropped onto a folder in the rail', async () => {
    const { container } = render(<SessionBoard onClose={vi.fn()} />);
    const card = container.querySelector<HTMLElement>('.ax-board-card')!;
    const folder = container.querySelector<HTMLElement>('.ax-board-rail__folder')!;
    const store = new Map<string, string>();
    const dataTransfer = {
      get types() {
        return [...store.keys()];
      },
      getData: (type: string) => store.get(type) ?? '',
      setData: (type: string, value: string) => {
        store.set(type, value);
      },
      dropEffect: 'none',
      effectAllowed: 'all',
    };

    const dragStart = new Event('dragstart', { bubbles: true, cancelable: true });
    Object.defineProperty(dragStart, 'dataTransfer', { value: dataTransfer });
    fireEvent(card, dragStart);
    expect(card).toHaveAttribute('data-dragging', 'true');

    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: dataTransfer });
    fireEvent(folder, drop);

    await waitFor(() => {
      expect(mocks.dispatch).toHaveBeenCalledWith({
        kind: 'conversation/move',
        conversationId: 'conv-1',
        folderId: 'f1',
      });
      expect(container.querySelector('.ax-board__notice')).toBeTruthy();
    });
  });

  it('opens the move menu from a card folder chip and moves the conversation', async () => {
    const { container } = render(<SessionBoard onClose={vi.fn()} />);
    const trigger = container.querySelector<HTMLButtonElement>('.ax-board-card__folder')!;
    fireEvent.click(trigger);

    const menu = container.querySelector<HTMLElement>('#ax-board-move-menu');
    expect(menu).toBeTruthy();

    const targetOption = Array.from(menu!.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent?.includes('Work'),
    )!;
    fireEvent.click(targetOption);

    await waitFor(() => {
      expect(mocks.dispatch).toHaveBeenCalledWith({
        kind: 'conversation/move',
        conversationId: 'conv-1',
        folderId: 'f1',
      });
      expect(container.querySelector('.ax-board__notice')).toBeTruthy();
    });
  });
});

describe('SessionBoard native ChatGPT Projects', () => {
  it('renders a read-only Projects rail section, filters by gizmoId, and displays card badges', () => {
    const now = Date.now();
    mocks.projects = [
      { id: 'g-q4', name: 'Q4 Launch' },
      { id: 'g-docs', name: 'Docs Audit' },
    ];
    mocks.items = [
      {
        id: 'conv-1',
        title: 'Pricing tier check',
        createTime: now,
        updateTime: now,
        isArchived: false,
        isStarred: false,
        gizmoId: 'g-q4',
      },
      {
        id: 'conv-2',
        title: 'Docs audit notes',
        createTime: now,
        updateTime: now,
        isArchived: false,
        isStarred: false,
        gizmoId: 'g-docs',
      },
    ];

    const { container } = render(<SessionBoard onClose={vi.fn()} />);

    expect(container.querySelector('.ax-board-rail__projects')).toBeTruthy();
    expect(container.querySelectorAll('.ax-board-card__project')).toHaveLength(2);

    const projectButtons = container.querySelectorAll<HTMLButtonElement>('.ax-board-rail__project');
    expect(projectButtons).toHaveLength(2);
    fireEvent.click(projectButtons[0]!);

    expect(projectButtons[0]).toHaveAttribute('data-active', 'true');
    expect(container.querySelector('.ax-board-main__title')?.textContent).toBe('Q4 Launch');
    expect(container.querySelectorAll('.ax-board-card')).toHaveLength(1);
    expect(container.querySelector('.ax-board-card__title')?.textContent).toBe(
      'Pricing tier check',
    );
  });

  it('hides the Projects rail section when no projects exist', () => {
    mocks.projects = [];
    const { container } = render(<SessionBoard onClose={vi.fn()} />);
    expect(container.querySelector('.ax-board-rail__projects')).toBeNull();
  });
});

describe('SessionBoard bulk export and selection lifecycle', () => {
  const detail1: ConversationDetail = {
    id: 'conv-1',
    title: 'Chat 1',
    createTime: 1,
    updateTime: 1,
    messages: [{ id: 'm1', role: 'user', text: 'Hello', createTime: 1 }],
  };

  it('exports selected conversations as ZIP and PDF from the sticky bulk bar and keeps selection active', async () => {
    mocks.getConversation.mockResolvedValue(detail1);
    const { container } = render(<SessionBoard onClose={vi.fn()} />);

    fireEvent.click(container.querySelector<HTMLButtonElement>('.ax-board-main__select')!);
    const checkbox = container.querySelector<HTMLInputElement>('.ax-board-card__check input')!;
    fireEvent.click(checkbox);

    const bulk = container.querySelector<HTMLElement>('.ax-board-bulk')!;
    expect(within(bulk).getByRole('button', { name: 'Export ZIP' })).toBeEnabled();
    expect(within(bulk).getByRole('button', { name: 'Export PDF' })).toBeEnabled();

    fireEvent.click(within(bulk).getByRole('button', { name: 'Export ZIP' }));

    await waitFor(() => {
      expect(mocks.downloadBlob).toHaveBeenCalledWith(
        expect.stringMatching(/^anexo-conversations-\d{4}-\d{2}-\d{2}\.zip$/),
        expect.any(Uint8Array),
        'application/zip',
      );
      const notice = bulk.querySelector('.ax-bulk-bar__notice[role="status"][aria-live="polite"]');
      expect(notice).toHaveTextContent('Exported 1 conversations.');
    });

    // Selection stays active so user can also print PDF or move
    fireEvent.click(within(bulk).getByRole('button', { name: 'Export PDF' }));
    await waitFor(() => {
      expect(mocks.printBulkConversationsAsPdf).toHaveBeenCalledWith([detail1]);
    });
  });

  it('hides Export ZIP and Export PDF when settings.features.export is false', () => {
    const db = useDbStore.getState().db;
    useDbStore.setState({
      db: {
        ...db,
        settings: {
          ...db.settings,
          features: { ...db.settings.features, export: false },
        },
      },
    });

    const { container } = render(<SessionBoard onClose={vi.fn()} />);
    fireEvent.click(container.querySelector<HTMLButtonElement>('.ax-board-main__select')!);
    const bulk = container.querySelector<HTMLElement>('.ax-board-bulk')!;
    expect(within(bulk).queryByRole('button', { name: 'Export ZIP' })).toBeNull();
    expect(within(bulk).queryByRole('button', { name: 'Export PDF' })).toBeNull();
  });

  it('exits selection when scope changes or settings.features.bulk turns false', async () => {
    const { container } = render(<SessionBoard onClose={vi.fn()} />);

    fireEvent.click(container.querySelector<HTMLButtonElement>('.ax-board-main__select')!);
    expect(container.querySelector('.ax-board-bulk')).not.toBeNull();

    // Switching scope exits selection mode via resetKey
    const folder = container.querySelector<HTMLElement>('.ax-board-rail__folder')!;
    fireEvent.click(folder);
    await waitFor(() => {
      expect(container.querySelector('.ax-board-bulk')).toBeNull();
    });

    // Re-enter selection then disable bulk feature flag
    fireEvent.click(container.querySelector<HTMLButtonElement>('.ax-board-main__select')!);
    expect(container.querySelector('.ax-board-bulk')).not.toBeNull();

    const db = useDbStore.getState().db;
    act(() => {
      useDbStore.setState({
        db: {
          ...db,
          settings: {
            ...db.settings,
            features: { ...db.settings.features, bulk: false },
          },
        },
      });
    });
    await waitFor(() => {
      expect(container.querySelector('.ax-board-bulk')).toBeNull();
    });
  });
});

describe('SessionBoard safe conversation navigation', () => {
  it('navigates with encoded path for valid IDs and aborts with error notice for unsafe IDs', () => {
    const originalLocation = window.location;
    const assignMock = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, origin: 'https://chatgpt.com', assign: assignMock },
    });

    try {
      const now = Date.now();
      mocks.items = [
        {
          id: 'local-chatgpt:abc-2',
          title: 'Valid session',
          createTime: now,
          updateTime: now,
          isArchived: false,
          isStarred: false,
          gizmoId: null,
        },
        {
          id: '../auth/logout',
          title: 'Crafted session',
          createTime: now,
          updateTime: now,
          isArchived: false,
          isStarred: false,
          gizmoId: null,
        },
      ];

      const onClose = vi.fn();
      const { container } = render(<SessionBoard onClose={onClose} />);
      const titles = Array.from(
        container.querySelectorAll<HTMLAnchorElement>('.ax-board-card__title'),
      );
      expect(titles).toHaveLength(2);

      // Clicking unsafe session aborts navigation, does not close, and shows an error notice.
      fireEvent.click(titles[1]!);
      expect(assignMock).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      const notice = container.querySelector('.ax-board__notice');
      expect(notice).toHaveAttribute('data-error', 'true');
      expect(notice?.textContent).toMatch(/Invalid conversation ID/);

      // Clicking valid session closes and navigates to encoded /c/ path.
      fireEvent.click(titles[0]!);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(assignMock).toHaveBeenCalledWith('/c/local-chatgpt%3Aabc-2');
    } finally {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      });
    }
  });
});

describe('SessionBoard bounded auto-pagination and partial-load states', () => {
  it('shows partial-load empty state instead of false empty state, auto-fetches until match or 5-page cap, and supports manual Load more', () => {
    mocks.total = 200;
    mocks.hasNextPage = true;
    const { container, rerender } = render(<SessionBoard onClose={vi.fn()} />);

    // Select folder f1 which has 0 loaded matches
    const folder = container.querySelector<HTMLElement>('.ax-board-rail__folder')!;
    fireEvent.click(folder);

    expect(container.textContent).not.toContain('No chats match this view.');
    expect(container.textContent).toContain('No matches in loaded chats yet.');
    expect(container.textContent).toContain('Loaded 1 of 200 conversations.');
    expect(mocks.fetchNextPage).toHaveBeenCalledTimes(1);

    // Load 5 pages without matches -> hits burst cap
    for (let page = 2; page <= 6; page += 1) {
      mocks.items = [
        ...mocks.items,
        {
          id: `conv-extra-${page}`,
          title: `Other ${page}`,
          createTime: page,
          updateTime: page,
          isArchived: false,
          isStarred: false,
          gizmoId: null,
        },
      ];
      rerender(<SessionBoard onClose={vi.fn()} />);
    }

    expect(mocks.fetchNextPage).toHaveBeenCalledTimes(5);
    expect(container.textContent).toContain('Paused automatic loading to avoid rate limits.');

    // Click manual Load more -> resets burst and fetches next page
    const loadMoreBtn = container.querySelector<HTMLButtonElement>('.ax-conv-load-more')!;
    expect(loadMoreBtn).toBeTruthy();
    fireEvent.click(loadMoreBtn);
    expect(mocks.fetchNextPage).toHaveBeenCalledTimes(6);

    // Once a matching chat arrives while hasNextPage is still true, shows partial-loaded note and sentinel Load more button
    const db = useDbStore.getState().db;
    act(() => {
      useDbStore.setState({
        db: {
          ...db,
          conversationFolders: { ...db.conversationFolders, 'conv-match': 'f1' },
        },
      });
    });
    mocks.items = [
      ...mocks.items,
      {
        id: 'conv-match',
        title: 'Older Work Chat',
        createTime: 10,
        updateTime: 10,
        isArchived: false,
        isStarred: false,
        gizmoId: null,
      },
    ];
    rerender(<SessionBoard onClose={vi.fn()} />);

    expect(container.textContent).toContain('Older Work Chat');
    expect(container.querySelector('.ax-board__partial-note')?.textContent).toContain(
      'Showing matches from 7 of 200 loaded chats',
    );
    expect(container.querySelector('.ax-conv-sentinel .ax-conv-load-more')).toBeTruthy();
  });

  it('halts auto-pagination on error and invokes refetch when Retry is clicked', () => {
    mocks.hasNextPage = true;
    mocks.error = new Error('HTTP 429');
    const { container } = render(<SessionBoard onClose={vi.fn()} />);

    const folder = container.querySelector<HTMLElement>('.ax-board-rail__folder')!;
    fireEvent.click(folder);
    expect(mocks.fetchNextPage).not.toHaveBeenCalled();

    const retryBtn = within(container).getByRole('button', { name: 'Retry' });
    fireEvent.click(retryBtn);
    expect(mocks.refetch).toHaveBeenCalledTimes(1);
  });
});

describe('SessionBoard uncovered interaction and state branches', () => {
  it('toggles card star state via patch.mutate', () => {
    const { container } = render(<SessionBoard onClose={vi.fn()} />);
    const starBtn = container.querySelector<HTMLButtonElement>('.ax-board-card__star')!;
    fireEvent.click(starBtn);
    expect(mocks.patchMutate).toHaveBeenCalledWith({
      id: 'conv-1',
      patch: { isStarred: true },
    });
  });

  it('changes bulk move target and executes bulk move', async () => {
    const { container } = render(<SessionBoard onClose={vi.fn()} />);
    fireEvent.click(container.querySelector<HTMLButtonElement>('.ax-board-main__select')!);
    fireEvent.click(container.querySelector<HTMLInputElement>('.ax-board-card__check input')!);

    const bulk = container.querySelector<HTMLElement>('.ax-board-bulk')!;
    const select = bulk.querySelector<HTMLSelectElement>('select')!;
    fireEvent.change(select, { target: { value: 'f1' } });
    fireEvent.click(within(bulk).getByRole('button', { name: 'Move' }));

    await waitFor(() => {
      expect(mocks.dispatch).toHaveBeenCalledWith({
        kind: 'conversation/move',
        conversationId: 'conv-1',
        folderId: 'f1',
      });
    });
  });

  it('handles move-menu toggle, Escape dismissal with focus restoration, and same-folder no-op', () => {
    const rafSpy = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      });
    try {
      const { container } = render(<SessionBoard onClose={vi.fn()} />);
      const trigger = container.querySelector<HTMLButtonElement>('.ax-board-card__folder')!;

      // Escape returns false when move menu is closed
      expect(mocks.lastEscapeHandler?.()).toBe(false);

      // Open move menu and click same trigger to toggle closed
      fireEvent.click(trigger);
      expect(container.querySelector('#ax-board-move-menu')).toBeTruthy();
      fireEvent.click(trigger);
      expect(container.querySelector('#ax-board-move-menu')).toBeNull();

      // Open again and dismiss via Escape -> returns true and restores focus to trigger
      fireEvent.click(trigger);
      expect(container.querySelector('#ax-board-move-menu')).toBeTruthy();
      act(() => {
        expect(mocks.lastEscapeHandler?.()).toBe(true);
      });
      expect(container.querySelector('#ax-board-move-menu')).toBeNull();
      expect(document.activeElement).toBe(trigger);

      // Choosing the current folder (Unfiled / null) closes menu without dispatching a move
      fireEvent.click(trigger);
      const menu = container.querySelector<HTMLElement>('#ax-board-move-menu')!;
      const unfiledBtn = Array.from(menu.querySelectorAll<HTMLButtonElement>('button'))[0]!;
      fireEvent.click(unfiledBtn);
      expect(container.querySelector('#ax-board-move-menu')).toBeNull();
      expect(mocks.dispatch).not.toHaveBeenCalled();
    } finally {
      rafSpy.mockRestore();
    }
  });

  it('clears drop highlight on dragleave outside target and clears drag state on dragend', () => {
    const { container } = render(<SessionBoard onClose={vi.fn()} />);
    const card = container.querySelector<HTMLElement>('.ax-board-card')!;
    const folder = container.querySelector<HTMLElement>('.ax-board-rail__folder')!;
    const child = folder.querySelector<HTMLElement>('.ax-board-rail__name')!;

    const dragStart = new Event('dragstart', { bubbles: true, cancelable: true });
    Object.defineProperty(dragStart, 'dataTransfer', {
      value: { types: [], setData: vi.fn(), getData: () => '', effectAllowed: 'all' },
    });
    fireEvent(card, dragStart);
    expect(card).toHaveAttribute('data-dragging', 'true');

    fireDrag(folder, 'dragover', ['application/x-anexo-conversation-ids']);
    expect(folder).toHaveAttribute('data-drop-active', 'true');

    // Leaving into a child element keeps drop active
    const innerLeave = new Event('dragleave', { bubbles: true, cancelable: true });
    Object.defineProperty(innerLeave, 'relatedTarget', { value: child });
    fireEvent(folder, innerLeave);
    expect(folder).toHaveAttribute('data-drop-active', 'true');

    // Leaving outside clears drop active
    const outerLeave = new Event('dragleave', { bubbles: true, cancelable: true });
    Object.defineProperty(outerLeave, 'relatedTarget', { value: document.body });
    fireEvent(folder, outerLeave);
    expect(folder).toHaveAttribute('data-drop-active', 'false');

    // Drag end clears dragging attribute
    fireEvent(card, new Event('dragend', { bubbles: true }));
    expect(card).toHaveAttribute('data-dragging', 'false');
  });

  it('toggles notes/bookmarks filters, clears filters, and handles feature-flag and deleted-scope resets', async () => {
    const db = useDbStore.getState().db;
    useDbStore.setState({
      db: {
        ...db,
        notes: {
          n1: {
            id: 'n1',
            conversationId: 'conv-1',
            messageId: null,
            messageIndex: 0,
            role: 'user',
            anchorText: null,
            text: 'hello',
            conversationTitle: 'Chat 1',
            createdAt: 1,
            updatedAt: 1,
            orphaned: false,
          },
        },
        bookmarks: {
          b1: {
            id: 'b1',
            conversationId: 'conv-1',
            messageId: 'm1',
            messageIndex: 0,
            role: 'assistant',
            preview: 'snippet',
            conversationTitle: 'Chat 1',
            createdAt: 1,
          },
        },
      },
    });
    mocks.projects = [{ id: 'g-1', name: 'Launch' }];

    const onClose = vi.fn();
    const { container, rerender } = render(<SessionBoard onClose={onClose} />);

    const filterChips = container.querySelectorAll<HTMLButtonElement>(
      '.ax-board-main__filters .ax-board-chip',
    );
    expect(filterChips).toHaveLength(2);
    const [notesBtn, bookmarksBtn] = filterChips;
    fireEvent.click(notesBtn!);
    fireEvent.click(bookmarksBtn!);
    expect(notesBtn).toHaveAttribute('aria-pressed', 'true');
    expect(bookmarksBtn).toHaveAttribute('aria-pressed', 'true');

    const searchInput = container.querySelector<HTMLInputElement>('.ax-board__search-input')!;
    fireEvent.change(searchInput, { target: { value: 'hello' } });
    expect(searchInput.value).toBe('hello');
    expect(container.querySelector('.ax-board__search-note')).toBeTruthy();

    const clearBtn = container.querySelector<HTMLButtonElement>('.ax-board-clear')!;
    expect(clearBtn).toBeTruthy();
    fireEvent.click(clearBtn);
    expect(searchInput.value).toBe('');
    expect(notesBtn).toHaveAttribute('aria-pressed', 'false');
    expect(bookmarksBtn).toHaveAttribute('aria-pressed', 'false');

    // Selecting a project then removing it resets scope to All chats
    fireEvent.click(container.querySelector<HTMLButtonElement>('.ax-board-rail__project')!);
    expect(container.querySelector('.ax-board-main__title')?.textContent).toBe('Launch');
    mocks.projects = [{ id: 'g-2', name: 'Other' }];
    rerender(<SessionBoard onClose={onClose} />);
    await waitFor(() => {
      expect(container.querySelector('.ax-board-main__title')?.textContent).toBe('All chats');
    });

    // Disabling sidebar feature closes the board
    const latestDb = useDbStore.getState().db;
    act(() => {
      useDbStore.setState({
        db: {
          ...latestDb,
          settings: {
            ...latestDb.settings,
            features: {
              ...latestDb.settings.features,
              notes: false,
              bookmarks: false,
              sidebar: false,
            },
          },
        },
      });
    });
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('renders loading skeletons, standard empty state, inline retry with loaded items, backdrop close, current chat close, and AI drawer toggle', () => {
    // Loading state with 0 items
    mocks.items = [];
    mocks.isPending = true;
    const onClose = vi.fn();
    const { container, rerender } = render(<SessionBoard onClose={onClose} />);
    expect(container.querySelectorAll('.ax-board-skeleton')).toHaveLength(6);

    // Standard empty state (not loading, no error, no next page)
    mocks.isPending = false;
    rerender(<SessionBoard onClose={onClose} />);
    expect(container.textContent).toContain('No chats match this view.');

    // Error with >0 items shows inline retry button
    mocks.items = [
      {
        id: 'conv-1',
        title: 'Chat 1',
        createTime: 1,
        updateTime: Date.now(),
        isArchived: false,
        isStarred: false,
        gizmoId: null,
      },
    ];
    mocks.error = new Error('HTTP 500');
    rerender(<SessionBoard onClose={onClose} />);
    const retryBtn = within(container).getByRole('button', { name: 'Retry' });
    fireEvent.click(retryBtn);
    expect(mocks.refetch).toHaveBeenCalledTimes(1);

    // Clicking current conversation closes board without window.location.assign
    fireEvent.click(container.querySelector<HTMLAnchorElement>('.ax-board-card__title')!);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Clicking backdrop closes board
    fireEvent.mouseDown(container.querySelector<HTMLElement>('.ax-backdrop')!);
    expect(onClose).toHaveBeenCalledTimes(2);

    // AI drawer toggle opens and closes drawer
    const aiToggle = container.querySelector<HTMLButtonElement>('.ax-board-ai-toggle')!;
    fireEvent.click(aiToggle);
    expect(aiToggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(aiToggle);
    expect(aiToggle).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('SessionBoard bulk move isolation and idle batch drag', () => {
  function dragCardToFolder(card: HTMLElement, folder: HTMLElement) {
    const store = new Map<string, string>();
    const dataTransfer = {
      get types() {
        return [...store.keys()];
      },
      getData: (type: string) => store.get(type) ?? '',
      setData: (type: string, value: string) => {
        store.set(type, value);
      },
      dropEffect: 'none',
      effectAllowed: 'all',
    };
    const dragStart = new Event('dragstart', { bubbles: true, cancelable: true });
    Object.defineProperty(dragStart, 'dataTransfer', { value: dataTransfer });
    fireEvent(card, dragStart);

    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: dataTransfer });
    fireEvent(folder, drop);
  }

  it('keeps running, 429-paused, and retryable bulk export state intact during card menu and DnD moves', async () => {
    const now = Date.now();
    mocks.items = [
      {
        id: 'conv-1',
        title: 'Chat 1',
        createTime: now,
        updateTime: now,
        isArchived: false,
        isStarred: false,
        gizmoId: null,
      },
      {
        id: 'conv-2',
        title: 'Chat 2',
        createTime: now - 10,
        updateTime: now - 10,
        isArchived: false,
        isStarred: false,
        gizmoId: null,
      },
    ];
    let resolveConv1!: (value: ConversationDetail | null) => void;
    let rateLimitConv2 = true;
    mocks.getConversation.mockImplementation((id: string) => {
      if (id === 'conv-1') {
        return new Promise<ConversationDetail | null>((resolve) => {
          resolveConv1 = resolve;
        });
      }
      if (id === 'conv-2' && rateLimitConv2) {
        rateLimitConv2 = false;
        return Promise.reject(new ChatGptApiError(429, 'Too Many Requests'));
      }
      return Promise.resolve(null);
    });

    const { container } = render(<SessionBoard onClose={vi.fn()} />);

    // Select both cards and start Export ZIP
    fireEvent.click(container.querySelector<HTMLButtonElement>('.ax-board-main__select')!);
    const checkboxes = container.querySelectorAll<HTMLInputElement>('.ax-board-card__check input');
    fireEvent.click(checkboxes[0]!);
    fireEvent.click(checkboxes[1]!);

    const bulkBar = container.querySelector<HTMLElement>('.ax-board-bulk')!;
    fireEvent.click(within(bulkBar).getByRole('button', { name: 'Export ZIP' }));
    await waitFor(() => {
      expect(within(bulkBar).getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    });

    // 1. Move conv-1 via card folder menu while bulk export is running
    const cards = container.querySelectorAll<HTMLElement>('.ax-board-card');
    fireEvent.click(cards[0]!.querySelector<HTMLButtonElement>('.ax-board-card__folder')!);
    const menu = container.querySelector<HTMLElement>('#ax-board-move-menu')!;
    const workOption = Array.from(menu.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Work'),
    )!;
    fireEvent.click(workOption);

    await waitFor(() => {
      expect(mocks.dispatch).toHaveBeenCalledWith({
        kind: 'conversation/move',
        conversationId: 'conv-1',
        folderId: 'f1',
      });
    });
    expect(container.querySelector('.ax-board-bulk')).not.toBeNull();
    expect(within(bulkBar).getByRole('button', { name: 'Stop' })).toBeInTheDocument();

    // Resolve conv-1 -> conv-2 triggers 429 pause
    act(() => {
      resolveConv1({
        id: 'conv-1',
        title: 'Chat 1',
        createTime: 1,
        updateTime: 1,
        messages: [{ id: 'm1', role: 'user', text: 'Hi', createTime: 1 }],
      });
    });
    await waitFor(() => {
      expect(within(bulkBar).getByRole('button', { name: 'Resume' })).toBeInTheDocument();
    });

    // 2. Drag conv-1 onto Work while paused -> moves ONLY conv-1, keeps paused state & buffer
    mocks.dispatch.mockClear();
    const folder = container.querySelector<HTMLElement>('.ax-board-rail__folder')!;
    dragCardToFolder(cards[0]!, folder);

    await waitFor(() => {
      expect(mocks.dispatch).toHaveBeenCalledTimes(1);
      expect(mocks.dispatch).toHaveBeenCalledWith({
        kind: 'conversation/move',
        conversationId: 'conv-1',
        folderId: 'f1',
      });
    });
    expect(within(bulkBar).getByRole('button', { name: 'Resume' })).toBeInTheDocument();

    // Resume -> conv-2 fails permanently -> Retry failed (1) and Export fetched (1) appear
    fireEvent.click(within(bulkBar).getByRole('button', { name: 'Resume' }));
    await waitFor(() => {
      expect(within(bulkBar).getByRole('button', { name: 'Retry failed (1)' })).toBeInTheDocument();
      expect(
        within(bulkBar).getByRole('button', { name: 'Export fetched (1)' }),
      ).toBeInTheDocument();
    });

    // 3. Drag conv-2 onto Work while retry/export buffer is pending -> moves ONLY conv-2, keeps buffer
    mocks.dispatch.mockClear();
    dragCardToFolder(cards[1]!, folder);
    await waitFor(() => {
      expect(mocks.dispatch).toHaveBeenCalledTimes(1);
      expect(mocks.dispatch).toHaveBeenCalledWith({
        kind: 'conversation/move',
        conversationId: 'conv-2',
        folderId: 'f1',
      });
    });
    expect(within(bulkBar).getByRole('button', { name: 'Retry failed (1)' })).toBeInTheDocument();
    expect(within(bulkBar).getByRole('button', { name: 'Export fetched (1)' })).toBeInTheDocument();

    // Clicking Export fetched downloads the buffered conv-1
    fireEvent.click(within(bulkBar).getByRole('button', { name: 'Export fetched (1)' }));
    await waitFor(() => {
      expect(mocks.downloadBlob).toHaveBeenCalledTimes(1);
    });
  });

  it('preserves idle selection-batch drag teardown while keeping selection when dragging an unselected card', async () => {
    const now = Date.now();
    mocks.items = [
      {
        id: 'conv-1',
        title: 'Chat 1',
        createTime: now,
        updateTime: now,
        isArchived: false,
        isStarred: false,
        gizmoId: null,
      },
      {
        id: 'conv-2',
        title: 'Chat 2',
        createTime: now - 10,
        updateTime: now - 10,
        isArchived: false,
        isStarred: false,
        gizmoId: null,
      },
    ];

    const { container } = render(<SessionBoard onClose={vi.fn()} />);
    fireEvent.click(container.querySelector<HTMLButtonElement>('.ax-board-main__select')!);
    const checkboxes = container.querySelectorAll<HTMLInputElement>('.ax-board-card__check input');
    const cards = container.querySelectorAll<HTMLElement>('.ax-board-card');
    const folder = container.querySelector<HTMLElement>('.ax-board-rail__folder')!;

    // Select only conv-1, drag unselected conv-2 -> moves only conv-2, keeps selection active
    fireEvent.click(checkboxes[0]!);
    dragCardToFolder(cards[1]!, folder);
    await waitFor(() => {
      expect(mocks.dispatch).toHaveBeenCalledTimes(1);
      expect(mocks.dispatch).toHaveBeenCalledWith({
        kind: 'conversation/move',
        conversationId: 'conv-2',
        folderId: 'f1',
      });
    });
    expect(container.querySelector('.ax-board-bulk')).not.toBeNull();

    // Now also select conv-2 and drag conv-1 -> moves both and tears down idle selection
    mocks.dispatch.mockClear();
    fireEvent.click(checkboxes[1]!);
    dragCardToFolder(cards[0]!, folder);
    await waitFor(() => {
      expect(mocks.dispatch).toHaveBeenCalledTimes(2);
      expect(container.querySelector('.ax-board-bulk')).toBeNull();
    });
  });
});

describe('SessionBoard dismissal guards', () => {
  it('layers Escape dismissal for move menu, AI drawer, and idle close', () => {
    const rafSpy = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      });
    try {
      const onClose = vi.fn();
      const { container } = render(<SessionBoard onClose={onClose} />);
      const aiToggle = container.querySelector<HTMLButtonElement>('.ax-board-ai-toggle')!;
      const trigger = container.querySelector<HTMLButtonElement>('.ax-board-card__folder')!;

      // Open both AI drawer and move menu
      fireEvent.click(aiToggle);
      expect(aiToggle).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(trigger);
      expect(container.querySelector('#ax-board-move-menu')).toBeTruthy();

      // 1st Escape closes only the move menu and restores focus to trigger
      act(() => {
        expect(mocks.lastEscapeHandler?.()).toBe(true);
      });
      expect(container.querySelector('#ax-board-move-menu')).toBeNull();
      expect(document.activeElement).toBe(trigger);
      expect(aiToggle).toHaveAttribute('aria-pressed', 'true');
      expect(onClose).not.toHaveBeenCalled();

      // 2nd Escape closes the AI drawer while keeping the board open
      act(() => {
        expect(mocks.lastEscapeHandler?.()).toBe(true);
      });
      expect(aiToggle).toHaveAttribute('aria-pressed', 'false');
      expect(onClose).not.toHaveBeenCalled();

      // 3rd Escape falls through so useDialogFocus can dismiss the idle board
      expect(mocks.lastEscapeHandler?.()).toBe(false);
    } finally {
      rafSpy.mockRestore();
    }
  });

  it('blocks Escape, backdrop mousedown, and header close during running and 429-paused bulk runs, then restores dismissal after stopping', async () => {
    const now = Date.now();
    mocks.items = [
      {
        id: 'conv-1',
        title: 'Chat 1',
        createTime: now,
        updateTime: now,
        isArchived: false,
        isStarred: false,
        gizmoId: null,
      },
      {
        id: 'conv-2',
        title: 'Chat 2',
        createTime: now - 10,
        updateTime: now - 10,
        isArchived: false,
        isStarred: false,
        gizmoId: null,
      },
    ];
    let resolveConv1!: (value: ConversationDetail | null) => void;
    mocks.getConversation.mockImplementation((id: string) => {
      if (id === 'conv-1') {
        return new Promise<ConversationDetail | null>((resolve) => {
          resolveConv1 = resolve;
        });
      }
      return Promise.reject(new ChatGptApiError(429, 'Too Many Requests'));
    });

    const onClose = vi.fn();
    const { container } = render(<SessionBoard onClose={onClose} />);
    const header = container.querySelector<HTMLElement>('.ax-board__header')!;
    const closeBtn = within(header).getByRole('button', { name: 'Close' });
    const backdrop = container.querySelector<HTMLElement>('.ax-backdrop')!;
    const aiToggle = container.querySelector<HTMLButtonElement>('.ax-board-ai-toggle')!;

    expect(closeBtn).toBeEnabled();

    // Start a bulk export run
    fireEvent.click(container.querySelector<HTMLButtonElement>('.ax-board-main__select')!);
    const checkboxes = container.querySelectorAll<HTMLInputElement>('.ax-board-card__check input');
    fireEvent.click(checkboxes[0]!);
    fireEvent.click(checkboxes[1]!);

    const bulkBar = container.querySelector<HTMLElement>('.ax-board-bulk')!;
    fireEvent.click(within(bulkBar).getByRole('button', { name: 'Export ZIP' }));
    await waitFor(() => {
      expect(within(bulkBar).getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    });

    // While running: header close is disabled, backdrop click is ignored
    expect(closeBtn).toBeDisabled();
    fireEvent.click(closeBtn);
    fireEvent.mouseDown(backdrop);
    expect(onClose).not.toHaveBeenCalled();

    // Open AI drawer while running: 1st Escape closes AI drawer, 2nd Escape still blocks board close
    fireEvent.click(aiToggle);
    expect(aiToggle).toHaveAttribute('aria-pressed', 'true');
    act(() => {
      expect(mocks.lastEscapeHandler?.()).toBe(true);
    });
    expect(aiToggle).toHaveAttribute('aria-pressed', 'false');
    expect(mocks.lastEscapeHandler?.()).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    // Transition to 429-paused state: dismissal remains blocked
    act(() => {
      resolveConv1({
        id: 'conv-1',
        title: 'Chat 1',
        createTime: 1,
        updateTime: 1,
        messages: [{ id: 'm1', role: 'user', text: 'Hi', createTime: 1 }],
      });
    });
    await waitFor(() => {
      expect(within(bulkBar).getByRole('button', { name: 'Resume' })).toBeInTheDocument();
    });
    expect(closeBtn).toBeDisabled();
    fireEvent.click(closeBtn);
    fireEvent.mouseDown(backdrop);
    expect(mocks.lastEscapeHandler?.()).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    // Stop the paused run: dismissal controls are re-enabled
    fireEvent.click(within(bulkBar).getByRole('button', { name: 'Stop' }));
    await waitFor(() => {
      expect(closeBtn).toBeEnabled();
    });
    expect(mocks.lastEscapeHandler?.()).toBe(false);

    fireEvent.mouseDown(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('restores dismissal after a bulk run completes normally', async () => {
    let resolveConv1!: (value: ConversationDetail | null) => void;
    mocks.getConversation.mockImplementation(
      () =>
        new Promise<ConversationDetail | null>((resolve) => {
          resolveConv1 = resolve;
        }),
    );

    const onClose = vi.fn();
    const { container } = render(<SessionBoard onClose={onClose} />);
    const header = container.querySelector<HTMLElement>('.ax-board__header')!;
    const closeBtn = within(header).getByRole('button', { name: 'Close' });
    const backdrop = container.querySelector<HTMLElement>('.ax-backdrop')!;

    fireEvent.click(container.querySelector<HTMLButtonElement>('.ax-board-main__select')!);
    fireEvent.click(container.querySelector<HTMLInputElement>('.ax-board-card__check input')!);

    const bulkBar = container.querySelector<HTMLElement>('.ax-board-bulk')!;
    fireEvent.click(within(bulkBar).getByRole('button', { name: 'Export ZIP' }));
    await waitFor(() => {
      expect(closeBtn).toBeDisabled();
    });
    expect(mocks.lastEscapeHandler?.()).toBe(true);
    fireEvent.mouseDown(backdrop);
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      resolveConv1({
        id: 'conv-1',
        title: 'Chat 1',
        createTime: 1,
        updateTime: 1,
        messages: [{ id: 'm1', role: 'user', text: 'Hi', createTime: 1 }],
      });
    });

    await waitFor(() => {
      expect(closeBtn).toBeEnabled();
      expect(mocks.downloadBlob).toHaveBeenCalledTimes(1);
    });
    expect(mocks.lastEscapeHandler?.()).toBe(false);
    fireEvent.mouseDown(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
