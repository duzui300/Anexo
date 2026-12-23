// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  addOutsidePointerDownListener,
  createSurface,
  getSurfaceShadowRoot,
} from '@/app/surface-host';
import { getDeepActiveElement } from '@/ui/use-dialog-focus';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function dispatchPointerDown(target: EventTarget, init: MouseEventInit = {}): void {
  const event = new MouseEvent('pointerdown', {
    bubbles: true,
    composed: true,
    button: 0,
    ...init,
  });
  target.dispatchEvent(event);
}

describe('surface-host closed Shadow DOM', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
    document.documentElement
      .querySelectorAll('[data-anexo-surface]')
      .forEach((node) => node.remove());
  });

  it('creates a closed shadow root by default and tracks it internally', () => {
    const surface = createSurface('sidebar');
    document.documentElement.append(surface.host);

    expect(surface.host.shadowRoot).toBeNull();
    expect(surface.shadow.mode).toBe('closed');
    expect(getSurfaceShadowRoot(surface.host)).toBe(surface.shadow);

    act(() => {
      surface.reactRoot.render(null);
    });

    act(() => {
      surface.destroy();
    });

    expect(surface.host.isConnected).toBe(false);
    expect(getSurfaceShadowRoot(surface.host)).toBeNull();
  });

  it('creates an open shadow root when __ANEXO_E2E__ is true', () => {
    vi.stubGlobal('__ANEXO_E2E__', true);
    const surface = createSurface('rail');
    document.documentElement.append(surface.host);

    expect(surface.shadow.mode).toBe('open');
    expect(surface.host.shadowRoot).toBe(surface.shadow);
    expect(getSurfaceShadowRoot(surface.host)).toBe(surface.shadow);

    act(() => {
      surface.destroy();
    });
  });

  it('getDeepActiveElement traverses into closed surface shadow roots', () => {
    const surface = createSurface('sidebar');
    document.documentElement.append(surface.host);

    const button = document.createElement('button');
    button.textContent = 'Focus target';
    surface.root.append(button);
    button.focus();

    expect(surface.host.shadowRoot).toBeNull();
    expect(document.activeElement).toBe(surface.host);
    expect(surface.shadow.activeElement).toBe(button);
    expect(getDeepActiveElement()).toBe(button);

    act(() => {
      surface.destroy();
    });
  });

  it('getDeepActiveElement also traverses open shadow roots', () => {
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'open' });
    const button = document.createElement('button');
    shadow.append(button);
    document.body.append(host);

    button.focus();
    expect(getDeepActiveElement()).toBe(button);
  });

  it('handles click-outside across closed shadow boundaries without double-firing', () => {
    const surface = createSurface('overlay');
    document.documentElement.append(surface.host);

    const inside = document.createElement('div');
    const insideBtn = document.createElement('button');
    inside.append(insideBtn);
    const outsideInShadow = document.createElement('button');
    surface.root.append(inside, outsideInShadow);

    const pageButton = document.createElement('button');
    document.body.append(pageButton);

    const onOutside = vi.fn();
    const remove = addOutsidePointerDownListener(
      [surface.shadow],
      (path) => path.includes(inside),
      onOutside,
    );

    // Clicking inside the target inside the closed shadow root keeps it open.
    dispatchPointerDown(insideBtn);
    expect(onOutside).not.toHaveBeenCalled();

    // Right-click outside is ignored.
    dispatchPointerDown(outsideInShadow, { button: 2 });
    dispatchPointerDown(pageButton, { button: 2 });
    expect(onOutside).not.toHaveBeenCalled();

    // Clicking elsewhere inside the closed shadow root fires once.
    dispatchPointerDown(outsideInShadow);
    expect(onOutside).toHaveBeenCalledTimes(1);

    // Clicking on the light-DOM page fires once.
    dispatchPointerDown(pageButton);
    expect(onOutside).toHaveBeenCalledTimes(2);

    remove();
    dispatchPointerDown(outsideInShadow);
    dispatchPointerDown(pageButton);
    expect(onOutside).toHaveBeenCalledTimes(2);

    act(() => {
      surface.destroy();
    });
  });

  it('handles click-outside in plain light DOM when no shadow root is present', () => {
    const inside = document.createElement('div');
    const insideBtn = document.createElement('button');
    inside.append(insideBtn);
    const outside = document.createElement('button');
    document.body.append(inside, outside);

    const onOutside = vi.fn();
    const remove = addOutsidePointerDownListener(
      [null],
      (path) => path.includes(inside),
      onOutside,
    );

    dispatchPointerDown(insideBtn);
    expect(onOutside).not.toHaveBeenCalled();

    dispatchPointerDown(outside);
    expect(onOutside).toHaveBeenCalledTimes(1);

    remove();
  });
});
