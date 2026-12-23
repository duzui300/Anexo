// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
});
