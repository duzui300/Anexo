// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jumpToMessage, type JumpTarget } from '@/app/rail/jump';
import { appendTranscriptTurn, createTranscriptScroller } from '../helpers/test-harness';

function createScroller(options?: {
  overflowY?: string;
  clientHeight?: number;
  scrollHeight?: number;
  scrollTop?: number;
  className?: string;
}): HTMLDivElement {
  return createTranscriptScroller(options);
}

describe('jumpToMessage', () => {
  const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
  const originalRangeGetBoundingClientRect = Range.prototype.getBoundingClientRect;
  let scrollIntoViewMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    document.body.innerHTML = '';
    scrollIntoViewMock = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoViewMock as unknown as (
      arg?: boolean | ScrollIntoViewOptions,
    ) => void;
    Range.prototype.getBoundingClientRect = vi.fn(
      () =>
        ({
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          width: 0,
          height: 0,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect,
    );
  });

  afterEach(() => {
    document.body.innerHTML = '';
    HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    Range.prototype.getBoundingClientRect = originalRangeGetBoundingClientRect;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('direct message lookup by attribute', () => {
    it('finds a message by data-chatgpt-selection-message-id and flashes it', async () => {
      vi.useFakeTimers();
      document.body.innerHTML = `
        <article data-turn-key="turn-1">
          <div data-chatgpt-selection-message-id="msg-sel-1">Assistant answer</div>
        </article>
      `;
      const targetEl = document.querySelector<HTMLElement>(
        '[data-chatgpt-selection-message-id="msg-sel-1"]',
      )!;
      targetEl.style.outline = '1px dashed gray';

      const result = await jumpToMessage({
        messageId: 'msg-sel-1',
        index: 1,
        total: 2,
      });

      expect(result).toBe('found');
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewMock.mock.instances[0]).toBe(targetEl);
      expect(scrollIntoViewMock).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
      expect(targetEl.style.outline).toBe('2px solid #8b9d77');
      expect(targetEl.style.outlineOffset).toBe('4px');

      vi.advanceTimersByTime(1_600);
      expect(targetEl.style.outline).toBe('1px dashed gray');
    });

    it('finds a message by data-message-id and prefers inner bubble or content node', async () => {
      document.body.innerHTML = `
        <div data-message-id="msg-bubble">
          <div data-user-message-bubble="true">User bubble text</div>
        </div>
        <div data-message-id="msg-content">
          <div data-message-content="true">Assistant content text</div>
        </div>
        <div data-message-id="msg-host">Plain host text</div>
      `;

      const bubble = document.querySelector<HTMLElement>('[data-user-message-bubble="true"]')!;
      const content = document.querySelector<HTMLElement>('[data-message-content="true"]')!;
      const host = document.querySelector<HTMLElement>('[data-message-id="msg-host"]')!;

      expect(await jumpToMessage({ messageId: 'msg-bubble', index: 0, total: 3 })).toBe('found');
      expect(scrollIntoViewMock.mock.instances[0]).toBe(bubble);

      expect(await jumpToMessage({ messageId: 'msg-content', index: 1, total: 3 })).toBe('found');
      expect(scrollIntoViewMock.mock.instances[1]).toBe(content);

      expect(await jumpToMessage({ messageId: 'msg-host', index: 2, total: 3 })).toBe('found');
      expect(scrollIntoViewMock.mock.instances[2]).toBe(host);
    });

    it('finds a message by space-separated data-chatgpt-search-message-ids', async () => {
      document.body.innerHTML = `
        <div data-chatgpt-search-message-ids="user-1 asst-1">
          <div data-user-message-bubble="true">Prompt in search container</div>
        </div>
        <div data-chatgpt-search-message-ids="user-2 asst-2">
          <span>No bubble container</span>
        </div>
      `;

      const bubble = document.querySelector<HTMLElement>('[data-user-message-bubble="true"]')!;
      const secondContainer = document.querySelector<HTMLElement>(
        '[data-chatgpt-search-message-ids="user-2 asst-2"]',
      )!;

      expect(await jumpToMessage({ messageId: 'asst-1', index: 0, total: 4 })).toBe('found');
      expect(scrollIntoViewMock.mock.instances[0]).toBe(bubble);

      expect(await jumpToMessage({ messageId: 'asst-2', index: 3, total: 4 })).toBe('found');
      expect(scrollIntoViewMock.mock.instances[1]).toBe(secondContainer);
    });

    it('falls back to data-turn-key when more specific attributes are absent', async () => {
      document.body.innerHTML = `
        <article data-turn-key="turn-only-1">Turn body</article>
      `;
      const turn = document.querySelector<HTMLElement>('[data-turn-key="turn-only-1"]')!;

      const result = await jumpToMessage({
        messageId: 'turn-only-1',
        index: 0,
        total: 1,
      });

      expect(result).toBe('found');
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewMock.mock.instances[0]).toBe(turn);
    });
  });

  describe('fallback text matching with markdown stripping', () => {
    it('strips markdown syntax from previews to match rendered text', async () => {
      document.body.innerHTML = `
        <article data-turn-key="t1">
          <div data-chatgpt-selection-message-id="m1">
            <h3>Release Checklist</h3>
            <p>Review the deployment guide and run npm test before shipping today</p>
          </div>
        </article>
      `;
      const assistantEl = document.querySelector<HTMLElement>(
        '[data-chatgpt-selection-message-id="m1"]',
      )!;

      const target: JumpTarget = {
        index: 0,
        total: 1,
        role: 'assistant',
        preview:
          '### **Release Checklist**\nReview the [deployment guide](https://example.com/deploy) and run `npm test` before *shipping* today',
      };

      expect(await jumpToMessage(target)).toBe('found');
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewMock.mock.instances[0]).toBe(assistantEl);
    });

    it('strips fenced code headers, images, and HTML tags when matching', async () => {
      document.body.innerHTML = `
        <article data-turn-key="t1">
          <div data-chatgpt-selection-message-id="m1">
            Architecture diagram const ready = true;
          </div>
        </article>
      `;
      const assistantEl = document.querySelector<HTMLElement>(
        '[data-chatgpt-selection-message-id="m1"]',
      )!;

      const target: JumpTarget = {
        index: 0,
        total: 1,
        preview:
          '![Architecture diagram](https://example.com/a.png)\n```ts\nconst ready = true;\n```<br/>',
      };

      expect(await jumpToMessage(target)).toBe('found');
      expect(scrollIntoViewMock.mock.instances[0]).toBe(assistantEl);
    });

    it('filters candidates by role and supports proportional matching for duplicate previews', async () => {
      document.body.innerHTML = `
        <div data-chatgpt-search-message-ids="u1">
          <div data-user-message-bubble="true">Repeated message content here for matching</div>
        </div>
        <div data-chatgpt-selection-message-id="a1">
          Repeated message content here for matching
        </div>
        <div data-chatgpt-selection-message-id="a2">
          Repeated message content here for matching
        </div>
      `;
      const userContainer = document.querySelector<HTMLElement>(
        '[data-chatgpt-search-message-ids="u1"]',
      )!;
      const secondAssistant = document.querySelector<HTMLElement>(
        '[data-chatgpt-selection-message-id="a2"]',
      )!;

      expect(
        await jumpToMessage({
          index: 0,
          total: 3,
          role: 'user',
          preview: 'Repeated message content here for matching',
        }),
      ).toBe('found');
      expect(scrollIntoViewMock.mock.instances[0]).toBe(userContainer);

      expect(
        await jumpToMessage({
          index: 2,
          total: 3,
          role: 'assistant',
          preview: 'Repeated message content here for matching',
        }),
      ).toBe('found');
      expect(scrollIntoViewMock.mock.instances[1]).toBe(secondAssistant);
    });

    it('matches merged assistant message by unique text when messageId is absent from DOM', async () => {
      document.body.innerHTML = `
        <div data-chatgpt-selection-message-id="a-primary">
          First part of the merged response. Unique second segment explaining the retry policy details
        </div>
        <div data-chatgpt-selection-message-id="a-other">
          Completely unrelated answer about styling.
        </div>
      `;
      const mergedEl = document.querySelector<HTMLElement>(
        '[data-chatgpt-selection-message-id="a-primary"]',
      )!;

      expect(
        await jumpToMessage({
          messageId: 'a-merged-missing-id',
          index: 1,
          total: 2,
          role: 'assistant',
          preview: '**Unique second segment** explaining the `retry policy` details',
        }),
      ).toBe('found');
      expect(scrollIntoViewMock.mock.instances[0]).toBe(mergedEl);
    });

    it('refuses ambiguous text fallback when messageId is missing and ID attributes exist in DOM', async () => {
      document.body.innerHTML = `
        <div data-chatgpt-selection-message-id="a1">Identical assistant reply with enough characters</div>
        <div data-chatgpt-selection-message-id="a2">Identical assistant reply with enough characters</div>
      `;

      const result = await jumpToMessage(
        {
          messageId: 'non-existent-id',
          index: 0,
          total: 2,
          role: 'assistant',
          preview: 'Identical assistant reply with enough characters',
        },
        { waitForDomMs: 0 },
      );

      expect(result).toBe('not_found');
      expect(scrollIntoViewMock).not.toHaveBeenCalled();
    });

    it('matches text-fallback jumps on legacy data-message-author-role threads by role', async () => {
      document.body.innerHTML = `
        <article data-testid="conversation-turn-1">
          <div data-message-author-role="user" data-message-id="legacy-u1">
            Shared phrasing for legacy turn role disambiguation
          </div>
        </article>
        <article data-testid="conversation-turn-2">
          <div data-message-author-role="assistant" data-message-id="legacy-a1">
            Shared phrasing for legacy turn role disambiguation
          </div>
        </article>
      `;
      const legacyUser = document.querySelector<HTMLElement>('[data-message-id="legacy-u1"]')!;
      const legacyAssistant = document.querySelector<HTMLElement>('[data-message-id="legacy-a1"]')!;

      expect(
        await jumpToMessage({
          index: 0,
          total: 2,
          role: 'user',
          preview: 'Shared phrasing for legacy turn role disambiguation',
        }),
      ).toBe('found');
      expect(scrollIntoViewMock.mock.instances[0]).toBe(legacyUser);

      expect(
        await jumpToMessage({
          index: 1,
          total: 2,
          role: 'assistant',
          preview: 'Shared phrasing for legacy turn role disambiguation',
        }),
      ).toBe('found');
      expect(scrollIntoViewMock.mock.instances[1]).toBe(legacyAssistant);
    });

    it('matches text-fallback jumps on bare modern user bubbles without search-message-ids', async () => {
      document.body.innerHTML = `
        <article data-turn-key="user-2">
          <div data-user-message-bubble="true">Bare modern user bubble question without wrapper</div>
          <div data-dil-message-id="asst-2">Bare modern user bubble question without wrapper</div>
        </article>
      `;
      const bareBubble = document.querySelector<HTMLElement>('[data-user-message-bubble="true"]')!;

      expect(
        await jumpToMessage({
          index: 0,
          total: 2,
          role: 'user',
          preview: 'Bare modern user bubble question without wrapper',
        }),
      ).toBe('found');
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewMock.mock.instances[0]).toBe(bareBubble);
    });
  });

  describe('stale jump cancellation', () => {
    it('cancels an in-flight jump when a newer jumpToMessage call starts', async () => {
      vi.useFakeTimers();
      const scroller = createScroller({ clientHeight: 600, scrollHeight: 3000 });
      const newerTarget = document.createElement('div');
      newerTarget.setAttribute('data-chatgpt-selection-message-id', 'msg-newer');
      newerTarget.textContent = 'Newer target already mounted';
      scroller.appendChild(newerTarget);

      // First jump cannot find 'msg-older' directly, so it starts scrolling and awaiting sleep(350).
      const olderJumpPromise = jumpToMessage({
        messageId: 'msg-older',
        index: 0,
        total: 10,
      });

      // While the first jump is suspended, a newer jump starts and completes immediately.
      const newerJumpResult = await jumpToMessage({
        messageId: 'msg-newer',
        index: 9,
        total: 10,
      });

      // Even if the older message mounts before the first timer fires, the stale jump must abort.
      const olderTarget = document.createElement('div');
      olderTarget.setAttribute('data-chatgpt-selection-message-id', 'msg-older');
      olderTarget.textContent = 'Older target mounted late';
      scroller.appendChild(olderTarget);

      await vi.advanceTimersByTimeAsync(350);
      const olderJumpResult = await olderJumpPromise;

      expect(newerJumpResult).toBe('found');
      expect(olderJumpResult).toBe('superseded');
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewMock.mock.instances[0]).toBe(newerTarget);
    });
  });

  describe('DOM readiness wait and graceful not_found return', () => {
    it('waits for late thread scroll container and target hydration before resolving found', async () => {
      vi.useFakeTimers();

      const jumpPromise = jumpToMessage({
        messageId: 'hydrated-msg',
        index: 0,
        total: 2,
      });

      // Hydrate the scroller and message after jumpToMessage starts waiting.
      await vi.advanceTimersByTimeAsync(200);
      const scroller = createScroller({ clientHeight: 600, scrollHeight: 2400 });
      const { messageEl } = appendTranscriptTurn(scroller, {
        turnKey: 'turn-hydrated',
        selectionMessageId: 'hydrated-msg',
        text: 'Hydrated message',
      });

      await vi.runAllTimersAsync();
      expect(await jumpPromise).toBe('found');
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewMock.mock.instances[0]).toBe(messageEl);
    });

    it('returns superseded immediately when a newer jump or abort signal cancels a DOM readiness wait', async () => {
      vi.useFakeTimers();
      const controller = new AbortController();

      const abortedPromise = jumpToMessage(
        { messageId: 'missing-1', index: 0, total: 2 },
        { signal: controller.signal },
      );
      controller.abort();
      expect(await abortedPromise).toBe('superseded');

      const waitingPromise = jumpToMessage({ messageId: 'missing-2', index: 0, total: 2 });
      const scroller = createScroller({ clientHeight: 600, scrollHeight: 2400 });
      const { messageEl } = appendTranscriptTurn(scroller, {
        turnKey: 'turn-2',
        selectionMessageId: 'target-2',
        text: 'Second target',
      });
      const secondOutcome = await jumpToMessage({ messageId: 'target-2', index: 1, total: 2 });

      expect(secondOutcome).toBe('found');
      expect(await waitingPromise).toBe('superseded');
      expect(scrollIntoViewMock.mock.instances[0]).toBe(messageEl);
    });

    it('returns not_found after bounded wait when neither target nor scroller exists', async () => {
      vi.useFakeTimers();
      const jumpPromise = jumpToMessage({
        messageId: 'missing-id',
        index: 0,
        total: 5,
        preview: 'Some missing message preview text',
      });

      await vi.runAllTimersAsync();
      expect(await jumpPromise).toBe('not_found');
      expect(scrollIntoViewMock).not.toHaveBeenCalled();
    });

    it('returns not_found when scroller container is not scrollable or too short', async () => {
      vi.useFakeTimers();
      createScroller({ overflowY: 'visible', clientHeight: 600, scrollHeight: 2400 });
      createScroller({ overflowY: 'auto', clientHeight: 150, scrollHeight: 2400 });

      const jumpPromise = jumpToMessage({
        messageId: 'missing-id',
        index: 0,
        total: 5,
      });

      await vi.runAllTimersAsync();
      expect(await jumpPromise).toBe('not_found');
      expect(scrollIntoViewMock).not.toHaveBeenCalled();
    });

    it('returns not_found and restores initial scrollTop when target never mounts', async () => {
      vi.useFakeTimers();
      const scroller = createScroller({
        clientHeight: 600,
        scrollHeight: 2400,
        scrollTop: 500,
      });

      const jumpPromise = jumpToMessage({
        messageId: 'never-mounted',
        index: 0,
        total: 5,
      });

      await vi.runAllTimersAsync();

      expect(await jumpPromise).toBe('not_found');
      expect(scroller.scrollTop).toBe(500);
      expect(scrollIntoViewMock).not.toHaveBeenCalled();
    });
  });

  describe('flash fallback and progressive loading', () => {
    it('flashes the closest data-turn-key ancestor when the target height is zero', async () => {
      document.body.innerHTML = `
        <article id="turn" data-turn-key="u1">
          <div id="zero-node" data-chatgpt-selection-message-id="a1">Hidden wrapper</div>
        </article>
      `;
      const turn = document.getElementById('turn')!;
      const zeroNode = document.getElementById('zero-node')!;
      Object.defineProperty(turn, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({ height: 120 }),
      });
      Object.defineProperty(zeroNode, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({ height: 0 }),
      });

      expect(await jumpToMessage({ messageId: 'a1', index: 0, total: 1 })).toBe('found');
      expect(turn.style.outline).toBe('2px solid #8b9d77');
      expect(zeroNode.style.outline).toBe('');
    });

    it('discovers the thread scroll container and loads virtualized messages progressively', async () => {
      vi.useFakeTimers();
      const scroller = createScroller({ clientHeight: 400, scrollHeight: 2000 });
      const existingTurn = document.createElement('article');
      existingTurn.setAttribute('data-turn-key', 'u1');
      const existingMsg = document.createElement('div');
      existingMsg.setAttribute('data-chatgpt-selection-message-id', 'a1');
      existingMsg.textContent = 'Loaded turn';
      existingTurn.appendChild(existingMsg);
      scroller.appendChild(existingTurn);

      const pending = jumpToMessage({ messageId: 'late-a2', index: 0, total: 10 });

      await vi.advanceTimersByTimeAsync(350);
      const lateTurn = document.createElement('article');
      lateTurn.setAttribute('data-turn-key', 'u2');
      const lateMsg = document.createElement('div');
      lateMsg.setAttribute('data-chatgpt-selection-message-id', 'late-a2');
      lateMsg.textContent = 'Lazily loaded reply';
      lateTurn.appendChild(lateMsg);
      scroller.appendChild(lateTurn);

      await vi.advanceTimersByTimeAsync(300);
      expect(await pending).toBe('found');
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewMock.mock.instances[0]).toBe(lateMsg);
    });

    it('detects newly mounted legacy turns during progressive loading via getThreadDomSignal', async () => {
      vi.useFakeTimers();
      const scroller = createScroller({ clientHeight: 400, scrollHeight: 2000 });
      const existingTurn = document.createElement('article');
      existingTurn.setAttribute('data-testid', 'conversation-turn-1');
      const existingMsg = document.createElement('div');
      existingMsg.setAttribute('data-message-author-role', 'user');
      existingMsg.setAttribute('data-message-id', 'legacy-u1');
      existingMsg.textContent = 'Initial legacy prompt';
      existingTurn.appendChild(existingMsg);
      scroller.appendChild(existingTurn);

      const pending = jumpToMessage({
        index: 0,
        total: 10,
        role: 'assistant',
        preview: 'Lazily loaded legacy assistant response',
      });

      await vi.advanceTimersByTimeAsync(350);
      const lateTurn = document.createElement('article');
      lateTurn.setAttribute('data-testid', 'conversation-turn-2');
      const lateMsg = document.createElement('div');
      lateMsg.setAttribute('data-message-author-role', 'assistant');
      lateMsg.setAttribute('data-message-id', 'legacy-a2');
      lateMsg.textContent = 'Lazily loaded legacy assistant response';
      lateTurn.appendChild(lateMsg);
      scroller.appendChild(lateTurn);

      await vi.advanceTimersByTimeAsync(300);
      expect(await pending).toBe('found');
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewMock.mock.instances[0]).toBe(lateMsg);
    });

    it('matches long previews (>240 chars) via multi-slice needles and scrolls range inside scroller', async () => {
      vi.useFakeTimers();
      const scroller = createScroller({ clientHeight: 500, scrollHeight: 3000, scrollTop: 100 });
      Object.defineProperty(scroller, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({
          top: 50,
          bottom: 550,
          height: 500,
          left: 0,
          right: 600,
          width: 600,
          x: 0,
          y: 50,
          toJSON: () => ({}),
        }),
      });

      const prefix = 'Introductory context for range match '.repeat(5);
      const uniqueTail =
        'Unique tail segment for long preview range scrolling verification '.repeat(5);
      const { messageEl } = appendTranscriptTurn(scroller, {
        turnKey: 'long-turn',
        selectionMessageId: 'msg-long',
        html: `<p>${prefix} ${uniqueTail}</p>`,
      });
      const paragraph = messageEl.querySelector('p')!;

      Range.prototype.getBoundingClientRect = vi.fn(
        () =>
          ({
            top: 420,
            left: 0,
            right: 400,
            bottom: 460,
            width: 400,
            height: 40,
            x: 0,
            y: 420,
            toJSON: () => ({}),
          }) as DOMRect,
      );

      // Preview > 240 chars exercises multi-slice needlesFor() and findRange() scroller.scrollTo().
      const result = await jumpToMessage({
        index: 0,
        total: 1,
        role: 'assistant',
        preview: `${prefix} ${uniqueTail}`,
      });

      expect(result).toBe('found');
      expect(scroller.scrollTo).toHaveBeenCalledWith({
        top: 330,
        behavior: 'smooth',
      });
      expect(paragraph.style.outline).toBe('2px solid #8b9d77');

      // Overlapping flash preserves the original outline after the second timer finishes
      vi.advanceTimersByTime(800);
      await jumpToMessage({ messageId: 'msg-long', index: 0, total: 1 });
      vi.advanceTimersByTime(1_600);
      expect(paragraph.style.outline).toBe('');
      expect(messageEl.style.outline).toBe('');
    });

    it('scrolls the matched text block into view when range has height and no scroller exists', async () => {
      appendTranscriptTurn(document.body, {
        turnKey: 'block-turn',
        selectionMessageId: 'msg-block',
        html: '<p>Exact paragraph snippet that should be scrolled directly into view</p>',
      });
      const paragraph = document.querySelector<HTMLElement>('p')!;
      Range.prototype.getBoundingClientRect = vi.fn(
        () =>
          ({
            top: 200,
            left: 0,
            right: 300,
            bottom: 224,
            width: 300,
            height: 24,
            x: 0,
            y: 200,
            toJSON: () => ({}),
          }) as DOMRect,
      );

      const result = await jumpToMessage({
        index: 0,
        total: 1,
        role: 'assistant',
        preview: 'Exact paragraph snippet that should be scrolled directly into view',
      });

      expect(result).toBe('found');
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewMock.mock.instances[0]).toBe(paragraph);
      expect(paragraph.style.outline).toBe('2px solid #8b9d77');
    });

    it('locates and flashes the exact block for passages with adjacent inline markup', async () => {
      appendTranscriptTurn(document.body, {
        turnKey: 'inline-turn',
        selectionMessageId: 'msg-inline',
        html: '<p>Intro paragraph.</p><p id="target-p">Use <code>applyNoteHighlights(doc)</code>.</p>',
      });
      const targetParagraph = document.getElementById('target-p')!;
      Range.prototype.getBoundingClientRect = vi.fn(
        () =>
          ({
            top: 240,
            left: 0,
            right: 320,
            bottom: 264,
            width: 320,
            height: 24,
            x: 0,
            y: 240,
            toJSON: () => ({}),
          }) as DOMRect,
      );

      const result = await jumpToMessage({
        index: 0,
        total: 1,
        role: 'assistant',
        preview: 'Use `applyNoteHighlights(doc)`.',
      });

      expect(result).toBe('found');
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewMock.mock.instances[0]).toBe(targetParagraph);
      expect(targetParagraph.style.outline).toBe('2px solid #8b9d77');
    });

    it('handles large pathological Markdown and unclosed angle-bracket previews without stalling', async () => {
      const malformedTail = `${'!['.repeat(10_000)}${'<a'.repeat(10_000)}${' '.repeat(10_000)}`;
      const uniquePrefix = 'Unique leading sentence for bounded plainNeedle matching';
      document.body.innerHTML = `
        <article data-turn-key="t-redos">
          <div data-chatgpt-selection-message-id="m-redos">
            <p>${uniquePrefix}</p>
          </div>
        </article>
      `;

      const start = performance.now();
      const result = await jumpToMessage(
        {
          index: 0,
          total: 1,
          role: 'assistant',
          preview: `${uniquePrefix} ${malformedTail}`,
        },
        { waitForDomMs: 0 },
      );
      const elapsedMs = performance.now() - start;

      expect(result).toBe('not_found');
      expect(elapsedMs).toBeLessThan(250);
    });

    it('scrolls to and flashes the exact repeated occurrence inside a message resolved by messageId', async () => {
      appendTranscriptTurn(document.body, {
        turnKey: 'repeat-turn',
        selectionMessageId: 'msg-repeat',
        html: '<p id="occ-1">First note about rate limits in alpha.</p><p id="occ-2">Second note about rate limits in beta.</p>',
      });
      const secondParagraph = document.getElementById('occ-2')!;
      Range.prototype.getBoundingClientRect = vi.fn(
        () =>
          ({
            top: 320,
            left: 0,
            right: 320,
            bottom: 344,
            width: 320,
            height: 24,
            x: 0,
            y: 320,
            toJSON: () => ({}),
          }) as DOMRect,
      );

      const result = await jumpToMessage({
        messageId: 'msg-repeat',
        index: 0,
        total: 1,
        role: 'assistant',
        preview: 'rate limits',
        anchorOccurrence: 1,
        anchorPrefix: 'second note about',
        anchorSuffix: 'in beta.',
      });

      expect(result).toBe('found');
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewMock.mock.instances[0]).toBe(secondParagraph);
      expect(secondParagraph.style.outline).toBe('2px solid #8b9d77');
    });

    it('flashes the message container for messageId jumps with preview when no anchor disambiguation options are set', async () => {
      const { messageEl } = appendTranscriptTurn(document.body, {
        turnKey: 'turn-plain-preview',
        selectionMessageId: 'msg-plain-preview',
        html: '<p id="inner-p">How should I structure local-first bookmarks?</p>',
      });
      const innerParagraph = document.getElementById('inner-p')!;
      Range.prototype.getBoundingClientRect = vi.fn(
        () =>
          ({
            top: 200,
            left: 0,
            right: 320,
            bottom: 224,
            width: 320,
            height: 24,
            x: 0,
            y: 200,
            toJSON: () => ({}),
          }) as DOMRect,
      );

      const result = await jumpToMessage({
        messageId: 'msg-plain-preview',
        index: 0,
        total: 1,
        role: 'user',
        preview: 'How should I structure local-first bookmarks?',
      });

      expect(result).toBe('found');
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewMock.mock.instances[0]).toBe(messageEl);
      expect(messageEl.style.outline).toBe('2px solid #8b9d77');
      expect(innerParagraph.style.outline).toBe('');
    });

    it('scrolls to and flashes the matching passage for legacy anchored notes with anchorText alone', async () => {
      const { messageEl } = appendTranscriptTurn(document.body, {
        turnKey: 'legacy-anchor-turn',
        selectionMessageId: 'msg-legacy-anchor',
        html: '<p id="intro-p">Opening summary paragraph.</p><p id="legacy-target-p">Important caveat about exponential backoff.</p>',
      });
      const targetParagraph = document.getElementById('legacy-target-p')!;
      Range.prototype.getBoundingClientRect = vi.fn(
        () =>
          ({
            top: 260,
            left: 0,
            right: 320,
            bottom: 284,
            width: 320,
            height: 24,
            x: 0,
            y: 260,
            toJSON: () => ({}),
          }) as DOMRect,
      );

      const result = await jumpToMessage({
        messageId: 'msg-legacy-anchor',
        index: 0,
        total: 1,
        role: 'assistant',
        preview: 'Opening summary paragraph.',
        anchorText: 'exponential backoff',
      });

      expect(result).toBe('found');
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewMock.mock.instances[0]).toBe(targetParagraph);
      expect(targetParagraph.style.outline).toBe('2px solid #8b9d77');
      expect(messageEl.style.outline).toBe('');
    });

    it('uses explicit anchorText with disambiguation options for repeated passages', async () => {
      appendTranscriptTurn(document.body, {
        turnKey: 'repeat-anchor-turn',
        selectionMessageId: 'msg-repeat-anchor',
        html: '<p id="rep-1">First mention of idempotency keys.</p><p id="rep-2">Second mention of idempotency keys in retries.</p>',
      });
      const secondParagraph = document.getElementById('rep-2')!;
      Range.prototype.getBoundingClientRect = vi.fn(
        () =>
          ({
            top: 340,
            left: 0,
            right: 320,
            bottom: 364,
            width: 320,
            height: 24,
            x: 0,
            y: 340,
            toJSON: () => ({}),
          }) as DOMRect,
      );

      const result = await jumpToMessage({
        messageId: 'msg-repeat-anchor',
        index: 0,
        total: 1,
        role: 'assistant',
        preview: 'unrelated preview',
        anchorText: 'idempotency keys',
        anchorOccurrence: 1,
        anchorPrefix: 'second mention of',
        anchorSuffix: 'in retries.',
      });

      expect(result).toBe('found');
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewMock.mock.instances[0]).toBe(secondParagraph);
      expect(secondParagraph.style.outline).toBe('2px solid #8b9d77');
    });

    it('uses anchorText in findByText when messageId is absent', async () => {
      appendTranscriptTurn(document.body, {
        turnKey: 'text-anchor-turn',
        selectionMessageId: 'msg-text-anchor',
        html: '<p id="text-p1">Overview paragraph.</p><p id="text-p2">Specific anchored passage that uniquely identifies this response.</p>',
      });
      const targetParagraph = document.getElementById('text-p2')!;
      Range.prototype.getBoundingClientRect = vi.fn(
        () =>
          ({
            top: 280,
            left: 0,
            right: 320,
            bottom: 304,
            width: 320,
            height: 24,
            x: 0,
            y: 280,
            toJSON: () => ({}),
          }) as DOMRect,
      );

      const result = await jumpToMessage({
        index: 0,
        total: 1,
        role: 'assistant',
        anchorText: 'Specific anchored passage that uniquely identifies this response.',
      });

      expect(result).toBe('found');
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewMock.mock.instances[0]).toBe(targetParagraph);
      expect(targetParagraph.style.outline).toBe('2px solid #8b9d77');
    });
  });
});
