// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  apiMessagesToContext,
  contextToText,
  getConversationContext,
  getConversationContextForChat,
  getSelectedText,
} from '../../src/chatgpt/context';
import type { ConversationDetail, ConversationMessage } from '../../src/types/chatgpt';

const mocks = vi.hoisted(() => ({
  getConversation: vi.fn<(id: string) => Promise<ConversationDetail | null>>(),
}));

vi.mock('@/chatgpt/conversations', () => ({
  getConversation: (id: string) => mocks.getConversation(id),
}));

beforeEach(() => {
  mocks.getConversation.mockReset();
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

function appendMessage(role: 'user' | 'assistant', id: string, text: string): void {
  const node = document.createElement('div');
  node.dataset.messageAuthorRole = role;
  node.dataset.messageId = id;
  const content = document.createElement('div');
  content.className = role === 'assistant' ? 'markdown' : 'bubble';
  content.textContent = text;
  node.append(content);
  document.body.append(node);
}

describe('getConversationContext', () => {
  it('keeps the tail of an assistant message longer than the context budget', () => {
    const text = `start-${'x'.repeat(3_000)}-end`;
    appendMessage('assistant', 'msg-long', text);

    const context = getConversationContext(2_000);

    expect(context).toHaveLength(1);
    expect(context[0]?.content.length).toBeLessThanOrEqual(2_000);
    expect(context[0]?.content.endsWith('-end')).toBe(true);
  });

  it('drops older messages while keeping the newest ones that fit', () => {
    appendMessage('user', 'msg-1', 'old message');
    appendMessage('assistant', 'msg-2', 'new message');

    const context = getConversationContext(20);

    expect(context.map((message) => message.content)).toEqual(['new message']);
  });
});

describe('apiMessagesToContext', () => {
  it('excludes intermediate tool-call assistant messages and tool outputs from AI context', () => {
    const messages: ConversationMessage[] = [
      { id: 'u1', role: 'user', text: 'What is the weather?', createTime: 1000 },
      {
        id: 'call-1',
        role: 'assistant',
        recipient: 'web.search',
        text: '{"query":"weather"}',
        createTime: 2000,
      },
      {
        id: 'tool-1',
        role: 'tool',
        toolName: 'web.search',
        text: 'Sunny 22C',
        createTime: 3000,
      },
      {
        id: 'a1',
        role: 'assistant',
        recipient: 'all',
        text: 'It is sunny and 22C.',
        createTime: 4000,
      },
    ];

    expect(apiMessagesToContext(messages)).toEqual([
      { role: 'user', content: 'What is the weather?' },
      { role: 'assistant', content: 'It is sunny and 22C.' },
    ]);
  });
});

describe('nodeText, clipping edge cases, and formatting helpers', () => {
  it('strips buttons, role=button, svg, and time elements from user messages and skips empty or non-chat roles', () => {
    const userNode = document.createElement('div');
    userNode.dataset.messageAuthorRole = 'user';
    userNode.dataset.messageId = 'u-strip';
    userNode.innerHTML =
      '<span>Hello world</span><button>Edit</button><span role="button">Copy</span><svg><path /></svg><time>10:00</time>';
    document.body.append(userNode);

    const systemNode = document.createElement('div');
    systemNode.dataset.messageAuthorRole = 'system';
    systemNode.dataset.messageId = 'sys-1';
    systemNode.textContent = 'System prompt';
    document.body.append(systemNode);

    const emptyAssistant = document.createElement('div');
    emptyAssistant.dataset.messageAuthorRole = 'assistant';
    emptyAssistant.dataset.messageId = 'a-empty';
    document.body.append(emptyAssistant);

    expect(getConversationContext()).toEqual([{ role: 'user', content: 'Hello world' }]);
    expect(getConversationContext(0)).toEqual([]);
  });

  it('formats messages with contextToText', () => {
    expect(
      contextToText([
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: 'Hello!' },
      ]),
    ).toBe('User: Hi\n\nAssistant: Hello!');
  });

  it('returns trimmed text from window.getSelection() and empty string when null', () => {
    vi.spyOn(window, 'getSelection').mockReturnValueOnce({
      toString: () => '  selected phrase \n ',
    } as Selection);
    expect(getSelectedText()).toBe('selected phrase');

    vi.spyOn(window, 'getSelection').mockReturnValueOnce(null);
    expect(getSelectedText()).toBe('');
  });
});

describe('getConversationContextForChat', () => {
  it('prefers backend conversation messages when a conversation ID is present', async () => {
    window.history.replaceState({}, '', '/c/conv-backend-1');
    appendMessage('user', 'dom-1', 'DOM fallback text');
    mocks.getConversation.mockResolvedValue({
      id: 'conv-backend-1',
      title: 'Backend chat',
      createTime: 1,
      updateTime: 2,
      messages: [
        { id: 'm1', role: 'user', text: 'Backend question', createTime: 1 },
        { id: 'm2', role: 'assistant', text: 'Backend answer', createTime: 2 },
      ],
    });

    const context = await getConversationContextForChat();

    expect(mocks.getConversation).toHaveBeenCalledWith('conv-backend-1');
    expect(context).toEqual([
      { role: 'user', content: 'Backend question' },
      { role: 'assistant', content: 'Backend answer' },
    ]);
  });

  it('falls back to DOM extraction when backend returns null, empty messages, or whitespace-only messages', async () => {
    window.history.replaceState({}, '', '/c/conv-empty');
    appendMessage('assistant', 'dom-a', 'DOM assistant text');

    mocks.getConversation.mockResolvedValueOnce(null);
    expect(await getConversationContextForChat()).toEqual([
      { role: 'assistant', content: 'DOM assistant text' },
    ]);

    mocks.getConversation.mockResolvedValueOnce({
      id: 'conv-empty',
      title: 'Empty',
      createTime: 1,
      updateTime: 2,
      messages: [{ id: 'm1', role: 'user', text: '   ', createTime: 1 }],
    });
    expect(await getConversationContextForChat()).toEqual([
      { role: 'assistant', content: 'DOM assistant text' },
    ]);
  });

  it('falls back to DOM extraction when backend fetch throws or URL has no conversation ID', async () => {
    appendMessage('user', 'dom-u', 'Unsaved DOM prompt');

    // No conversation ID in URL
    expect(await getConversationContextForChat()).toEqual([
      { role: 'user', content: 'Unsaved DOM prompt' },
    ]);
    expect(mocks.getConversation).not.toHaveBeenCalled();

    // Backend fetch throws
    window.history.replaceState({}, '', '/c/conv-err');
    mocks.getConversation.mockRejectedValueOnce(new Error('Network failure'));
    expect(await getConversationContextForChat()).toEqual([
      { role: 'user', content: 'Unsaved DOM prompt' },
    ]);
  });
});
