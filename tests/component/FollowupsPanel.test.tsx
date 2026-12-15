import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FollowupsPanel } from '@/app/rail/FollowupsPanel';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';

const mocks = vi.hoisted(() => ({
  currentConversationId: 'followup-test',
  pending: [] as {
    resolve: (messages: { role: string; content: string }[]) => void;
  }[],
}));

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => mocks.currentConversationId,
}));

vi.mock('@/chatgpt/context', () => ({
  getConversationContextForChat: () =>
    new Promise((resolve) => {
      mocks.pending.push({ resolve });
    }),
  contextToText: () => '',
}));

vi.mock('@/chatgpt/selectors', () => ({
  getConversationId: () => 'followup-id',
}));

vi.mock('@/ai/transport', () => ({
  startAiRequest: () => ({ cancel: vi.fn() }),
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
  mocks.pending = [];
  mocks.currentConversationId = `followup-${Math.random()}`;
  const db = createDefaultDb(1000);
  db.settings.features.followUps = 'heuristic';
  useDbStore.setState({ db, hydrated: true, error: null });
});

afterEach(() => {
  cleanup();
});

describe('FollowupsPanel generation race', () => {
  it('does not clear the new request preparing state when an older request finishes', async () => {
    mocks.currentConversationId = 'followup-old';
    const { rerender } = render(<FollowupsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    expect(screen.getByRole('button', { name: 'Generating suggestions…' })).toBeDisabled();

    mocks.currentConversationId = 'followup-new';
    rerender(<FollowupsPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    expect(screen.getByRole('button', { name: 'Generating suggestions…' })).toBeDisabled();
    const oldRequest = mocks.pending[0]!;
    const newRequest = mocks.pending[1]!;

    await act(async () => {
      oldRequest.resolve([{ role: 'assistant', content: 'Latest assistant answer' }]);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByRole('button', { name: 'Generating suggestions…' })).toBeDisabled();
    expect(mocks.pending).toHaveLength(2);

    await act(async () => {
      newRequest.resolve([{ role: 'assistant', content: 'Newest assistant answer' }]);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });
});
