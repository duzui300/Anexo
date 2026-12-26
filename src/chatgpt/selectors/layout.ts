import { firstVisible, isScrollableOverflowY } from './dom';

const COMPOSER_SELECTORS = [
  '#prompt-textarea',
  '[data-testid="composer-text-input"]',
  'div[contenteditable="true"][data-virtualkeyboard="true"]',
  '[contenteditable="true"][data-testid*="input"]',
  'textarea[placeholder*="Message"]',
  'textarea[data-id="root"]',
];

const CONTENT_SELECTORS = [
  '.markdown',
  '.prose',
  '[data-markdown-text-style="assistant-message"]',
  '[data-message-content]',
];

const CHAT_HISTORY_NAV_SELECTORS = [
  'nav[aria-label="Chat history" i]',
  'nav[aria-label*="chat history" i]',
  'nav[aria-label*="聊天记录"]',
  'nav[aria-label*="聊天歷史"]',
  'nav[aria-label*="历史记录"]',
  'nav[aria-label*="聊天"]',
];

function findChatHistoryNav(root: ParentNode = document): HTMLElement | null {
  for (const selector of CHAT_HISTORY_NAV_SELECTORS) {
    const nav = root.querySelector<HTMLElement>(selector);
    if (nav) return nav;
  }
  return null;
}

function findHistoryList(ds: HTMLElement): HTMLElement | null {
  const labeled = findChatHistoryNav(ds);
  if (labeled) return labeled;

  // Fall back to the prominent scrollable region inside the sidebar shell.
  return (
    Array.from(ds.querySelectorAll<HTMLElement>('div, section, nav')).find((element) => {
      if (!isScrollableOverflowY(element)) return false;
      const rect = element.getBoundingClientRect();
      return rect.width >= 150 && rect.height >= 160;
    }) ?? null
  );
}

export type SidebarDock = 'history' | 'nav';

export interface SidebarMount {
  parent: HTMLElement;
  /** Insert immediately after this element; null means prepend. */
  after: Element | null;
  dock: SidebarDock;
}

/**
 * ChatGPT has used several sidebar shapes: a `#history` nav (older) and an
 * `#ds-sidebar` shell with a nested `nav[aria-label="Chat history"]` (current).
 * Anexo belongs at the top of the history list, below the native shortcuts.
 */
export function getSidebarMount(): SidebarMount | null {
  const legacy = document.querySelector<HTMLElement>('#history');
  if (legacy) {
    return { parent: legacy, after: null, dock: 'history' };
  }

  const ds =
    document.querySelector<HTMLElement>('#ds-sidebar') ??
    document.querySelector<HTMLElement>(
      'aside[aria-label="侧边栏"], aside[aria-label="Sidebar" i]',
    );
  if (ds) {
    const list = findHistoryList(ds);
    if (list) return { parent: list, after: null, dock: 'history' };
    return null;
  }

  const nav = findChatHistoryNav();
  if (nav) {
    return { parent: nav, after: null, dock: 'nav' };
  }

  return null;
}

function realConversationId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let id = raw;
  try {
    id = decodeURIComponent(raw);
  } catch {
    // Keep the raw value when it is not valid percent-encoding.
  }
  // A brand-new chat gets a temporary local id (local-chatgpt:<uuid>). It is
  // replaced by the real conversation id after the first message.
  return /^local-chatgpt(?::|$)/i.test(id) ? null : id;
}

export function getConversationId(url: string = location.href): string | null {
  try {
    const parsed = new URL(url);
    const pathMatch = parsed.pathname.match(/\/c\/([^/]+)/i);
    if (pathMatch?.[1]) return realConversationId(pathMatch[1]);

    const queryId =
      parsed.searchParams.get('conversation') ??
      parsed.searchParams.get('conversationId') ??
      parsed.searchParams.get('c');
    if (queryId) return realConversationId(queryId);

    const hashMatch = parsed.hash.match(/(?:^|[#?&])(?:conversation|conversationId|c)=([^&]+)/i);
    return realConversationId(hashMatch?.[1]);
  } catch {
    return null;
  }
}

export function getComposer(): HTMLElement | null {
  return firstVisible(COMPOSER_SELECTORS);
}

export function getAssistantContent(node: Element): HTMLElement | null {
  for (const selector of CONTENT_SELECTORS) {
    const content = node.querySelector<HTMLElement>(selector);
    if (content) return content;
  }
  return null;
}

export function findHeaderShareButton(root: ParentNode = document): HTMLElement | null {
  const header = root.querySelector<HTMLElement>('header');
  if (!header) return null;

  const tagged = header.querySelector<HTMLElement>('[data-testid="share-button"]');
  if (tagged) return tagged;

  return (
    Array.from(header.querySelectorAll<HTMLElement>('button, a')).find((element) => {
      const label =
        `${element.getAttribute('aria-label') ?? ''} ${element.textContent ?? ''}`.trim();
      return /^(share\b|分享)/i.test(label);
    }) ?? null
  );
}

export function findThreadScrollContainer(root: ParentNode = document): HTMLElement | null {
  const direct = Array.from(
    root.querySelectorAll<HTMLElement>(
      '.thread-scroll-container, [data-app-action-timeline-scroll]',
    ),
  )
    .filter((element) => isScrollableOverflowY(element) && element.clientHeight > 200)
    .sort((a, b) => b.clientHeight - a.clientHeight);
  if (direct[0]) return direct[0];

  const anchor =
    root.querySelector<HTMLElement>('[data-thread-find-target="conversation"]') ??
    root.querySelector<HTMLElement>('main');
  let current = anchor?.parentElement ?? null;
  while (current) {
    if (isScrollableOverflowY(current) && current.clientHeight > 240) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}
