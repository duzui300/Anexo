import { escapeCssAttribute, outermost, sortByDocumentOrder } from './dom';

export const TURN_SELECTOR = '[data-testid^="conversation-turn-"]';

const TURN_KEY_ATTR = 'data-turn-key';
const SEARCH_MESSAGE_IDS_ATTR = 'data-chatgpt-search-message-ids';
const SELECTION_MESSAGE_ID_ATTR = 'data-chatgpt-selection-message-id';
const DIL_MESSAGE_ID_ATTR = 'data-dil-message-id';

const TURN_KEY_SELECTOR = `[${TURN_KEY_ATTR}]`;
const SEARCH_MESSAGE_IDS_SELECTOR = `[${SEARCH_MESSAGE_IDS_ATTR}]`;
const USER_MESSAGE_BUBBLE_SELECTOR = '[data-user-message-bubble="true"]';
const LEGACY_MESSAGE_NODE_SELECTOR =
  '[data-message-author-role], [data-chatgpt-search-unit-key$=":assistant"], [data-chatgpt-search-unit-key$=":user"]';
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
  USER_MESSAGE_BUBBLE_SELECTOR,
  ASSISTANT_MESSAGE_ID_SELECTOR,
  SEARCH_MESSAGE_IDS_SELECTOR,
  TURN_KEY_SELECTOR,
].join(', ');

function queryModernMessageNodes(root: ParentNode): {
  userNodes: HTMLElement[];
  assistantNodes: HTMLElement[];
} {
  const userNodes = Array.from(
    root.querySelectorAll<HTMLElement>(SEARCH_MESSAGE_IDS_SELECTOR),
  ).filter(
    (element) =>
      element.querySelector(USER_MESSAGE_BUBBLE_SELECTOR) !== null &&
      element.querySelector(ASSISTANT_MESSAGE_ID_SELECTOR) === null,
  );
  const assistantNodes = Array.from(
    root.querySelectorAll<HTMLElement>(ASSISTANT_MESSAGE_ID_SELECTOR),
  );
  return { userNodes, assistantNodes };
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

  if (element.id && /^[a-z0-9_-]{16,}$/i.test(element.id)) return element.id;

  if (element.matches(USER_MESSAGE_BUBBLE_SELECTOR)) {
    const turnKey = element
      .closest<HTMLElement>(TURN_KEY_SELECTOR)
      ?.getAttribute(TURN_KEY_ATTR)
      ?.trim();
    if (turnKey) return turnKey;

    const ancestorSearchIds = element
      .closest<HTMLElement>(SEARCH_MESSAGE_IDS_SELECTOR)
      ?.getAttribute(SEARCH_MESSAGE_IDS_ATTR)
      ?.trim();
    if (ancestorSearchIds) {
      const first = ancestorSearchIds.split(/\s+/)[0];
      if (first) return first;
    }
  }

  return null;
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
  const legacy = Array.from(root.querySelectorAll<HTMLElement>(LEGACY_MESSAGE_NODE_SELECTOR));
  const { userNodes: modernUserWrappers, assistantNodes: modernAssistants } =
    queryModernMessageNodes(root);
  const modernUserBubbles = Array.from(
    root.querySelectorAll<HTMLElement>(USER_MESSAGE_BUBBLE_SELECTOR),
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
    const target = element.querySelector<HTMLElement>(USER_MESSAGE_BUBBLE_SELECTOR) ?? element;
    for (const id of raw.split(/\s+/)) {
      if (id && !byId.has(id)) byId.set(id, target);
    }
  }

  for (const element of root.querySelectorAll<HTMLElement>(TURN_KEY_SELECTOR)) {
    const id = element.getAttribute(TURN_KEY_ATTR);
    if (id && !byId.has(id)) {
      const target = element.querySelector<HTMLElement>(USER_MESSAGE_BUBBLE_SELECTOR) ?? element;
      byId.set(id, target);
    }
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
  const hasCanonicalMessages =
    root.querySelector(LEGACY_MESSAGE_NODE_SELECTOR) !== null ||
    root.querySelector(ASSISTANT_MESSAGE_ID_SELECTOR) !== null;

  let elements: HTMLElement[] = hasCanonicalMessages
    ? getMessageNodes(root)
    : getTurnElements(root);
  if (elements.length === 0) elements = getMessageNodes(root);
  if (elements.length === 0) elements = getConversationTurns(root);

  const unique = sortByDocumentOrder(outermost(elements));
  return unique.map((element) => ({
    element,
    isUser: getMessageRole(element) === 'user',
  }));
}

export function findClosestTurnKey(element: Element): HTMLElement | null {
  return element.closest<HTMLElement>(TURN_KEY_SELECTOR);
}

export function getThreadDomSignal(root: ParentNode = document): string {
  return [
    root.querySelectorAll(TURN_KEY_SELECTOR).length,
    root.querySelectorAll(SEARCH_MESSAGE_IDS_SELECTOR).length,
    root.querySelectorAll(ASSISTANT_MESSAGE_ID_SELECTOR).length,
    root.querySelectorAll(TURN_SELECTOR).length,
    root.querySelectorAll(LEGACY_MESSAGE_ID_SELECTOR).length,
    getMessageNodes(root).length,
  ].join(':');
}
