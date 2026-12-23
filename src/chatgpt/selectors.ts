const COMPOSER_SELECTORS = [
  '#prompt-textarea',
  '[data-testid="composer-text-input"]',
  'div[contenteditable="true"][data-virtualkeyboard="true"]',
  '[contenteditable="true"][data-testid*="input"]',
  'textarea[placeholder*="Message"]',
  'textarea[data-id="root"]',
];

const STOP_SELECTORS = [
  '[data-testid="stop-button"]',
  'form[data-chatgpt-composer] button[aria-label="Stop"]',
  '[data-testid*="stop"]',
];

const CONTENT_SELECTORS = [
  '.markdown',
  '.prose',
  '[data-markdown-text-style="assistant-message"]',
  '[data-message-content]',
];

export const TURN_SELECTOR = '[data-testid^="conversation-turn-"]';

const TURN_KEY_ATTR = 'data-turn-key';
const SEARCH_MESSAGE_IDS_ATTR = 'data-chatgpt-search-message-ids';
const SELECTION_MESSAGE_ID_ATTR = 'data-chatgpt-selection-message-id';
const DIL_MESSAGE_ID_ATTR = 'data-dil-message-id';

const TURN_KEY_SELECTOR = `[${TURN_KEY_ATTR}]`;
const SEARCH_MESSAGE_IDS_SELECTOR = `[${SEARCH_MESSAGE_IDS_ATTR}]`;
const USER_MESSAGE_BUBBLE_SELECTOR = '[data-user-message-bubble="true"]';
const LEGACY_MESSAGE_ID_SELECTOR = '[data-message-id], [data-message-uuid]';
const ASSISTANT_MESSAGE_ID_SELECTOR = `[${SELECTION_MESSAGE_ID_ATTR}], [${DIL_MESSAGE_ID_ATTR}]`;
const DIRECT_MESSAGE_ID_SELECTOR = `${LEGACY_MESSAGE_ID_SELECTOR}, ${ASSISTANT_MESSAGE_ID_SELECTOR}`;
const MESSAGE_ID_PRESENCE_SELECTOR = [
  TURN_KEY_SELECTOR,
  SEARCH_MESSAGE_IDS_SELECTOR,
  ASSISTANT_MESSAGE_ID_SELECTOR,
  LEGACY_MESSAGE_ID_SELECTOR,
].join(', ');
const MESSAGE_HOST_SELECTOR = [
  '[data-message-author-role]',
  LEGACY_MESSAGE_ID_SELECTOR,
  '[data-turn]',
  ASSISTANT_MESSAGE_ID_SELECTOR,
  SEARCH_MESSAGE_IDS_SELECTOR,
  TURN_KEY_SELECTOR,
].join(', ');

function isScrollableOverflowY(element: HTMLElement): boolean {
  const overflowY = getComputedStyle(element).overflowY;
  return overflowY === 'auto' || overflowY === 'scroll';
}

export function escapeCssAttribute(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value);
  return value.replace(/["\\\]]/g, '\\$&');
}

function outermost(elements: HTMLElement[]): HTMLElement[] {
  const unique = Array.from(new Set(elements));
  const present = new Set(unique);
  return unique.filter((element) => {
    let parent = element.parentElement;
    while (parent) {
      if (present.has(parent as HTMLElement)) return false;
      parent = parent.parentElement;
    }
    return true;
  });
}

function sortByDocumentOrder(elements: HTMLElement[]): HTMLElement[] {
  return elements.sort((a, b) =>
    a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
  );
}

export function isVisible(element: Element): boolean {
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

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

export function getHistoryRoot(): HTMLElement | null {
  return getSidebarMount()?.parent ?? null;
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

function firstVisible(selectors: string[], root: ParentNode = document): HTMLElement | null {
  for (const selector of selectors) {
    const elements = root.querySelectorAll<HTMLElement>(selector);
    for (const element of elements) {
      if (isVisible(element)) return element;
    }
  }
  return null;
}

export function getComposer(): HTMLElement | null {
  return firstVisible(COMPOSER_SELECTORS);
}

export function getStopButton(): HTMLElement | null {
  return firstVisible(STOP_SELECTORS);
}

export function getAssistantContent(node: Element): HTMLElement | null {
  for (const selector of CONTENT_SELECTORS) {
    const content = node.querySelector<HTMLElement>(selector);
    if (content) return content;
  }
  return null;
}

export function getMessageId(element: Element): string | null {
  const dataset = (element as Partial<HTMLElement>).dataset;
  const direct =
    dataset?.messageId ||
    dataset?.messageUuid ||
    dataset?.chatgptSelectionMessageId ||
    dataset?.dilMessageId ||
    dataset?.turnKey;
  if (direct) return direct;

  const searchIds = element.getAttribute(SEARCH_MESSAGE_IDS_ATTR)?.trim();
  if (searchIds) {
    const first = searchIds.split(/\s+/)[0];
    if (first) return first;
  }

  return element.id && /^[a-z0-9_-]{16,}$/i.test(element.id) ? element.id : null;
}

export function getTurnIndex(element: Element): number | null {
  const turn = element.closest<HTMLElement>(TURN_SELECTOR);
  const value = turn?.dataset.testid ?? turn?.getAttribute('data-testid');
  const match = value?.match(/conversation-turn-(\d+)/);
  return match?.[1] ? Math.max(0, Number.parseInt(match[1], 10) - 1) : null;
}

export function getMessageRole(element: Element): string | null {
  const dataset = (element as Partial<HTMLElement>).dataset;
  const direct =
    dataset?.messageAuthorRole ||
    dataset?.authorRole ||
    dataset?.turn ||
    element.getAttribute('data-message-author-role');
  if (direct) return direct;

  const searchUnitKey = element.getAttribute('data-chatgpt-search-unit-key');
  if (searchUnitKey?.endsWith(':assistant')) return 'assistant';
  if (searchUnitKey?.endsWith(':user')) return 'user';

  if (element.getAttribute('data-user-message-bubble') === 'true') return 'user';
  if (
    element.hasAttribute(SELECTION_MESSAGE_ID_ATTR) ||
    element.hasAttribute(DIL_MESSAGE_ID_ATTR)
  ) {
    return 'assistant';
  }
  if (element.querySelector(USER_MESSAGE_BUBBLE_SELECTOR) !== null) return 'user';

  return null;
}

export function getMessageNodes(root: ParentNode = document): HTMLElement[] {
  const legacy = Array.from(
    root.querySelectorAll<HTMLElement>(
      '[data-message-author-role], [data-chatgpt-search-unit-key$=":assistant"], [data-chatgpt-search-unit-key$=":user"]',
    ),
  );
  const modernUserWrappers = Array.from(
    root.querySelectorAll<HTMLElement>(SEARCH_MESSAGE_IDS_SELECTOR),
  ).filter((element) => element.querySelector(USER_MESSAGE_BUBBLE_SELECTOR) !== null);
  const modernUserBubbles = Array.from(
    root.querySelectorAll<HTMLElement>(USER_MESSAGE_BUBBLE_SELECTOR),
  );
  const modernAssistants = Array.from(
    root.querySelectorAll<HTMLElement>(ASSISTANT_MESSAGE_ID_SELECTOR),
  );

  const combined = outermost([
    ...legacy,
    ...modernUserWrappers,
    ...modernUserBubbles,
    ...modernAssistants,
  ]);
  if (combined.length > 0) return sortByDocumentOrder(combined);

  return sortByDocumentOrder(
    outermost(Array.from(root.querySelectorAll<HTMLElement>(TURN_KEY_SELECTOR))),
  );
}

export function findMessageHost(element: Element): HTMLElement | null {
  const direct = element.closest<HTMLElement>(MESSAGE_HOST_SELECTOR);
  if (direct) return direct;

  const turn = element.closest<HTMLElement>(TURN_SELECTOR);
  return turn?.querySelector<HTMLElement>(MESSAGE_HOST_SELECTOR) ?? turn;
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

export function indexMessageElementsById(root: ParentNode = document): Map<string, HTMLElement> {
  const byId = new Map<string, HTMLElement>();

  for (const element of root.querySelectorAll<HTMLElement>(DIRECT_MESSAGE_ID_SELECTOR)) {
    const id =
      element.getAttribute('data-message-id') ||
      element.getAttribute('data-message-uuid') ||
      element.getAttribute(SELECTION_MESSAGE_ID_ATTR) ||
      element.getAttribute(DIL_MESSAGE_ID_ATTR);
    if (id && !byId.has(id)) byId.set(id, element);
  }

  for (const element of root.querySelectorAll<HTMLElement>(SEARCH_MESSAGE_IDS_SELECTOR)) {
    const raw = element.getAttribute(SEARCH_MESSAGE_IDS_ATTR)?.trim();
    if (!raw) continue;
    for (const id of raw.split(/\s+/)) {
      if (id && !byId.has(id)) byId.set(id, element);
    }
  }

  for (const element of root.querySelectorAll<HTMLElement>(TURN_KEY_SELECTOR)) {
    const id = element.getAttribute(TURN_KEY_ATTR);
    if (id && !byId.has(id)) byId.set(id, element);
  }

  return byId;
}

export function getConversationTurns(root: ParentNode = document): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(TURN_SELECTOR));
}

export function findTurnContainer(element: HTMLElement): HTMLElement {
  return (
    element.closest<HTMLElement>(TURN_SELECTOR) ??
    element.closest<HTMLElement>(TURN_KEY_SELECTOR) ??
    element.parentElement ??
    element
  );
}

export function getTurnElements(root: ParentNode = document): HTMLElement[] {
  const primary = Array.from(root.querySelectorAll<HTMLElement>('[data-content-search-turn-key]'));
  const candidates =
    primary.length > 0
      ? primary
      : Array.from(root.querySelectorAll<HTMLElement>(TURN_KEY_SELECTOR));
  return outermost(candidates);
}

/**
 * ChatGPT wraps every prompt and its response in a turn. The turn key is the user
 * message id, and the search index attributes carry both message ids. Prefer the
 * rendered content node, then the user bubble, and only then the whole turn.
 */
export function findMessageElementById(
  messageId: string,
  root: ParentNode = document,
): HTMLElement | null {
  const id = escapeCssAttribute(messageId);
  const content = root.querySelector<HTMLElement>(
    `[${SELECTION_MESSAGE_ID_ATTR}="${id}"], [${DIL_MESSAGE_ID_ATTR}="${id}"]`,
  );
  if (content) return content;

  const host = root.querySelector<HTMLElement>(
    `[data-message-id="${id}"], [data-message-uuid="${id}"]`,
  );
  if (host) {
    return (
      host.querySelector<HTMLElement>(`${USER_MESSAGE_BUBBLE_SELECTOR}, [data-message-content]`) ??
      host
    );
  }

  const searchNode = root.querySelector<HTMLElement>(`[${SEARCH_MESSAGE_IDS_ATTR}~="${id}"]`);
  if (searchNode) {
    return searchNode.querySelector<HTMLElement>(USER_MESSAGE_BUBBLE_SELECTOR) ?? searchNode;
  }

  return root.querySelector<HTMLElement>(`[${TURN_KEY_ATTR}="${id}"]`);
}

export function hasMessageIdAttributes(root: ParentNode = document): boolean {
  return Boolean(root.querySelector(MESSAGE_ID_PRESENCE_SELECTOR));
}

export interface JumpTextCandidate {
  element: HTMLElement;
  isUser: boolean;
}

export function getJumpTextCandidates(root: ParentNode = document): JumpTextCandidate[] {
  const userNodes = Array.from(
    root.querySelectorAll<HTMLElement>(SEARCH_MESSAGE_IDS_SELECTOR),
  ).filter((element) => element.querySelector(USER_MESSAGE_BUBBLE_SELECTOR));
  const assistantNodes = Array.from(
    root.querySelectorAll<HTMLElement>(ASSISTANT_MESSAGE_ID_SELECTOR),
  );

  let elements: HTMLElement[] =
    assistantNodes.length > 0 ? [...userNodes, ...assistantNodes] : getTurnElements(root);
  if (elements.length === 0) elements = getTurnElements(root);

  const unique = sortByDocumentOrder(outermost(elements));
  return unique.map((element) => ({
    element,
    isUser: Boolean(element.querySelector(USER_MESSAGE_BUBBLE_SELECTOR)),
  }));
}

export function findClosestTurnKey(element: Element): HTMLElement | null {
  return element.closest<HTMLElement>(TURN_KEY_SELECTOR);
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

export function getThreadDomSignal(root: ParentNode = document): string {
  return [
    root.querySelectorAll(TURN_KEY_SELECTOR).length,
    root.querySelectorAll(SEARCH_MESSAGE_IDS_SELECTOR).length,
    root.querySelectorAll(ASSISTANT_MESSAGE_ID_SELECTOR).length,
  ].join(':');
}

export interface Capabilities {
  sidebar: boolean;
  composer: boolean;
  messageIds: boolean;
  timestamps: boolean;
  toolbar: boolean;
  streaming: boolean;
  historyApi: boolean;
  assistantContent: boolean;
}

export function probeCapabilities(): Capabilities {
  const messageNodes = getMessageNodes();
  const hasMessageIds =
    messageNodes.some((node) => getMessageId(node) !== null) || hasMessageIdAttributes();
  return {
    sidebar: getHistoryRoot() !== null,
    composer: getComposer() !== null,
    messageIds: hasMessageIds,
    timestamps: hasMessageIds,
    toolbar:
      document.querySelector(
        '[data-testid*="copy-turn"], .turn-actions, [class*="turn-actions"]',
      ) !== null,
    streaming:
      document.querySelector('.result-streaming, [data-message-streaming], .cursor-blink') !==
        null || getStopButton() !== null,
    historyApi: getConversationId() !== null,
    assistantContent: messageNodes.some((node) => getAssistantContent(node) !== null),
  };
}
