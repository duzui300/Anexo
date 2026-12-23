import { describe, expect, it } from 'vitest';
import { ChatGptApiError } from '@/chatgpt/client';
import { formatConversationError } from '@/features/conversations/format-conversation-error';
import { t } from '@/i18n';

describe('formatConversationError', () => {
  it('maps HTTP 401 ChatGptApiError to sign-in message regardless of fallback', () => {
    const error = new ChatGptApiError(401, 'Unauthorized');
    expect(formatConversationError(error)).toBe(t('sidebar.signIn'));
    expect(formatConversationError(error, 'sidebar.deleteFailed')).toBe(t('sidebar.signIn'));
  });

  it('maps HTTP 429 ChatGptApiError to rate-limited message regardless of fallback', () => {
    const error = new ChatGptApiError(429, 'Too Many Requests');
    expect(formatConversationError(error)).toBe(t('sidebar.rateLimited'));
    expect(formatConversationError(error, 'sidebar.deleteFailed')).toBe(t('sidebar.rateLimited'));
  });

  it('falls back to sidebar.loadFailed by default for other API statuses and unknown errors', () => {
    expect(formatConversationError(new ChatGptApiError(500, 'Server Error'))).toBe(
      t('sidebar.loadFailed'),
    );
    expect(formatConversationError(new Error('Network failure'))).toBe(t('sidebar.loadFailed'));
    expect(formatConversationError('unexpected')).toBe(t('sidebar.loadFailed'));
    expect(formatConversationError(null)).toBe(t('sidebar.loadFailed'));
  });

  it('uses custom fallback key for non-401/429 errors', () => {
    expect(
      formatConversationError(new ChatGptApiError(503, 'Unavailable'), 'sidebar.deleteFailed'),
    ).toBe(t('sidebar.deleteFailed'));
    expect(formatConversationError(new Error('boom'), 'sidebar.deleteFailed')).toBe(
      t('sidebar.deleteFailed'),
    );
  });
});
