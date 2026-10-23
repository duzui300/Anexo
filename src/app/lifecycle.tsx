import { StrictMode } from 'react';
import { browser } from 'wxt/browser';
import { getConversationId, getHistoryRoot } from '@/chatgpt/selectors';
import { onLocationChange } from '@/chatgpt/navigation';
import { fetchDbSnapshot, watchDb } from '@/data/repository';
import type { Theme } from '@/data/schema';
import { setLocale } from '@/i18n';
import { log } from '@/platform/logger';
import { useDbStore } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import { OverlayApp } from './overlay/App';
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

async function waitForHistory(timeoutMs = 20_000): Promise<HTMLElement | null> {
  const started = performance.now();
  while (performance.now() - started < timeoutMs) {
    const root = getHistoryRoot();
    if (root) return root;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return null;
}

function mountSidebar(surface: Surface, history: HTMLElement): void {
  if (surface.host.isConnected) return;
  history.prepend(surface.host);
}

export async function boot(): Promise<void> {
  if (booted) return;
  booted = true;

  try {
    await waitForBody();

    const surfaces = [createSurface('sidebar'), createSurface('rail'), createSurface('overlay')] as const;
    const [sidebar, rail, overlay] = surfaces;

    document.body.append(overlay.host, rail.host);
    const history = await waitForHistory();
    if (history) {
      mountSidebar(sidebar, history);
    } else {
      document.body.append(sidebar.host);
      log.warn('ChatGPT history root was not found; sidebar mounted to body');
    }

    sidebar.reactRoot.render(
      <StrictMode>
        <SidebarApp host={sidebar.host} />
      </StrictMode>,
    );
    rail.reactRoot.render(
      <StrictMode>
        <RailApp host={rail.host} />
      </StrictMode>,
    );
    overlay.reactRoot.render(
      <StrictMode>
        <OverlayApp />
      </StrictMode>,
    );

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
      const root = getHistoryRoot();
      if (root) mountSidebar(sidebar, root);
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
      const root = getHistoryRoot();
      if (root) mountSidebar(sidebar, root);
    }, 3000);

    const cleanup = () => {
      window.clearInterval(reattach);
      unsubscribeNav();
      unsubscribeDb();
      unsubscribeStore();
      disposeTheme();
      browser.runtime.onMessage.removeListener(onRuntimeMessage);
      for (const surface of surfaces) surface.destroy();
    };

    window.addEventListener('pagehide', cleanup, { once: true });

    log.debug('Anexo booted', { conversationId: getConversationId() });
  } catch (error) {
    log.error('Anexo failed to boot', error);
  }
}
