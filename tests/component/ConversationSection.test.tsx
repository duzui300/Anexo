import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatGptApiError } from '@/chatgpt/client';
import { ConversationSection } from '@/app/sidebar/ConversationSection';
import { useUiStore } from '@/stores/ui-store';
import type { ConversationSummary } from '@/types/chatgpt';
import type * as ExportConversation from '@/domain/export-conversation';
import type * as ExportBulk from '@/domain/export-bulk';
import { resetUiStore } from '../helpers/test-harness';

const mocks = vi.hoisted(() => ({
  patchMutate: vi.fn(),
  patchMutateAsync: vi.fn(),
  deleteMutateAsync: vi.fn(),
  getConversation: vi.fn(),
  printConversationAsPdf: vi.fn(),
  printBulkConversationsAsPdf: vi.fn(),
  dispatchAndCommit: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  updateSettings: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  clearPendingFolderForNewChat: vi.fn<() => Promise<void>>(async () => {}),
  rememberFolderForNewChat: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: (...args: unknown[]) => mocks.dispatchAndCommit(...args),
  updateSettings: (...args: unknown[]) => mocks.updateSettings(...args),
}));

vi.mock('@/app/sidebar/pending-folder', () => ({
  clearPendingFolderForNewChat: () => mocks.clearPendingFolderForNewChat(),
  rememberFolderForNewChat: (...args: unknown[]) => mocks.rememberFolderForNewChat(...args),
}));

vi.mock('@/chatgpt/conversations', () => ({
  getConversation: mocks.getConversation,
}));

vi.mock('@/domain/export-conversation', async (importOriginal) => {
  const actual = await importOriginal<typeof ExportConversation>();
  return { ...actual, printConversationAsPdf: mocks.printConversationAsPdf };
});

vi.mock('@/domain/export-bulk', async (importOriginal) => {
  const actual = await importOriginal<typeof ExportBulk>();
  return { ...actual, printBulkConversationsAsPdf: mocks.printBulkConversationsAsPdf };
});

vi.mock('@/features/conversations/hooks', () => ({
  useConversationPatch: () => ({
    mutate: mocks.patchMutate,
    mutateAsync: mocks.patchMutateAsync,
  }),
  useConversationDelete: () => ({
    mutateAsync: mocks.deleteMutateAsync,
  }),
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

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function summary(id: string): ConversationSummary {
  return {
    id,
    title: `Chat ${id}`,
    createTime: null,
    updateTime: null,
    isArchived: false,
    isStarred: false,
    gizmoId: null,
  };
}

function renderSection(
  ids = ['c1', 'c2'],
  overrides: { bulkEnabled?: boolean; exportEnabled?: boolean; selectionResetKey?: string } = {},
) {
  return render(
    <ConversationSection
      items={ids.map(summary)}
      total={ids.length}
      loading={false}
      error={null}
      hasNextPage={false}
      isFetchingNextPage={false}
      onLoadMore={() => {}}
      onRetry={() => {}}
      searchQuery=""
      selected="all"
      knownConversationIds={ids}
      folders={{}}
      assignments={{}}
      selectionResetKey={overrides.selectionResetKey}
      bulkEnabled={overrides.bulkEnabled ?? true}
      exportEnabled={overrides.exportEnabled ?? true}
    />,
  );
}

beforeEach(() => {
  resetUiStore();
  mocks.patchMutate.mockReset();
  mocks.patchMutateAsync.mockReset();
  mocks.deleteMutateAsync.mockReset();
  mocks.getConversation.mockReset();
  mocks.printConversationAsPdf.mockReset();
  mocks.printBulkConversationsAsPdf.mockReset();
  mocks.dispatchAndCommit.mockReset();
  mocks.dispatchAndCommit.mockResolvedValue(undefined);
  mocks.updateSettings.mockReset();
  mocks.updateSettings.mockResolvedValue(undefined);
  mocks.clearPendingFolderForNewChat.mockReset();
  mocks.clearPendingFolderForNewChat.mockResolvedValue(undefined);
  mocks.rememberFolderForNewChat.mockReset();
  mocks.rememberFolderForNewChat.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});

describe('ConversationSection bulk delete confirmation', () => {
  it('requires confirmation again after the selection changes', () => {
    const { container } = renderSection();

    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    const checkboxes = container.querySelectorAll<HTMLInputElement>('.ax-conv-check input');
    expect(checkboxes).toHaveLength(2);
    fireEvent.click(checkboxes[0]!);

    const bulk = container.querySelector<HTMLElement>('.ax-bulk-bar')!;
    const deleteButton = within(bulk).getByRole('button', { name: 'Delete' });
    fireEvent.click(deleteButton);
    expect(within(bulk).getByRole('button', { name: 'Confirm' })).toBeInTheDocument();

    fireEvent.click(checkboxes[0]!);
    fireEvent.click(checkboxes[1]!);

    expect(within(bulk).getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(within(bulk).queryByRole('button', { name: 'Confirm' })).toBeNull();
  });
});

describe('ConversationSection PDF export', () => {
  const detail = {
    id: 'c1',
    title: 'Chat c1',
    createTime: null,
    updateTime: null,
    messages: [{ id: 'm1', role: 'user' as const, text: 'Hello', createTime: null }],
  };

  it('prints a single conversation from the row menu', async () => {
    mocks.getConversation.mockResolvedValue(detail);
    mocks.printConversationAsPdf.mockResolvedValue(true);

    const { container } = renderSection(['c1']);
    fireEvent.click(container.querySelector('.ax-conv-row__menu-btn')!);
    fireEvent.click(screen.getByRole('button', { name: 'Export PDF' }));

    await waitFor(() => {
      expect(mocks.printConversationAsPdf).toHaveBeenCalledWith(detail);
    });
    expect(mocks.getConversation).toHaveBeenCalledWith('c1');
  });

  it('prints selected conversations as one PDF from the bulk bar', async () => {
    mocks.getConversation.mockResolvedValue(detail);
    mocks.printBulkConversationsAsPdf.mockResolvedValue(true);

    const { container } = renderSection(['c1']);
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    fireEvent.click(container.querySelector<HTMLInputElement>('.ax-conv-check input')!);

    const bulk = container.querySelector<HTMLElement>('.ax-bulk-bar')!;
    fireEvent.click(within(bulk).getByRole('button', { name: 'Export PDF' }));

    await waitFor(() => {
      expect(mocks.printBulkConversationsAsPdf).toHaveBeenCalledWith([detail]);
    });
  });

  it('shows an error notice when single PDF export fails', async () => {
    mocks.getConversation.mockResolvedValue(detail);
    mocks.printConversationAsPdf.mockResolvedValue(false);

    const { container } = renderSection(['c1']);
    fireEvent.click(container.querySelector('.ax-conv-row__menu-btn')!);
    fireEvent.click(screen.getByRole('button', { name: 'Export PDF' }));

    await waitFor(() => {
      expect(container.querySelector('.ax-sidebar__notice')).not.toBeNull();
    });
  });

  it('shows an empty notice when bulk export fetches no conversations', async () => {
    mocks.getConversation.mockResolvedValue(null);

    const { container } = renderSection(['c1']);
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    fireEvent.click(container.querySelector<HTMLInputElement>('.ax-conv-check input')!);

    const bulk = container.querySelector<HTMLElement>('.ax-bulk-bar')!;
    fireEvent.click(within(bulk).getByRole('button', { name: 'Export PDF' }));

    await waitFor(() => {
      expect(within(bulk).getByText('No conversations could be exported.')).toBeInTheDocument();
    });
    expect(mocks.printBulkConversationsAsPdf).not.toHaveBeenCalled();
  });
});

describe('ConversationSection bulk queue runner integration', () => {
  it('shows live progress, stops mid-run, and keeps unprocessed items selected', async () => {
    const first = deferred();
    mocks.patchMutateAsync.mockImplementation(async ({ id }: { id: string }) => {
      if (id === 'c1') await first.promise;
    });

    const { container } = renderSection(['c1', 'c2', 'c3']);
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    const checkboxes = container.querySelectorAll<HTMLInputElement>('.ax-conv-check input');
    fireEvent.click(checkboxes[0]!);
    fireEvent.click(checkboxes[1]!);
    fireEvent.click(checkboxes[2]!);

    const bulk = container.querySelector<HTMLElement>('.ax-bulk-bar')!;
    fireEvent.click(within(bulk).getByRole('button', { name: 'Star' }));

    await waitFor(() => {
      expect(within(bulk).getByText('Processing 0 / 3…')).toBeInTheDocument();
    });

    fireEvent.click(within(bulk).getByRole('button', { name: 'Stop' }));
    first.resolve();

    await waitFor(() => {
      expect(within(bulk).getByText('Stopped at 1 / 3.')).toBeInTheDocument();
    });

    expect(mocks.patchMutateAsync).toHaveBeenCalledTimes(1);
    expect(mocks.patchMutateAsync).toHaveBeenCalledWith({
      id: 'c1',
      patch: { isStarred: true },
      signal: expect.any(AbortSignal),
    });
    expect(checkboxes[0]!.checked).toBe(false);
    expect(checkboxes[1]!.checked).toBe(true);
    expect(checkboxes[2]!.checked).toBe(true);
  });

  it('pauses on HTTP 429 and resumes cleanly when Resume is clicked', async () => {
    let c2Attempts = 0;
    mocks.patchMutateAsync.mockImplementation(async ({ id }: { id: string }) => {
      if (id === 'c2') {
        c2Attempts += 1;
        if (c2Attempts === 1) {
          throw new ChatGptApiError(429, 'Too Many Requests');
        }
      }
    });

    const { container } = renderSection(['c1', 'c2']);
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    const checkboxes = container.querySelectorAll<HTMLInputElement>('.ax-conv-check input');
    fireEvent.click(checkboxes[0]!);
    fireEvent.click(checkboxes[1]!);

    const bulk = container.querySelector<HTMLElement>('.ax-bulk-bar')!;
    fireEvent.click(within(bulk).getByRole('button', { name: 'Archive' }));

    await waitFor(() => {
      expect(
        within(bulk).getByText(
          'Rate limited by ChatGPT (1 / 2). Wait a moment, then resume or stop.',
        ),
      ).toBeInTheDocument();
    });

    expect(within(bulk).getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    fireEvent.click(within(bulk).getByRole('button', { name: 'Resume' }));

    await waitFor(() => {
      expect(within(bulk).queryByRole('status')).toBeNull();
    });

    expect(mocks.patchMutateAsync).toHaveBeenCalledTimes(3);
    expect(checkboxes[0]!.checked).toBe(false);
    expect(checkboxes[1]!.checked).toBe(false);
  });

  it('keeps failed items selected and retries only failed ids in one click', async () => {
    let failC2 = true;
    mocks.deleteMutateAsync.mockImplementation(async ({ id }: { id: string }) => {
      if (id === 'c2' && failC2) {
        failC2 = false;
        throw new Error('Network error');
      }
    });

    const { container } = renderSection(['c1', 'c2']);
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    const checkboxes = container.querySelectorAll<HTMLInputElement>('.ax-conv-check input');
    fireEvent.click(checkboxes[0]!);
    fireEvent.click(checkboxes[1]!);

    const bulk = container.querySelector<HTMLElement>('.ax-bulk-bar')!;
    fireEvent.click(within(bulk).getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(bulk).getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(within(bulk).getByRole('button', { name: 'Retry failed (1)' })).toBeInTheDocument();
    });

    expect(checkboxes[0]!.checked).toBe(false);
    expect(checkboxes[1]!.checked).toBe(true);
    expect(mocks.deleteMutateAsync).toHaveBeenCalledTimes(2);

    fireEvent.click(within(bulk).getByRole('button', { name: 'Retry failed (1)' }));

    await waitFor(() => {
      expect(within(bulk).queryByRole('button', { name: 'Retry failed (1)' })).toBeNull();
    });

    expect(mocks.deleteMutateAsync).toHaveBeenCalledTimes(3);
    expect(mocks.deleteMutateAsync).toHaveBeenLastCalledWith({
      id: 'c2',
      signal: expect.any(AbortSignal),
    });
    expect(checkboxes[1]!.checked).toBe(false);
  });

  it('locks all bulk controls and checkboxes during queued bulk export and supports Stop', async () => {
    const first = deferred<{
      id: string;
      title: string;
      createTime: null;
      updateTime: null;
      messages: [];
    } | null>();
    mocks.getConversation.mockImplementation((_id: string, options?: { signal?: AbortSignal }) => {
      return new Promise((resolve, reject) => {
        options?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
        void first.promise.then(resolve, reject);
      });
    });

    const { container } = renderSection(['c1', 'c2']);
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    const checkboxes = container.querySelectorAll<HTMLInputElement>('.ax-conv-check input');
    fireEvent.click(checkboxes[0]!);
    fireEvent.click(checkboxes[1]!);

    const bulk = container.querySelector<HTMLElement>('.ax-bulk-bar')!;
    fireEvent.click(within(bulk).getByRole('button', { name: 'Export PDF' }));

    await waitFor(() => {
      expect(within(bulk).getByText('Processing 0 / 2…')).toBeInTheDocument();
    });

    expect(within(bulk).getByRole('button', { name: 'Star' })).toBeDisabled();
    expect(within(bulk).getByRole('button', { name: 'Archive' })).toBeDisabled();
    expect(within(bulk).getByRole('button', { name: 'Delete' })).toBeDisabled();
    expect(within(bulk).getByRole('button', { name: 'Move' })).toBeDisabled();
    expect(within(bulk).getByRole('combobox', { name: 'Move to folder' })).toBeDisabled();
    expect(checkboxes[0]!).toBeDisabled();

    fireEvent.click(within(bulk).getByRole('button', { name: 'Stop' }));

    await waitFor(() => {
      expect(within(bulk).getByText('Stopped at 0 / 2.')).toBeInTheDocument();
    });
    expect(mocks.printBulkConversationsAsPdf).not.toHaveBeenCalled();
  });

  it('exits selection on selectionResetKey change, prunes removed items, and hides bulk UI when bulkEnabled turns false', async () => {
    const { container, rerender } = renderSection(['c1', 'c2'], {
      selectionResetKey: 'all|none|false|',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    const checkboxes = container.querySelectorAll<HTMLInputElement>('.ax-conv-check input');
    fireEvent.click(checkboxes[0]!);
    fireEvent.click(checkboxes[1]!);
    expect(container.querySelector('.ax-bulk-bar')).toHaveTextContent('2 selected');

    // Removing c2 from items prunes it from selectedIds
    rerender(
      <ConversationSection
        items={[summary('c1')]}
        total={1}
        loading={false}
        error={null}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={() => {}}
        onRetry={() => {}}
        searchQuery=""
        selected="all"
        knownConversationIds={['c1']}
        folders={{}}
        assignments={{}}
        selectionResetKey="all|none|false|"
        bulkEnabled
        exportEnabled
      />,
    );
    await waitFor(() => {
      expect(container.querySelector('.ax-bulk-bar')).toHaveTextContent('1 selected');
    });

    // Changing selectionResetKey exits selection mode
    rerender(
      <ConversationSection
        items={[summary('c1')]}
        total={1}
        loading={false}
        error={null}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={() => {}}
        onRetry={() => {}}
        searchQuery=""
        selected="unfiled"
        knownConversationIds={['c1']}
        folders={{}}
        assignments={{}}
        selectionResetKey="unfiled|none|false|"
        bulkEnabled
        exportEnabled
      />,
    );
    await waitFor(() => {
      expect(container.querySelector('.ax-bulk-bar')).toBeNull();
    });

    // Re-enter selection then turn bulkEnabled false
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    expect(container.querySelector('.ax-bulk-bar')).not.toBeNull();
    rerender(
      <ConversationSection
        items={[summary('c1')]}
        total={1}
        loading={false}
        error={null}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={() => {}}
        onRetry={() => {}}
        searchQuery=""
        selected="unfiled"
        knownConversationIds={['c1']}
        folders={{}}
        assignments={{}}
        selectionResetKey="unfiled|none|false|"
        bulkEnabled={false}
        exportEnabled
      />,
    );
    await waitFor(() => {
      expect(container.querySelector('.ax-bulk-bar')).toBeNull();
      expect(container.querySelectorAll('.ax-conv-check input')).toHaveLength(0);
    });
  });
});

describe('ConversationSection safe conversation links', () => {
  it('encodes valid conversation IDs and omits href for unsafe IDs', () => {
    const { container } = renderSection(['local-chatgpt:abc-1', '../auth/logout']);
    const links = Array.from(container.querySelectorAll<HTMLAnchorElement>('.ax-conv-row__link'));
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute('href', '/c/local-chatgpt%3Aabc-1');
    expect(links[1]).not.toHaveAttribute('href');
    expect(links[1]).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('ConversationSection partial-load and manual load-more controls', () => {
  it('replaces false folder empty state with partial-load status and manual Load more when hasNextPage is true', () => {
    const onManualLoadMore = vi.fn();
    render(
      <ConversationSection
        items={[]}
        total={0}
        loadedCount={40}
        totalCount={120}
        isFiltered
        loading={false}
        error={null}
        hasNextPage
        isFetchingNextPage={false}
        autoPaused
        onLoadMore={vi.fn()}
        onManualLoadMore={onManualLoadMore}
        onRetry={vi.fn()}
        searchQuery=""
        selected="folder-1"
        knownConversationIds={[]}
        folders={{
          'folder-1': {
            id: 'folder-1',
            name: 'Archive',
            color: null,
            parentId: null,
            order: 0,
            createdAt: 1,
            updatedAt: 1,
          },
        }}
        assignments={{}}
        bulkEnabled
        exportEnabled
      />,
    );

    expect(screen.queryByText(/This folder is empty/)).toBeNull();
    expect(
      screen.getByText('No matching chats in the first 40 of 120 loaded conversations.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Paused automatic loading to avoid rate limits.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(onManualLoadMore).toHaveBeenCalledTimes(1);
  });

  it('shows partial count note and manual Load more button in sentinel when filtered items are loaded and more pages exist', () => {
    const onManualLoadMore = vi.fn();
    render(
      <ConversationSection
        items={[summary('c1')]}
        total={1}
        loadedCount={40}
        totalCount={100}
        isFiltered
        loading={false}
        error={null}
        hasNextPage
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        onManualLoadMore={onManualLoadMore}
        onRetry={vi.fn()}
        searchQuery=""
        selected="unfiled"
        knownConversationIds={['c1']}
        folders={{}}
        assignments={{}}
        bulkEnabled
        exportEnabled
      />,
    );

    expect(screen.getByText('Showing matches from 40 of 100 loaded chats')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(onManualLoadMore).toHaveBeenCalledTimes(1);
  });
});

describe('ConversationSection row menu, bulk move, new-chat clicks, and UI states', () => {
  const sampleFolders = {
    f1: {
      id: 'f1',
      name: 'Work',
      color: '#4f7c85',
      parentId: null,
      order: 0,
      createdAt: 1,
      updatedAt: 1,
    },
  };

  it('executes row menu move, star, rename, archive, delete, open in new tab, add note, and details callbacks', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const items: ConversationSummary[] = [
      {
        ...summary('c1'),
        isStarred: true,
        gizmoId: 'g-1',
      },
      summary('../unsafe'),
    ];
    const projectsById = new Map([
      ['g-1', { id: 'g-1', name: 'Project Alpha', description: null, conversationCount: 1 }],
    ]);

    const { container } = render(
      <ConversationSection
        items={items}
        total={2}
        loading={false}
        error={null}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        onRetry={vi.fn()}
        searchQuery=""
        selected="all"
        knownConversationIds={['c1']}
        folders={sampleFolders}
        assignments={{ c1: 'f1' }}
        projectsById={projectsById}
        bulkEnabled
        exportEnabled
        notesEnabled
      />,
    );

    expect(screen.getByText('Project Alpha')).toBeInTheDocument();
    expect(container.querySelector('.ax-folder-dot')).toHaveAttribute('title', 'Work');
    expect(container.querySelector('.ax-conv-row__star')).not.toBeNull();

    const menuButtons = container.querySelectorAll<HTMLButtonElement>('.ax-conv-row__menu-btn');

    // Toggle menu open and closed
    fireEvent.click(menuButtons[0]!);
    expect(container.querySelector('.ax-conv-menu')).not.toBeNull();
    fireEvent.click(menuButtons[0]!);
    expect(container.querySelector('.ax-conv-menu')).toBeNull();

    // Open in new tab (valid ID)
    fireEvent.click(menuButtons[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Open in new tab' }));
    expect(openSpy).toHaveBeenCalledWith('/c/c1', '_blank', 'noopener,noreferrer');

    // Open in new tab (unsafe ID -> ignored)
    fireEvent.click(menuButtons[1]!);
    fireEvent.click(screen.getByRole('button', { name: 'Open in new tab' }));
    expect(openSpy).toHaveBeenCalledTimes(1);

    // Move to folder (Unfiled)
    fireEvent.click(menuButtons[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Unfiled' }));
    expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
      kind: 'conversation/move',
      conversationId: 'c1',
      folderId: null,
    });

    // Add note
    fireEvent.click(menuButtons[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    expect(useUiStore.getState().noteTarget?.conversationId).toBe('c1');
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      ui: { railTab: 'notes', railOpen: true },
    });

    // Open details
    fireEvent.click(menuButtons[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(useUiStore.getState().detailsConversation?.id).toBe('c1');

    // Toggle star
    fireEvent.click(menuButtons[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Remove star' }));
    expect(mocks.patchMutate).toHaveBeenCalledWith({ id: 'c1', patch: { isStarred: false } });

    // Archive
    fireEvent.click(menuButtons[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    expect(mocks.patchMutate).toHaveBeenCalledWith({ id: 'c1', patch: { isArchived: true } });

    // Delete (two-step in ConversationRowMenu)
    fireEvent.click(menuButtons[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Delete chat' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(mocks.deleteMutateAsync).toHaveBeenCalledWith('c1');
    await waitFor(() => {
      expect(container.querySelector('.ax-conv-menu')).toBeNull();
    });

    // Rename: cancel, unchanged commit, and changed commit
    fireEvent.click(menuButtons[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Rename conversation' }));
    const renameInput = screen.getByRole('textbox', { name: 'Rename conversation' });
    fireEvent.keyDown(renameInput, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Rename conversation' })).toBeNull();

    fireEvent.click(menuButtons[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Rename conversation' }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Rename conversation' }), {
      key: 'Enter',
    });
    expect(mocks.patchMutate).toHaveBeenCalledTimes(2); // unchanged title skipped

    fireEvent.click(menuButtons[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Rename conversation' }));
    const renameInput2 = screen.getByRole('textbox', { name: 'Rename conversation' });
    fireEvent.change(renameInput2, { target: { value: 'Renamed Chat' } });
    fireEvent.keyDown(renameInput2, { key: 'Enter' });
    expect(mocks.patchMutate).toHaveBeenLastCalledWith({
      id: 'c1',
      patch: { title: 'Renamed Chat' },
    });

    openSpy.mockRestore();
  });

  it('supports bulk move to a folder', async () => {
    const { container } = render(
      <ConversationSection
        items={[summary('c1')]}
        total={1}
        loading={false}
        error={null}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        onRetry={vi.fn()}
        searchQuery=""
        selected="all"
        knownConversationIds={['c1']}
        folders={sampleFolders}
        assignments={{}}
        bulkEnabled
        exportEnabled
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    fireEvent.click(container.querySelector<HTMLInputElement>('.ax-conv-check input')!);

    const bulk = container.querySelector<HTMLElement>('.ax-bulk-bar')!;
    fireEvent.change(within(bulk).getByRole('combobox', { name: 'Move to folder' }), {
      target: { value: 'f1' },
    });
    fireEvent.click(within(bulk).getByRole('button', { name: 'Move' }));

    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
        kind: 'conversation/move',
        conversationId: 'c1',
        folderId: 'f1',
      });
    });
  });

  it('handles new-chat link normal clicks and skips modifier clicks', async () => {
    const { rerender } = render(
      <ConversationSection
        items={[summary('c1')]}
        total={1}
        loading={false}
        error={null}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        onRetry={vi.fn()}
        searchQuery=""
        selected="f1"
        knownConversationIds={['c1']}
        folders={sampleFolders}
        assignments={{}}
        bulkEnabled
        exportEnabled
      />,
    );

    const newChatLink = screen.getByRole('link', { name: 'New chat' });
    // Modifier clicks return early without calling pending-folder handoff
    fireEvent.click(newChatLink, { ctrlKey: true });
    fireEvent.click(newChatLink, { metaKey: true });
    fireEvent.click(newChatLink, { shiftKey: true });
    fireEvent.click(newChatLink, { altKey: true });
    fireEvent.click(newChatLink, { button: 1 });
    expect(mocks.rememberFolderForNewChat).not.toHaveBeenCalled();

    // Normal click in folder calls rememberFolderForNewChat
    fireEvent.click(newChatLink);
    expect(mocks.rememberFolderForNewChat).toHaveBeenCalledWith('f1', ['c1'], null);

    // Normal click in 'all' calls clearPendingFolderForNewChat
    rerender(
      <ConversationSection
        items={[summary('c1')]}
        total={1}
        loading={false}
        error={null}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        onRetry={vi.fn()}
        searchQuery=""
        selected="all"
        knownConversationIds={['c1']}
        folders={sampleFolders}
        assignments={{}}
        bulkEnabled
        exportEnabled
      />,
    );
    fireEvent.click(screen.getByRole('link', { name: 'New chat' }));
    expect(mocks.clearPendingFolderForNewChat).toHaveBeenCalledTimes(1);
  });

  it('renders loading, error/retry, empty search/folder/all, and fetching-next-page states', () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <ConversationSection
        items={[]}
        total={null}
        loading
        error={null}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        onRetry={onRetry}
        searchQuery=""
        selected="all"
        knownConversationIds={[]}
        folders={{}}
        assignments={{}}
        bulkEnabled={false}
        exportEnabled={false}
      />,
    );
    expect(screen.getByLabelText('Loading conversations…')).toBeInTheDocument();

    // Error state with empty items + Retry button
    rerender(
      <ConversationSection
        items={[]}
        total={null}
        loading={false}
        error={new Error('Boom')}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        onRetry={onRetry}
        searchQuery=""
        selected="all"
        knownConversationIds={[]}
        folders={{}}
        assignments={{}}
        bulkEnabled={false}
        exportEnabled={false}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Empty search results
    rerender(
      <ConversationSection
        items={[]}
        total={0}
        loading={false}
        error={null}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        onRetry={onRetry}
        searchQuery="missing-term"
        selected="all"
        knownConversationIds={[]}
        folders={{}}
        assignments={{}}
        bulkEnabled={false}
        exportEnabled={false}
      />,
    );
    expect(screen.getByText('No conversations match your filters.')).toBeInTheDocument();

    // Empty folder without more pages
    rerender(
      <ConversationSection
        items={[]}
        total={0}
        loading={false}
        error={null}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        onRetry={onRetry}
        searchQuery=""
        selected="f1"
        knownConversationIds={[]}
        folders={sampleFolders}
        assignments={{}}
        bulkEnabled={false}
        exportEnabled={false}
      />,
    );
    expect(screen.getByText(/This folder is empty/i)).toBeInTheDocument();

    // Partial empty without totalCount and fetching next page + error with items
    rerender(
      <ConversationSection
        items={[summary('c1')]}
        total={null}
        totalCount={null}
        isFiltered
        loading={false}
        error={new Error('Page 2 failed')}
        hasNextPage
        isFetchingNextPage
        onLoadMore={vi.fn()}
        onRetry={onRetry}
        searchQuery=""
        selected="all"
        knownConversationIds={['c1']}
        folders={{}}
        assignments={{}}
        bulkEnabled={false}
        exportEnabled={false}
      />,
    );
    expect(screen.getByText('Loading conversations…')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });
});
