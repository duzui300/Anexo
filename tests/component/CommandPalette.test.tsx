import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandPalette } from '@/app/overlay/CommandPalette';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';

vi.mock('@/features/conversations/hooks', () => ({
  conversationItems: () => [],
  useConversationIndex: () => ({
    data: undefined,
    isPending: false,
    isFetching: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
  }),
  useConversationSearch: () => ({
    data: undefined,
    isPending: false,
    isFetching: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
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

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  const db = createDefaultDb(1000);
  db.prompts.p1 = {
    id: 'p1',
    label: 'Disabled prompt',
    content: 'Should stay hidden while the prompt library is off.',
    source: 'manual',
    sourceMessageId: null,
    createdAt: 1,
    updatedAt: 1,
  };
  db.settings.features.promptLibrary = false;
  useDbStore.setState({ db, hydrated: true, error: null });
});

afterEach(() => {
  cleanup();
});

describe('CommandPalette feature gating', () => {
  it('hides registered prompts when the prompt library setting is off', () => {
    render(<CommandPalette />);

    expect(screen.queryByText('Disabled prompt')).toBeNull();
  });
});
