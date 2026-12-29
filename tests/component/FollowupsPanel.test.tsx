import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearFollowupsCache, FollowupsPanel } from '@/app/rail/FollowupsPanel';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';

const mocks = vi.hoisted(() => ({
  currentConversationId: 'followup-test',
  conversationIdForCache: 'followup-id' as string | null,
  pending: [] as {
    resolve: (messages: { role: string; content: string }[]) => void;
  }[],
  aiCallbacks: null as {
    onDelta?: (delta: string) => void;
    onDone?: (full: string) => void;
    onError?: (code: string, message: string) => void;
  } | null,
  startAiRequest: vi.fn(),
  cancelAiRequest: vi.fn(),
  setComposerText: vi.fn((_text: string) => true),
  request: vi.fn(async (_payload: unknown) => ({})),
}));

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => mocks.currentConversationId,
}));

vi.mock('@/chatgpt/context', () => ({
  getConversationContextForChat: () =>
    new Promise((resolve) => {
      mocks.pending.push({ resolve });
    }),
  contextToText: (messages: { role: string; content: string }[]) =>
    messages.map((m) => `${m.role}: ${m.content}`).join('\n'),
}));

vi.mock('@/chatgpt/selectors', () => ({
  getConversationId: () => mocks.conversationIdForCache,
}));

vi.mock('@/chatgpt/composer', () => ({
  setComposerText: (text: string) => mocks.setComposerText(text),
}));

vi.mock('@/platform/messaging', () => ({
  request: (payload: unknown) => mocks.request(payload),
  openOptionsPage: () => {
    void Promise.resolve(mocks.request({ type: 'ui:openOptions' })).catch(() => {});
  },
}));

vi.mock('@/ai/transport', () => ({
  startAiRequest: (
    req: unknown,
    callbacks: {
      onDelta?: (delta: string) => void;
      onDone?: (full: string) => void;
      onError?: (code: string, message: string) => void;
    },
  ) => {
    mocks.startAiRequest(req);
    mocks.aiCallbacks = callbacks;
    return { cancel: mocks.cancelAiRequest };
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
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}));

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  mocks.pending = [];
  mocks.aiCallbacks = null;
  mocks.startAiRequest.mockReset();
  mocks.cancelAiRequest.mockReset();
  mocks.setComposerText.mockReset().mockReturnValue(true);
  mocks.request.mockReset().mockResolvedValue({});
  mocks.conversationIdForCache = `cache-${Math.random()}`;
  mocks.currentConversationId = `followup-${Math.random()}`;
  const db = createDefaultDb(1000);
  db.settings.features.followUps = 'heuristic';
  useDbStore.setState({ db, hydrated: true, error: null });
});

afterEach(() => {
  cleanup();
});

async function resolveLatestContext(messages: { role: string; content: string }[]) {
  const req = mocks.pending.at(-1)!;
  await act(async () => {
    req.resolve(messages);
    await Promise.resolve();
    await Promise.resolve();
  });
}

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

describe('FollowupsPanel modes, notices, composer insert, and settings action', () => {
  it('renders only the turned-off empty state when mode is off', () => {
    const db = createDefaultDb(1000);
    db.settings.features.followUps = 'off';
    useDbStore.setState({ db, hydrated: true, error: null });

    render(<FollowupsPanel />);

    expect(
      screen.getByText('Follow-up suggestions are turned off in the Command Center.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Suggest follow-ups' })).toBeNull();
  });

  it('shows empty conversation notice when no assistant message has content', async () => {
    render(<FollowupsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([
      { role: 'user', content: 'Hello?' },
      { role: 'assistant', content: '   ' },
    ]);

    expect(
      screen.getByText('Open a chat with an assistant reply to get follow-up suggestions.'),
    ).toBeInTheDocument();
  });

  it('shows AI-unavailable notice, falls back to local suggestions, and opens AI settings when AI is disabled', async () => {
    const db = createDefaultDb(1000);
    db.settings.features.followUps = 'ai';
    db.settings.ai.enabled = false;
    useDbStore.setState({ db, hydrated: true, error: null });

    render(<FollowupsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Here is a TypeScript example.' }]);

    expect(
      screen.getByText('AI follow-ups need a configured provider. Showing local suggestions.'),
    ).toBeInTheDocument();
    expect(mocks.startAiRequest).not.toHaveBeenCalled();
    expect(screen.getByText('Local suggestions')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open AI settings' }));
    expect(mocks.request).toHaveBeenCalledWith({ type: 'ui:openOptions' });
  });

  it('inserts a clicked suggestion into the composer', async () => {
    render(<FollowupsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([
      { role: 'assistant', content: 'Use an index to speed up the SQL query.' },
    ]);

    const itemButtons = screen
      .getAllByRole('button')
      .filter((button) => button.className.includes('ax-followups__item'));
    expect(itemButtons.length).toBeGreaterThan(0);

    fireEvent.click(itemButtons[0]!);
    expect(mocks.setComposerText).toHaveBeenCalledWith(itemButtons[0]!.textContent);
    expect(screen.queryByText('Open a chat before inserting a prompt.')).toBeNull();
  });

  it('shows the missing-composer notice when setComposerText returns false, keeps AI-unavailable notice intact, and clears it on a successful insert', async () => {
    const db = createDefaultDb(1000);
    db.settings.features.followUps = 'ai';
    db.settings.ai.enabled = false;
    useDbStore.setState({ db, hydrated: true, error: null });

    render(<FollowupsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Here is a TypeScript example.' }]);

    const aiUnavailableText =
      'AI follow-ups need a configured provider. Showing local suggestions.';
    expect(screen.getByText(aiUnavailableText)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Open AI settings' })).toHaveLength(1);

    const itemButtons = screen
      .getAllByRole('button')
      .filter((button) => button.className.includes('ax-followups__item'));
    expect(itemButtons.length).toBeGreaterThan(0);

    mocks.setComposerText.mockReturnValueOnce(false);
    fireEvent.click(itemButtons[0]!);
    expect(screen.getByText('Open a chat before inserting a prompt.')).toBeInTheDocument();
    expect(screen.getByText(aiUnavailableText)).toBeInTheDocument();

    mocks.setComposerText.mockReturnValueOnce(true);
    fireEvent.click(itemButtons[0]!);
    expect(screen.queryByText('Open a chat before inserting a prompt.')).toBeNull();
    expect(screen.getByText(aiUnavailableText)).toBeInTheDocument();
  });

  it('clears the missing-composer notice when switching conversations, regenerating, or changing follow-up mode', async () => {
    const db = createDefaultDb(1000);
    db.settings.features.followUps = 'heuristic';
    db.settings.ai.enabled = true;
    useDbStore.setState({ db, hydrated: true, error: null });

    mocks.currentConversationId = 'composer-notice-chat-1';
    const { rerender } = render(<FollowupsPanel />);

    const triggerMissingComposer = async () => {
      const btn =
        screen.queryByRole('button', { name: 'Suggest follow-ups' }) ??
        screen.getByRole('button', { name: 'Try again' });
      fireEvent.click(btn);
      await resolveLatestContext([
        { role: 'assistant', content: 'Use an index to speed up the SQL query.' },
      ]);
      const itemButton = screen
        .getAllByRole('button')
        .find((button) => button.className.includes('ax-followups__item'))!;
      mocks.setComposerText.mockReturnValueOnce(false);
      fireEvent.click(itemButton);
      expect(screen.getByText('Open a chat before inserting a prompt.')).toBeInTheDocument();
    };

    // 1. Clearing on starting a new generation.
    await triggerMissingComposer();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.queryByText('Open a chat before inserting a prompt.')).toBeNull();
    await resolveLatestContext([
      { role: 'assistant', content: 'Use an index to speed up the SQL query.' },
    ]);

    // 2. Clearing on switching conversations.
    const itemButton = screen
      .getAllByRole('button')
      .find((button) => button.className.includes('ax-followups__item'))!;
    mocks.setComposerText.mockReturnValueOnce(false);
    fireEvent.click(itemButton);
    expect(screen.getByText('Open a chat before inserting a prompt.')).toBeInTheDocument();

    mocks.currentConversationId = 'composer-notice-chat-2';
    rerender(<FollowupsPanel />);
    expect(screen.queryByText('Open a chat before inserting a prompt.')).toBeNull();

    // 3. Clearing on changing follow-up mode (including heuristic -> ai while AI is enabled).
    await triggerMissingComposer();
    act(() => {
      const next = structuredClone(useDbStore.getState().db);
      next.settings.features.followUps = 'ai';
      next.revision += 1;
      useDbStore.getState().setDb(next);
    });
    expect(screen.queryByText('Open a chat before inserting a prompt.')).toBeNull();
  });
});

describe('FollowupsPanel AI streaming, fallbacks, and LRU cache', () => {
  beforeEach(() => {
    const db = createDefaultDb(1000);
    db.settings.features.followUps = 'ai';
    db.settings.ai.enabled = true;
    useDbStore.setState({ db, hydrated: true, error: null });
  });

  it('streams AI follow-ups, recalls cache across remounts, bypasses cache on Try again, and evicts oldest entry beyond 50 items', async () => {
    mocks.conversationIdForCache = 'lru-chat';
    let mounted = render(<FollowupsPanel />);

    const remount = () => {
      mounted.unmount();
      mounted = render(<FollowupsPanel />);
    };

    const generateWithAi = async (answer: string, responseItems: string[]) => {
      const btn =
        screen.queryByRole('button', { name: 'Suggest follow-ups' }) ??
        screen.getByRole('button', { name: 'Try again' });
      fireEvent.click(btn);
      await resolveLatestContext([{ role: 'assistant', content: answer }]);
      await act(async () => {
        mocks.aiCallbacks?.onDone?.(JSON.stringify({ items: responseItems }));
      });
    };

    await generateWithAi('Answer 0', ['Ask about step 0', 'Compare option 0']);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(1);
    expect(screen.getByText('AI suggestions')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask about step 0' })).toBeInTheDocument();

    // Remounting (e.g. switching rail tabs) and requesting initial suggestions hits the LRU cache.
    remount();
    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Answer 0' }]);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(1);
    expect(screen.getByText('AI suggestions')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask about step 0' })).toBeInTheDocument();

    // Clicking Try again bypasses the cache and starts a fresh AI request, updating even if output is identical.
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Answer 0' }]);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(2);
    await act(async () => {
      mocks.aiCallbacks?.onDone?.(
        JSON.stringify({ items: ['Ask about step 0', 'Compare option 0'] }),
      );
    });
    expect(screen.getByRole('button', { name: 'Ask about step 0' })).toBeInTheDocument();

    // Clicking Try again with new output updates both rendered items and cache.
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Answer 0' }]);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(3);
    await act(async () => {
      mocks.aiCallbacks?.onDone?.(JSON.stringify({ items: ['Fresh suggestion 0'] }));
    });
    expect(screen.getByRole('button', { name: 'Fresh suggestion 0' })).toBeInTheDocument();

    // Fill 50 more unique answers so Answer 0 is evicted (CACHE_LIMIT = 50).
    for (let i = 1; i <= 50; i += 1) {
      await generateWithAi(`Answer ${i}`, [`Followup ${i}`]);
    }
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(53);

    // Answer 50 is still cached -> remount + Suggest follow-ups hits without a new AI request.
    remount();
    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Answer 50' }]);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(53);
    expect(screen.getByRole('button', { name: 'Followup 50' })).toBeInTheDocument();

    // Answer 0 was evicted -> remount + Suggest follow-ups triggers a fresh AI request.
    remount();
    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Answer 0' }]);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(54);
  });

  it('falls back to local heuristic suggestions when AI returns a malformed response', async () => {
    render(<FollowupsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Consider caching the API call.' }]);

    await act(async () => {
      mocks.aiCallbacks?.onDone?.('not valid json at all');
    });

    expect(screen.getByText('Local suggestions')).toBeInTheDocument();
    expect(screen.getByText('Could not generate suggestions.')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Try again' }).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByRole('button', { name: 'Open AI settings' })).toBeNull();
  });

  it('falls back to local heuristic suggestions and shows stream error without Open AI settings on non-settings AI error', async () => {
    mocks.conversationIdForCache = null;
    render(<FollowupsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([
      { role: 'assistant', content: 'Split the bundle into lazy chunks.' },
    ]);

    await act(async () => {
      mocks.aiCallbacks?.onError?.('upstream_error', 'Provider timed out');
    });

    expect(screen.getByText('Local suggestions')).toBeInTheDocument();
    expect(screen.getByText('Provider timed out')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open AI settings' })).toBeNull();

    // Retry button inside the error block triggers another generation
    const retryButtons = screen.getAllByRole('button', { name: 'Try again' });
    fireEvent.click(retryButtons[retryButtons.length - 1]!);
    expect(mocks.pending).toHaveLength(2);
  });

  it.each([
    {
      code: 'host_permission_required',
      message: 'Host permission is required for the configured AI provider.',
    },
    {
      code: 'not_configured',
      message: 'AI provider API key is missing.',
    },
  ])(
    'shows Open AI settings alongside Try again when AI is enabled and stream reports $code',
    async ({ code, message }) => {
      render(<FollowupsPanel />);

      fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
      await resolveLatestContext([
        { role: 'assistant', content: 'Split the bundle into lazy chunks.' },
      ]);

      await act(async () => {
        mocks.aiCallbacks?.onError?.(code, message);
      });

      expect(screen.getByText('Local suggestions')).toBeInTheDocument();
      expect(screen.getByText(message)).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: 'Try again' }).length).toBeGreaterThanOrEqual(2);

      const settingsButtons = screen.getAllByRole('button', { name: 'Open AI settings' });
      expect(settingsButtons).toHaveLength(1);
      fireEvent.click(settingsButtons[0]!);
      expect(mocks.request).toHaveBeenCalledWith({ type: 'ui:openOptions' });
    },
  );

  it('preserves cached suggestions if a forced retry fails and bypasses cache from the error retry button', async () => {
    mocks.conversationIdForCache = 'retry-error-chat';
    const firstMount = render(<FollowupsPanel />);

    // Populate cache first.
    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Stable cached answer' }]);
    await act(async () => {
      mocks.aiCallbacks?.onDone?.(JSON.stringify({ items: ['Cached item'] }));
    });
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(1);

    // Forced retry via header Try again fails.
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Stable cached answer' }]);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(2);
    await act(async () => {
      mocks.aiCallbacks?.onError?.('upstream_error', 'Temporary outage');
    });
    expect(screen.getByText('Temporary outage')).toBeInTheDocument();

    // Error retry button also bypasses the cache instead of replaying the stale entry.
    const retryButtons = screen.getAllByRole('button', { name: 'Try again' });
    fireEvent.click(retryButtons[retryButtons.length - 1]!);
    await resolveLatestContext([{ role: 'assistant', content: 'Stable cached answer' }]);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(3);

    // Unmounting mid-retry without completing preserves the original cached entry on next mount.
    firstMount.unmount();
    render(<FollowupsPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Stable cached answer' }]);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(3);
    expect(screen.getByRole('button', { name: 'Cached item' })).toBeInTheDocument();
  });

  it('clears the module-level cache when clearFollowupsCache() is called', async () => {
    mocks.conversationIdForCache = 'clear-cache-chat';
    let mounted = render(<FollowupsPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Cached answer' }]);
    await act(async () => {
      mocks.aiCallbacks?.onDone?.(JSON.stringify({ items: ['Cached suggestion'] }));
    });
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(1);

    // Remounting and requesting initial suggestions hits the cache without starting a new request.
    mounted.unmount();
    mounted = render(<FollowupsPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Cached answer' }]);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Cached suggestion' })).toBeInTheDocument();

    // Clearing the cache forces a fresh AI request for the same answer after remount.
    clearFollowupsCache();
    mounted.unmount();
    render(<FollowupsPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Cached answer' }]);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(2);
  });

  it('cancels active stream, clears rendered items, and empties cache when AI is disabled', async () => {
    mocks.conversationIdForCache = 'disable-ai-chat';
    render(<FollowupsPanel />);

    // Populate cache and items first.
    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Private answer' }]);
    await act(async () => {
      mocks.aiCallbacks?.onDone?.(JSON.stringify({ items: ['Private suggestion'] }));
    });
    expect(screen.getByRole('button', { name: 'Private suggestion' })).toBeInTheDocument();

    // Start a second stream and disable AI mid-stream.
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Second private answer' }]);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(2);

    act(() => {
      const next = structuredClone(useDbStore.getState().db);
      next.settings.ai.enabled = false;
      next.revision += 1;
      useDbStore.getState().setDb(next);
    });

    expect(mocks.cancelAiRequest).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Private suggestion' })).toBeNull();

    // Re-enabling AI starts empty and misses the cleared cache for the first answer.
    act(() => {
      const next = structuredClone(useDbStore.getState().db);
      next.settings.ai.enabled = true;
      next.revision += 1;
      useDbStore.getState().setDb(next);
    });

    expect(screen.queryByRole('button', { name: 'Private suggestion' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Private answer' }]);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(3);
  });

  it('cancels active stream and empties cache when followUps mode is set to off', async () => {
    mocks.conversationIdForCache = 'mode-off-chat';
    render(<FollowupsPanel />);

    // Populate cache first.
    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Stored answer' }]);
    await act(async () => {
      mocks.aiCallbacks?.onDone?.(JSON.stringify({ items: ['Stored suggestion'] }));
    });
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(1);

    // Start an in-flight stream and switch mode to off.
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await resolveLatestContext([{ role: 'assistant', content: 'In-flight answer' }]);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(2);

    act(() => {
      const next = structuredClone(useDbStore.getState().db);
      next.settings.features.followUps = 'off';
      next.revision += 1;
      useDbStore.getState().setDb(next);
    });

    expect(mocks.cancelAiRequest).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText('Follow-up suggestions are turned off in the Command Center.'),
    ).toBeInTheDocument();

    // Switching back to AI mode starts empty and misses the cleared cache.
    act(() => {
      const next = structuredClone(useDbStore.getState().db);
      next.settings.features.followUps = 'ai';
      next.revision += 1;
      useDbStore.getState().setDb(next);
    });

    expect(screen.queryByRole('button', { name: 'Stored suggestion' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([{ role: 'assistant', content: 'Stored answer' }]);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(3);
  });

  it('cancels active stream, clears AI items, empties cache, and ignores late stream events when switching from ai to heuristic while AI stays enabled', async () => {
    mocks.conversationIdForCache = 'mode-heuristic-chat';
    render(<FollowupsPanel />);

    // Populate cache and AI items first.
    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([{ role: 'assistant', content: 'AI answer' }]);
    await act(async () => {
      mocks.aiCallbacks?.onDone?.(JSON.stringify({ items: ['AI suggestion'] }));
    });
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(1);
    expect(screen.getByText('AI suggestions')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'AI suggestion' })).toBeInTheDocument();

    // Start an in-flight stream and switch mode from ai to heuristic while AI remains enabled.
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await resolveLatestContext([{ role: 'assistant', content: 'In-flight AI answer' }]);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(2);
    const staleCallbacks = mocks.aiCallbacks;

    act(() => {
      const next = structuredClone(useDbStore.getState().db);
      next.settings.features.followUps = 'heuristic';
      next.revision += 1;
      useDbStore.getState().setDb(next);
    });

    expect(mocks.cancelAiRequest).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('AI suggestions')).toBeNull();
    expect(screen.getByText('Local suggestions')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'AI suggestion' })).toBeNull();

    // Late stream completion or error from the canceled AI stream must not render or cache AI items.
    await act(async () => {
      staleCallbacks?.onDone?.(JSON.stringify({ items: ['Stale late AI suggestion'] }));
    });
    expect(screen.queryByText('AI suggestions')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Stale late AI suggestion' })).toBeNull();

    await act(async () => {
      staleCallbacks?.onError?.('upstream_error', 'Late stream error');
    });
    expect(screen.queryByText('Late stream error')).toBeNull();

    // Switching back to AI mode starts empty, shows no stale error, and misses the cleared cache.
    act(() => {
      const next = structuredClone(useDbStore.getState().db);
      next.settings.features.followUps = 'ai';
      next.revision += 1;
      useDbStore.getState().setDb(next);
    });

    expect(screen.queryByText('Late stream error')).toBeNull();
    expect(screen.queryByRole('button', { name: 'AI suggestion' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Stale late AI suggestion' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Suggest follow-ups' }));
    await resolveLatestContext([{ role: 'assistant', content: 'AI answer' }]);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(3);
  });
});
