import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ConversationRowMenu,
  type ConversationRowMenuProps,
} from '@/app/sidebar/ConversationRowMenu';
import type { Folder } from '@/data/schema';
import { t } from '@/i18n';
import type { ConversationSummary } from '@/types/chatgpt';

const sampleConversation: ConversationSummary = {
  id: 'c1',
  title: 'Release Checklist',
  createTime: 1,
  updateTime: 2,
  isArchived: false,
  isStarred: false,
  gizmoId: null,
};

const sampleFolder: Folder = {
  id: 'f1',
  name: 'Work',
  color: '#8b9d77',
  parentId: null,
  order: 0,
  createdAt: 1,
  updatedAt: 1,
};

function makeAnchor(rect: Partial<DOMRect> = {}): HTMLButtonElement {
  const button = document.createElement('button');
  button.className = 'ax-conv-row__menu-btn';
  document.body.appendChild(button);
  Object.defineProperty(button, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      top: 100,
      bottom: 124,
      left: 180,
      right: 204,
      width: 24,
      height: 24,
      x: 180,
      y: 100,
      toJSON: () => ({}),
      ...rect,
    }),
  });
  return button;
}

function renderMenu(overrides: Partial<ConversationRowMenuProps> = {}) {
  const anchor = overrides.anchor !== undefined ? overrides.anchor : makeAnchor();
  const props: ConversationRowMenuProps = {
    conversation: sampleConversation,
    assignedId: null,
    folderOptions: [{ folder: sampleFolder, depth: 0 }],
    anchor,
    exportEnabled: true,
    exporting: false,
    notesEnabled: true,
    onClose: vi.fn(),
    onMove: vi.fn(),
    onOpenInNewTab: vi.fn(),
    onAddNote: vi.fn(),
    onOpenDetails: vi.fn(),
    onToggleStar: vi.fn(),
    onRename: vi.fn(),
    onExport: vi.fn(),
    onArchive: vi.fn(),
    onDelete: vi.fn(async () => {}),
    ...overrides,
  };
  return { ...render(<ConversationRowMenu {...props} />), props, anchor };
}

const originalLocation = window.location;

beforeEach(() => {
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...originalLocation, origin: 'https://chatgpt.com' },
  });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn(async () => {}) },
  });
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: originalLocation,
  });
  vi.useRealTimers();
});

describe('ConversationRowMenu', () => {
  it('invokes move, star, rename, export, and archive callbacks', () => {
    const { props } = renderMenu();

    fireEvent.click(screen.getByRole('button', { name: 'Work' }));
    expect(props.onMove).toHaveBeenCalledWith('f1');
    expect(props.onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Unfiled' }));
    expect(props.onMove).toHaveBeenCalledWith(null);

    fireEvent.click(screen.getByRole('button', { name: 'Star' }));
    expect(props.onToggleStar).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: t('sidebar.renameChat') }));
    expect(props.onRename).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Export Markdown' }));
    fireEvent.click(screen.getByRole('button', { name: 'Export HTML' }));
    fireEvent.click(screen.getByRole('button', { name: 'Export PDF' }));
    expect(props.onExport).toHaveBeenNthCalledWith(1, 'md');
    expect(props.onExport).toHaveBeenNthCalledWith(2, 'html');
    expect(props.onExport).toHaveBeenNthCalledWith(3, 'pdf');

    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    expect(props.onArchive).toHaveBeenCalledTimes(1);
  });

  it('invokes open in new tab, add note, and details callbacks and hides add note when disabled', () => {
    const { props, unmount } = renderMenu({ notesEnabled: true });

    fireEvent.click(screen.getByRole('button', { name: t('sidebar.openInNewTab') }));
    expect(props.onOpenInNewTab).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: t('sidebar.addNote') }));
    expect(props.onAddNote).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('button', { name: t('sidebar.details') }));
    expect(props.onOpenDetails).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(3);

    unmount();

    renderMenu({ notesEnabled: false });
    expect(screen.queryByRole('button', { name: t('sidebar.addNote') })).toBeNull();
    expect(screen.getByRole('button', { name: t('sidebar.openInNewTab') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('sidebar.details') })).toBeInTheDocument();
  });

  it('copies the conversation link and resets the copied label after timeout', async () => {
    vi.useFakeTimers();
    renderMenu();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
      await Promise.resolve();
    });

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('https://chatgpt.com/c/c1');
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
  });

  it('refuses to copy links for unsafe conversation IDs', async () => {
    renderMenu({
      conversation: { ...sampleConversation, id: '../auth/logout' },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
      await Promise.resolve();
    });

    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
  });

  it('handles two-step delete confirmation, error reporting, and cancellation', async () => {
    const onDelete = vi.fn().mockRejectedValueOnce(new Error('Delete failed on server'));
    const { props } = renderMenu({ onDelete });

    fireEvent.click(screen.getByRole('button', { name: t('sidebar.deleteChat') }));
    expect(screen.getByText(t('sidebar.deleteChatConfirm'))).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(screen.getByText(t('sidebar.deleteFailed'))).toBeInTheDocument();
    });
    expect(props.onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Delete chat' })).toBeInTheDocument();

    onDelete.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Delete chat' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(props.onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('closes on capture-phase Escape and outside clicks in closed shadow DOM', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'closed' });
    const mount = document.createElement('div');
    const anchor = document.createElement('button');
    anchor.className = 'ax-conv-row__menu-btn';
    const outside = document.createElement('div');
    shadow.append(anchor, mount, outside);

    const onClose = vi.fn();
    render(
      <ConversationRowMenu
        conversation={sampleConversation}
        assignedId="f1"
        folderOptions={[{ folder: sampleFolder, depth: 0 }]}
        anchor={anchor}
        exportEnabled={false}
        exporting={false}
        notesEnabled={false}
        onClose={onClose}
        onMove={vi.fn()}
        onOpenInNewTab={vi.fn()}
        onAddNote={vi.fn()}
        onOpenDetails={vi.fn()}
        onToggleStar={vi.fn()}
        onRename={vi.fn()}
        onExport={vi.fn()}
        onArchive={vi.fn()}
        onDelete={vi.fn(async () => {})}
      />,
      { container: mount },
    );

    const menu = shadow.querySelector<HTMLElement>('.ax-conv-menu')!;
    expect(menu).not.toBeNull();
    expect(menu).toHaveAttribute('data-placement');

    // Inside menu pointerdown does not close
    act(() => {
      menu.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, composed: true, button: 0 }),
      );
    });
    expect(onClose).not.toHaveBeenCalled();

    // Outside shadow element pointerdown closes
    act(() => {
      outside.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, composed: true, button: 0 }),
      );
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Escape closes and calls preventDefault
    const escapeEvent = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      document.dispatchEvent(escapeEvent);
    });
    expect(escapeEvent.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
