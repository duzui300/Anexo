// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLiveTurnWatcher } from '@/features/conversations/live-turn-watcher';
import { conversationKeys } from '@/features/conversations/query-keys';
import type { ConversationDetail } from '@/types/chatgpt';

const observers: FakeMutationObserver[] = [];

class FakeMutationObserver {
  callback: () => void;
  observe = vi.fn();
  disconnect = vi.fn();

  constructor(callback: () => void) {
    this.callback = callback;
    observers.push(this);
  }
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  });
}

function appendMessage(
  id: string,
  role: 'user' | 'assistant',
  text = 'Hello',
  streaming = false,
): HTMLDivElement {
  const el = document.createElement('div');
  el.dataset.messageId = id;
  el.dataset.messageAuthorRole = role;
  if (streaming) el.classList.add('result-streaming');
  el.textContent = text;
  document.body.appendChild(el);
  return el;
}

function makeDetail(id: string, messageIds: string[]): ConversationDetail {
  return {
    id,
    title: `Chat ${id}`,
    createTime: 1_000,
    updateTime: 1_000,
    messages: messageIds.map((msgId, index) => ({
      id: msgId,
      role: index % 2 === 0 ? 'user' : 'assistant',
      text: `Message ${msgId}`,
      createTime: 1_000 + index,
    })),
  };
}

let queryClient: QueryClient;

beforeEach(() => {
  vi.useFakeTimers();
  observers.length = 0;
  vi.stubGlobal('MutationObserver', FakeMutationObserver);
  setHidden(false);
  document.body.innerHTML = '';
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
});

afterEach(() => {
  queryClient.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (document as unknown as { hidden?: unknown }).hidden;
  delete (document as unknown as { visibilityState?: unknown }).visibilityState;
  document.body.innerHTML = '';
});

describe('createLiveTurnWatcher', () => {
  it('triggers zero invalidations on an idle open conversation tab', () => {
    appendMessage('m1', 'user', 'Question');
    appendMessage('m2', 'assistant', 'Answer');
    queryClient.setQueryData(conversationKeys.detail('conv-1'), makeDetail('conv-1', ['m1', 'm2']));
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const watcher = createLiveTurnWatcher({
      conversationId: 'conv-1',
      queryClient,
      debounceMs: 200,
      cooldownMs: 1_000,
    });
    watcher.start();

    // Initial debounced tick and unrelated DOM mutations
    vi.advanceTimersByTime(500);
    const unrelated = document.createElement('span');
    unrelated.textContent = 'hover tooltip';
    document.body.appendChild(unrelated);
    observers[0]!.callback();
    vi.advanceTimersByTime(10_000);

    expect(invalidateSpy).not.toHaveBeenCalled();
    watcher.stop();
  });

  it('invalidates detail when a new uncached turn appears in the DOM', () => {
    appendMessage('m1', 'user', 'Q1');
    appendMessage('m2', 'assistant', 'A1');
    queryClient.setQueryData(conversationKeys.detail('conv-1'), makeDetail('conv-1', ['m1', 'm2']));
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const watcher = createLiveTurnWatcher({
      conversationId: 'conv-1',
      queryClient,
      debounceMs: 200,
      cooldownMs: 1_000,
    });
    watcher.start();
    vi.advanceTimersByTime(200);
    expect(invalidateSpy).not.toHaveBeenCalled();

    appendMessage('m3', 'user', 'Q2');
    observers[0]!.callback();
    vi.advanceTimersByTime(200);

    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: conversationKeys.detail('conv-1'),
    });
    watcher.stop();
  });

  it('does not invalidate repeatedly while tokens stream inside an existing assistant node, then invalidates once when streaming ends', () => {
    appendMessage('m1', 'user', 'Q1');
    const assistant = appendMessage('m2', 'assistant', 'Part 1', true);
    queryClient.setQueryData(conversationKeys.detail('conv-1'), makeDetail('conv-1', ['m1', 'm2']));
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const watcher = createLiveTurnWatcher({
      conversationId: 'conv-1',
      queryClient,
      debounceMs: 200,
      cooldownMs: 1_000,
    });
    watcher.start();
    vi.advanceTimersByTime(200);
    expect(invalidateSpy).not.toHaveBeenCalled();

    // Simulate multiple token chunks mutating the same streaming node
    for (let i = 0; i < 5; i += 1) {
      assistant.textContent = `Part ${i + 2}`;
      observers[0]!.callback();
      vi.advanceTimersByTime(250);
    }
    expect(invalidateSpy).not.toHaveBeenCalled();

    // Streaming finishes
    assistant.classList.remove('result-streaming');
    observers[0]!.callback();
    vi.advanceTimersByTime(200);

    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: conversationKeys.detail('conv-1'),
    });
    watcher.stop();
  });

  it('recovers a brand-new chat that started mid-stream when streaming becomes inactive', () => {
    appendMessage('m1', 'user', 'Hello');
    const assistant = appendMessage('m2', 'assistant', 'Partial', true);
    queryClient.setQueryData(conversationKeys.detail('new-chat'), makeDetail('new-chat', ['m1']));
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();

    const watcher = createLiveTurnWatcher({
      conversationId: 'new-chat',
      queryClient,
      debounceMs: 200,
      cooldownMs: 1_000,
    });
    watcher.start();
    vi.advanceTimersByTime(200);
    expect(invalidateSpy).not.toHaveBeenCalled();

    assistant.classList.remove('result-streaming');
    observers[0]!.callback();
    vi.advanceTimersByTime(200);

    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: conversationKeys.detail('new-chat'),
    });
    watcher.stop();
  });

  it('enforces cooldown and defers streaming-end invalidation instead of dropping it', () => {
    appendMessage('m1', 'user', 'Q1');
    queryClient.setQueryData(conversationKeys.detail('conv-1'), makeDetail('conv-1', ['m1']));
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();

    const watcher = createLiveTurnWatcher({
      conversationId: 'conv-1',
      queryClient,
      debounceMs: 100,
      cooldownMs: 1_500,
    });
    watcher.start();
    vi.advanceTimersByTime(100);

    // Assistant node mounts and starts streaming -> triggers first invalidation
    const assistant = appendMessage('m2', 'assistant', 'Fast reply', true);
    observers[0]!.callback();
    vi.advanceTimersByTime(100);
    expect(invalidateSpy).toHaveBeenCalledTimes(1);

    // Streaming ends 300ms later (inside 1500ms cooldown)
    vi.advanceTimersByTime(300);
    assistant.classList.remove('result-streaming');
    observers[0]!.callback();
    vi.advanceTimersByTime(100);
    expect(invalidateSpy).toHaveBeenCalledTimes(1);

    // Remaining cooldown elapses -> deferred streaming-end invalidation fires
    vi.advanceTimersByTime(1_099);
    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(invalidateSpy).toHaveBeenCalledTimes(2);
    watcher.stop();
  });

  it('schedules one bounded trailing recheck when post-stream refetch still has fewer message IDs than DOM', async () => {
    appendMessage('m1', 'user', 'Q1');
    const assistant = appendMessage('m2', 'assistant', 'Reply', true);
    // Cached detail still only has m1 after the first post-stream refetch (backend persistence lag)
    queryClient.setQueryData(conversationKeys.detail('conv-1'), makeDetail('conv-1', ['m1']));
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();

    const watcher = createLiveTurnWatcher({
      conversationId: 'conv-1',
      queryClient,
      debounceMs: 100,
      cooldownMs: 1_000,
      trailingRecheckMs: 1_200,
      maxTrailingRetries: 1,
    });
    watcher.start();
    vi.advanceTimersByTime(100);

    assistant.classList.remove('result-streaming');
    observers[0]!.callback();
    await vi.advanceTimersByTimeAsync(100);
    expect(invalidateSpy).toHaveBeenCalledTimes(1);

    // Trailing recheck fires once after trailingRecheckMs
    await vi.advanceTimersByTimeAsync(1_199);
    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(invalidateSpy).toHaveBeenCalledTimes(2);

    // Bounded: no further retries even if cache is still behind
    await vi.advanceTimersByTimeAsync(10_000);
    expect(invalidateSpy).toHaveBeenCalledTimes(2);
    watcher.stop();
  });

  it('does not schedule trailing recheck when the detail query is in error state', async () => {
    appendMessage('m1', 'user', 'Q1');
    const assistant = appendMessage('m2', 'assistant', 'Reply', true);
    queryClient.setQueryData(conversationKeys.detail('conv-1'), makeDetail('conv-1', ['m1']));
    vi.spyOn(queryClient, 'getQueryState').mockReturnValue({
      status: 'error',
      fetchStatus: 'idle',
    } as ReturnType<QueryClient['getQueryState']>);
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();

    const watcher = createLiveTurnWatcher({
      conversationId: 'conv-1',
      queryClient,
      debounceMs: 100,
      cooldownMs: 1_000,
      trailingRecheckMs: 1_000,
      maxTrailingRetries: 1,
    });
    watcher.start();
    vi.advanceTimersByTime(100);

    assistant.classList.remove('result-streaming');
    observers[0]!.callback();
    await vi.advanceTimersByTimeAsync(100);
    expect(invalidateSpy).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    watcher.stop();
  });

  it('skips invalidation when DOM changes only reflect virtualization of already-cached turns', () => {
    const m1 = appendMessage('m1', 'user', 'Q1');
    appendMessage('m2', 'assistant', 'A1');
    appendMessage('m3', 'user', 'Q2');
    queryClient.setQueryData(
      conversationKeys.detail('conv-1'),
      makeDetail('conv-1', ['m1', 'm2', 'm3']),
    );
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const watcher = createLiveTurnWatcher({
      conversationId: 'conv-1',
      queryClient,
      debounceMs: 100,
    });
    watcher.start();
    vi.advanceTimersByTime(100);

    // Virtualize away m1 and later re-attach it
    m1.remove();
    observers[0]!.callback();
    vi.advanceTimersByTime(100);

    document.body.prepend(m1);
    observers[0]!.callback();
    vi.advanceTimersByTime(100);

    expect(invalidateSpy).not.toHaveBeenCalled();
    watcher.stop();
  });

  it('pauses while document.hidden is true and resumes pending invalidations when visible', () => {
    appendMessage('m1', 'user', 'Q1');
    queryClient.setQueryData(conversationKeys.detail('conv-1'), makeDetail('conv-1', ['m1']));
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();

    const watcher = createLiveTurnWatcher({
      conversationId: 'conv-1',
      queryClient,
      debounceMs: 100,
      cooldownMs: 1_000,
    });
    watcher.start();
    vi.advanceTimersByTime(100);

    setHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));

    appendMessage('m2', 'assistant', 'A1');
    observers[0]!.callback();
    vi.advanceTimersByTime(5_000);
    expect(invalidateSpy).not.toHaveBeenCalled();

    setHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(100);
    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    watcher.stop();
  });

  it('disconnects observer and clears pending cooldown and trailing timers cleanly on stop()', async () => {
    appendMessage('m1', 'user', 'Q1');
    const assistant = appendMessage('m2', 'assistant', 'Reply', true);
    queryClient.setQueryData(conversationKeys.detail('conv-1'), makeDetail('conv-1', ['m1']));
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();

    const watcher = createLiveTurnWatcher({
      conversationId: 'conv-1',
      queryClient,
      debounceMs: 100,
      cooldownMs: 1_500,
      trailingRecheckMs: 1_500,
      maxTrailingRetries: 1,
    });
    watcher.start();
    vi.advanceTimersByTime(100);

    // Trigger streaming end to schedule trailing recheck
    assistant.classList.remove('result-streaming');
    observers[0]!.callback();
    await vi.advanceTimersByTimeAsync(100);
    expect(invalidateSpy).toHaveBeenCalledTimes(1);

    // Stop before trailing recheck fires
    watcher.stop();
    expect(observers[0]!.disconnect).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(invalidateSpy).toHaveBeenCalledTimes(1);
  });
});
