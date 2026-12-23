// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TURN_TIME_SELECTOR,
  applyTurnTimestamps,
  formatTurnTime,
  removeTurnTimestamps,
} from '@/chatgpt/turn-timestamps';
import type { ConversationMessage } from '@/types/chatgpt';

const formatter = (createTime: number) => ({
  text: new Date(createTime).toISOString().slice(11, 16),
  title: new Date(createTime).toISOString(),
  dateTime: new Date(createTime).toISOString(),
});

function message(id: string, createTime: number | null, role: ConversationMessage['role']) {
  return { id, role, text: id, createTime };
}

function renderTurns(): void {
  document.body.innerHTML = `
    <article data-testid="conversation-turn-1">
      <div data-message-author-role="user" data-message-id="m1">first</div>
    </article>
    <article data-testid="conversation-turn-2">
      <div data-message-author-role="assistant" data-message-id="m2">second</div>
    </article>
  `;
}

function times(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(TURN_TIME_SELECTOR));
}

describe('formatTurnTime', () => {
  it('shows only the time for today and a date for older turns', () => {
    const createTime = new Date(2026, 7, 2, 14, 5).getTime();
    const today = new Date(2026, 7, 2, 18, 0).getTime();
    const older = new Date(2026, 7, 3, 9, 0).getTime();

    expect(formatTurnTime(createTime, today, 'en-US').text).toBe('14:05');
    expect(formatTurnTime(createTime, older, 'en-US').text).toBe('Aug 2, 14:05');
    expect(formatTurnTime(createTime, today, 'en-US').dateTime).toBe(
      new Date(createTime).toISOString(),
    );
  });
});

describe('applyTurnTimestamps', () => {
  beforeEach(() => {
    removeTurnTimestamps(document);
    renderTurns();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('adds one timestamp per rendered turn with a known time inside a closed shadow root', () => {
    const ts = Date.UTC(2026, 7, 2, 14, 5);
    applyTurnTimestamps(
      document,
      [message('m1', ts, 'user'), message('m2', null, 'assistant')],
      formatter,
    );

    const nodes = times();
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.closest('article')?.getAttribute('data-testid')).toBe('conversation-turn-1');
    expect(nodes[0]?.getAttribute('data-ax-role')).toBe('user');
    expect(nodes[0]?.getAttribute('data-ax-label')).toBe('14:05');
    expect(nodes[0]?.getAttribute('datetime')).toBe(new Date(ts).toISOString());
    expect(nodes[0]?.hasAttribute('title')).toBe(false);
    expect(nodes[0]?.shadowRoot).toBeNull();
    expect(nodes[0]?.textContent).toBe('');
  });

  it('attaches an open shadow root when __ANEXO_E2E__ is true and sets tooltip inside shadow DOM', () => {
    vi.stubGlobal('__ANEXO_E2E__', true);
    const ts = Date.UTC(2026, 7, 2, 14, 5);
    const updatedTs = Date.UTC(2026, 7, 2, 14, 6);

    applyTurnTimestamps(document, [message('m1', ts, 'user')], formatter);

    const node = times()[0]!;
    expect(node.shadowRoot?.mode).toBe('open');
    expect(node.hasAttribute('title')).toBe(false);
    expect(node.textContent).toBe('');
    expect(node.shadowRoot?.querySelector('time')?.textContent).toBe('14:05');
    expect(node.shadowRoot?.querySelector('time')?.getAttribute('title')).toBe(
      new Date(ts).toISOString(),
    );

    applyTurnTimestamps(document, [message('m1', updatedTs, 'user')], formatter);

    expect(node.shadowRoot?.querySelector('time')?.textContent).toBe('14:06');
    expect(node.shadowRoot?.querySelector('time')?.getAttribute('title')).toBe(
      new Date(updatedTs).toISOString(),
    );
    expect(node.textContent).toBe('');
  });

  it('repaints closed shadow timestamps on repeated passes without falling back to light-DOM textContent', () => {
    const firstTs = Date.UTC(2026, 7, 2, 14, 5);
    const secondTs = Date.UTC(2026, 7, 2, 14, 6);

    applyTurnTimestamps(document, [message('m1', firstTs, 'user')], formatter);
    applyTurnTimestamps(document, [message('m1', secondTs, 'user')], formatter);

    const nodes = times();
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.shadowRoot).toBeNull();
    expect(nodes[0]?.textContent).toBe('');
    expect(nodes[0]?.getAttribute('data-ax-label')).toBe('14:06');
    expect(nodes[0]?.getAttribute('datetime')).toBe(new Date(secondTs).toISOString());
    expect(nodes[0]?.hasAttribute('title')).toBe(false);
  });

  it('falls back to light-DOM textContent without host title when attachShadow throws', () => {
    vi.spyOn(HTMLElement.prototype, 'attachShadow').mockImplementation(() => {
      throw new Error('Shadow DOM unavailable');
    });

    applyTurnTimestamps(document, [message('m1', Date.UTC(2026, 7, 2, 14, 5), 'user')], formatter);

    const node = times()[0]!;
    expect(node.shadowRoot).toBeNull();
    expect(node.hasAttribute('title')).toBe(false);
    expect(node.textContent).toBe('14:05');
  });

  it('is idempotent across repeated passes', () => {
    const messages = [
      message('m1', 1_700_000_000_000, 'user'),
      message('m2', 1_700_000_060_000, 'assistant'),
    ];

    applyTurnTimestamps(document, messages, formatter);
    applyTurnTimestamps(document, messages, formatter);

    expect(times()).toHaveLength(2);
  });

  it('removes stale timestamps when a message disappears', () => {
    applyTurnTimestamps(
      document,
      [message('m1', 1_700_000_000_000, 'user'), message('m2', 1_700_000_060_000, 'assistant')],
      formatter,
    );
    applyTurnTimestamps(document, [message('m1', 1_700_000_000_000, 'user')], formatter);

    expect(times()).toHaveLength(1);
    expect(times()[0]?.getAttribute('data-ax-for')).toBe('m1');
  });

  it('falls back to the rendered turn order when an id is missing', () => {
    applyTurnTimestamps(
      document,
      [
        message('', Date.UTC(2026, 7, 2, 14, 5), 'user'),
        message('', Date.UTC(2026, 7, 2, 14, 6), 'assistant'),
      ],
      formatter,
    );

    const nodes = times();
    expect(nodes).toHaveLength(2);
    expect(nodes[1]?.closest('article')?.getAttribute('data-testid')).toBe('conversation-turn-2');
  });

  it('does not attach hidden virtualized messages to the wrong rendered turn', () => {
    applyTurnTimestamps(
      document,
      [
        message('hidden-0', 1_700_000_000_000, 'user'),
        message('m1', 1_700_000_060_000, 'user'),
        message('m2', 1_700_000_120_000, 'assistant'),
      ],
      formatter,
    );

    const nodes = times();
    expect(nodes).toHaveLength(2);
    expect(nodes.map((node) => node.getAttribute('data-ax-for'))).toEqual(['m1', 'm2']);
    const firstTurn = document.querySelector('[data-testid="conversation-turn-1"]')!;
    expect(firstTurn.querySelectorAll(TURN_TIME_SELECTOR)).toHaveLength(1);
  });

  it('skips intermediate tool-call assistant and tool messages when falling back to turn order', () => {
    document.body.innerHTML = `
      <article data-testid="conversation-turn-1">
        <div data-message-author-role="user">What is the weather?</div>
      </article>
      <article data-testid="conversation-turn-2">
        <div data-message-author-role="assistant">It is sunny and 22C.</div>
      </article>
    `;

    const messages: ConversationMessage[] = [
      {
        id: '',
        role: 'user',
        text: 'What is the weather?',
        createTime: Date.UTC(2026, 7, 2, 14, 1),
      },
      {
        id: '',
        role: 'assistant',
        recipient: 'web.search',
        text: '{"query":"weather"}',
        createTime: Date.UTC(2026, 7, 2, 14, 2),
      },
      {
        id: '',
        role: 'tool',
        toolName: 'web.search',
        text: 'Sunny 22C',
        createTime: Date.UTC(2026, 7, 2, 14, 3),
      },
      {
        id: '',
        role: 'assistant',
        recipient: 'all',
        text: 'It is sunny and 22C.',
        createTime: Date.UTC(2026, 7, 2, 14, 4),
      },
    ];

    const applied = applyTurnTimestamps(document, messages, formatter);

    expect(applied).toBe(2);
    const nodes = times();
    expect(nodes).toHaveLength(2);
    expect(nodes[0]?.closest('article')?.getAttribute('data-testid')).toBe('conversation-turn-1');
    expect(nodes[0]?.getAttribute('data-ax-label')).toBe('14:01');
    expect(nodes[1]?.closest('article')?.getAttribute('data-testid')).toBe('conversation-turn-2');
    expect(nodes[1]?.getAttribute('data-ax-label')).toBe('14:04');
  });

  it('clears every timestamp on demand', () => {
    applyTurnTimestamps(document, [message('m1', 1_700_000_000_000, 'user')], formatter);
    removeTurnTimestamps(document);

    expect(times()).toHaveLength(0);
  });
});
