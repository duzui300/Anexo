import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RailApp } from '@/app/rail/App';
import type { JumpOutcome } from '@/app/rail/jump';
import { setLocale } from '@/i18n';
import type { StoredPendingJump } from '@/platform/handoffs';
import { useUiStore } from '@/stores/ui-store';
import { resetUiStore, seedDbStore } from '../helpers/test-harness';

const mocks = vi.hoisted(() => ({
  conversationId: 'conv-target' as string | null,
  detailEnabledCalls: [] as boolean[],
  jumpToMessage: vi.fn(
    async (_target?: unknown, _options?: unknown): Promise<JumpOutcome> => 'found',
  ),
  getPendingJump: vi.fn(async (_id: string): Promise<StoredPendingJump | null> => null),
  clearPendingJump: vi.fn(async () => {}),
  updateSettings: vi.fn(async (..._args: unknown[]) => {}),
}));

vi.mock('@/app/rail/MinimapPanel', () => ({
  MinimapPanel: () => <div data-testid="panel-minimap">MinimapPanel</div>,
}));

vi.mock('@/app/rail/BookmarksPanel', () => ({
  BookmarksPanel: () => <div data-testid="panel-bookmarks">BookmarksPanel</div>,
}));

vi.mock('@/app/rail/NotesPanel', () => ({
  NotesPanel: () => <div data-testid="panel-notes">NotesPanel</div>,
}));

vi.mock('@/app/rail/FollowupsPanel', () => ({
  FollowupsPanel: () => <div data-testid="panel-followups">FollowupsPanel</div>,
}));

vi.mock('@/app/rail/SideChatPanel', () => ({
  SideChatPanel: () => <div data-testid="panel-sideChat">SideChatPanel</div>,
}));

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => mocks.conversationId,
}));

vi.mock('@/features/conversations/hooks', () => ({
  useConversationDetail: (_id: string | null, enabled = true) => {
    mocks.detailEnabledCalls.push(enabled);
    return {
      data: enabled
        ? {
            id: mocks.conversationId,
            title: 'Target Chat',
            messages: [],
            createTime: null,
            updateTime: null,
          }
        : undefined,
      isLoading: false,
      error: null,
    };
  },
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: vi.fn(async () => {}),
  updateSettings: (...args: unknown[]) => mocks.updateSettings(...args),
}));

vi.mock('@/app/rail/jump', () => ({
  jumpToMessage: (target: unknown, options?: unknown) => mocks.jumpToMessage(target, options),
}));

vi.mock('@/app/rail/pending-jump', () => ({
  setPendingJump: vi.fn(async () => {}),
  getPendingJump: (id: string) => mocks.getPendingJump(id),
  clearPendingJump: () => mocks.clearPendingJump(),
  takePendingJump: vi.fn(async () => null),
}));

vi.mock('wxt/browser', async () => {
  const { createBrowserMock } = await import('../helpers/test-harness');
  return { browser: createBrowserMock() };
});

describe('RailApp cross-chat pending jump orchestration', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    mocks.conversationId = 'conv-target';
    mocks.detailEnabledCalls = [];
    mocks.jumpToMessage.mockReset().mockResolvedValue('found');
    mocks.getPendingJump.mockReset().mockResolvedValue(null);
    mocks.clearPendingJump.mockReset().mockResolvedValue(undefined);
    setLocale('en');
    resetUiStore();
    seedDbStore((db) => {
      db.settings.ui.railOpen = false;
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    host.remove();
  });

  it('executes pending jumps even when railOpen is false and clears the handoff only after resolution', async () => {
    let resolveJump!: (outcome: JumpOutcome) => void;
    mocks.getPendingJump.mockResolvedValueOnce({
      conversationId: 'conv-target',
      messageId: 'msg-42',
      messageIndex: 3,
      preview: 'Saved answer',
      role: 'assistant',
      at: 1_700_000_000_000,
    });
    mocks.jumpToMessage.mockImplementationOnce(
      () =>
        new Promise<JumpOutcome>((resolve) => {
          resolveJump = resolve;
        }),
    );

    render(<RailApp host={host} />);

    await waitFor(() => {
      expect(mocks.getPendingJump).toHaveBeenCalledWith('conv-target');
      expect(mocks.jumpToMessage).toHaveBeenCalledWith(
        {
          messageId: 'msg-42',
          index: 3,
          total: 4,
          preview: 'Saved answer',
          role: 'assistant',
        },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    // Handoff must remain stored while the jump is still in flight.
    expect(mocks.clearPendingJump).not.toHaveBeenCalled();

    await act(async () => {
      resolveJump('found');
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mocks.clearPendingJump).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the pending jump intact when unmounted before completion', async () => {
    let resolveJump!: (outcome: JumpOutcome) => void;
    mocks.getPendingJump.mockResolvedValueOnce({
      conversationId: 'conv-target',
      messageId: 'msg-42',
      messageIndex: 1,
      preview: 'Pending answer',
      role: 'assistant',
      at: 1_700_000_000_000,
    });
    mocks.jumpToMessage.mockImplementationOnce(
      () =>
        new Promise<JumpOutcome>((resolve) => {
          resolveJump = resolve;
        }),
    );

    const { unmount } = render(<RailApp host={host} />);
    await waitFor(() => {
      expect(mocks.jumpToMessage).toHaveBeenCalledTimes(1);
    });

    unmount();
    await act(async () => {
      resolveJump('superseded');
      await Promise.resolve();
    });

    expect(mocks.clearPendingJump).not.toHaveBeenCalled();
  });

  it('shows a dismissible localized notice when a closed-rail cross-chat jump fails', async () => {
    mocks.getPendingJump.mockResolvedValueOnce({
      conversationId: 'conv-target',
      messageId: 'msg-missing',
      messageIndex: 2,
      preview: 'Deleted message',
      role: 'assistant',
      at: 1_700_000_000_000,
    });
    mocks.jumpToMessage.mockResolvedValueOnce('not_found');

    render(<RailApp host={host} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not locate that message in this conversation.');
    expect(mocks.clearPendingJump).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('forwards anchorText and disambiguation fields from getPendingJump to jumpToMessage', async () => {
    mocks.getPendingJump.mockResolvedValueOnce({
      conversationId: 'conv-target',
      messageId: 'msg-42',
      messageIndex: 3,
      preview: 'rate limits',
      role: 'assistant',
      anchorText: 'rate limits',
      anchorOccurrence: 2,
      anchorPrefix: 'second note about',
      anchorSuffix: 'in beta.',
      at: 1_700_000_000_000,
    });

    render(<RailApp host={host} />);

    await waitFor(() => {
      expect(mocks.jumpToMessage).toHaveBeenCalledWith(
        {
          messageId: 'msg-42',
          index: 3,
          total: 4,
          preview: 'rate limits',
          role: 'assistant',
          anchorText: 'rate limits',
          anchorOccurrence: 2,
          anchorPrefix: 'second note about',
          anchorSuffix: 'in beta.',
        },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(mocks.clearPendingJump).toHaveBeenCalledTimes(1);
    });
  });
});

describe('RailApp navigation and controls', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    mocks.conversationId = 'conv-target';
    mocks.detailEnabledCalls = [];
    mocks.jumpToMessage.mockReset().mockResolvedValue('found');
    mocks.getPendingJump.mockReset().mockResolvedValue(null);
    mocks.clearPendingJump.mockReset().mockResolvedValue(undefined);
    mocks.updateSettings.mockReset().mockResolvedValue(undefined);
    setLocale('en');
    resetUiStore();
    seedDbStore((db) => {
      db.settings.features.rightRail = true;
      db.settings.ui.railOpen = false;
      db.settings.ui.railTab = 'minimap';
      db.settings.ui.railWidth = 340;
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    host.remove();
  });

  it('renders null and hides host when no rail tabs are available', () => {
    seedDbStore((db) => {
      db.settings.features.rightRail = false;
    });

    const { container } = render(<RailApp host={host} />);

    expect(container.firstChild).toBeNull();
    expect(host.style.display).toBe('none');
  });

  it('updates host width, data-open, and display when rail toggles open and closed', () => {
    const { rerender } = render(<RailApp host={host} />);

    expect(host.style.width).toBe('44px');
    expect(host.dataset.open).toBe('false');
    expect(host.style.display).toBe('');

    act(() => {
      seedDbStore((db) => {
        db.settings.ui.railOpen = true;
        db.settings.ui.railWidth = 380;
        db.settings.ui.railTab = 'minimap';
      });
    });
    rerender(<RailApp host={host} />);

    expect(host.style.width).toBe('380px');
    expect(host.dataset.open).toBe('true');
    expect(host.style.display).toBe('');
  });

  it('toggles active tab, switches tabs, closes panel, and opens Command Center from footer', () => {
    const { rerender } = render(<RailApp host={host} />);

    // Clicking active tab while closed opens it
    fireEvent.click(screen.getByRole('tab', { name: 'Minimap' }));
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      ui: { railTab: 'minimap', railOpen: true },
    });

    // Render open state
    act(() => {
      seedDbStore((db) => {
        db.settings.ui.railOpen = true;
        db.settings.ui.railTab = 'minimap';
      });
    });
    rerender(<RailApp host={host} />);

    // Clicking active tab while open closes it
    fireEvent.click(screen.getByRole('tab', { name: 'Minimap' }));
    expect(mocks.updateSettings).toHaveBeenLastCalledWith({
      ui: { railTab: 'minimap', railOpen: false },
    });

    // Clicking a different tab switches to it and keeps rail open
    fireEvent.click(screen.getByRole('tab', { name: 'Bookmarks' }));
    expect(mocks.updateSettings).toHaveBeenLastCalledWith({
      ui: { railTab: 'bookmarks', railOpen: true },
    });

    // Close button closes the rail
    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(mocks.updateSettings).toHaveBeenLastCalledWith({ ui: { railOpen: false } });

    // Footer Command Center button opens Command Center in UI store
    expect(useUiStore.getState().commandCenterOpen).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Open Command Center' }));
    expect(useUiStore.getState().commandCenterOpen).toBe(true);
  });

  it('renders the matching RailBody panel for every available rail tab', () => {
    const tabs = [
      { id: 'minimap', testId: 'panel-minimap', label: 'Minimap' },
      { id: 'bookmarks', testId: 'panel-bookmarks', label: 'Bookmarks' },
      { id: 'notes', testId: 'panel-notes', label: 'Notes' },
      { id: 'followups', testId: 'panel-followups', label: 'Follow-ups' },
      { id: 'sideChat', testId: 'panel-sideChat', label: 'Side Chat' },
    ] as const;

    const { rerender } = render(<RailApp host={host} />);

    for (const tab of tabs) {
      act(() => {
        seedDbStore((db) => {
          db.settings.features.rightRail = true;
          db.settings.features.followUps = 'heuristic';
          db.settings.ui.railOpen = true;
          db.settings.ui.railTab = tab.id;
        });
      });
      rerender(<RailApp host={host} />);
      expect(screen.getByTestId(tab.testId)).toBeInTheDocument();
      expect(screen.getByRole('region', { name: tab.label })).toHaveAttribute('data-tab', tab.id);
    }
  });

  it('handles rejected updateSettings calls safely in selectTab, close, and outside pointerdown', async () => {
    mocks.updateSettings.mockRejectedValue(new Error('Settings write failed'));
    seedDbStore((db) => {
      db.settings.ui.railOpen = true;
      db.settings.ui.railTab = 'minimap';
    });

    render(<RailApp host={host} />);

    fireEvent.click(screen.getByRole('tab', { name: 'Notes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));

    // Outside pointerdown closes rail and swallows rejection safely
    const outsideEl = document.createElement('div');
    document.body.appendChild(outsideEl);
    fireEvent.pointerDown(outsideEl);

    // Pointerdown inside selection-actions does NOT close rail
    const selectionActions = document.createElement('div');
    selectionActions.className = 'ax-selection-actions';
    document.body.appendChild(selectionActions);
    fireEvent.pointerDown(selectionActions);

    await waitFor(() => {
      expect(mocks.updateSettings).toHaveBeenCalledTimes(3);
    });

    outsideEl.remove();
    selectionActions.remove();
  });

  it('auto-dismisses the floating jump notice after timeout when rail is closed', () => {
    vi.useFakeTimers();

    render(<RailApp host={host} />);

    act(() => {
      useUiStore.setState({
        jumpFeedback: {
          conversationId: 'conv-target',
          message: 'Could not locate that message.',
          source: 'handoff',
          nonce: 1,
        },
      });
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Could not locate that message.');

    act(() => {
      vi.advanceTimersByTime(6_000);
    });

    expect(screen.queryByRole('alert')).toBeNull();
  });
});
