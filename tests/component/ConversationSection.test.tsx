import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatGptApiError } from '@/chatgpt/client';
import { ConversationSection } from '@/app/sidebar/ConversationSection';
import type { ConversationSummary } from '@/types/chatgpt';

const mocks = vi.hoisted(() => ({
  patchMutate: vi.fn(),
  patchMutateAsync: vi.fn(),
  deleteMutateAsync: vi.fn(),
}));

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

function renderSection(ids = ['c1', 'c2']) {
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
      bulkEnabled
      exportEnabled
    />,
  );
}

beforeEach(() => {
  mocks.patchMutate.mockReset();
  mocks.patchMutateAsync.mockReset();
  mocks.deleteMutateAsync.mockReset();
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
    expect(mocks.patchMutateAsync).toHaveBeenCalledWith({ id: 'c1', patch: { isStarred: true } });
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
    mocks.deleteMutateAsync.mockImplementation(async (id: string) => {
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
    expect(mocks.deleteMutateAsync).toHaveBeenLastCalledWith('c2');
    expect(checkboxes[1]!.checked).toBe(false);
  });
});
