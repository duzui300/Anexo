import { StrictMode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { browser } from 'wxt/browser';
import { getConversationId, getSidebarMount, type SidebarDock } from '@/chatgpt/selectors';
import { onLocationChange } from '@/chatgpt/navigation';
import { fetchDbSnapshot, watchDb } from '@/data/repository';
import { conversationQueryClient } from '@/features/conversations/query-client';
import type { Theme } from '@/data/schema';
import { setLocale } from '@/i18n';
import { log } from '@/platform/logger';
import { useDbStore } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import { OverlayApp } from './overlay/App';
import { ensurePageStyles, removePageStyles } from './page-styles';
import { RailApp } from './rail/App';
import { SidebarApp } from './sidebar/App';
import { applyTheme, createSurface, type Surface } from './surface-host';
import { observeTheme, resolveTheme } from './theme';

let booted = false;

async function waitForBody(): Promise<void> {
  if (document.body) return;
  await new Promise<void>((resolve) => {
    const observer = new MutationObserver(() => {
      if (!document.body) return;
      observer.disconnect();
      resolve();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  });
}

function dockPadding(dock: SidebarDock): string {
  return dock === 'nav' ? '6px 8px' : '6px 8px 4px';
}

function mountSidebar(surface: Surface): boolean {
  const mount = getSidebarMount();
  if (!mount) return false;

  const { parent, after, dock } = mount;
  const host = surface.host;
  const desired = after ? after.nextElementSibling : parent.firstElementChild;
  if (after !== host && (host.parentElement !== parent || host !== desired)) {
    if (after && after.parentNode === parent) after.after(host);
    else parent.prepend(host);
  }

  host.dataset.axDock = dock;
  host.style.padding = dockPadding(dock);
  return true;
}

async function waitForSidebar(surface: Surface, timeoutMs = 30_000): Promise<boolean> {
  // Injecting into ChatGPT's React-managed sidebar before hydration finishes
  // triggers hydration warnings. Wait for load plus a short settle window.
  if (document.readyState !== 'complete') {
    await new Promise<void>((resolve) => {
      window.addEventListener('load', () => resolve(), { once: true });
    });
  }
  await new Promise((resolve) => setTimeout(resolve, 750));

  const started = performance.now();
  while (performance.now() - started < timeoutMs) {
    if (mountSidebar(surface)) return true;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return mountSidebar(surface);
}

export async function boot(): Promise<void> {
  if (booted) return;
  booted = true;

  try {
    await waitForBody();
    ensurePageStyles();

    const surfaces = [createSurface('sidebar'), createSurface('rail'), createSurface('overlay')] as const;
    const [sidebar, rail, overlay] = surfaces;

    document.documentElement.append(overlay.host, rail.host);

    sidebar.reactRoot.render(
      <StrictMode>
        <QueryClientProvider client={conversationQueryClient}>
          <SidebarApp host={sidebar.host} />
        </QueryClientProvider>
      </StrictMode>,
    );
    rail.reactRoot.render(
      <StrictMode>
        <QueryClientProvider client={conversationQueryClient}>
          <RailApp host={rail.host} />
        </QueryClientProvider>
      </StrictMode>,
    );
    overlay.reactRoot.render(
      <StrictMode>
        <OverlayApp />
      </StrictMode>,
    );

    const mounted = await waitForSidebar(sidebar);
    if (!mounted) {
      log.warn('ChatGPT sidebar was not found; Anexo sidebar stays detached');
    }

    try {
      const db = await fetchDbSnapshot();
      useDbStore.getState().setDb(db);
      setLocale(db.settings.locale);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      useDbStore.getState().setError(message);
      log.error('Failed to hydrate Anexo data', message);
    }

    let currentTheme: Theme = useDbStore.getState().db.settings.theme;
    const applyVisibility = () => {
      const { features } = useDbStore.getState().db.settings;
      sidebar.host.style.display = features.sidebar ? '' : 'none';
      rail.host.style.display = features.rightRail ? '' : 'none';
    };

    applyTheme(surfaces, resolveTheme(currentTheme));
    applyVisibility();

    let disposeTheme = observeTheme(currentTheme, (resolved) => {
      applyTheme(surfaces, resolved);
    });

    const unsubscribeStore = useDbStore.subscribe((state) => {
      const theme = state.db.settings.theme;
      if (theme !== currentTheme) {
        currentTheme = theme;
        disposeTheme();
        disposeTheme = observeTheme(theme, (resolved) => applyTheme(surfaces, resolved));
        applyTheme(surfaces, resolveTheme(theme));
      }
      applyVisibility();
    });

    const unsubscribeDb = watchDb((db) => {
      useDbStore.getState().setDb(db);
      setLocale(db.settings.locale);
    });

    const unsubscribeNav = onLocationChange(() => {
      mountSidebar(sidebar);
    });

    const onRuntimeMessage = (message: unknown) => {
      if (
        message !== null &&
        typeof message === 'object' &&
        (message as { type?: unknown }).type === 'ui:openCommandCenter'
      ) {
        useUiStore.getState().openCommandCenter();
      }
    };
    browser.runtime.onMessage.addListener(onRuntimeMessage);

    const reattach = window.setInterval(() => {
      if (document.hidden) return;
      mountSidebar(sidebar);
    }, 1000);

    const cleanup = () => {
      window.clearInterval(reattach);
      unsubscribeNav();
      unsubscribeDb();
      unsubscribeStore();
      disposeTheme();
      browser.runtime.onMessage.removeListener(onRuntimeMessage);
      removePageStyles();
      for (const surface of surfaces) surface.destroy();
    };

    window.addEventListener('pagehide', cleanup, { once: true });

    log.debug('Anexo booted', { conversationId: getConversationId() });
  } catch (error) {
    log.error('Anexo failed to boot', error);
  }
}
