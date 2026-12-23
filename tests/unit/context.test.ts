// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { apiMessagesToContext, getConversationContext } from '../../src/chatgpt/context';
import type { ConversationMessage } from '../../src/types/chatgpt';

afterEach(() => {
  document.body.innerHTML = '';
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
