import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConversationSection } from '@/app/sidebar/ConversationSection';
import type { ConversationSummary } from '@/types/chatgpt';

vi.mock('@/features/conversations/hooks', () => ({
  useConversationPatch: () => ({ mutate: vi.fn() }),
  useConversationDelete: () => ({ mutateAsync: vi.fn() }),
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

function renderSection() {
  return render(
    <ConversationSection
      items={[summary('c1'), summary('c2')]}
      total={2}
      loading={false}
      error={null}
      hasNextPage={false}
      isFetchingNextPage={false}
      onLoadMore={() => {}}
      onRetry={() => {}}
      searchQuery=""
      selected="all"
      knownConversationIds={['c1', 'c2']}
      folders={{}}
      assignments={{}}
      bulkEnabled
      exportEnabled
    />,
  );
}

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
