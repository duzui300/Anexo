import { afterEach, describe, expect, it } from 'vitest';
import {
  getConversationId,
  getMessageId,
  getMessageRole,
  getTurnIndex,
} from '../../src/chatgpt/selectors';

afterEach(() => {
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
    document.body.innerHTML = '<div data-message-author-role="user" data-message-uuid="uuid-1"></div>';
    const node = document.querySelector('[data-message-uuid]')!;
    expect(getMessageId(node)).toBe('uuid-1');
  });
});
