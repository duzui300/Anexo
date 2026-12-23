import type { Bookmark, Note } from '@/data/schema';
import {
  findTurnContainer,
  getConversationTurns,
  getMessageNodes,
  getTurnElements,
  indexMessageElementsById,
} from './selectors';

export const BOOKMARK_BADGE_SELECTOR = '[data-anexo-bookmark-badge]';
export const NOTE_HIGHLIGHT_NAME = 'anexo-note-anchor';
export const NOTE_HIGHLIGHT_STYLE_SELECTOR = 'style[data-anexo-highlight-style]';

const badgeShadowRoots = new WeakMap<HTMLElement, ShadowRoot>();

function shadowRootMode(): ShadowRootMode {
  return typeof __ANEXO_E2E__ !== 'undefined' && __ANEXO_E2E__ === true ? 'open' : 'closed';
}

const BADGE_STYLE = `
  :host {
    display: inline-flex;
    align-items: center;
    margin: 4px 6px 0;
    font-family: var(--ax-font, ui-sans-serif, system-ui, sans-serif);
    font-size: 11px;
    line-height: 1.3;
    user-select: none;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid color-mix(in srgb, #8b9d77 45%, transparent);
    background: color-mix(in srgb, #8b9d77 14%, transparent);
    color: color-mix(in srgb, currentColor 78%, #8b9d77);
    font-weight: 500;
    letter-spacing: 0.01em;
    cursor: default;
  }
  svg {
    width: 11px;
    height: 11px;
    flex: none;
  }
`;

const HIGHLIGHT_STYLE = `::highlight(${NOTE_HIGHLIGHT_NAME}) {
  background-color: rgba(250, 204, 21, 0.28);
  color: inherit;
}`;

interface HighlightRegistryLike {
  set: (name: string, highlight: unknown) => void;
  delete: (name: string) => boolean;
}

interface HighlightConstructorLike {
  new (...ranges: AbstractRange[]): unknown;
}

function getHighlightApi(): {
  registry: HighlightRegistryLike;
  HighlightCtor: HighlightConstructorLike;
} | null {
  if (typeof CSS === 'undefined') return null;
  const registry = (CSS as unknown as { highlights?: HighlightRegistryLike }).highlights;
  const HighlightCtor = (globalThis as unknown as { Highlight?: HighlightConstructorLike })
    .Highlight;
  if (
    !registry ||
    typeof registry.set !== 'function' ||
    typeof registry.delete !== 'function' ||
    typeof HighlightCtor !== 'function'
  ) {
    return null;
  }
  return { registry, HighlightCtor };
}

function getOwnerDocument(root: ParentNode): Document | null {
  const node = root as Node;
  if (node.nodeType === Node.DOCUMENT_NODE) return node as Document;
  return node.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
}

function getFallbackTurns(root: ParentNode): HTMLElement[] {
  const legacyTurns = getConversationTurns(root);
  if (legacyTurns.length > 0) return legacyTurns;
  const messageNodes = getMessageNodes(root);
  if (messageNodes.length > 0) return messageNodes;
  return getTurnElements(root);
}

function resolveMessageElement(
  byId: Map<string, HTMLElement>,
  fallbackTurns: readonly HTMLElement[],
  messageId: string | null,
  messageIndex: number,
): HTMLElement | null {
  if (messageId) {
    const byMessageId = byId.get(messageId) ?? null;
    if (byMessageId) return byMessageId;
    // Avoid attaching hidden/virtualized items to the wrong rendered turn when
    // message IDs are present in the DOM.
    if (byId.size > 0) return null;
    return fallbackTurns[messageIndex] ?? null;
  }
  return fallbackTurns[messageIndex] ?? null;
}

function createBadgeNode(doc: Document): HTMLElement {
  const node = doc.createElement('div');
  node.setAttribute('data-anexo-bookmark-badge', '');

  try {
    const shadow = node.attachShadow({ mode: shadowRootMode() });
    badgeShadowRoots.set(node, shadow);
    const style = doc.createElement('style');
    style.textContent = BADGE_STYLE;

    const pill = doc.createElement('span');
    pill.className = 'badge';

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    const path = doc.createElementNS(svgNS, 'path');
    path.setAttribute('d', 'M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Z');
    svg.appendChild(path);

    const label = doc.createElement('span');
    label.className = 'label';
    label.textContent = 'Bookmarked';

    pill.append(svg, label);
    shadow.append(style, pill);
  } catch {
    node.textContent = 'Bookmarked';
  }

  return node;
}

function paintBadge(node: HTMLElement, role: string, count: number, preview: string): void {
  const labelText = count > 1 ? `Bookmarked (${count})` : 'Bookmarked';
  const titleText = preview.trim() ? `${labelText}: ${preview.trim().slice(0, 120)}` : labelText;

  if (node.getAttribute('data-ax-role') !== role) node.setAttribute('data-ax-role', role);
  if (node.hasAttribute('title')) node.removeAttribute('title');
  if (node.getAttribute('aria-label') !== labelText) node.setAttribute('aria-label', labelText);

  const shadow = badgeShadowRoots.get(node);
  const pill = shadow?.querySelector<HTMLElement>('.badge');
  if (pill && pill.getAttribute('title') !== titleText) {
    pill.setAttribute('title', titleText);
  }

  const label = shadow?.querySelector('.label');
  if (label) {
    if (label.textContent !== labelText) label.textContent = labelText;
  } else if (!shadow && node.textContent !== labelText) {
    node.textContent = labelText;
  }
}

/**
 * Insert or update one inline bookmark badge per rendered bookmarked turn.
 * Idempotent: repeated passes reuse existing badges and remove stale ones.
 */
export function applyBookmarkBadges(root: ParentNode, bookmarks: Bookmark[]): number {
  const doc = getOwnerDocument(root);
  if (!doc) return 0;

  const byId = indexMessageElementsById(root);
  const fallbackTurns = getFallbackTurns(root);

  const grouped = new Map<
    HTMLElement,
    { key: string; role: string; count: number; preview: string }
  >();

  for (const bookmark of bookmarks) {
    const element = resolveMessageElement(
      byId,
      fallbackTurns,
      bookmark.messageId,
      bookmark.messageIndex,
    );
    if (!element) continue;

    const turn = findTurnContainer(element);
    const key = bookmark.messageId || `index:${bookmark.messageIndex}`;
    const existing = grouped.get(turn);
    if (existing) {
      existing.count += 1;
    } else {
      grouped.set(turn, {
        key,
        role: bookmark.role,
        count: 1,
        preview: bookmark.preview,
      });
    }
  }

  const wantedNodes = new Set<HTMLElement>();
  let applied = 0;

  for (const [turn, info] of grouped) {
    const existingBadges = Array.from(turn.querySelectorAll<HTMLElement>(BOOKMARK_BADGE_SELECTOR));
    let badge = existingBadges[0] ?? null;

    // Remove any accidental duplicates on the same turn.
    for (let i = 1; i < existingBadges.length; i += 1) {
      existingBadges[i]?.remove();
    }

    if (!badge) {
      badge = createBadgeNode(doc);
      turn.appendChild(badge);
    }

    if (badge.getAttribute('data-anexo-for') !== info.key) {
      badge.setAttribute('data-anexo-for', info.key);
    }
    paintBadge(badge, info.role, info.count, info.preview);
    wantedNodes.add(badge);
    applied += 1;
  }

  for (const badge of root.querySelectorAll<HTMLElement>(BOOKMARK_BADGE_SELECTOR)) {
    if (!wantedNodes.has(badge)) badge.remove();
  }

  return applied;
}

export function removeBookmarkBadges(root: ParentNode): void {
  for (const node of root.querySelectorAll(BOOKMARK_BADGE_SELECTOR)) node.remove();
}

function ensureHighlightStyle(doc: Document): void {
  if (doc.querySelector(NOTE_HIGHLIGHT_STYLE_SELECTOR)) return;
  const style = doc.createElement('style');
  style.setAttribute('data-anexo-highlight-style', '');
  style.textContent = HIGHLIGHT_STYLE;
  const container = doc.head ?? doc.documentElement;
  container?.appendChild(style);
}

function removeHighlightStyle(doc: Document): void {
  for (const node of doc.querySelectorAll(NOTE_HIGHLIGHT_STYLE_SELECTOR)) {
    node.remove();
  }
}

function normalizeAnchorText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

function isIgnoredTextNode(node: Text): boolean {
  const parent = node.parentElement;
  if (!parent) return false;
  const tag = parent.tagName;
  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return true;
  return Boolean(parent.closest(`${BOOKMARK_BADGE_SELECTOR}, [data-ax-turn-time]`));
}

function findAnchorRange(doc: Document, searchRoot: Node, anchorText: string): Range | null {
  const needle = normalizeAnchorText(anchorText);
  if (!needle) return null;

  const walker = doc.createTreeWalker(searchRoot, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    if (textNode.nodeValue && !isIgnoredTextNode(textNode)) {
      textNodes.push(textNode);
    }
    current = walker.nextNode();
  }

  let haystack = '';
  const map: { node: Text; offset: number }[] = [];

  for (const node of textNodes) {
    const value = node.nodeValue ?? '';
    for (let offset = 0; offset < value.length; offset += 1) {
      const char = value[offset]!;
      if (/\s/.test(char)) {
        if (haystack.length > 0 && !haystack.endsWith(' ')) {
          haystack += ' ';
          map.push({ node, offset });
        }
      } else {
        haystack += char.toLowerCase();
        map.push({ node, offset });
      }
    }
    if (haystack.length > 0 && !haystack.endsWith(' ') && value.length > 0) {
      haystack += ' ';
      map.push({ node, offset: value.length - 1 });
    }
  }

  const start = haystack.indexOf(needle);
  if (start < 0) return null;

  const first = map[start];
  const last = map[start + needle.length - 1];
  if (!first || !last) return null;

  const range = doc.createRange();
  range.setStart(first.node, first.offset);
  range.setEnd(last.node, Math.min(last.offset + 1, (last.node.nodeValue ?? '').length));
  return range;
}

/**
 * Locate note `anchorText` passages via `TreeWalker` and register them in
 * `CSS.highlights` under `anexo-note-anchor` without mutating text nodes.
 * Gracefully no-ops when the CSS Custom Highlight API is unavailable.
 */
export function applyNoteHighlights(root: ParentNode, notes: Note[]): number {
  const api = getHighlightApi();
  if (!api) return 0;

  const doc = getOwnerDocument(root);
  if (!doc) return 0;

  const anchoredNotes = notes.filter((note) => Boolean(note.anchorText?.trim()));
  if (anchoredNotes.length === 0) {
    api.registry.delete(NOTE_HIGHLIGHT_NAME);
    removeHighlightStyle(doc);
    return 0;
  }

  const byId = indexMessageElementsById(root);
  const fallbackTurns = getFallbackTurns(root);
  const ranges: Range[] = [];

  for (const note of anchoredNotes) {
    const anchorText = note.anchorText?.trim();
    if (!anchorText) continue;

    let searchRoot: Node | null = resolveMessageElement(
      byId,
      fallbackTurns,
      note.messageId,
      note.messageIndex,
    );

    if (!searchRoot) {
      // If message IDs exist in the DOM and this note's messageId wasn't found,
      // skip it to avoid highlighting the wrong virtualized turn.
      if (note.messageId && byId.size > 0) continue;
      if (fallbackTurns.length > 0) continue;
      searchRoot = root as Node;
    }

    const range = findAnchorRange(doc, searchRoot, anchorText);
    if (range) ranges.push(range);
  }

  if (ranges.length === 0) {
    api.registry.delete(NOTE_HIGHLIGHT_NAME);
    removeHighlightStyle(doc);
    return 0;
  }

  ensureHighlightStyle(doc);
  api.registry.set(NOTE_HIGHLIGHT_NAME, new api.HighlightCtor(...ranges));
  return ranges.length;
}

/**
 * Clear registered note anchor highlights and remove the injected highlight
 * stylesheet. Safe to call when `CSS.highlights` is unavailable.
 */
export function clearNoteHighlights(root: ParentNode = document): void {
  const api = getHighlightApi();
  if (api) {
    api.registry.delete(NOTE_HIGHLIGHT_NAME);
  }
  const doc = getOwnerDocument(root);
  if (doc) {
    removeHighlightStyle(doc);
  }
}
