import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionMoveMenu } from '@/app/overlay/SessionMoveMenu';
import type { FolderPathRow } from '@/domain/session-board';
import { setLocale } from '@/i18n';
import { makeFolder } from '../helpers/test-harness';

function makeFolderRow(id: string, name: string, parentPath = '', depth = 0): FolderPathRow {
  const fullPath = parentPath ? `${parentPath} / ${name}` : name;
  return {
    folder: makeFolder({ id, name, color: 'sage' }),
    depth,
    parentPath,
    fullPath,
  };
}

const SAMPLE_FOLDERS: FolderPathRow[] = [
  makeFolderRow('f-1', 'Work'),
  makeFolderRow('f-2', 'Notes', 'Work', 1),
];

describe('SessionMoveMenu', () => {
  beforeEach(() => {
    setLocale('en');
  });

  afterEach(() => {
    cleanup();
  });

  it('auto-focuses the filter input, filters folders, and shows empty-match state', () => {
    const onChoose = vi.fn();
    const onClose = vi.fn();

    render(
      <SessionMoveMenu
        top={100}
        left={200}
        up={true}
        maxHeight={320}
        folders={SAMPLE_FOLDERS}
        currentFolderId="f-1"
        onChoose={onChoose}
        onClose={onClose}
      />,
    );

    const menu = screen.getByRole('group', { name: 'Move to folder' });
    expect(menu).toHaveAttribute('data-placement', 'above');
    expect(menu).toHaveStyle({ top: '100px', left: '200px', maxHeight: '320px' });

    const filterInput = screen.getByRole('textbox', { name: 'Filter folders' });
    expect(document.activeElement).toBe(filterInput);

    // Filter to matching subfolder
    fireEvent.change(filterInput, { target: { value: '  notes ' } });
    expect(screen.queryByTitle('Work')).not.toBeInTheDocument();
    expect(screen.getByTitle('Work / Notes')).toBeInTheDocument();

    // Empty match
    fireEvent.change(filterInput, { target: { value: 'zzz' } });
    expect(screen.getByText('No folders match.')).toBeInTheDocument();
  });

  it('omits filter input when folders list is empty and supports choosing unfiled or a folder', () => {
    const onChoose = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(
      <SessionMoveMenu
        top={40}
        left={80}
        up={false}
        maxHeight={240}
        folders={[]}
        currentFolderId={null}
        onChoose={onChoose}
        onClose={onClose}
      />,
    );

    expect(screen.getByRole('group', { name: 'Move to folder' })).toHaveAttribute(
      'data-placement',
      'below',
    );
    expect(screen.queryByRole('textbox', { name: 'Filter folders' })).not.toBeInTheDocument();

    const unfiledBtn = screen.getByRole('button', { name: 'Unfiled' });
    expect(unfiledBtn).toHaveAttribute('data-active', 'true');
    expect(unfiledBtn).toHaveAttribute('aria-current', 'true');

    fireEvent.click(unfiledBtn);
    expect(onChoose).toHaveBeenCalledWith(null);

    rerender(
      <SessionMoveMenu
        top={40}
        left={80}
        up={false}
        maxHeight={240}
        folders={SAMPLE_FOLDERS}
        currentFolderId="f-2"
        onChoose={onChoose}
        onClose={onClose}
      />,
    );

    const workBtn = screen.getByTitle('Work');
    const notesBtn = screen.getByTitle('Work / Notes');
    expect(notesBtn).toHaveAttribute('data-active', 'true');
    expect(notesBtn).toHaveAttribute('aria-current', 'true');
    expect(workBtn).toHaveAttribute('data-active', 'false');

    fireEvent.click(workBtn);
    expect(onChoose).toHaveBeenCalledWith('f-1');
  });

  it('dismisses on outside scroll and window resize, ignores inside-menu scroll, and cleans up on unmount', () => {
    const onChoose = vi.fn();
    const onClose = vi.fn();

    const outsideEl = document.createElement('div');
    document.body.appendChild(outsideEl);

    const triggerBtn = document.createElement('button');
    triggerBtn.setAttribute('data-board-move-trigger', 'true');
    document.body.appendChild(triggerBtn);

    const { unmount } = render(
      <SessionMoveMenu
        top={50}
        left={50}
        up={false}
        maxHeight={260}
        folders={SAMPLE_FOLDERS}
        currentFolderId={null}
        onChoose={onChoose}
        onClose={onClose}
      />,
    );

    // Inside-menu scroll does NOT dismiss
    const listEl = screen
      .getByRole('group', { name: 'Move to folder' })
      .querySelector('.ax-board-move-menu__list')!;
    fireEvent.scroll(listEl);
    expect(onClose).not.toHaveBeenCalled();

    // Pointerdown on trigger does NOT dismiss
    fireEvent.pointerDown(triggerBtn);
    expect(onClose).not.toHaveBeenCalled();

    // Outside scroll dismisses
    fireEvent.scroll(outsideEl);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Window resize dismisses
    fireEvent(window, new Event('resize'));
    expect(onClose).toHaveBeenCalledTimes(2);

    // Outside pointerdown dismisses
    fireEvent.pointerDown(outsideEl);
    expect(onClose).toHaveBeenCalledTimes(3);

    // Cleanup on unmount prevents further listener invocations
    unmount();
    fireEvent.scroll(outsideEl);
    fireEvent(window, new Event('resize'));
    fireEvent.pointerDown(outsideEl);
    expect(onClose).toHaveBeenCalledTimes(3);

    outsideEl.remove();
    triggerBtn.remove();
  });

  it('attaches and cleans up scroll listener when mounted inside a ShadowRoot', () => {
    const onChoose = vi.fn();
    const onClose = vi.fn();

    const shadowHost = document.createElement('div');
    document.body.appendChild(shadowHost);
    const shadowRoot = shadowHost.attachShadow({ mode: 'open' });
    const container = document.createElement('div');
    const outsideShadowEl = document.createElement('div');
    shadowRoot.appendChild(container);
    shadowRoot.appendChild(outsideShadowEl);

    const { unmount } = render(
      <SessionMoveMenu
        top={50}
        left={50}
        up={false}
        maxHeight={260}
        folders={SAMPLE_FOLDERS}
        currentFolderId={null}
        onChoose={onChoose}
        onClose={onClose}
      />,
      { container },
    );

    outsideShadowEl.dispatchEvent(new Event('scroll', { bubbles: false }));
    expect(onClose).toHaveBeenCalledTimes(1);

    unmount();
    outsideShadowEl.dispatchEvent(new Event('scroll', { bubbles: false }));
    expect(onClose).toHaveBeenCalledTimes(1);

    shadowHost.remove();
  });
});
