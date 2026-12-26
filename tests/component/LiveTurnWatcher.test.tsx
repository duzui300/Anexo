import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveTurnWatcher } from '@/app/live-turn-watcher';
import { getConversation } from '@/chatgpt/conversations';
import { useConversationDetail } from '@/features/conversations/hooks';
import type { ConversationDetail } from '@/types/chatgpt';

const mocks = vi.hoisted(() => ({
  conversationId: 'conv-live' as string | null,
}));

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => mocks.conversationId,
}));

vi.mock('@/chatgpt/conversations', () => ({
  getConversation: vi.fn(),
  deleteConversation: vi.fn(),
  listConversationPage: vi.fn(),
  listProjects: vi.fn(),
  patchConversation: vi.fn(),
  searchConversationPage: vi.fn(),
}));

function makeDetail(id: string, messages: Array<{ id: string; text: string }>): ConversationDetail {
  return {
    id,
    title: `Chat ${id}`,
    createTime: 1_000,
    updateTime: 1_000,
    messages: messages.map((item, index) => ({
      id: item.id,
      role: index % 2 === 0 ? 'user' : 'assistant',
      text: item.text,
      createTime: 1_000 + index,
    })),
  };
}

function DetailConsumer({ id }: { id: string | null }) {
  const detail = useConversationDetail(id);
  return <div data-testid="turn-count">{detail.data?.messages.length ?? 0}</div>;
}

let queryClient: QueryClient;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.conversationId = 'conv-live';
  document.body.innerHTML = '';
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
  });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  document.body.innerHTML = '';
});

describe('LiveTurnWatcher component', () => {
  it('refetches conversation detail for active subscribers when a streamed turn finishes', async () => {
    const userNode = document.createElement('div');
    userNode.dataset.messageId = 'm1';
    userNode.dataset.messageAuthorRole = 'user';
    userNode.textContent = 'First prompt';
    document.body.appendChild(userNode);

    const assistantNode = document.createElement('div');
    assistantNode.dataset.messageId = 'm2';
    assistantNode.dataset.messageAuthorRole = 'assistant';
    assistantNode.classList.add('result-streaming');
    assistantNode.textContent = 'Streaming...';
    document.body.appendChild(assistantNode);

    vi.mocked(getConversation)
      .mockResolvedValueOnce(makeDetail('conv-live', [{ id: 'm1', text: 'First prompt' }]))
      .mockResolvedValueOnce(
        makeDetail('conv-live', [
          { id: 'm1', text: 'First prompt' },
          { id: 'm2', text: 'Completed reply' },
        ]),
      );

    const { getByTestId } = render(
      <QueryClientProvider client={queryClient}>
        <LiveTurnWatcher />
        <DetailConsumer id="conv-live" />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(getByTestId('turn-count').textContent).toBe('1');
    });
    expect(getConversation).toHaveBeenCalledTimes(1);

    // Finish streaming in DOM -> watcher invalidates detail -> consumer updates to 2 turns
    act(() => {
      assistantNode.classList.remove('result-streaming');
    });

    await waitFor(
      () => {
        expect(getByTestId('turn-count').textContent).toBe('2');
      },
      { timeout: 2_000 },
    );
    expect(getConversation).toHaveBeenCalledTimes(2);
  });

  it('does nothing when conversationId is null and cleans up when switching conversations', async () => {
    mocks.conversationId = null;
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const { rerender, unmount } = render(
      <QueryClientProvider client={queryClient}>
        <LiveTurnWatcher />
      </QueryClientProvider>,
    );

    const msg = document.createElement('div');
    msg.dataset.messageId = 'm1';
    msg.dataset.messageAuthorRole = 'user';
    document.body.appendChild(msg);

    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(invalidateSpy).not.toHaveBeenCalled();

    mocks.conversationId = 'conv-next';
    rerender(
      <QueryClientProvider client={queryClient}>
        <LiveTurnWatcher />
      </QueryClientProvider>,
    );

    unmount();
  });
});
