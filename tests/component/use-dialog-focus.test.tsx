import { useRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDeepActiveElement, useDialogFocus } from '@/ui/use-dialog-focus';

function DialogHarness({
  label = 'Dialog',
  onClose,
  onEscape,
  shouldRestoreFocus,
  empty = false,
}: {
  label?: string;
  onClose: () => void;
  onEscape?: () => boolean;
  shouldRestoreFocus?: () => boolean;
  empty?: boolean;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);
  useDialogFocus(dialogRef, onClose, empty ? undefined : firstRef, onEscape, shouldRestoreFocus);

  return (
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={label}>
      {empty ? (
        <span>No focusable elements</span>
      ) : (
        <>
          <button ref={firstRef} type="button">
            {label === 'Dialog' ? 'First' : `${label} First`}
          </button>
          <button type="button" disabled>
            Disabled
          </button>
          <input
            type="text"
            aria-label={label === 'Dialog' ? 'Middle input' : `${label} Middle input`}
          />
          <button type="button">{label === 'Dialog' ? 'Last' : `${label} Last`}</button>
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

  it('traps Tab and Escape in the topmost stacked dialog only and restores focus on unmount', () => {
    const closeBase = vi.fn();
    const closeTop = vi.fn();

    const { rerender } = render(
      <>
        <DialogHarness label="Base" onClose={closeBase} />
        <DialogHarness label="Top" onClose={closeTop} />
      </>,
    );

    const topFirst = screen.getByRole('button', { name: 'Top First' });
    const topLast = screen.getByRole('button', { name: 'Top Last' });
    const baseFirst = screen.getByRole('button', { name: 'Base First' });

    expect(document.activeElement).toBe(topFirst);

    // Shift+Tab from Top First wraps to Top Last without moving focus to Base
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(topLast);

    // Tab from Top Last wraps to Top First
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(topFirst);

    // Escape closes only Top
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(closeTop).toHaveBeenCalledTimes(1);
    expect(closeBase).not.toHaveBeenCalled();

    // Unmount Top -> Base becomes topmost and receives restored focus
    rerender(<DialogHarness label="Base" onClose={closeBase} />);
    expect(document.activeElement).toBe(baseFirst);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(closeBase).toHaveBeenCalledTimes(1);
  });

  it('ignores keydown events that already have defaultPrevented set', () => {
    const onClose = vi.fn();
    render(<DialogHarness onClose={onClose} />);

    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    event.preventDefault();
    window.dispatchEvent(event);

    expect(onClose).not.toHaveBeenCalled();
  });

  it('skips focus restoration on unmount when shouldRestoreFocus returns false', () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Trigger';
    document.body.appendChild(trigger);
    trigger.focus();

    const { unmount } = render(
      <DialogHarness onClose={vi.fn()} shouldRestoreFocus={() => false} />,
    );
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'First' }));

    unmount();
    expect(document.activeElement).not.toBe(trigger);
  });

  it('excludes native controls with tabIndex={-1} when wrapping Tab and Shift+Tab', () => {
    function NegativeTabIndexDialog() {
      const dialogRef = useRef<HTMLDivElement>(null);
      const firstRef = useRef<HTMLButtonElement>(null);
      useDialogFocus(dialogRef, vi.fn(), firstRef);
      return (
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Negative tabIndex dialog">
          <a href="#skipped-link" tabIndex={-1}>
            Skipped link
          </a>
          <button ref={firstRef} type="button">
            First tabbable
          </button>
          <input type="file" tabIndex={-1} aria-label="Hidden file input" />
          <button type="button">Last tabbable</button>
          <button type="button" tabIndex={-1}>
            Skipped option
          </button>
        </div>
      );
    }

    render(<NegativeTabIndexDialog />);

    const first = screen.getByRole('button', { name: 'First tabbable' });
    const last = screen.getByRole('button', { name: 'Last tabbable' });

    expect(document.activeElement).toBe(first);

    // Shift+Tab from first wraps to last tabbable, skipping trailing tabIndex={-1} button
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);

    // Tab from last wraps to first tabbable, skipping leading tabIndex={-1} link
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
  });

  it('keeps focus on a single tabbable element for both Tab and Shift+Tab when tabIndex={-1} options exist', () => {
    function SingleTabbableDialog() {
      const dialogRef = useRef<HTMLDivElement>(null);
      const inputRef = useRef<HTMLInputElement>(null);
      useDialogFocus(dialogRef, vi.fn(), inputRef);
      return (
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Palette dialog">
          <input ref={inputRef} type="text" role="combobox" aria-label="Search" />
          <button type="button" role="option" tabIndex={-1}>
            Option 1
          </button>
          <button type="button" role="option" tabIndex={-1}>
            Option 2
          </button>
        </div>
      );
    }

    render(<SingleTabbableDialog />);

    const input = screen.getByRole('combobox', { name: 'Search' });
    const option = screen.getByRole('option', { name: 'Option 2' });
    expect(document.activeElement).toBe(input);

    const shiftTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(shiftTab);
    expect(shiftTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);

    const tab = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);

    // Even if focus lands on a tabIndex={-1} option, Tab returns focus to the single tabbable control
    option.focus();
    expect(document.activeElement).toBe(option);
    const recoverTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(recoverTab);
    expect(recoverTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);
  });
});
