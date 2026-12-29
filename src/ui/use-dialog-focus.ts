import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { getSurfaceShadowRoot } from '@/app/surface-host';

const FOCUSABLE = [
  'a[href]:not([tabindex="-1"])',
  'button:not(:disabled):not([tabindex="-1"])',
  'input:not(:disabled):not([type="hidden"]):not([tabindex="-1"])',
  'select:not(:disabled):not([tabindex="-1"])',
  'textarea:not(:disabled):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"]):not(:disabled)',
].join(', ');

export function getDeepActiveElement(): HTMLElement | null {
  let active: Element | null = document.activeElement;
  while (active instanceof HTMLElement) {
    const shadow = getSurfaceShadowRoot(active) ?? active.shadowRoot;
    const next = shadow?.activeElement ?? null;
    if (!next || next === active) break;
    active = next;
  }
  return active instanceof HTMLElement ? active : null;
}

interface DialogEntry {
  token: symbol;
  dialogRef: RefObject<HTMLElement | null>;
}

const dialogStack: DialogEntry[] = [];

function getTopmostDialogToken(): symbol | null {
  for (let index = dialogStack.length - 1; index >= 0; index -= 1) {
    const entry = dialogStack[index]!;
    if (entry.dialogRef.current?.isConnected) return entry.token;
  }
  return dialogStack[dialogStack.length - 1]?.token ?? null;
}

/**
 * Modal dialog behavior shared by the Command Center, session board, Quick
 * Switch, and confirmation dialogs: focus the chosen control on mount, keep
 * Tab inside the topmost dialog, close on Escape, and restore the previously
 * focused element on unmount.
 *
 * `onEscape` can consume Escape for an open popover or busy state inside the
 * dialog. It returns true when it handled the key, so the dialog stays open.
 */
export function useDialogFocus(
  dialogRef: RefObject<HTMLElement | null>,
  onClose: () => void,
  initialFocusRef?: RefObject<HTMLElement | null>,
  onEscape?: () => boolean,
  shouldRestoreFocus?: () => boolean,
): void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;
  const restoreRef = useRef(shouldRestoreFocus);
  restoreRef.current = shouldRestoreFocus;

  useEffect(() => {
    const previous = getDeepActiveElement();
    initialFocusRef?.current?.focus();
    return () => {
      if (restoreRef.current && !restoreRef.current()) return;
      if (previous?.isConnected && typeof previous.focus === 'function') previous.focus();
    };
  }, [initialFocusRef]);

  useLayoutEffect(() => {
    const token = Symbol('dialog');
    dialogStack.push({ token, dialogRef });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (getTopmostDialogToken() !== token) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        if (escapeRef.current?.()) return;
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (element) => element.tabIndex >= 0 && !element.closest('[hidden], [inert]'),
      );
      if (focusable.length === 0) return;

      const root = dialog.getRootNode();
      const active = (
        root instanceof ShadowRoot ? root.activeElement : document.activeElement
      ) as HTMLElement | null;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;

      if (focusable.length === 1) {
        event.preventDefault();
        first.focus();
      } else if (!active || !dialog.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      const index = dialogStack.findIndex((entry) => entry.token === token);
      if (index !== -1) dialogStack.splice(index, 1);
    };
  }, [dialogRef]);
}
