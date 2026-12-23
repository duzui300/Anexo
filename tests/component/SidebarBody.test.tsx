import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarBody } from '@/app/sidebar/SidebarBody';
import { applyCommand, type DbCommand } from '@/data/commands';
import { createDefaultDb } from '@/data/defaults';
import { FOLDER_COLORS } from '@/domain/folder-colors';
import { useDbStore } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import type { ConversationSummary, ProjectSummary } from '@/types/chatgpt';
import { resetUiStore } from '../helpers/test-harness';

const mocks = vi.hoisted(() => ({
  items: [] as ConversationSummary[],
  projects: [] as ProjectSummary[],
  searchTotal: null as number | null,
  debouncedQuery: '',
  dispatch: vi.fn(async (command: unknown) => command),
}));

vi.mock('@/features/conversations/use-conversation-feed', () => ({
  useConversationFeed: ({ query }: { query: string }) => ({
    items: mocks.items,
    sourceItems: mocks.items,
    total: mocks.items.length,
    searchTotal: mocks.searchTotal,
    debouncedQuery: mocks.debouncedQuery || query.trim(),
    immediateQuery: query.trim(),
    loading: false,
    isSearching: false,
    error: null,
    hasNextPage: false,
    isFetchingNextPage: false,
    loadMore: vi.fn(),
    retry: vi.fn(),
  }),
}));

vi.mock('@/features/conversations/hooks', () => ({
  useProjects: () => ({ data: mocks.projects, isPending: false, error: null }),
  useConversationPatch: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(async () => {}) }),
  useConversationDelete: () => ({ mutateAsync: vi.fn(async () => {}) }),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: (command: unknown) => mocks.dispatch(command),
  updateSettings: vi.fn(async () => {}),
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
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}));

beforeEach(() => {
  mocks.dispatch.mockReset().mockImplementation(async (command: unknown) => {
    const next = applyCommand(useDbStore.getState().db, command as DbCommand);
    useDbStore.setState({ db: next });
    return next;
  });
  mocks.searchTotal = null;
  mocks.debouncedQuery = '';
  resetUiStore();

  const now = Date.now();
  mocks.items = [
    {
      id: 'c1',
      title: 'Root folder chat',
      createTime: now,
      updateTime: now,
      isArchived: false,
      isStarred: true,
      gizmoId: null,
    },
    {
      id: 'c2',
      title: 'Child folder chat',
      createTime: now,
      updateTime: now,
      isArchived: false,
      isStarred: false,
      gizmoId: null,
    },
    {
      id: 'c3',
      title: 'Unfiled starred chat',
      createTime: now,
      updateTime: now,
      isArchived: false,
      isStarred: true,
      gizmoId: null,
    },
  ];
  mocks.projects = [];

  const db = createDefaultDb(1000);
  db.folders.f_parent = {
    id: 'f_parent',
    name: 'Work',
    color: FOLDER_COLORS[2],
    parentId: null,
    order: 100,
    createdAt: 1,
    updatedAt: 1,
  };
  db.folders.f_child = {
    id: 'f_child',
    name: 'Specs',
    color: '#123456',
    parentId: 'f_parent',
    order: 100,
    createdAt: 1,
    updatedAt: 1,
  };
  db.conversationFolders.c1 = 'f_parent';
  db.conversationFolders.c2 = 'f_child';
  useDbStore.setState({ db, hydrated: true, error: null });
});

afterEach(() => {
  cleanup();
});

describe('SidebarBody filtering, search, and starred toggle', () => {
  it('filters by unfiled, parent folder (including descendants), and resets when selected folder disappears', () => {
    render(<SidebarBody open />);

    expect(screen.getByText('Root folder chat')).toBeInTheDocument();
    expect(screen.getByText('Child folder chat')).toBeInTheDocument();
    expect(screen.getByText('Unfiled starred chat')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Unfiled/ }));
    expect(screen.getByText('Unfiled starred chat')).toBeInTheDocument();
    expect(screen.queryByText('Root folder chat')).toBeNull();
    expect(screen.queryByText('Child folder chat')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Work/ }));
    expect(screen.getByText('Root folder chat')).toBeInTheDocument();
    expect(screen.getByText('Child folder chat')).toBeInTheDocument();
    expect(screen.queryByText('Unfiled starred chat')).toBeNull();

    // Deleting the selected folder from db falls back to 'all'
    act(() => {
      const next = applyCommand(useDbStore.getState().db, {
        kind: 'folder/delete',
        id: 'f_parent',
        reassignTo: null,
      });
      useDbStore.setState({ db: next });
    });

    expect(screen.getByText('Unfiled starred chat')).toBeInTheDocument();
  });

  it('syncs folder selection from organizerRequest and toggles starred-only filter', () => {
    render(<SidebarBody open />);

    act(() => {
      useUiStore.getState().requestOrganizer('unfiled');
    });
    expect(screen.getByText('Unfiled starred chat')).toBeInTheDocument();
    expect(screen.queryByText('Root folder chat')).toBeNull();

    act(() => {
      useUiStore.getState().requestOrganizer('all');
    });

    const starBtn = screen.getByRole('button', { name: 'Starred only' });
    expect(starBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(starBtn);
    expect(starBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Root folder chat')).toBeInTheDocument();
    expect(screen.getByText('Unfiled starred chat')).toBeInTheDocument();
    expect(screen.queryByText('Child folder chat')).toBeNull();

    fireEvent.click(starBtn);
    expect(starBtn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Child folder chat')).toBeInTheDocument();
  });

  it('updates search input and clears it via the inline clear button', () => {
    mocks.searchTotal = 5;
    render(<SidebarBody open />);

    const searchInput = screen.getByRole('textbox', {
      name: 'Search all conversations',
    }) as HTMLInputElement;
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();

    fireEvent.change(searchInput, { target: { value: 'roadmap' } });
    expect(searchInput.value).toBe('roadmap');

    const clearBtn = screen.getByRole('button', { name: 'Cancel' });
    fireEvent.click(clearBtn);
    expect(searchInput.value).toBe('');
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });
});

describe('SidebarBody folder creation form', () => {
  it('opens root folder form, allows swatch selection, creates folder, and selects it', async () => {
    render(<SidebarBody open />);

    fireEvent.click(screen.getByRole('button', { name: 'New folder' }));
    expect(screen.getByText('Top level')).toBeInTheDocument();

    const saveBtn = screen.getByRole('button', { name: 'Save' });
    expect(saveBtn).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'River' }));
    expect(screen.getByRole('button', { name: 'River' })).toHaveAttribute('aria-pressed', 'true');

    const nameInput = screen.getByRole('textbox', { name: 'Folder name' });
    fireEvent.change(nameInput, { target: { value: '  Research  ' } });
    expect(saveBtn).toBeEnabled();

    await act(async () => {
      fireEvent.submit(nameInput.closest('form')!);
      await Promise.resolve();
    });

    expect(mocks.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'folder/create',
        folder: expect.objectContaining({
          name: 'Research',
          parentId: null,
          color: '#4f7c85',
        }),
      }),
    );
    expect(screen.queryByRole('textbox', { name: 'Folder name' })).toBeNull();
  });

  it('inherits parent folder color in subfolder form, falls back for custom color, and supports Escape and Cancel', async () => {
    render(<SidebarBody open />);

    // Open subfolder form on Work (which has FOLDER_COLORS[2] = '#b08968' = Clay)
    const addSubfolderButtons = screen.getAllByRole('button', { name: 'Add subfolder' });
    fireEvent.click(addSubfolderButtons[0]!);

    expect(screen.getByText('Subfolder in “Work”')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clay' })).toHaveAttribute('aria-pressed', 'true');

    // Escape cancels and closes form
    const nameInput = screen.getByRole('textbox', { name: 'Folder name' });
    fireEvent.change(nameInput, { target: { value: 'Draft' } });
    fireEvent.keyDown(nameInput, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Folder name' })).toBeNull();

    // Open subfolder form on Specs (non-palette color '#123456' -> falls back to FOLDER_COLORS[0] = Bark)
    fireEvent.click(addSubfolderButtons[1]!);
    expect(screen.getByText('Subfolder in “Specs”')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bark' })).toHaveAttribute('aria-pressed', 'true');

    // Cancel button closes form
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox', { name: 'Folder name' })).toBeNull();
  });
});
