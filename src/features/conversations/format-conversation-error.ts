import { ChatGptApiError } from '@/chatgpt/client';
import { t, type MessageKey } from '@/i18n';

export function formatConversationError(
  error: unknown,
  fallbackKey: MessageKey = 'sidebar.loadFailed',
): string {
  if (error instanceof ChatGptApiError) {
    if (error.status === 401) return t('sidebar.signIn');
    if (error.status === 429) return t('sidebar.rateLimited');
  }
  return t(fallbackKey);
}
