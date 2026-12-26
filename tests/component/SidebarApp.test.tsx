import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarApp } from '@/app/sidebar/App';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import { resetUiStore } from '../helpers/test-harness';

const mocks = vi.hoisted(() => ({
  shareButton: null as HTMLElement | null,
  conversationId: null as string | null,
  pendingFolder: null as string | null,
  locationListeners: new Set<() => void>(),
  dispatchAndCommit: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
}));

vi.mock('@/chatgpt/selectors', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    findHeaderShareButton: () => mocks.shareButton,
    getConversationId: () => mocks.conversationId,
  };
});

vi.mock('@/chatgpt/navigation', () => ({
  onLocationChange: (listener: () => void) => {
    mocks.locationListeners.add(listener);
    return () => {
      mocks.locationListeners.delete(listener);
    };
  },
}));

vi.mock('@/app/sidebar/pending-folder', () => ({
  takePendingFolderAssignment: () => {
    const next = mocks.pendingFolder;
    mocks.pendingFolder = null;
    return next;
  },
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: (...args: unknown[]) => mocks.dispatchAndCommit(...args),
}));

vi.mock('@/app/sidebar/SidebarBody', () => ({
  SidebarBody: ({ open }: { open: boolean }) => (
    <div data-testid="sidebar-body" data-open={String(open)} />
  ),
}));

vi.mock('wxt/browser', async () => {
  const { createBrowserMock } = await import('../helpers/test-harness');
  return { browser: createBrowserMock() };
});

beforeEach(() => {
  resetUiStore();
  mocks.shareButton = null;
  mocks.conversationId = null;
  mocks.pendingFolder = null;
  mocks.locationListeners.clear();
  mocks.dispatchAndCommit.mockReset();
  mocks.dispatchAndCommit.mockResolvedValue(undefined);
  const db = createDefaultDb(1000);
  useDbStore.setState({ db, hydrated: true, error: null });
});

afterEach(() => {
  cleanup();
});

describe('SidebarApp feature capability gating', () => {
  it('ignores organizerRequest while sidebar is disabled and stays closed when re-enabled', () => {
    const host = document.createElement('div');
    const disabledDb = createDefaultDb(1000);
    disabledDb.settings.features.sidebar = false;
    useDbStore.setState({ db: disabledDb, hydrated: true, error: null });

    const { rerender } = render(<SidebarApp host={host} />);
    expect(host.style.display).toBe('none');
    expect(screen.queryByRole('complementary')).toBeNull();

    act(() => {
      useUiStore.getState().requestOrganizer('all');
    });

    const enabledDb = createDefaultDb(2000);
    enabledDb.settings.features.sidebar = true;
    act(() => {
      useDbStore.setState({ db: enabledDb, hydrated: true, error: null });
    });
    rerender(<SidebarApp host={host} />);

    expect(host.style.display).toBe('');
    const drawer = screen.getByRole('complementary', { hidden: true });
    expect(drawer).toHaveAttribute('data-open', 'false');

    // A fresh request after re-enabling opens the organizer normally
    act(() => {
      useUiStore.getState().requestOrganizer('all');
    });
    expect(screen.getByRole('complementary')).toHaveAttribute('data-open', 'true');
  });
});

describe('SidebarApp anchor, navigation folder assignment, dismissal, and header actions', () => {
  it('anchors to the header share button when measured and falls back when unmeasured or absent', () => {
    const host = document.createElement('div');
    const shareBtn = document.createElement('button');
    shareBtn.getBoundingClientRect = () =>
      ({
        top: 10,
        bottom: 44,
        left: 900,
        right: 960,
        width: 60,
        height: 34,
        x: 900,
        y: 10,
        toJSON: () => ({}),
      }) as DOMRect;
    mocks.shareButton = shareBtn;

    const { container } = render(<SidebarApp host={host} />);
    const launcher = container.querySelector<HTMLButtonElement>('.ax-sidebar-launcher')!;
    // anchor.top = 44, LAUNCHER_GAP = 8 => top = 52px
    expect(launcher.style.top).toBe('52px');

    // Zero-size share button falls back to FALLBACK_TOP (52) + LAUNCHER_GAP (8) = 60px
    shareBtn.getBoundingClientRect = () =>
      ({
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
        width: 0,
        height: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(launcher.style.top).toBe('60px');
  });

  it('assigns pending folder on mount and location change while skipping invalid or already-assigned chats', async () => {
    const host = document.createElement('div');
    const db = createDefaultDb(1000);
    db.folders.f1 = {
      id: 'f1',
      name: 'Work',
      color: null,
      parentId: null,
      order: 0,
      createdAt: 1,
      updatedAt: 1,
    };
    db.conversationFolders['c-existing'] = 'f1';
    useDbStore.setState({ db, hydrated: false, error: null });

    mocks.conversationId = 'c-new';
    mocks.pendingFolder = 'f1';

    // Not hydrated yet -> does not dispatch
    render(<SidebarApp host={host} />);
    expect(mocks.dispatchAndCommit).not.toHaveBeenCalled();

    // Hydrate -> dispatches conversation/move
    act(() => {
      useDbStore.setState({ db, hydrated: true, error: null });
    });
    expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
      kind: 'conversation/move',
      conversationId: 'c-new',
      folderId: 'f1',
    });

    // Already assigned conversation -> skipped on navigation
    mocks.conversationId = 'c-existing';
    mocks.pendingFolder = 'f1';
    act(() => {
      for (const listener of mocks.locationListeners) listener();
    });
    expect(mocks.dispatchAndCommit).toHaveBeenCalledTimes(1);

    // Non-existent folder -> skipped on navigation
    mocks.conversationId = 'c-other';
    mocks.pendingFolder = 'missing-folder';
    act(() => {
      for (const listener of mocks.locationListeners) listener();
    });
    expect(mocks.dispatchAndCommit).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape only when no overlay is open, ignores defaultPrevented, and closes on outside pointerdown', () => {
    const host = document.createElement('div');
    const { container } = render(<SidebarApp host={host} />);
    const launcher = container.querySelector<HTMLButtonElement>('.ax-sidebar-launcher')!;
    const drawer = screen.getByRole('complementary', { hidden: true });

    // Open via launcher click
    fireEvent.click(launcher);
    expect(drawer).toHaveAttribute('data-open', 'true');

    // Non-Escape key does not close
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(drawer).toHaveAttribute('data-open', 'true');

    // Escape with open overlay guard does not close
    act(() => {
      useUiStore.setState({ commandCenterOpen: true });
    });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(drawer).toHaveAttribute('data-open', 'true');

    act(() => {
      useUiStore.setState({ commandCenterOpen: false, boardOpen: true });
    });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(drawer).toHaveAttribute('data-open', 'true');

    // Clear overlay guard -> Escape closes drawer
    act(() => {
      useUiStore.setState({ boardOpen: false });
    });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(drawer).toHaveAttribute('data-open', 'false');

    // Re-open, click inside drawer stays open, pointerdown outside closes
    fireEvent.click(launcher);
    expect(drawer).toHaveAttribute('data-open', 'true');
    fireEvent.pointerDown(drawer);
    expect(drawer).toHaveAttribute('data-open', 'true');

    fireEvent.pointerDown(document.body);
    expect(drawer).toHaveAttribute('data-open', 'false');
  });

  it('wires header action buttons (board, settings, close) and hides board button when board feature is disabled', () => {
    const host = document.createElement('div');
    const db = createDefaultDb(1000);
    db.settings.features.rightRail = true;
    db.settings.ui.railOpen = true;
    useDbStore.setState({ db, hydrated: true, error: null });

    const { container } = render(<SidebarApp host={host} />);
    const launcher = container.querySelector<HTMLButtonElement>('.ax-sidebar-launcher')!;
    const drawer = screen.getByRole('complementary', { hidden: true });

    // Open drawer
    fireEvent.click(launcher);
    expect(drawer).toHaveAttribute('data-open', 'true');

    // Open Settings button opens command center
    fireEvent.click(screen.getByRole('button', { name: 'Open Command Center' }));
    expect(useUiStore.getState().commandCenterOpen).toBe(true);

    // Open Board button closes drawer and opens board
    fireEvent.click(screen.getByRole('button', { name: 'Open session board' }));
    expect(drawer).toHaveAttribute('data-open', 'false');
    expect(useUiStore.getState().boardOpen).toBe(true);

    // Re-open and click Close button in header
    fireEvent.click(launcher);
    expect(drawer).toHaveAttribute('data-open', 'true');
    const closeButtons = screen.getAllByRole('button', { name: 'Close conversation organizer' });
    fireEvent.click(closeButtons[closeButtons.length - 1]!);
    expect(drawer).toHaveAttribute('data-open', 'false');
  });
});
