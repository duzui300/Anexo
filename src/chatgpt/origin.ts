import { isValidConversationId } from '@/data/schema';

const CANONICAL_CHATGPT_ORIGIN = 'https://chatgpt.com';
const PRODUCTION_CHATGPT_ORIGINS = new Set([CANONICAL_CHATGPT_ORIGIN, 'https://chat.openai.com']);
const E2E_CHATGPT_ORIGINS = new Set(['http://localhost:4173', 'http://127.0.0.1:4173']);

function isE2eBuild(): boolean {
  return typeof __ANEXO_E2E__ !== 'undefined' && __ANEXO_E2E__ === true;
}

export function isAllowedChatGptOrigin(origin: string): boolean {
  if (PRODUCTION_CHATGPT_ORIGINS.has(origin)) return true;
  return isE2eBuild() && E2E_CHATGPT_ORIGINS.has(origin);
}

export function getChatGptOrigin(): string {
  const origin = typeof location !== 'undefined' ? location.origin : '';
  if (!origin || !isAllowedChatGptOrigin(origin)) {
    throw new Error(`Disallowed ChatGPT origin: ${origin || 'unknown'}`);
  }
  return origin;
}

export function buildChatGptSessionUrl(): string {
  const origin = getChatGptOrigin();
  return new URL('/api/auth/session', origin).toString();
}

export function buildChatGptBackendUrl(path: string): string {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) {
    throw new Error(`Invalid ChatGPT API path: ${path}`);
  }

  const rawPathname = path.split(/[?#]/, 1)[0] ?? '';
  for (const segment of rawPathname.split('/')) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new Error(`Invalid ChatGPT API path: ${path}`);
    }
    if (
      segment === '.' ||
      segment === '..' ||
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('/') ||
      decoded.includes('\\')
    ) {
      throw new Error(`Invalid ChatGPT API path: ${path}`);
    }
  }

  const origin = getChatGptOrigin();
  const resolved = new URL(`/backend-api${path}`, origin);
  if (resolved.origin !== origin || !resolved.pathname.startsWith('/backend-api/')) {
    throw new Error(`Invalid ChatGPT API path: ${path}`);
  }

  return resolved.toString();
}

function encodeConversationSegment(conversationId: string): string {
  if (!isValidConversationId(conversationId)) {
    throw new Error(`Invalid conversation ID: ${conversationId}`);
  }
  const encoded = encodeURIComponent(conversationId);
  if (
    !encoded ||
    encoded === '.' ||
    encoded === '..' ||
    encoded.includes('/') ||
    encoded.includes('\\')
  ) {
    throw new Error(`Invalid conversation ID: ${conversationId}`);
  }
  return encoded;
}

export function buildConversationPath(conversationId: string): string {
  const encoded = encodeConversationSegment(conversationId);
  const expectedPath = `/c/${encoded}`;
  const resolved = new URL(expectedPath, CANONICAL_CHATGPT_ORIGIN);
  if (
    resolved.origin !== CANONICAL_CHATGPT_ORIGIN ||
    resolved.pathname !== expectedPath ||
    !resolved.pathname.startsWith('/c/') ||
    resolved.search !== '' ||
    resolved.hash !== ''
  ) {
    throw new Error(`Invalid conversation ID: ${conversationId}`);
  }
  return resolved.pathname;
}

export function buildConversationUrl(conversationId: string): string {
  const path = buildConversationPath(conversationId);
  const origin = getChatGptOrigin();
  const resolved = new URL(path, origin);
  if (
    resolved.origin !== origin ||
    resolved.pathname !== path ||
    !resolved.pathname.startsWith('/c/') ||
    resolved.search !== '' ||
    resolved.hash !== ''
  ) {
    throw new Error(`Invalid conversation ID: ${conversationId}`);
  }
  return resolved.toString();
}
