// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TurnDecorations } from '@/app/turn-decorations';
import {
  BOOKMARK_BADGE_SELECTOR,
  NOTE_HIGHLIGHT_NAME,
  NOTE_HIGHLIGHT_STYLE_SELECTOR,
  applyBookmarkBadges,
  applyNoteHighlights,
  clearNoteHighlights,
  removeBookmarkBadges,
} from '@/chatgpt/turn-decorations';
import { createDefaultDb } from '@/data/defaults';
import type { Bookmark, Note } from '@/data/schema';
import { setLocale } from '@/i18n';
import { useDbStore } from '@/stores/db-store';

class FakeHighlight {
  readonly ranges: AbstractRange[];

  constructor(...ranges: AbstractRange[]) {
    this.ranges = ranges;
  }
}

function makeBookmark(overrides: Partial<Bookmark> = {}): Bookmark {
  return {
    id: 'bm-1',
    conversationId: 'conv-1',
    messageId: 'm1',
    messageIndex: 0,
    role: 'user',
    preview: 'First user prompt',
    conversationTitle: 'Test chat',
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

function makeNote(overrides: Partial<Note> = {}): Note {
  return {
    id: 'note-1',
    conversationId: 'conv-1',
    messageId: 'm2',
    messageIndex: 1,
    role: 'assistant',
    anchorText: 'highlighted passage',
    text: 'Remember this detail',
    conversationTitle: 'Test chat',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    orphaned: false,
    ...overrides,
  };
}

function renderTurns(): void {
  document.body.innerHTML = `
    <article data-testid="conversation-turn-1">
      <div data-message-author-role="user" data-message-id="m1">First user prompt</div>
    </article>
    <article data-testid="conversation-turn-2">
      <div data-message-author-role="assistant" data-message-id="m2">
        <p>Here is a <strong>highlighted</strong> <code>passage</code> inside the answer.</p>
      </div>
    </article>
  `;
}

function renderModernTurns(): void {
  document.body.innerHTML = `
    <article data-turn-key="u1">
      <div data-chatgpt-search-message-ids="u1 u1-alt">
        <div data-user-message-bubble="true">
          <p>Modern <strong>user</strong> prompt text</p>
        </div>
      </div>
      <div data-chatgpt-selection-message-id="a1">
        <p>Modern assistant answer with selection id</p>
      </div>
    </article>
    <article data-turn-key="u2">
      <div data-user-message-bubble="true">
        <p>Second turn keyed by turn-key</p>
      </div>
      <div data-dil-message-id="a2">
        <p>Assistant reply with <em>DIL</em> message id</p>
      </div>
    </article>
  `;
}

function badges(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(BOOKMARK_BADGE_SELECTOR));
}

function installHighlightMock(): Map<string, FakeHighlight> {
  const registry = new Map<string, FakeHighlight>();
  Object.defineProperty(globalThis, 'CSS', {
    configurable: true,
    writable: true,
    value: {
      ...(typeof CSS !== 'undefined' ? CSS : {}),
      highlights: registry,
    },
  });
  Object.defineProperty(globalThis, 'Highlight', {
    configurable: true,
    writable: true,
    value: FakeHighlight,
  });
  return registry;
}

function uninstallHighlightMock(): void {
  Object.defineProperty(globalThis, 'CSS', {
    configurable: true,
    writable: true,
    value: undefined,
  });
  Object.defineProperty(globalThis, 'Highlight', {
    configurable: true,
    writable: true,
    value: undefined,
  });
}

describe('applyBookmarkBadges', () => {
  beforeEach(() => {
    removeBookmarkBadges(document);
    renderTurns();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('adds one inline badge per bookmarked turn matched by messageId', () => {
    const count = applyBookmarkBadges(document, [makeBookmark({ messageId: 'm1' })]);

    expect(count).toBe(1);
    const nodes = badges();
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.closest('article')?.getAttribute('data-testid')).toBe('conversation-turn-1');
    expect(nodes[0]?.getAttribute('data-anexo-for')).toBe('m1');
  });

  it('is idempotent across repeated passes and deduplicates bookmarks on the same turn', () => {
    const list = [
      makeBookmark({ id: 'bm-1', messageId: 'm1' }),
      makeBookmark({ id: 'bm-2', messageId: 'm1', preview: 'Second bookmark on same turn' }),
    ];

    applyBookmarkBadges(document, list);
    applyBookmarkBadges(document, list);

    expect(badges()).toHaveLength(1);
    expect(badges()[0]?.getAttribute('aria-label')).toBe('Bookmarked (2)');
  });

  it('removes stale badges when a bookmark is deleted', () => {
    applyBookmarkBadges(document, [
      makeBookmark({ id: 'bm-1', messageId: 'm1', messageIndex: 0 }),
      makeBookmark({ id: 'bm-2', messageId: 'm2', messageIndex: 1, role: 'assistant' }),
    ]);
    expect(badges()).toHaveLength(2);

    applyBookmarkBadges(document, [makeBookmark({ id: 'bm-1', messageId: 'm1', messageIndex: 0 })]);
    expect(badges()).toHaveLength(1);
    expect(badges()[0]?.getAttribute('data-anexo-for')).toBe('m1');
  });

  it('falls back to messageIndex when messageId is null', () => {
    applyBookmarkBadges(document, [
      makeBookmark({ id: 'bm-1', messageId: null, messageIndex: 1, role: 'assistant' }),
    ]);

    const nodes = badges();
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.closest('article')?.getAttribute('data-testid')).toBe('conversation-turn-2');
    expect(nodes[0]?.getAttribute('data-anexo-for')).toBe('index:1');
  });

  it('does not attach virtualized bookmarks with unknown messageIds to the wrong turn', () => {
    applyBookmarkBadges(document, [
      makeBookmark({ id: 'bm-hidden', messageId: 'hidden-0', messageIndex: 0 }),
      makeBookmark({ id: 'bm-2', messageId: 'm2', messageIndex: 1, role: 'assistant' }),
    ]);

    const nodes = badges();
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.getAttribute('data-anexo-for')).toBe('m2');
  });

  it('removes all badges on removeBookmarkBadges', () => {
    applyBookmarkBadges(document, [makeBookmark()]);
    expect(badges()).toHaveLength(1);

    removeBookmarkBadges(document);
    expect(badges()).toHaveLength(0);
  });

  it('attaches a closed shadow root by default and keeps bookmark preview out of light DOM', () => {
    const secret = 'Private bookmark preview text';
    applyBookmarkBadges(document, [makeBookmark({ id: 'bm-1', messageId: 'm1', preview: secret })]);

    const badge = badges()[0]!;
    expect(badge.shadowRoot).toBeNull();
    expect(badge.hasAttribute('title')).toBe(false);
    expect(badge.textContent).toBe('');
    expect(badge.getAttribute('aria-label')).toBe('Bookmarked');
    expect(badge.getAttribute('data-ax-role')).toBe('user');
    expect(badge.getAttribute('data-anexo-for')).toBe('m1');

    // Repeated passes repaint internal shadow content without falling back to light-DOM textContent.
    applyBookmarkBadges(document, [
      makeBookmark({ id: 'bm-1', messageId: 'm1', preview: secret }),
      makeBookmark({ id: 'bm-2', messageId: 'm1', preview: 'Second secret preview' }),
    ]);

    expect(badges()).toHaveLength(1);
    expect(badge.shadowRoot).toBeNull();
    expect(badge.hasAttribute('title')).toBe(false);
    expect(badge.textContent).toBe('');
    expect(badge.getAttribute('aria-label')).toBe('Bookmarked (2)');
  });

  it('attaches an open shadow root when __ANEXO_E2E__ is true and puts preview tooltip inside shadow DOM', () => {
    vi.stubGlobal('__ANEXO_E2E__', true);
    const secret = 'Private bookmark preview text';

    applyBookmarkBadges(document, [makeBookmark({ id: 'bm-1', messageId: 'm1', preview: secret })]);

    const badge = badges()[0]!;
    expect(badge.shadowRoot).not.toBeNull();
    expect(badge.shadowRoot?.mode).toBe('open');
    expect(badge.hasAttribute('title')).toBe(false);
    expect(badge.textContent).toBe('');
    expect(badge.shadowRoot?.querySelector('.badge')?.getAttribute('title')).toBe(
      `Bookmarked: ${secret}`,
    );
    expect(badge.shadowRoot?.querySelector('.label')?.textContent).toBe('Bookmarked');

    applyBookmarkBadges(document, [
      makeBookmark({ id: 'bm-1', messageId: 'm1', preview: secret }),
      makeBookmark({ id: 'bm-2', messageId: 'm1', preview: 'Another preview' }),
    ]);

    expect(badge.shadowRoot?.querySelector('.label')?.textContent).toBe('Bookmarked (2)');
    expect(badge.shadowRoot?.querySelector('.badge')?.getAttribute('title')).toBe(
      `Bookmarked (2): ${secret}`,
    );
    expect(badge.hasAttribute('title')).toBe(false);
    expect(badge.textContent).toBe('');
  });

  it('falls back to light-DOM label without leaking preview when attachShadow throws', () => {
    vi.spyOn(HTMLElement.prototype, 'attachShadow').mockImplementation(() => {
      throw new Error('Shadow DOM unavailable');
    });

    applyBookmarkBadges(document, [
      makeBookmark({ id: 'bm-1', messageId: 'm1', preview: 'Sensitive preview' }),
    ]);

    const badge = badges()[0]!;
    expect(badge.shadowRoot).toBeNull();
    expect(badge.hasAttribute('title')).toBe(false);
    expect(badge.textContent).toBe('Bookmarked');
  });

  it('uses a custom localized label formatter for single and multiple bookmarks including shadow tooltip', () => {
    vi.stubGlobal('__ANEXO_E2E__', true);
    const secret = 'Private bookmark preview text';
    const formatLabel = (count: number) => (count > 1 ? `已收藏 (${count})` : '已收藏');

    applyBookmarkBadges(
      document,
      [makeBookmark({ id: 'bm-1', messageId: 'm1', preview: secret })],
      formatLabel,
    );

    const badge = badges()[0]!;
    expect(badge.getAttribute('aria-label')).toBe('已收藏');
    expect(badge.shadowRoot?.querySelector('.label')?.textContent).toBe('已收藏');
    expect(badge.shadowRoot?.querySelector('.badge')?.getAttribute('title')).toBe(
      `已收藏: ${secret}`,
    );

    applyBookmarkBadges(
      document,
      [
        makeBookmark({ id: 'bm-1', messageId: 'm1', preview: secret }),
        makeBookmark({ id: 'bm-2', messageId: 'm1', preview: 'Second preview' }),
      ],
      formatLabel,
    );

    expect(badge.getAttribute('aria-label')).toBe('已收藏 (2)');
    expect(badge.shadowRoot?.querySelector('.label')?.textContent).toBe('已收藏 (2)');
    expect(badge.shadowRoot?.querySelector('.badge')?.getAttribute('title')).toBe(
      `已收藏 (2): ${secret}`,
    );
  });

  it('uses a custom localized label formatter in light-DOM fallback without leaking preview', () => {
    vi.spyOn(HTMLElement.prototype, 'attachShadow').mockImplementation(() => {
      throw new Error('Shadow DOM unavailable');
    });
    const formatLabel = (count: number) => (count > 1 ? `已收藏 (${count})` : '已收藏');

    applyBookmarkBadges(
      document,
      [makeBookmark({ id: 'bm-1', messageId: 'm1', preview: 'Sensitive preview' })],
      formatLabel,
    );

    const badge = badges()[0]!;
    expect(badge.shadowRoot).toBeNull();
    expect(badge.hasAttribute('title')).toBe(false);
    expect(badge.getAttribute('aria-label')).toBe('已收藏');
    expect(badge.textContent).toBe('已收藏');
  });

  it('renders badges on modern ChatGPT user and assistant turns via shared selectors', () => {
    renderModernTurns();

    const count = applyBookmarkBadges(document, [
      makeBookmark({ id: 'bm-u1', messageId: 'u1', messageIndex: 0, role: 'user' }),
      makeBookmark({ id: 'bm-u2', messageId: 'u2', messageIndex: 2, role: 'user' }),
      makeBookmark({ id: 'bm-hidden', messageId: 'hidden-user', messageIndex: 0, role: 'user' }),
    ]);

    expect(count).toBe(2);
    const nodes = badges();
    expect(nodes).toHaveLength(2);
    expect(nodes[0]?.closest('article')?.getAttribute('data-turn-key')).toBe('u1');
    expect(nodes[0]?.getAttribute('data-anexo-for')).toBe('u1');
    expect(nodes[1]?.closest('article')?.getAttribute('data-turn-key')).toBe('u2');
    expect(nodes[1]?.getAttribute('data-anexo-for')).toBe('u2');
  });

  it('resolves modern assistant selection and DIL message ids and falls back by index when messageId is null', () => {
    renderModernTurns();

    applyBookmarkBadges(document, [
      makeBookmark({ id: 'bm-a1', messageId: 'a1', messageIndex: 1, role: 'assistant' }),
      makeBookmark({ id: 'bm-a2', messageId: 'a2', messageIndex: 3, role: 'assistant' }),
    ]);

    let nodes = badges();
    expect(nodes).toHaveLength(2);
    expect(nodes[0]?.closest('article')?.getAttribute('data-turn-key')).toBe('u1');
    expect(nodes[0]?.getAttribute('data-anexo-for')).toBe('a1');
    expect(nodes[1]?.closest('article')?.getAttribute('data-turn-key')).toBe('u2');
    expect(nodes[1]?.getAttribute('data-anexo-for')).toBe('a2');

    applyBookmarkBadges(document, [
      makeBookmark({ id: 'bm-idx', messageId: null, messageIndex: 0, role: 'user' }),
    ]);

    nodes = badges();
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.closest('article')?.getAttribute('data-turn-key')).toBe('u1');
    expect(nodes[0]?.getAttribute('data-anexo-for')).toBe('index:0');
  });
});

describe('applyNoteHighlights', () => {
  let registry: Map<string, FakeHighlight>;

  beforeEach(() => {
    renderTurns();
    registry = installHighlightMock();
    clearNoteHighlights(document);
  });

  afterEach(() => {
    clearNoteHighlights(document);
    uninstallHighlightMock();
  });

  it('registers ranges across text nodes in CSS.highlights without mutating DOM text nodes', () => {
    const paragraph = document.querySelector('[data-message-id="m2"] p')!;
    const initialHtml = paragraph.innerHTML;

    const count = applyNoteHighlights(document, [
      makeNote({ messageId: 'm2', anchorText: 'highlighted passage' }),
    ]);

    expect(count).toBe(1);
    const highlight = registry.get(NOTE_HIGHLIGHT_NAME);
    expect(highlight).toBeInstanceOf(FakeHighlight);
    expect(highlight?.ranges).toHaveLength(1);
    expect(highlight?.ranges[0]?.toString()).toBe('highlighted passage');

    // Never wrap or split ChatGPT text nodes with <span> tags.
    expect(paragraph.innerHTML).toBe(initialHtml);
    expect(paragraph.querySelectorAll('span')).toHaveLength(0);

    // Injects a single <style data-anexo-highlight-style> element.
    const styles = document.querySelectorAll(NOTE_HIGHLIGHT_STYLE_SELECTOR);
    expect(styles).toHaveLength(1);
    expect(styles[0]?.textContent).toContain(`::highlight(${NOTE_HIGHLIGHT_NAME})`);
  });

  it('is idempotent and keeps only a single highlight style element', () => {
    const notes = [makeNote({ messageId: 'm2', anchorText: 'inside the answer' })];

    applyNoteHighlights(document, notes);
    applyNoteHighlights(document, notes);

    expect(document.querySelectorAll(NOTE_HIGHLIGHT_STYLE_SELECTOR)).toHaveLength(1);
    expect(registry.get(NOTE_HIGHLIGHT_NAME)?.ranges).toHaveLength(1);
  });

  it('updates and clears CSS.highlights when notes are removed', () => {
    applyNoteHighlights(document, [
      makeNote({ id: 'n1', messageId: 'm1', messageIndex: 0, anchorText: 'First user' }),
      makeNote({ id: 'n2', messageId: 'm2', messageIndex: 1, anchorText: 'inside the answer' }),
    ]);
    expect(registry.get(NOTE_HIGHLIGHT_NAME)?.ranges).toHaveLength(2);

    applyNoteHighlights(document, []);
    expect(registry.has(NOTE_HIGHLIGHT_NAME)).toBe(false);
    expect(document.querySelectorAll(NOTE_HIGHLIGHT_STYLE_SELECTOR)).toHaveLength(0);
  });

  it('clears highlights and style element on clearNoteHighlights()', () => {
    applyNoteHighlights(document, [makeNote()]);
    expect(registry.has(NOTE_HIGHLIGHT_NAME)).toBe(true);
    expect(document.querySelectorAll(NOTE_HIGHLIGHT_STYLE_SELECTOR)).toHaveLength(1);

    clearNoteHighlights();
    expect(registry.has(NOTE_HIGHLIGHT_NAME)).toBe(false);
    expect(document.querySelectorAll(NOTE_HIGHLIGHT_STYLE_SELECTOR)).toHaveLength(0);
  });

  it('gracefully no-ops when CSS.highlights or Highlight is unavailable', () => {
    uninstallHighlightMock();

    expect(() => applyNoteHighlights(document, [makeNote()])).not.toThrow();
    expect(applyNoteHighlights(document, [makeNote()])).toBe(0);
    expect(document.querySelectorAll(NOTE_HIGHLIGHT_STYLE_SELECTOR)).toHaveLength(0);
    expect(() => clearNoteHighlights()).not.toThrow();
  });

  it('registers ranges on modern user and assistant turns without mutating DOM text nodes', () => {
    renderModernTurns();
    const userBubble = document.querySelector('[data-user-message-bubble="true"]')!;
    const assistantDil = document.querySelector('[data-dil-message-id="a2"]')!;
    const initialUserHtml = userBubble.innerHTML;
    const initialAssistantHtml = assistantDil.innerHTML;

    const count = applyNoteHighlights(document, [
      makeNote({
        id: 'n-user',
        messageId: 'u1',
        messageIndex: 0,
        role: 'user',
        anchorText: 'Modern user prompt',
      }),
      makeNote({
        id: 'n-assistant',
        messageId: 'a2',
        messageIndex: 3,
        role: 'assistant',
        anchorText: 'with DIL message',
      }),
      makeNote({
        id: 'n-virtualized',
        messageId: 'hidden-99',
        messageIndex: 0,
        role: 'user',
        anchorText: 'Modern user prompt',
      }),
    ]);

    expect(count).toBe(2);
    const highlight = registry.get(NOTE_HIGHLIGHT_NAME);
    expect(highlight?.ranges).toHaveLength(2);
    expect(highlight?.ranges.map((range) => range.toString())).toEqual([
      'Modern user prompt',
      'with DIL message',
    ]);
    expect(userBubble.innerHTML).toBe(initialUserHtml);
    expect(assistantDil.innerHTML).toBe(initialAssistantHtml);
  });

  it('highlights adjacent inline tags, code token spans, and multi-paragraph/br anchors without mutating DOM', () => {
    document.body.innerHTML = `
      <article data-testid="conversation-turn-1">
        <div data-message-author-role="assistant" data-message-id="m-rich">
          <p>Use <code>foo()</code>.</p>
          <pre><code><span>applyNoteHighlights</span><span>(</span><span>doc</span><span>)</span></code></pre>
          <p>First line<br>Second line</p>
        </div>
      </article>
    `;
    const container = document.querySelector('[data-message-id="m-rich"]')!;
    const initialHtml = container.innerHTML;

    const count = applyNoteHighlights(document, [
      makeNote({ id: 'n-inline', messageId: 'm-rich', anchorText: 'Use foo().' }),
      makeNote({ id: 'n-code', messageId: 'm-rich', anchorText: 'applyNoteHighlights(doc)' }),
      makeNote({ id: 'n-br', messageId: 'm-rich', anchorText: 'First line Second line' }),
    ]);

    expect(count).toBe(3);
    const ranges = registry.get(NOTE_HIGHLIGHT_NAME)?.ranges ?? [];
    expect(ranges).toHaveLength(3);
    expect(ranges[0]?.toString()).toBe('Use foo().');
    expect(ranges[1]?.toString()).toBe('applyNoteHighlights(doc)');
    expect(ranges[2]?.toString().replace(/\s+/g, '')).toBe('FirstlineSecondline');
    expect(container.innerHTML).toBe(initialHtml);
  });

  it('highlights legacy raw Markdown anchors and falls back across code-block header chrome', () => {
    document.body.innerHTML = `
      <article data-testid="conversation-turn-1">
        <div data-message-author-role="assistant" data-message-id="m-md">
          <h2>Summary Heading</h2>
          <p>Check the <a href="https://example.com">docs</a> and call <code>init()</code> safely.</p>
          <pre>
            <div class="code-chrome"><span>ts</span><button>Copy code</button></div>
            <code><span>init</span><span>()</span>;</code>
          </pre>
        </div>
      </article>
    `;

    const count = applyNoteHighlights(document, [
      makeNote({
        id: 'n-legacy',
        messageId: 'm-md',
        anchorText:
          '## **Summary Heading**\nCheck the [docs](https://example.com) and call `init()` safely.',
      }),
      makeNote({
        id: 'n-chrome',
        messageId: 'm-md',
        anchorText:
          'Check the [docs](https://example.com) and call `init()` safely.\n```ts\ninit();\n```',
      }),
    ]);

    expect(count).toBe(2);
    const ranges = registry.get(NOTE_HIGHLIGHT_NAME)?.ranges ?? [];
    expect(ranges).toHaveLength(2);
    expect(ranges[0]?.toString()).toContain('Summary Heading');
    expect(ranges[1]?.toString()).toBe('Check the docs and call init() safely.');
  });

  it('highlights the exact repeated occurrence and reports matched/unmatched status without flagging virtualized turns', () => {
    document.body.innerHTML = `
      <article data-testid="conversation-turn-1">
        <div data-message-author-role="assistant" data-message-id="m-rep">
          <p id="p-first">Alpha retry policy one.</p>
          <p id="p-second">Beta retry policy two.</p>
        </div>
      </article>
    `;

    const statuses: Array<{ matchedIds: string[]; unmatchedIds: string[] }> = [];
    const count = applyNoteHighlights(
      document,
      [
        makeNote({
          id: 'n-second',
          messageId: 'm-rep',
          anchorText: 'retry policy',
          anchorOccurrence: 1,
          anchorPrefix: 'beta',
          anchorSuffix: 'two.',
        }),
        makeNote({
          id: 'n-missing',
          messageId: 'm-rep',
          anchorText: 'deleted phrase that no longer exists',
        }),
        makeNote({
          id: 'n-virtualized',
          messageId: 'm-offscreen',
          anchorText: 'offscreen phrase',
        }),
        makeNote({
          id: 'n-turn-level',
          messageId: 'm-rep',
          anchorText: null,
        }),
      ],
      (status) => statuses.push(status),
    );

    expect(count).toBe(1);
    const ranges = registry.get(NOTE_HIGHLIGHT_NAME)?.ranges ?? [];
    expect(ranges).toHaveLength(1);
    expect(ranges[0]?.startContainer.parentElement?.id).toBe('p-second');
    expect(statuses).toEqual([
      {
        matchedIds: ['n-second'],
        unmatchedIds: ['n-missing'],
      },
    ]);

    // Recovery when the previously missing text reappears in the rendered turn
    const extra = document.createElement('p');
    extra.textContent = 'Here is the deleted phrase that no longer exists again.';
    document.querySelector('[data-message-id="m-rep"]')!.appendChild(extra);

    const recoveryStatuses: Array<{ matchedIds: string[]; unmatchedIds: string[] }> = [];
    const recoveredCount = applyNoteHighlights(
      document,
      [
        makeNote({
          id: 'n-missing',
          messageId: 'm-rep',
          anchorText: 'deleted phrase that no longer exists',
          orphaned: true,
        }),
      ],
      (status) => recoveryStatuses.push(status),
    );

    expect(recoveredCount).toBe(1);
    expect(recoveryStatuses).toEqual([
      {
        matchedIds: ['n-missing'],
        unmatchedIds: [],
      },
    ]);
  });
});

describe('TurnDecorations component', () => {
  let registry: Map<string, FakeHighlight>;

  beforeEach(() => {
    renderTurns();
    registry = installHighlightMock();
    window.history.replaceState({}, '', '/c/conv-1');
    const db = createDefaultDb();
    db.bookmarks['bm-1'] = makeBookmark({ id: 'bm-1', conversationId: 'conv-1', messageId: 'm1' });
    db.bookmarks['bm-other'] = makeBookmark({
      id: 'bm-other',
      conversationId: 'conv-other',
      messageId: 'm2',
    });
    db.notes['note-1'] = makeNote({
      id: 'note-1',
      conversationId: 'conv-1',
      messageId: 'm2',
      anchorText: 'highlighted passage',
    });
    useDbStore.setState({ db, hydrated: true, error: null });
  });

  afterEach(() => {
    setLocale('en');
    vi.unstubAllGlobals();
    removeBookmarkBadges(document);
    clearNoteHighlights(document);
    uninstallHighlightMock();
    useDbStore.setState({ db: createDefaultDb(), hydrated: false, error: null });
  });

  it('applies decorations for the active conversation and cleans up on unmount', () => {
    const { unmount } = render(createElement(TurnDecorations));

    expect(badges()).toHaveLength(1);
    expect(badges()[0]?.getAttribute('data-anexo-for')).toBe('m1');
    expect(registry.get(NOTE_HIGHLIGHT_NAME)?.ranges).toHaveLength(1);

    unmount();
    expect(badges()).toHaveLength(0);
    expect(registry.has(NOTE_HIGHLIGHT_NAME)).toBe(false);
    expect(document.querySelectorAll(NOTE_HIGHLIGHT_STYLE_SELECTOR)).toHaveLength(0);
  });

  it('removes badges and highlights immediately when disabled in settings', () => {
    const { unmount } = render(createElement(TurnDecorations));
    expect(badges()).toHaveLength(1);
    expect(registry.has(NOTE_HIGHLIGHT_NAME)).toBe(true);

    act(() => {
      const prev = useDbStore.getState().db;
      useDbStore.getState().setDb({
        ...prev,
        revision: prev.revision + 1,
        settings: {
          ...prev.settings,
          features: {
            ...prev.settings.features,
            bookmarks: false,
            notes: false,
          },
        },
      });
    });

    expect(badges()).toHaveLength(0);
    expect(registry.has(NOTE_HIGHLIGHT_NAME)).toBe(false);
    expect(document.querySelectorAll(NOTE_HIGHLIGHT_STYLE_SELECTOR)).toHaveLength(0);
    unmount();
  });

  it('repaints bookmark badges immediately when settings.locale changes between en and zh-CN', () => {
    vi.stubGlobal('__ANEXO_E2E__', true);
    setLocale('en');
    const initialDb = useDbStore.getState().db;
    useDbStore.setState({
      db: {
        ...initialDb,
        settings: { ...initialDb.settings, locale: 'en' },
        bookmarks: {
          ...initialDb.bookmarks,
          'bm-2': makeBookmark({
            id: 'bm-2',
            conversationId: 'conv-1',
            messageId: 'm2',
            messageIndex: 1,
            role: 'assistant',
            preview: 'Assistant bookmark 1',
          }),
          'bm-3': makeBookmark({
            id: 'bm-3',
            conversationId: 'conv-1',
            messageId: 'm2',
            messageIndex: 1,
            role: 'assistant',
            preview: 'Assistant bookmark 2',
          }),
        },
      },
      hydrated: true,
      error: null,
    });

    const { unmount } = render(createElement(TurnDecorations));

    const findBadge = (key: string) =>
      badges().find((node) => node.getAttribute('data-anexo-for') === key);

    expect(findBadge('m1')?.getAttribute('aria-label')).toBe('Bookmarked');
    expect(findBadge('m1')?.shadowRoot?.querySelector('.label')?.textContent).toBe('Bookmarked');
    expect(findBadge('m2')?.getAttribute('aria-label')).toBe('Bookmarked (2)');
    expect(findBadge('m2')?.shadowRoot?.querySelector('.label')?.textContent).toBe(
      'Bookmarked (2)',
    );

    act(() => {
      setLocale('zh-CN');
      const prev = useDbStore.getState().db;
      useDbStore.getState().setDb({
        ...prev,
        revision: prev.revision + 1,
        settings: { ...prev.settings, locale: 'zh-CN' },
      });
    });

    expect(findBadge('m1')?.getAttribute('aria-label')).toBe('已收藏');
    expect(findBadge('m1')?.shadowRoot?.querySelector('.label')?.textContent).toBe('已收藏');
    expect(findBadge('m1')?.shadowRoot?.querySelector('.badge')?.getAttribute('title')).toBe(
      '已收藏: First user prompt',
    );
    expect(findBadge('m2')?.getAttribute('aria-label')).toBe('已收藏 (2)');
    expect(findBadge('m2')?.shadowRoot?.querySelector('.label')?.textContent).toBe('已收藏 (2)');
    expect(findBadge('m2')?.shadowRoot?.querySelector('.badge')?.getAttribute('title')).toBe(
      '已收藏 (2): Assistant bookmark 1',
    );

    act(() => {
      setLocale('en');
      const prev = useDbStore.getState().db;
      useDbStore.getState().setDb({
        ...prev,
        revision: prev.revision + 1,
        settings: { ...prev.settings, locale: 'en' },
      });
    });

    expect(findBadge('m1')?.getAttribute('aria-label')).toBe('Bookmarked');
    expect(findBadge('m1')?.shadowRoot?.querySelector('.label')?.textContent).toBe('Bookmarked');
    expect(findBadge('m2')?.getAttribute('aria-label')).toBe('Bookmarked (2)');
    expect(findBadge('m2')?.shadowRoot?.querySelector('.label')?.textContent).toBe(
      'Bookmarked (2)',
    );

    unmount();
  });
});

describe('applyCommand note/update orphan-only updatedAt preservation', () => {
  it('does not bump updatedAt when only orphaned changes, but bumps it on text edits', async () => {
    const { applyCommand } = await import('@/data/commands');
    const db = createDefaultDb(1_000);
    db.notes['n1'] = makeNote({
      id: 'n1',
      conversationId: 'conv-1',
      text: 'Original',
      createdAt: 1_000,
      updatedAt: 5_000,
      orphaned: false,
    });

    const orphanedDb = applyCommand(db, {
      kind: 'note/update',
      id: 'n1',
      patch: { orphaned: true },
    });
    expect(orphanedDb.notes['n1']?.orphaned).toBe(true);
    expect(orphanedDb.notes['n1']?.updatedAt).toBe(5_000);

    const editedDb = applyCommand(orphanedDb, {
      kind: 'note/update',
      id: 'n1',
      patch: { text: 'Edited note' },
    });
    expect(editedDb.notes['n1']?.text).toBe('Edited note');
    expect(editedDb.notes['n1']?.updatedAt).toBeGreaterThan(5_000);
  });
});
