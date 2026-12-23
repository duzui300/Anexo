import { useRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDeepActiveElement, useDialogFocus } from '@/ui/use-dialog-focus';

function DialogHarness({
  onClose,
  onEscape,
  empty = false,
}: {
  onClose: () => void;
  onEscape?: () => boolean;
  empty?: boolean;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);
  useDialogFocus(dialogRef, onClose, empty ? undefined : firstRef, onEscape);

  return (
    <div ref={dialogRef} role="dialog" aria-modal="true">
      {empty ? (
        <span>No focusable elements</span>
      ) : (
        <>
          <button ref={firstRef} type="button">
            First
          </button>
          <button type="button" disabled>
            Disabled
          </button>
          <input type="text" aria-label="Middle input" />
          <button type="button">Last</button>
        </>
      )}
    </div>
  );
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('useDialogFocus', () => {
  it('focuses initialFocusRef on mount and restores previously focused element on unmount', () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Trigger';
    document.body.appendChild(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    const { unmount } = render(<DialogHarness onClose={vi.fn()} />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'First' }));

    unmount();
    expect(document.activeElement).toBe(trigger);
  });

  it('traps Tab and Shift+Tab inside the dialog and pulls focus back when outside', () => {
    const outside = document.createElement('button');
    outside.textContent = 'Outside';
    document.body.appendChild(outside);

    render(<DialogHarness onClose={vi.fn()} />);

    const first = screen.getByRole('button', { name: 'First' });
    const last = screen.getByRole('button', { name: 'Last' });

    // Shift+Tab from first wraps to last
    first.focus();
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);

    // Tab from last wraps to first
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    // When focus is outside dialog, Tab moves to first and Shift+Tab moves to last
    outside.focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    outside.focus();
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('consumes Escape via onEscape when it returns true, otherwise calls onClose', () => {
    const onClose = vi.fn();
    let popoverOpen = true;
    const onEscape = vi.fn(() => {
      if (popoverOpen) {
        popoverOpen = false;
        return true;
      }
      return false;
    });

    render(<DialogHarness onClose={onClose} onEscape={onEscape} />);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onEscape).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('handles dialogs without focusable elements without throwing on Tab', () => {
    const onClose = vi.fn();
    render(<DialogHarness onClose={onClose} empty />);

    expect(() => fireEvent.keyDown(window, { key: 'Tab' })).not.toThrow();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('resolves deep active element inside an open shadow root', () => {
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'open' });
    const innerButton = document.createElement('button');
    innerButton.textContent = 'Shadow Button';
    shadow.appendChild(innerButton);
    document.body.appendChild(host);

    innerButton.focus();
    expect(getDeepActiveElement()).toBe(innerButton);
  });
});
