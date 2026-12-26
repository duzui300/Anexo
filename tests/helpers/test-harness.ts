import { vi } from 'vitest';
import { createDefaultDb } from '@/data/defaults';
import type { AnexoDb, Bookmark, Folder, Note, Prompt } from '@/data/schema';
import type { ConversationSummary } from '@/types/chatgpt';
import { useDbStore } from '@/stores/db-store';
import {
  useUiStore,
  type CommandCenterSection,
  type JumpFeedback,
  type NoteTarget,
} from '@/stores/ui-store';

export interface BrowserMock {
  runtime: {
    id: string;
    sendMessage: ReturnType<typeof vi.fn>;
    getURL: ReturnType<typeof vi.fn>;
    getManifest: ReturnType<typeof vi.fn>;
    onMessage: {
      addListener: ReturnType<typeof vi.fn>;
      removeListener: ReturnType<typeof vi.fn>;
    };
  };
  storage: {
    local: {
      get: ReturnType<typeof vi.fn>;
      set: ReturnType<typeof vi.fn>;
      remove: ReturnType<typeof vi.fn>;
      getBytesInUse: ReturnType<typeof vi.fn>;
    };
    onChanged: {
      addListener: ReturnType<typeof vi.fn>;
      removeListener: ReturnType<typeof vi.fn>;
    };
  };
}

export function createBrowserMock(manifestVersion = '0.4.2'): BrowserMock {
  return {
    runtime: {
      id: 'test-extension',
      sendMessage: vi.fn(),
      getURL: vi.fn((path = '') => `chrome-extension://test-extension/${path}`),
      getManifest: vi.fn(() => ({ version: manifestVersion })),
      onMessage: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
    },
    storage: {
      local: {
        get: vi.fn(async () => ({})),
        set: vi.fn(async () => {}),
        remove: vi.fn(async () => {}),
        getBytesInUse: vi.fn(async () => 0),
      },
      onChanged: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
    },
  };
}

export function seedDbStore(mutate?: (db: AnexoDb) => void, now = 1_000): AnexoDb {
  const db = createDefaultDb(now);
  mutate?.(db);
  useDbStore.setState({ db, hydrated: true, error: null });
  return db;
}

export interface UiStoreOverrides {
  commandCenterOpen?: boolean;
  commandCenterSection?: CommandCenterSection;
  boardOpen?: boolean;
  optimizerOpen?: boolean;
  optimizerInput?: string;
  promptPaletteOpen?: boolean;
  paletteOpen?: boolean;
  organizerRequest?: { folderId: string; nonce: number } | null;
  noteTarget?: NoteTarget | null;
  detailsConversation?: ConversationSummary | null;
  promptDraft?: { label: string; content: string } | null;
  pendingPrompt?: Prompt | null;
  jumpFeedback?: JumpFeedback | null;
}

export function resetUiStore(overrides?: UiStoreOverrides): void {
  useUiStore.setState({
    commandCenterOpen: false,
    commandCenterSection: 'general',
    boardOpen: false,
    optimizerOpen: false,
    optimizerInput: '',
    promptPaletteOpen: false,
    paletteOpen: false,
    organizerRequest: null,
    noteTarget: null,
    detailsConversation: null,
    promptDraft: null,
    pendingPrompt: null,
    jumpFeedback: null,
    ...overrides,
  });
}

export function makeFolder(overrides: Partial<Folder> & Pick<Folder, 'id' | 'name'>): Folder {
  return {
    color: '#8b9d77',
    parentId: null,
    order: 0,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides,
  };
}

export function makeBookmark(
  overrides: Partial<Bookmark> & Pick<Bookmark, 'id' | 'conversationId'>,
): Bookmark {
  return {
    messageId: `msg-${overrides.id}`,
    messageIndex: 0,
    role: 'assistant',
    preview: `Preview for ${overrides.id}`,
    conversationTitle: `Conversation ${overrides.conversationId}`,
    createdAt: 1_000,
    ...overrides,
  };
}

export function makeNote(
  overrides: Partial<Note> & Pick<Note, 'id' | 'conversationId' | 'text'>,
): Note {
  return {
    messageId: `msg-${overrides.id}`,
    messageIndex: 0,
    role: 'assistant',
    anchorText: 'Anchor text',
    conversationTitle: `Conversation ${overrides.conversationId}`,
    createdAt: 1_000,
    updatedAt: 1_000,
    orphaned: false,
    ...overrides,
  };
}

export function makePrompt(
  overrides: Partial<Prompt> & Pick<Prompt, 'id' | 'label' | 'content'>,
): Prompt {
  return {
    source: 'user',
    sourceMessageId: null,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides,
  };
}

export interface TranscriptScrollerOptions {
  overflowY?: string;
  clientHeight?: number;
  scrollHeight?: number;
  scrollTop?: number;
  className?: string;
}

export function createTranscriptScroller(options?: TranscriptScrollerOptions): HTMLDivElement {
  const scroller = document.createElement('div');
  scroller.className = options?.className ?? 'thread-scroll-container';
  scroller.style.overflowY = options?.overflowY ?? 'auto';
  Object.defineProperty(scroller, 'clientHeight', {
    value: options?.clientHeight ?? 600,
    configurable: true,
  });
  Object.defineProperty(scroller, 'scrollHeight', {
    value: options?.scrollHeight ?? 2400,
    configurable: true,
  });
  scroller.scrollTop = options?.scrollTop ?? 0;
  scroller.scrollTo = vi.fn((arg?: ScrollToOptions | number, y?: number) => {
    if (typeof arg === 'number') {
      scroller.scrollTop = y ?? arg;
    } else if (arg && typeof arg.top === 'number') {
      scroller.scrollTop = arg.top;
    }
  }) as unknown as typeof scroller.scrollTo;
  document.body.appendChild(scroller);
  return scroller;
}

export interface TranscriptTurnOptions {
  turnKey: string;
  messageId?: string;
  selectionMessageId?: string;
  searchMessageIds?: string;
  role?: 'user' | 'assistant';
  text?: string;
  html?: string;
}

export function appendTranscriptTurn(
  parent: HTMLElement,
  options: TranscriptTurnOptions,
): { article: HTMLElement; messageEl: HTMLElement } {
  const article = document.createElement('article');
  article.setAttribute('data-turn-key', options.turnKey);

  const messageEl = document.createElement('div');
  if (options.selectionMessageId) {
    messageEl.setAttribute('data-chatgpt-selection-message-id', options.selectionMessageId);
  }
  if (options.messageId) {
    messageEl.setAttribute('data-message-id', options.messageId);
  }
  if (options.searchMessageIds) {
    messageEl.setAttribute('data-chatgpt-search-message-ids', options.searchMessageIds);
  }

  if (options.role === 'user') {
    const bubble = document.createElement('div');
    bubble.setAttribute('data-user-message-bubble', 'true');
    if (options.html !== undefined) bubble.innerHTML = options.html;
    else bubble.textContent = options.text ?? '';
    messageEl.appendChild(bubble);
  } else if (options.html !== undefined) {
    messageEl.innerHTML = options.html;
  } else {
    messageEl.textContent = options.text ?? '';
  }

  article.appendChild(messageEl);
  parent.appendChild(article);
  return { article, messageEl };
}
