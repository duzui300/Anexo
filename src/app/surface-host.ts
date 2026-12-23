import { createRoot, type Root } from 'react-dom/client';
import baseCss from '@/ui/base.css?inline';
import surfaceCss from '@/ui/surface.css?inline';
import tokensCss from '@/ui/tokens.css?inline';
import { Z_INDEX } from '@/ui/z-index';
import type { ResolvedTheme } from './theme';

export type SurfaceName = 'sidebar' | 'rail' | 'overlay';

export interface Surface {
  name: SurfaceName;
  host: HTMLDivElement;
  shadow: ShadowRoot;
  root: HTMLDivElement;
  reactRoot: Root;
  destroy: () => void;
}

const SHARED_CSS = `${tokensCss}\n${baseCss}\n${surfaceCss}`;
let sharedStylesheet: CSSStyleSheet | null | undefined;
const surfaceShadowRoots = new WeakMap<Element, ShadowRoot>();

function shadowRootMode(): ShadowRootMode {
  return typeof __ANEXO_E2E__ !== 'undefined' && __ANEXO_E2E__ === true ? 'open' : 'closed';
}

export function getSurfaceShadowRoot(host: Element | null | undefined): ShadowRoot | null {
  if (!host) return null;
  return surfaceShadowRoots.get(host) ?? null;
}

/**
 * Listen for primary-button pointerdown events outside a UI element across
 * closed Shadow DOM boundaries.
 *
 * For a closed ShadowRoot, a capture listener on `document` only sees the
 * shadow host in `event.composedPath()`, not internal nodes. Attaching capture
 * listeners to both `document` and each watched `ShadowRoot` — and deferring
 * document-level dismissal whenever the path includes a watched host — keeps
 * click-outside handling identical across closed shadow, open shadow, and plain
 * light-DOM trees.
 */
export function addOutsidePointerDownListener(
  roots: readonly (ShadowRoot | null | undefined)[],
  isInside: (path: EventTarget[]) => boolean,
  onOutside: () => void,
): () => void {
  const shadowRoots = Array.from(
    new Set(roots.filter((root): root is ShadowRoot => root instanceof ShadowRoot)),
  );
  const hosts = new Set<EventTarget>(shadowRoots.map((root) => root.host));

  const onDocumentPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const path = event.composedPath();
    if (path.some((node) => hosts.has(node))) return;
    if (!isInside(path)) onOutside();
  };

  const onShadowPointerDown = (event: Event) => {
    const pointer = event as PointerEvent;
    if (pointer.button !== 0) return;
    const path = pointer.composedPath();
    if (!isInside(path)) onOutside();
  };

  document.addEventListener('pointerdown', onDocumentPointerDown, true);
  for (const shadow of shadowRoots) {
    shadow.addEventListener('pointerdown', onShadowPointerDown, true);
  }

  return () => {
    document.removeEventListener('pointerdown', onDocumentPointerDown, true);
    for (const shadow of shadowRoots) {
      shadow.removeEventListener('pointerdown', onShadowPointerDown, true);
    }
  };
}

/** Parse the Anexo styles once and adopt them in every injected shadow root. */
function sharedSheet(): CSSStyleSheet | null {
  if (sharedStylesheet !== undefined) return sharedStylesheet;
  try {
    if (typeof CSSStyleSheet === 'undefined' || !('replaceSync' in CSSStyleSheet.prototype)) {
      sharedStylesheet = null;
      return null;
    }
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(SHARED_CSS);
    sharedStylesheet = sheet;
    return sheet;
  } catch {
    sharedStylesheet = null;
    return null;
  }
}

function applyHostPlacement(host: HTMLDivElement, name: SurfaceName): void {
  if (name === 'rail') {
    Object.assign(host.style, {
      position: 'fixed',
      top: 'auto',
      right: '12px',
      bottom: '16px',
      width: '44px',
      maxWidth: 'calc(100vw - 24px)',
      maxHeight: '72vh',
      zIndex: String(Z_INDEX.rail),
      pointerEvents: 'none',
      transition: 'width 320ms cubic-bezier(0.22, 0.7, 0.25, 1)',
    });
    return;
  }

  if (name === 'overlay') {
    Object.assign(host.style, {
      position: 'fixed',
      inset: '0',
      zIndex: String(Z_INDEX.overlay),
      pointerEvents: 'none',
    });
    return;
  }

  if (name === 'sidebar') {
    Object.assign(host.style, {
      position: 'fixed',
      inset: '0',
      zIndex: String(Z_INDEX.sidebar),
      pointerEvents: 'none',
    });
    return;
  }
}

export function createSurface(name: SurfaceName): Surface {
  const host = document.createElement('div');
  host.id = `anexo-${name}-host`;
  host.dataset.anexoSurface = name;
  applyHostPlacement(host, name);

  const shadow = host.attachShadow({ mode: shadowRootMode() });
  surfaceShadowRoots.set(host, shadow);
  const sheet = sharedSheet();
  if (sheet) {
    shadow.adoptedStyleSheets = [sheet];
  } else {
    const style = document.createElement('style');
    style.textContent = SHARED_CSS;
    shadow.append(style);
  }

  const root = document.createElement('div');
  root.className = 'ax-root';
  root.dataset.axTheme = 'light';

  shadow.append(root);
  const reactRoot = createRoot(root);

  return {
    name,
    host,
    shadow,
    root,
    reactRoot,
    destroy: () => {
      surfaceShadowRoots.delete(host);
      reactRoot.unmount();
      host.remove();
    },
  };
}

export function applyTheme(surfaces: readonly Surface[], theme: ResolvedTheme): void {
  for (const surface of surfaces) {
    surface.host.dataset.axTheme = theme;
    surface.root.dataset.axTheme = theme;
  }
}
