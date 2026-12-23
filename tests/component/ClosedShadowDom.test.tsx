import { act, useRef } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandPalette } from '@/app/overlay/CommandPalette';
import { SessionMoveMenu } from '@/app/overlay/SessionMoveMenu';
import { RailApp } from '@/app/rail/App';
import { SidebarApp } from '@/app/sidebar/App';
import { ConversationSection } from '@/app/sidebar/ConversationSection';
import { createSurface, type Surface } from '@/app/surface-host';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import type { ConversationSummary } from '@/types/chatgpt';
import { useDialogFocus } from '@/ui/use-dialog-focus';

const mocks = vi.hoisted(() => ({
  updateSettings: vi.fn(async (_patch?: unknown) => {}),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: vi.fn(async () => {}),
  updateSettings: (patch: unknown) => mocks.updateSettings(patch),
}));

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => 'conv-1',
}));

vi.mock('@/features/conversations/hooks', () => ({
  conversationItems: () => [],
  useConversationDetail: () => ({ data: undefined, isPending: false, error: null }),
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
  useConversationPatch: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
  useConversationDelete: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock('@/app/sidebar/SidebarBody', () => ({
  SidebarBody: () => <div data-testid="sidebar-body">Body</div>,
}));

vi.mock('@/app/rail/MinimapPanel', () => ({
  MinimapPanel: () => <div data-testid="minimap-panel">Minimap</div>,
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

function pointerDown(target: EventTarget): void {
  target.dispatchEvent(
    new MouseEvent('pointerdown', {
      bubbles: true,
      composed: true,
      button: 0,
    }),
  );
}

function TestDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);
  useDialogFocus(dialogRef, onClose, firstRef);
  return (
    <div ref={dialogRef} role="dialog">
      <button ref={firstRef} type="button">
        First
      </button>
      <button type="button">Last</button>
    </div>
  );
}

const surfaces: Surface[] = [];

function mountClosedSurface(name: 'sidebar' | 'rail' | 'overlay'): Surface & {
  mount: HTMLDivElement;
} {
  const surface = createSurface(name);
  const mount = document.createElement('div');
  surface.root.append(mount);
  document.documentElement.append(surface.host);
  surfaces.push(surface);
  return { ...surface, mount };
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  mocks.updateSettings.mockClear();
  const db = createDefaultDb(1000);
  db.settings.ui.railOpen = true;
  db.settings.ui.railTab = 'minimap';
  useDbStore.setState({ db, hydrated: true, error: null });
  useUiStore.setState({
    commandCenterOpen: false,
    boardOpen: false,
    paletteOpen: false,
    optimizerOpen: false,
    promptPaletteOpen: false,
    organizerRequest: null,
  });
});

afterEach(() => {
  cleanup();
  while (surfaces.length > 0) {
    const surface = surfaces.pop()!;
    act(() => {
      surface.destroy();
    });
  }
  document.body.innerHTML = '';
});

describe('Closed Shadow DOM focus management', () => {
  it('useDialogFocus traps Tab inside a closed shadow root and restores focus to another closed surface', () => {
    const sidebar = mountClosedSurface('sidebar');
    const overlay = mountClosedSurface('overlay');

    const trigger = document.createElement('button');
    trigger.textContent = 'Open dialog';
    sidebar.root.append(trigger);
    trigger.focus();

    expect(sidebar.host.shadowRoot).toBeNull();
    expect(sidebar.shadow.activeElement).toBe(trigger);

    const onClose = vi.fn();
    const view = render(<TestDialog onClose={onClose} />, { container: overlay.mount });
    const buttons = overlay.root.querySelectorAll('button');
    const first = buttons[0]!;
    const last = buttons[1]!;

    expect(overlay.host.shadowRoot).toBeNull();
    expect(overlay.shadow.activeElement).toBe(first);

    // Shift+Tab on first wraps to last inside closed shadow root.
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(overlay.shadow.activeElement).toBe(last);

    // Tab on last wraps back to first inside closed shadow root.
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(overlay.shadow.activeElement).toBe(first);

    view.unmount();
    expect(sidebar.shadow.activeElement).toBe(trigger);
  });

  it('CommandPalette restores focus to a control inside a closed surface shadow root', () => {
    const sidebar = mountClosedSurface('sidebar');
    const overlay = mountClosedSurface('overlay');

    const trigger = document.createElement('button');
    trigger.textContent = 'Sidebar button';
    sidebar.root.append(trigger);
    trigger.focus();

    const view = render(<CommandPalette />, { container: overlay.mount });
    const input = overlay.root.querySelector('input');
    expect(overlay.shadow.activeElement).toBe(input);

    view.unmount();
    expect(sidebar.shadow.activeElement).toBe(trigger);
  });
});

describe('Closed Shadow DOM click-outside dismissal', () => {
  it('SidebarApp stays open on internal clicks and closes on outside clicks inside or outside the shadow root', () => {
    const sidebar = mountClosedSurface('sidebar');
    const extraTarget = document.createElement('div');
    sidebar.shadow.append(extraTarget);

    render(<SidebarApp host={sidebar.host} />, { container: sidebar.mount });

    const launcher = sidebar.root.querySelector<HTMLButtonElement>('.ax-sidebar-launcher')!;
    const panel = sidebar.root.querySelector<HTMLElement>('.ax-sidebar')!;

    fireEvent.click(launcher);
    expect(panel.dataset.open).toBe('true');

    // Click inside panel keeps drawer open.
    act(() => {
      pointerDown(panel);
    });
    expect(panel.dataset.open).toBe('true');

    // Click inside shadow root outside panel/launcher closes drawer.
    act(() => {
      pointerDown(extraTarget);
    });
    expect(panel.dataset.open).toBe('false');

    // Re-open and click on light-DOM page closes drawer.
    fireEvent.click(launcher);
    expect(panel.dataset.open).toBe('true');
    act(() => {
      pointerDown(document.body);
    });
    expect(panel.dataset.open).toBe('false');
  });

  it('ConversationSection row menu stays open on menu clicks and closes on outside clicks in closed shadow DOM', () => {
    const sidebar = mountClosedSurface('sidebar');
    const items: ConversationSummary[] = [
      {
        id: 'c1',
        title: 'First chat',
        createTime: 1,
        updateTime: Date.now(),
        isArchived: false,
        isStarred: false,
        gizmoId: null,
      },
    ];

    render(
      <ConversationSection
        items={items}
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
        bulkEnabled
        exportEnabled
      />,
      { container: sidebar.mount },
    );

    const menuBtn = sidebar.root.querySelector<HTMLButtonElement>('.ax-conv-row__menu-btn')!;
    fireEvent.click(menuBtn);
    const menu = sidebar.root.querySelector<HTMLElement>('.ax-conv-menu');
    expect(menu).not.toBeNull();

    // Clicking inside the menu keeps it open.
    act(() => {
      pointerDown(menu!);
    });
    expect(sidebar.root.querySelector('.ax-conv-menu')).not.toBeNull();

    // Clicking another element inside the closed shadow root closes the menu.
    const link = sidebar.root.querySelector<HTMLElement>('.ax-conv-row__link')!;
    act(() => {
      pointerDown(link);
    });
    expect(sidebar.root.querySelector('.ax-conv-menu')).toBeNull();
  });

  it('SessionMoveMenu handles inside and outside clicks inside a closed overlay shadow root', () => {
    const overlay = mountClosedSurface('overlay');
    const trigger = document.createElement('button');
    trigger.setAttribute('data-board-move-trigger', 'true');
    const sibling = document.createElement('div');
    overlay.shadow.append(trigger, sibling);

    const onClose = vi.fn();
    render(
      <SessionMoveMenu
        top={10}
        left={10}
        up={false}
        maxHeight={240}
        folders={[]}
        currentFolderId={null}
        onChoose={vi.fn()}
        onClose={onClose}
      />,
      { container: overlay.mount },
    );

    const menu = overlay.root.querySelector<HTMLElement>('.ax-board-move-menu')!;

    act(() => {
      pointerDown(menu);
      pointerDown(trigger);
    });
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      pointerDown(sibling);
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => {
      pointerDown(document.body);
    });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('RailApp stays open when clicking .ax-selection-actions inside closed overlay shadow root and closes on other overlay clicks', () => {
    const overlay = mountClosedSurface('overlay');
    const rail = mountClosedSurface('rail');

    const selectionActions = document.createElement('div');
    selectionActions.className = 'ax-selection-actions';
    const noteBtn = document.createElement('button');
    selectionActions.append(noteBtn);

    const otherOverlayNode = document.createElement('div');
    otherOverlayNode.className = 'ax-other-overlay';
    overlay.root.append(selectionActions, otherOverlayNode);

    render(<RailApp host={rail.host} />, { container: rail.mount });

    const railPanel = rail.root.querySelector<HTMLElement>('.ax-rail__panel')!;

    // Click inside rail shadow root keeps rail open.
    act(() => {
      pointerDown(railPanel);
    });
    expect(mocks.updateSettings).not.toHaveBeenCalled();

    // Click inside .ax-selection-actions in closed overlay shadow root keeps rail open.
    act(() => {
      pointerDown(noteBtn);
    });
    expect(mocks.updateSettings).not.toHaveBeenCalled();

    // Click elsewhere in closed overlay shadow root closes rail once.
    act(() => {
      pointerDown(otherOverlayNode);
    });
    expect(mocks.updateSettings).toHaveBeenCalledTimes(1);
    expect(mocks.updateSettings).toHaveBeenLastCalledWith({ ui: { railOpen: false } });

    // Click on page closes rail once.
    act(() => {
      pointerDown(document.body);
    });
    expect(mocks.updateSettings).toHaveBeenCalledTimes(2);
  });
});
