// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as selectorsBarrel from '../../src/chatgpt/selectors';
import {
  TURN_SELECTOR,
  escapeCssAttribute,
  findClosestTurnKey,
  findHeaderShareButton,
  findMessageElementById,
  findMessageHost,
  findThreadScrollContainer,
  findTurnContainer,
  getAssistantContent,
  getComposer,
  getConversationId,
  getConversationTurns,
  getJumpTextCandidates,
  getMessageId,
  getMessageNodes,
  getMessageRole,
  getSidebarMount,
  getThreadDomSignal,
  getTurnElements,
  getTurnIndex,
  hasMessageIdAttributes,
  indexMessageElementsById,
  isVisible,
  probeCapabilities,
} from '../../src/chatgpt/selectors';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('getConversationId', () => {
  it('reads the path id', () => {
    expect(getConversationId('https://chatgpt.com/c/abc-123')).toBe('abc-123');
  });

  it('falls back to the hash', () => {
    expect(getConversationId('https://chatgpt.com/?conversation=conv-9')).toBe('conv-9');
  });

  it('returns null for a new chat', () => {
    expect(getConversationId('https://chatgpt.com/')).toBeNull();
  });

  it('ignores the temporary local chat id used before the first message', () => {
    expect(
      getConversationId(
        'https://chatgpt.com/c/local-chatgpt%3Ae74d477d-0c25-49d6-9809-4907a11171a4',
      ),
    ).toBeNull();
    expect(getConversationId('https://chatgpt.com/c/local-chatgpt')).toBeNull();
  });

  it('decodes ids with escaped characters', () => {
    expect(getConversationId('https://chatgpt.com/c/a%3Ab')).toBe('a:b');
  });

  it('does not treat unrelated hash parameters as a conversation id', () => {
    expect(getConversationId('https://chatgpt.com/#topic=foo')).toBeNull();
    expect(getConversationId('https://chatgpt.com/#section=c')).toBeNull();
    expect(getConversationId('https://chatgpt.com/#conversation=conv-9')).toBe('conv-9');
    expect(getConversationId('https://chatgpt.com/#/chat?c=conv-10')).toBe('conv-10');
  });
});

describe('getSidebarMount', () => {
  it('prefers the legacy #history list', () => {
    document.body.innerHTML = '<nav id="history"></nav>';
    const mount = getSidebarMount();
    expect(mount?.dock).toBe('history');
    expect(mount?.parent.id).toBe('history');
    expect(mount?.after).toBeNull();
  });

  it('mounts at the top of the history list inside #ds-sidebar', () => {
    document.body.innerHTML = `
      <aside id="ds-sidebar" aria-label="侧边栏">
        <div>
          <div data-testid="header"></div>
          <nav aria-label="Chat history"></nav>
        </div>
      </aside>
    `;
    const mount = getSidebarMount();
    expect(mount?.dock).toBe('history');
    expect(mount?.parent).toBe(document.querySelector('nav[aria-label="Chat history"]'));
    expect(mount?.after).toBeNull();
  });

  it('falls back to a localized chat history nav', () => {
    document.body.innerHTML = '<div id="wrap"><nav aria-label="聊天记录"></nav></div>';
    const mount = getSidebarMount();
    expect(mount?.dock).toBe('nav');
    expect(mount?.parent).toBe(document.querySelector('nav'));
    expect(mount?.after).toBeNull();
  });

  it('shares both 历史记录 and 聊天 labels between #ds-sidebar and standalone nav', () => {
    document.body.innerHTML = `
      <aside id="ds-sidebar">
        <nav aria-label="历史记录"></nav>
      </aside>
    `;
    const insideSidebar = getSidebarMount();
    expect(insideSidebar?.dock).toBe('history');
    expect(insideSidebar?.parent).toBe(document.querySelector('nav'));

    document.body.innerHTML = '<div><nav aria-label="聊天"></nav></div>';
    const standalone = getSidebarMount();
    expect(standalone?.dock).toBe('nav');
    expect(standalone?.parent).toBe(document.querySelector('nav'));
  });

  it('falls back to a scrollable region inside #ds-sidebar when no labeled nav exists', () => {
    document.body.innerHTML = `
      <aside id="ds-sidebar">
        <div id="non-scrollable" style="overflow-y: hidden"></div>
        <div id="too-small" style="overflow-y: auto"></div>
        <section id="scroll-list" style="overflow-y: scroll"></section>
      </aside>
    `;
    const nonScrollable = document.getElementById('non-scrollable')!;
    const tooSmall = document.getElementById('too-small')!;
    const scrollList = document.getElementById('scroll-list')!;
    vi.spyOn(nonScrollable, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 260, 400));
    vi.spyOn(tooSmall, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 120, 100));
    vi.spyOn(scrollList, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 240, 320));

    const mount = getSidebarMount();
    expect(mount?.dock).toBe('history');
    expect(mount?.parent).toBe(scrollList);
    expect(mount?.after).toBeNull();
  });

  it('returns null when no sidebar exists', () => {
    document.body.innerHTML = '<main></main>';
    expect(getSidebarMount()).toBeNull();
  });
});

describe('escapeCssAttribute and TURN_SELECTOR', () => {
  it('exports the canonical conversation turn selector', () => {
    expect(TURN_SELECTOR).toBe('[data-testid^="conversation-turn-"]');
  });

  it('escapes quotes, backslashes, and closing brackets when CSS.escape is unavailable', () => {
    const originalCss = globalThis.CSS;
    vi.stubGlobal('CSS', undefined);
    try {
      expect(escapeCssAttribute('msg"a\\b]c')).toBe('msg\\"a\\\\b\\]c');
    } finally {
      vi.stubGlobal('CSS', originalCss);
    }
  });

  it('delegates to CSS.escape when available', () => {
    const escape = vi.fn((value: string) => `escaped:${value}`);
    const originalCss = globalThis.CSS;
    vi.stubGlobal('CSS', { escape });
    try {
      expect(escapeCssAttribute('id-1')).toBe('escaped:id-1');
      expect(escape).toHaveBeenCalledWith('id-1');
    } finally {
      vi.stubGlobal('CSS', originalCss);
    }
  });
});

describe('message helpers', () => {
  it('reads stable ids and roles', () => {
    document.body.innerHTML = `
      <div data-testid="conversation-turn-3">
        <div data-message-author-role="assistant" data-message-id="msg-1"></div>
      </div>
    `;
    const node = document.querySelector('[data-message-id]')!;
    expect(getMessageId(node)).toBe('msg-1');
    expect(getMessageRole(node)).toBe('assistant');
    expect(getTurnIndex(node)).toBe(2);
  });

  it('supports data-message-uuid', () => {
    document.body.innerHTML =
      '<div data-message-author-role="user" data-message-uuid="uuid-1"></div>';
    const node = document.querySelector('[data-message-uuid]')!;
    expect(getMessageId(node)).toBe('uuid-1');
  });

  it('falls back past empty message id attributes', () => {
    document.body.innerHTML = `
      <div data-message-author-role="assistant" data-message-id="" data-message-uuid="uuid-2"></div>
      <div data-message-author-role="user" data-message-id="" id="stable-message-id-123"></div>
    `;
    const nodes = document.querySelectorAll('[data-message-author-role]');
    expect(getMessageId(nodes[0]!)).toBe('uuid-2');
    expect(getMessageId(nodes[1]!)).toBe('stable-message-id-123');
  });

  it('falls back past empty role attributes', () => {
    document.body.innerHTML =
      '<div data-message-author-role="" data-author-role="assistant"></div>';
    expect(getMessageRole(document.querySelector('div')!)).toBe('assistant');
  });

  it('includes user nodes from the search-unit fallback markup', () => {
    document.body.innerHTML = '<div data-chatgpt-search-unit-key="conv:user"><p>question</p></div>';
    const nodes = getMessageNodes();
    expect(nodes).toHaveLength(1);
    expect(getMessageRole(nodes[0]!)).toBe('user');
  });

  it('supports modern ChatGPT message attributes in getMessageId, getMessageRole, and getMessageNodes', () => {
    document.body.innerHTML = `
      <article data-turn-key="user-1">
        <div data-chatgpt-search-message-ids="user-1 user-1b">
          <div data-user-message-bubble="true">Hello</div>
        </div>
        <div data-chatgpt-selection-message-id="asst-1">
          <div class="markdown">Hi there</div>
        </div>
      </article>
      <article data-turn-key="user-2">
        <div data-user-message-bubble="true">Follow-up</div>
        <div data-dil-message-id="asst-2">
          <div class="prose">Answer</div>
        </div>
      </article>
    `;

    const nodes = getMessageNodes();
    expect(nodes).toHaveLength(4);
    expect(nodes.map((node) => getMessageRole(node))).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
    expect(nodes.map((node) => getMessageId(node))).toEqual([
      'user-1',
      'asst-1',
      'user-2',
      'asst-2',
    ]);
  });

  it('narrows combined modern turn wrappers to separate user bubble and assistant nodes', () => {
    document.body.innerHTML = `
      <article data-turn-key="user-1" data-chatgpt-search-message-ids="user-1 asst-1">
        <div data-user-message-bubble="true"><p id="u1-text">Short prompt</p></div>
        <div data-chatgpt-selection-message-id="asst-1">
          <div class="markdown"><p id="a1-text">First reply</p></div>
        </div>
      </article>
      <article data-chatgpt-search-message-ids="user-2 asst-2">
        <div data-user-message-bubble="true"><p id="u2-text">Second prompt</p></div>
        <div data-dil-message-id="asst-2">
          <div class="prose"><p id="a2-text">Second reply</p></div>
        </div>
      </article>
      <article data-turn-key="user-3">
        <div data-user-message-bubble="true"><p id="u3-text">Third prompt</p></div>
        <div data-dil-message-id="asst-3">
          <div class="prose"><p id="a3-text">Third reply</p></div>
        </div>
      </article>
    `;

    const nodes = getMessageNodes();
    expect(nodes).toHaveLength(6);
    expect(nodes.map((node) => getMessageRole(node))).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
    expect(nodes.map((node) => getMessageId(node))).toEqual([
      'user-1',
      'asst-1',
      'user-2',
      'asst-2',
      'user-3',
      'asst-3',
    ]);
    expect(nodes.map((node) => node.textContent?.trim())).toEqual([
      'Short prompt',
      'First reply',
      'Second prompt',
      'Second reply',
      'Third prompt',
      'Third reply',
    ]);

    const candidates = getJumpTextCandidates();
    expect(candidates).toHaveLength(6);
    expect(candidates.map((candidate) => candidate.isUser)).toEqual([
      true,
      false,
      true,
      false,
      true,
      false,
    ]);
    expect(candidates.map((candidate) => candidate.element.textContent?.trim())).toEqual([
      'Short prompt',
      'First reply',
      'Second prompt',
      'Second reply',
      'Third prompt',
      'Third reply',
    ]);

    const indexed = indexMessageElementsById();
    expect(indexed.get('user-1')?.getAttribute('data-user-message-bubble')).toBe('true');
    expect(indexed.get('asst-1')?.getAttribute('data-chatgpt-selection-message-id')).toBe('asst-1');
    expect(indexed.get('user-2')?.getAttribute('data-user-message-bubble')).toBe('true');
    expect(indexed.get('asst-2')?.getAttribute('data-dil-message-id')).toBe('asst-2');
    expect(indexed.get('user-3')?.getAttribute('data-user-message-bubble')).toBe('true');
    expect(indexed.get('asst-3')?.getAttribute('data-dil-message-id')).toBe('asst-3');
    expect(findTurnContainer(indexed.get('user-1')!)?.getAttribute('data-turn-key')).toBe('user-1');
    expect(findTurnContainer(indexed.get('user-3')!)?.getAttribute('data-turn-key')).toBe('user-3');
  });

  it('falls back to data-turn-key nodes when no finer message markers exist', () => {
    document.body.innerHTML = '<section data-turn-key="turn-only-1"><p>text</p></section>';
    const nodes = getMessageNodes();
    expect(nodes).toHaveLength(1);
    expect(getMessageId(nodes[0]!)).toBe('turn-only-1');
  });

  it('probes capabilities on modern ChatGPT markup', () => {
    document.body.innerHTML = `
      <nav id="history"></nav>
      <div data-turn-key="u1">
        <div data-chatgpt-selection-message-id="a1">
          <div class="markdown">Rendered answer</div>
        </div>
      </div>
    `;
    const caps = probeCapabilities();
    expect(caps.sidebar).toBe(true);
    expect(caps.messageIds).toBe(true);
    expect(caps.timestamps).toBe(true);
    expect(caps.assistantContent).toBe(true);
  });
});

describe('consolidated DOM query adapters', () => {
  it('findMessageHost resolves legacy and modern message hosts', () => {
    document.body.innerHTML = `
      <div data-testid="conversation-turn-1">
        <span id="outside-text">outer</span>
        <div data-message-author-role="assistant" data-message-id="m1">
          <p id="legacy-p">legacy</p>
        </div>
      </div>
      <div data-turn-key="u2">
        <div data-chatgpt-selection-message-id="a2">
          <p id="modern-p">modern</p>
        </div>
      </div>
    `;

    expect(findMessageHost(document.getElementById('legacy-p')!)?.dataset.messageId).toBe('m1');
    expect(findMessageHost(document.getElementById('outside-text')!)?.dataset.messageId).toBe('m1');
    expect(
      findMessageHost(document.getElementById('modern-p')!)?.getAttribute(
        'data-chatgpt-selection-message-id',
      ),
    ).toBe('a2');
  });

  it('findMessageHost resolves standalone and combined modern user bubbles without leaking assistant siblings', () => {
    document.body.innerHTML = `
      <div data-user-message-bubble="true">
        <p id="standalone-u">Standalone prompt</p>
      </div>
      <article data-turn-key="u-comb" data-chatgpt-search-message-ids="u-comb a-comb">
        <div data-user-message-bubble="true">
          <p id="combined-u">Combined prompt</p>
        </div>
        <div data-chatgpt-selection-message-id="a-comb">
          <p id="combined-a">Combined reply</p>
        </div>
      </article>
      <div data-chatgpt-search-message-ids="u-search-only a-search-only">
        <div data-user-message-bubble="true">
          <p id="search-only-u">Search wrapper prompt</p>
        </div>
        <div data-dil-message-id="a-search-only">
          <p id="search-only-a">Search wrapper reply</p>
        </div>
      </div>
    `;

    const standaloneHost = findMessageHost(document.getElementById('standalone-u')!);
    expect(standaloneHost?.getAttribute('data-user-message-bubble')).toBe('true');
    expect(getMessageId(standaloneHost!)).toBeNull();
    expect(getMessageRole(standaloneHost!)).toBe('user');

    const combinedUserHost = findMessageHost(document.getElementById('combined-u')!);
    expect(combinedUserHost?.getAttribute('data-user-message-bubble')).toBe('true');
    expect(combinedUserHost?.textContent?.trim()).toBe('Combined prompt');
    expect(getMessageId(combinedUserHost!)).toBe('u-comb');
    expect(getMessageRole(combinedUserHost!)).toBe('user');

    const combinedAssistantHost = findMessageHost(document.getElementById('combined-a')!);
    expect(combinedAssistantHost?.getAttribute('data-chatgpt-selection-message-id')).toBe('a-comb');
    expect(getMessageId(combinedAssistantHost!)).toBe('a-comb');

    const searchOnlyUserHost = findMessageHost(document.getElementById('search-only-u')!);
    expect(searchOnlyUserHost?.getAttribute('data-user-message-bubble')).toBe('true');
    expect(getMessageId(searchOnlyUserHost!)).toBe('u-search-only');
  });

  it('findMessageHost resolves [data-turn] and [data-turn-key] in TURN_SELECTOR fallback and falls back to turn', () => {
    document.body.innerHTML = `
      <div data-testid="conversation-turn-1">
        <span id="turn-attr-outside">outer</span>
        <div data-turn="assistant">inner</div>
      </div>
      <div data-testid="conversation-turn-2">
        <span id="turn-key-outside">outer</span>
        <div data-turn-key="u3">inner</div>
      </div>
      <div data-testid="conversation-turn-3">
        <span id="turn-only-outside">outer</span>
      </div>
    `;

    expect(
      findMessageHost(document.getElementById('turn-attr-outside')!)?.getAttribute('data-turn'),
    ).toBe('assistant');
    expect(
      findMessageHost(document.getElementById('turn-key-outside')!)?.getAttribute('data-turn-key'),
    ).toBe('u3');
    expect(
      findMessageHost(document.getElementById('turn-only-outside')!)?.getAttribute('data-testid'),
    ).toBe('conversation-turn-3');
  });

  it('findHeaderShareButton prefers testid and falls back to English/Chinese labels', () => {
    document.body.innerHTML = `
      <header>
        <button data-testid="share-button">Export</button>
        <button aria-label="Share">Share</button>
      </header>
    `;
    expect(findHeaderShareButton()?.getAttribute('data-testid')).toBe('share-button');

    document.body.innerHTML = `
      <header>
        <button aria-label="Menu">Menu</button>
        <a href="#">分享对话</a>
      </header>
    `;
    expect(findHeaderShareButton()?.tagName).toBe('A');

    document.body.innerHTML = '<main><button data-testid="share-button">Share</button></main>';
    expect(findHeaderShareButton()).toBeNull();
  });

  it('indexes message elements and resolves conversation turns and containers', () => {
    document.body.innerHTML = `
      <article data-testid="conversation-turn-1">
        <div data-message-id="legacy-1">one</div>
      </article>
      <article data-turn-key="turn-2">
        <div data-chatgpt-search-message-ids="u2 u2-alt">user</div>
        <div data-dil-message-id="a2">assistant</div>
      </article>
    `;

    const indexed = indexMessageElementsById();
    expect(indexed.get('legacy-1')?.textContent).toBe('one');
    expect(indexed.get('u2')?.textContent).toBe('user');
    expect(indexed.get('u2-alt')?.textContent).toBe('user');
    expect(indexed.get('a2')?.textContent).toBe('assistant');
    expect(indexed.get('turn-2')?.tagName).toBe('ARTICLE');

    const turns = getConversationTurns();
    expect(turns).toHaveLength(1);
    expect(findTurnContainer(indexed.get('legacy-1')!)).toBe(turns[0]);
    expect(findTurnContainer(indexed.get('a2')!)).toBe(indexed.get('turn-2'));
  });

  it('supports jump turn lookup, ID lookup, ID detection, text candidates, and DOM signal', () => {
    document.body.innerHTML = `
      <section data-content-search-turn-key="t1" data-turn-key="u1">
        <div data-chatgpt-search-message-ids="u1">
          <div data-user-message-bubble="true">User question</div>
        </div>
        <div data-chatgpt-selection-message-id="a1">Assistant answer</div>
      </section>
      <section data-turn-key="u2">
        <div data-message-id="m2"><div data-message-content>Legacy content</div></div>
        <div data-dil-message-id="a2">DIL assistant answer</div>
      </section>
    `;

    expect(getTurnElements()).toHaveLength(1);
    expect(findMessageElementById('a1')?.textContent).toBe('Assistant answer');
    expect(findMessageElementById('a2')?.textContent).toBe('DIL assistant answer');
    expect(findMessageElementById('u1')?.getAttribute('data-user-message-bubble')).toBe('true');
    expect(findMessageElementById('m2')?.hasAttribute('data-message-content')).toBe(true);
    expect(findMessageElementById('u2')?.getAttribute('data-turn-key')).toBe('u2');
    expect(hasMessageIdAttributes()).toBe(true);

    const candidates = getJumpTextCandidates();
    expect(candidates).toHaveLength(3);
    expect(candidates[0]?.isUser).toBe(true);
    expect(candidates[1]?.isUser).toBe(false);
    expect(candidates[2]?.isUser).toBe(false);

    expect(findClosestTurnKey(findMessageElementById('a1')!)?.getAttribute('data-turn-key')).toBe(
      'u1',
    );
    expect(getThreadDomSignal()).toBe('2:1:2:0:1:3');
  });

  it('findThreadScrollContainer finds direct scroller or scrollable ancestor of main', () => {
    document.body.innerHTML = `
      <div id="direct-hidden" class="thread-scroll-container" style="overflow-y: hidden"></div>
      <div id="direct-small" class="thread-scroll-container" style="overflow-y: auto"></div>
      <div id="direct-large" data-app-action-timeline-scroll style="overflow-y: scroll"></div>
    `;
    const hidden = document.getElementById('direct-hidden')!;
    const small = document.getElementById('direct-small')!;
    const large = document.getElementById('direct-large')!;
    Object.defineProperty(hidden, 'clientHeight', { value: 900 });
    Object.defineProperty(small, 'clientHeight', { value: 300 });
    Object.defineProperty(large, 'clientHeight', { value: 600 });
    expect(findThreadScrollContainer()).toBe(large);

    document.body.innerHTML = `
      <div id="outer-scroll" style="overflow-y: auto">
        <div id="non-scroll-wrapper" style="overflow-y: hidden">
          <main><div data-thread-find-target="conversation"></div></main>
        </div>
      </div>
    `;
    const outer = document.getElementById('outer-scroll')!;
    const nonScrollWrapper = document.getElementById('non-scroll-wrapper')!;
    Object.defineProperty(nonScrollWrapper, 'clientHeight', { value: 500 });
    Object.defineProperty(outer, 'clientHeight', { value: 500 });
    expect(findThreadScrollContainer()).toBe(outer);

    document.body.innerHTML = `
      <div id="too-short" style="overflow-y: auto">
        <main></main>
      </div>
    `;
    const tooShort = document.getElementById('too-short')!;
    Object.defineProperty(tooShort, 'clientHeight', { value: 240 });
    expect(findThreadScrollContainer()).toBeNull();
  });
});

describe('dom, layout, messages, capabilities, and barrel surface', () => {
  it('isVisible returns true only for elements with non-zero width and height', () => {
    document.body.innerHTML = '<div id="shown"></div><div id="hidden"></div>';
    const shown = document.getElementById('shown')!;
    const hidden = document.getElementById('hidden')!;
    vi.spyOn(shown, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 40));
    vi.spyOn(hidden, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 0, 40));

    expect(isVisible(shown)).toBe(true);
    expect(isVisible(hidden)).toBe(false);
  });

  it('getComposer returns the first visible composer input and skips hidden matches', () => {
    document.body.innerHTML = `
      <textarea id="prompt-textarea"></textarea>
      <div data-testid="composer-text-input"></div>
    `;
    const hiddenPrompt = document.getElementById('prompt-textarea')!;
    const visibleComposer = document.querySelector<HTMLElement>(
      '[data-testid="composer-text-input"]',
    )!;
    vi.spyOn(hiddenPrompt, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 0, 0));
    vi.spyOn(visibleComposer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 48));

    expect(getComposer()).toBe(visibleComposer);
  });

  it('getAssistantContent resolves supported content containers and returns null when absent', () => {
    document.body.innerHTML = `
      <div id="with-markdown"><div class="markdown">Markdown</div></div>
      <div id="with-content"><div data-message-content>Content</div></div>
      <div id="empty"><p>Plain</p></div>
    `;
    expect(getAssistantContent(document.getElementById('with-markdown')!)?.textContent).toBe(
      'Markdown',
    );
    expect(getAssistantContent(document.getElementById('with-content')!)?.textContent).toBe(
      'Content',
    );
    expect(getAssistantContent(document.getElementById('empty')!)).toBeNull();
  });

  it('getJumpTextCandidates falls back to turn elements when no assistant nodes exist', () => {
    document.body.innerHTML = `
      <section data-turn-key="u1">
        <div data-user-message-bubble="true">Only user prompt</div>
      </section>
      <section data-turn-key="u2">
        <p>Turn without bubble</p>
      </section>
    `;
    const candidates = getJumpTextCandidates();
    expect(candidates).toHaveLength(2);
    expect(candidates[0]?.isUser).toBe(true);
    expect(candidates[1]?.isUser).toBe(false);
  });

  it('getJumpTextCandidates supports legacy turns and bare modern user bubbles in document order', () => {
    document.body.innerHTML = `
      <article data-testid="conversation-turn-1">
        <div data-message-author-role="user" data-message-id="legacy-u1">Legacy user prompt</div>
      </article>
      <article data-testid="conversation-turn-2">
        <div data-message-author-role="assistant" data-message-id="legacy-a1">Legacy assistant reply</div>
      </article>
    `;
    const legacyCandidates = getJumpTextCandidates();
    expect(legacyCandidates).toHaveLength(2);
    expect(legacyCandidates.map((c) => c.isUser)).toEqual([true, false]);
    expect(legacyCandidates.map((c) => c.element.textContent?.trim())).toEqual([
      'Legacy user prompt',
      'Legacy assistant reply',
    ]);

    document.body.innerHTML = `
      <article data-turn-key="user-1">
        <div data-chatgpt-search-message-ids="user-1">
          <div data-user-message-bubble="true">Wrapped user prompt</div>
        </div>
        <div data-chatgpt-selection-message-id="asst-1">First assistant reply</div>
      </article>
      <article data-turn-key="user-2">
        <div data-user-message-bubble="true">Bare modern user prompt</div>
        <div data-dil-message-id="asst-2">Second assistant reply</div>
      </article>
    `;
    const modernCandidates = getJumpTextCandidates();
    expect(modernCandidates).toHaveLength(4);
    expect(modernCandidates.map((c) => c.isUser)).toEqual([true, false, true, false]);
    expect(modernCandidates[2]?.element.getAttribute('data-user-message-bubble')).toBe('true');

    document.body.innerHTML = '<div data-user-message-bubble="true">Standalone user bubble</div>';
    const bareBubbleCandidates = getJumpTextCandidates();
    expect(bareBubbleCandidates).toHaveLength(1);
    expect(bareBubbleCandidates[0]?.isUser).toBe(true);

    document.body.innerHTML = `
      <article data-testid="conversation-turn-1"><p>Plain turn one</p></article>
      <article data-testid="conversation-turn-2"><p>Plain turn two</p></article>
    `;
    const turnFallbackCandidates = getJumpTextCandidates();
    expect(turnFallbackCandidates).toHaveLength(2);
    expect(turnFallbackCandidates.map((c) => c.isUser)).toEqual([false, false]);
  });

  it('getThreadDomSignal reflects legacy turns, legacy message ids, and bare modern user bubbles', () => {
    const emptySignal = getThreadDomSignal();
    expect(emptySignal).toBe('0:0:0:0:0:0');

    document.body.innerHTML = `
      <article data-testid="conversation-turn-1">
        <div data-message-author-role="user" data-message-id="legacy-u1">Hello</div>
      </article>
    `;
    const legacySignal = getThreadDomSignal();
    expect(legacySignal).toBe('0:0:0:1:1:1');
    expect(legacySignal).not.toBe(emptySignal);

    document.body.innerHTML = '<div data-user-message-bubble="true">Bare prompt</div>';
    const bareBubbleSignal = getThreadDomSignal();
    expect(bareBubbleSignal).toBe('0:0:0:0:0:1');
    expect(bareBubbleSignal).not.toBe(emptySignal);
  });

  it('probeCapabilities detects streaming via visible stop button or streaming class, plus toolbar and composer', () => {
    document.body.innerHTML = `
      <textarea id="prompt-textarea"></textarea>
      <div class="turn-actions"></div>
      <button data-testid="stop-button">Stop</button>
    `;
    const composer = document.getElementById('prompt-textarea')!;
    const stopButton = document.querySelector<HTMLElement>('[data-testid="stop-button"]')!;
    vi.spyOn(composer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 40));
    vi.spyOn(stopButton, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 32, 32));

    const capsWithStop = probeCapabilities();
    expect(capsWithStop.composer).toBe(true);
    expect(capsWithStop.toolbar).toBe(true);
    expect(capsWithStop.streaming).toBe(true);
    expect(capsWithStop.sidebar).toBe(false);

    vi.spyOn(stopButton, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 0, 0));
    expect(probeCapabilities().streaming).toBe(false);

    document.body.innerHTML = '<div class="result-streaming">...</div>';
    expect(probeCapabilities().streaming).toBe(true);
  });

  it('does not export internal helpers getHistoryRoot or getStopButton from the barrel', () => {
    expect('getHistoryRoot' in selectorsBarrel).toBe(false);
    expect('getStopButton' in selectorsBarrel).toBe(false);
  });
});
