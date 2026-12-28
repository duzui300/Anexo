import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultDb } from '@/data/defaults';
import {
  PENDING_FOLDER_SESSION_PREFIX,
  PENDING_JUMP_SESSION_PREFIX,
  SESSION_SECRET_KEY,
} from '@/data/keys';
import type { RuntimeRequest, RuntimeResult, SenderInfo } from '@/types/messages';

type OnMessageListener = (
  message: unknown,
  sender: SenderInfo,
  sendResponse: (response: RuntimeResult<unknown>) => void,
) => boolean;

type OnRemovedListener = (tabId: number) => void;

const { EXTENSION_ID, EXTENSION_ORIGIN, sessionStore, mocks } = vi.hoisted(() => {
  const extensionId = 'anexo-handoff-test-ext';
  const extensionOrigin = `chrome-extension://${extensionId}/`;
  const store = new Map<string, unknown>();

  const getImpl = async (key: string | string[] | null): Promise<Record<string, unknown>> => {
    if (key === null) {
      return Object.fromEntries(Array.from(store.entries(), ([k, v]) => [k, structuredClone(v)]));
    }
    if (Array.isArray(key)) {
      const result: Record<string, unknown> = {};
      for (const k of key) {
        if (store.has(k)) result[k] = structuredClone(store.get(k));
      }
      return result;
    }
    return store.has(key) ? { [key]: structuredClone(store.get(key)) } : {};
  };

  const setImpl = async (items: Record<string, unknown>): Promise<void> => {
    for (const [k, v] of Object.entries(items)) {
      store.set(k, structuredClone(v));
    }
  };

  const removeImpl = async (keys: string | string[]): Promise<void> => {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const k of list) {
      store.delete(k);
    }
  };

  return {
    EXTENSION_ID: extensionId,
    EXTENSION_ORIGIN: extensionOrigin,
    sessionStore: store,
    mocks: {
      onMessageListener: null as OnMessageListener | null,
      onRemovedListener: null as OnRemovedListener | null,
      storageSession: {
        get: vi.fn(getImpl),
        set: vi.fn(setImpl),
        remove: vi.fn(removeImpl),
        setAccessLevel: vi.fn(async () => {}),
      },
      getImpl,
      setImpl,
      removeImpl,
    },
  };
});

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      id: EXTENSION_ID,
      getURL: (path = '') => `${EXTENSION_ORIGIN}${path.replace(/^\/+/, '')}`,
      onMessage: {
        addListener: (listener: OnMessageListener) => {
          mocks.onMessageListener = listener;
        },
      },
      onInstalled: {
        addListener: vi.fn(),
      },
      openOptionsPage: vi.fn(),
    },
    storage: {
      session: mocks.storageSession,
    },
    commands: {
      onCommand: {
        addListener: vi.fn(),
      },
    },
    tabs: {
      create: vi.fn(),
      query: vi.fn(async () => []),
      sendMessage: vi.fn(),
      onRemoved: {
        addListener: (listener: OnRemovedListener) => {
          mocks.onRemovedListener = listener;
        },
      },
    },
  },
}));

vi.mock('@/data/db-service', () => ({
  ensureTrustedLocalAccess: vi.fn(async () => {}),
  initDb: vi.fn(async () => createDefaultDb(1000)),
  getDb: vi.fn(async () => createDefaultDb(1000)),
  dispatchCommand: vi.fn(async () => createDefaultDb(1000)),
}));

vi.mock('@/ai/background', () => ({
  registerAiPort: vi.fn(),
  testAiConnection: vi.fn(),
}));

import background from '@/entrypoints/background';
import {
  clearAllTabHandoffs,
  clearTabPendingJump,
  getTabPendingJump,
  PENDING_FOLDER_MAX_AGE_MS,
  PENDING_JUMP_MAX_AGE_MS,
  takeTabPendingFolder,
  takeTabPendingJump,
} from '@/platform/handoffs';

function makeTabSender(tabId: number): SenderInfo {
  return {
    id: EXTENSION_ID,
    url: 'https://chatgpt.com/c/source-chat',
    tab: { id: tabId, url: 'https://chatgpt.com/c/source-chat' },
  };
}

function sendRuntimeMessage(
  message: RuntimeRequest,
  sender: SenderInfo,
): Promise<RuntimeResult<unknown>> {
  return new Promise((resolve, reject) => {
    if (!mocks.onMessageListener) {
      reject(new Error('No onMessage listener registered'));
      return;
    }
    mocks.onMessageListener(message, sender, (response) => {
      resolve(response);
    });
  });
}

beforeEach(() => {
  sessionStore.clear();
  mocks.onMessageListener = null;
  mocks.onRemovedListener = null;
  mocks.storageSession.get.mockReset();
  mocks.storageSession.get.mockImplementation(mocks.getImpl);
  mocks.storageSession.set.mockReset();
  mocks.storageSession.set.mockImplementation(mocks.setImpl);
  mocks.storageSession.remove.mockReset();
  mocks.storageSession.remove.mockImplementation(mocks.removeImpl);
  mocks.storageSession.setAccessLevel.mockReset();
  mocks.storageSession.setAccessLevel.mockResolvedValue(undefined);
  background.main();
});

describe('background tab-scoped handoffs', () => {
  it('stores and consumes pending jumps per tab with TRUSTED_CONTEXTS and single-use semantics', async () => {
    const tab1 = makeTabSender(101);
    const tab2 = makeTabSender(202);

    const set1 = await sendRuntimeMessage(
      {
        type: 'handoff:setPendingJump',
        payload: {
          conversationId: 'conv-1',
          messageId: 'msg-1',
          messageIndex: 4,
          preview: 'First tab preview',
          role: 'assistant',
        },
      },
      tab1,
    );
    expect(set1).toEqual({ ok: true, data: true });
    expect(mocks.storageSession.setAccessLevel).toHaveBeenCalledWith({
      accessLevel: 'TRUSTED_CONTEXTS',
    });

    const set2 = await sendRuntimeMessage(
      {
        type: 'handoff:setPendingJump',
        payload: {
          conversationId: 'conv-2',
          messageId: 'msg-2',
          messageIndex: 1,
          preview: 'Second tab preview',
          role: 'user',
        },
      },
      tab2,
    );
    expect(set2).toEqual({ ok: true, data: true });

    // Mismatched conversation does not consume tab 1's pending jump.
    const wrongConv = await sendRuntimeMessage(
      { type: 'handoff:takePendingJump', conversationId: 'conv-2' },
      tab1,
    );
    expect(wrongConv).toEqual({ ok: true, data: null });

    // Each tab consumes only its own handoff, once.
    const taken1 = await sendRuntimeMessage(
      { type: 'handoff:takePendingJump', conversationId: 'conv-1' },
      tab1,
    );
    expect(taken1.ok).toBe(true);
    if (taken1.ok) {
      expect(taken1.data).toMatchObject({
        conversationId: 'conv-1',
        messageId: 'msg-1',
        messageIndex: 4,
        preview: 'First tab preview',
        role: 'assistant',
      });
    }

    const secondTake1 = await sendRuntimeMessage(
      { type: 'handoff:takePendingJump', conversationId: 'conv-1' },
      tab1,
    );
    expect(secondTake1).toEqual({ ok: true, data: null });

    const taken2 = await sendRuntimeMessage(
      { type: 'handoff:takePendingJump', conversationId: 'conv-2' },
      tab2,
    );
    expect(taken2.ok).toBe(true);
    if (taken2.ok) {
      expect(taken2.data).toMatchObject({
        conversationId: 'conv-2',
        messageId: 'msg-2',
        messageIndex: 1,
        preview: 'Second tab preview',
        role: 'user',
      });
    }
  });

  it('supports non-destructive getPendingJump peeking and explicit clearPendingJump', async () => {
    const tab = makeTabSender(303);

    await sendRuntimeMessage(
      {
        type: 'handoff:setPendingJump',
        payload: {
          conversationId: 'conv-peek',
          messageId: 'msg-peek',
          messageIndex: 2,
          preview: 'Peekable message',
          role: 'assistant',
        },
      },
      tab,
    );

    // Mismatched conversation returns null without clearing the stored handoff.
    const mismatch = await sendRuntimeMessage(
      { type: 'handoff:getPendingJump', conversationId: 'conv-other' },
      tab,
    );
    expect(mismatch).toEqual({ ok: true, data: null });
    expect(sessionStore.has(`${PENDING_JUMP_SESSION_PREFIX}303`)).toBe(true);

    // Matching peek returns the handoff twice without deleting it.
    const firstPeek = await sendRuntimeMessage(
      { type: 'handoff:getPendingJump', conversationId: 'conv-peek' },
      tab,
    );
    const secondPeek = await sendRuntimeMessage(
      { type: 'handoff:getPendingJump', conversationId: 'conv-peek' },
      tab,
    );
    expect(firstPeek.ok).toBe(true);
    expect(secondPeek).toEqual(firstPeek);
    expect(sessionStore.has(`${PENDING_JUMP_SESSION_PREFIX}303`)).toBe(true);

    // Explicit clear removes the handoff cleanly.
    const cleared = await sendRuntimeMessage({ type: 'handoff:clearPendingJump' }, tab);
    expect(cleared).toEqual({ ok: true, data: true });
    expect(sessionStore.has(`${PENDING_JUMP_SESSION_PREFIX}303`)).toBe(false);

    const afterClear = await sendRuntimeMessage(
      { type: 'handoff:getPendingJump', conversationId: 'conv-peek' },
      tab,
    );
    expect(afterClear).toEqual({ ok: true, data: null });

    // Direct helper expiry and clear check.
    const now = 1_700_000_000_000;
    sessionStore.set(`${PENDING_JUMP_SESSION_PREFIX}304`, {
      conversationId: 'conv-expired',
      messageId: 'm-exp',
      messageIndex: 0,
      preview: 'expired',
      role: 'user',
      at: now,
    });
    expect(
      await getTabPendingJump(304, 'conv-expired', now + PENDING_JUMP_MAX_AGE_MS + 1),
    ).toBeNull();
    expect(sessionStore.has(`${PENDING_JUMP_SESSION_PREFIX}304`)).toBe(false);

    sessionStore.set(`${PENDING_JUMP_SESSION_PREFIX}305`, {
      conversationId: 'conv-clear',
      messageId: 'm-clr',
      messageIndex: 0,
      preview: 'clear me',
      role: 'user',
      at: now,
    });
    expect(await clearTabPendingJump(305)).toBe(true);
    expect(sessionStore.has(`${PENDING_JUMP_SESSION_PREFIX}305`)).toBe(false);
  });

  it('isolates pending folder assignments across tabs and preserves fromId/knownIds semantics', async () => {
    const tab1 = makeTabSender(11);
    const tab2 = makeTabSender(22);

    expect(
      await sendRuntimeMessage(
        {
          type: 'handoff:setPendingFolder',
          payload: {
            folderId: 'folder-1',
            knownIds: ['known-1', 'known-1'],
            fromId: 'source-1',
          },
        },
        tab1,
      ),
    ).toEqual({ ok: true, data: true });

    expect(
      await sendRuntimeMessage(
        {
          type: 'handoff:setPendingFolder',
          payload: {
            folderId: 'folder-2',
            knownIds: ['known-2'],
            fromId: null,
          },
        },
        tab2,
      ),
    ).toEqual({ ok: true, data: true });

    // Source and known IDs do not consume the handoff.
    expect(
      await sendRuntimeMessage(
        { type: 'handoff:takePendingFolder', conversationId: 'source-1' },
        tab1,
      ),
    ).toEqual({ ok: true, data: null });
    expect(
      await sendRuntimeMessage(
        { type: 'handoff:takePendingFolder', conversationId: 'known-1' },
        tab1,
      ),
    ).toEqual({ ok: true, data: null });

    // First unknown conversation consumes tab 1's folder, leaving tab 2 intact.
    expect(
      await sendRuntimeMessage(
        { type: 'handoff:takePendingFolder', conversationId: 'new-conv-1' },
        tab1,
      ),
    ).toEqual({ ok: true, data: 'folder-1' });
    expect(
      await sendRuntimeMessage(
        { type: 'handoff:takePendingFolder', conversationId: 'new-conv-2' },
        tab1,
      ),
    ).toEqual({ ok: true, data: null });

    expect(
      await sendRuntimeMessage(
        { type: 'handoff:takePendingFolder', conversationId: 'new-conv-2' },
        tab2,
      ),
    ).toEqual({ ok: true, data: 'folder-2' });
  });

  it('rejects handoff requests without a tab id or with invalid payloads', async () => {
    const noTabSender: SenderInfo = {
      id: EXTENSION_ID,
      url: `${EXTENSION_ORIGIN}options.html`,
    };

    const missingTab = await sendRuntimeMessage({ type: 'handoff:getPendingFolder' }, noTabSender);
    expect(missingTab.ok).toBe(false);

    const invalidJump = await sendRuntimeMessage(
      {
        type: 'handoff:setPendingJump',
        payload: {
          conversationId: '',
          messageIndex: -1,
          preview: 'bad',
        },
      },
      makeTabSender(5),
    );
    expect(invalidJump.ok).toBe(false);

    const invalidFolder = await sendRuntimeMessage(
      {
        type: 'handoff:setPendingFolder',
        payload: {
          folderId: '',
          knownIds: [],
          fromId: null,
        },
      },
      makeTabSender(5),
    );
    expect(invalidFolder.ok).toBe(false);

    const traversalJump = await sendRuntimeMessage(
      {
        type: 'handoff:setPendingJump',
        payload: {
          conversationId: '../auth/logout',
          messageIndex: 0,
          preview: 'crafted',
        },
      },
      makeTabSender(5),
    );
    expect(traversalJump.ok).toBe(false);

    const traversalTakeJump = await sendRuntimeMessage(
      {
        type: 'handoff:takePendingJump',
        conversationId: '/api/auth/session',
      },
      makeTabSender(5),
    );
    expect(traversalTakeJump.ok).toBe(false);

    const traversalFolder = await sendRuntimeMessage(
      {
        type: 'handoff:setPendingFolder',
        payload: {
          folderId: 'folder-1',
          knownIds: ['%2e%2e'],
          fromId: null,
        },
      },
      makeTabSender(5),
    );
    expect(traversalFolder.ok).toBe(false);

    const traversalTakeFolder = await sendRuntimeMessage(
      {
        type: 'handoff:takePendingFolder',
        conversationId: '?foo=1',
      },
      makeTabSender(5),
    );
    expect(traversalTakeFolder.ok).toBe(false);
  });

  it('expires stale handoffs and drops corrupted session entries', async () => {
    const now = 1_700_000_000_000;
    sessionStore.set(`${PENDING_JUMP_SESSION_PREFIX}7`, {
      conversationId: 'conv-1',
      messageId: 'm1',
      messageIndex: 0,
      preview: 'old',
      role: 'user',
      at: now,
    });
    expect(await takeTabPendingJump(7, 'conv-1', now + PENDING_JUMP_MAX_AGE_MS + 1)).toBeNull();
    expect(sessionStore.has(`${PENDING_JUMP_SESSION_PREFIX}7`)).toBe(false);

    sessionStore.set(`${PENDING_FOLDER_SESSION_PREFIX}7`, {
      folderId: 'f1',
      knownIds: [],
      fromId: null,
      at: now,
    });
    expect(
      await takeTabPendingFolder(7, 'new-chat', now + PENDING_FOLDER_MAX_AGE_MS + 1),
    ).toBeNull();
    expect(sessionStore.has(`${PENDING_FOLDER_SESSION_PREFIX}7`)).toBe(false);

    sessionStore.set(`${PENDING_JUMP_SESSION_PREFIX}8`, { corrupted: true });
    expect(await takeTabPendingJump(8, 'conv-1', now)).toBeNull();
    expect(sessionStore.has(`${PENDING_JUMP_SESSION_PREFIX}8`)).toBe(false);
  });

  it('clears tab handoffs when the tab is removed', async () => {
    const tab = makeTabSender(99);
    await sendRuntimeMessage(
      {
        type: 'handoff:setPendingJump',
        payload: { conversationId: 'c1', messageIndex: 0, preview: 'hi' },
      },
      tab,
    );
    await sendRuntimeMessage(
      {
        type: 'handoff:setPendingFolder',
        payload: { folderId: 'f1', knownIds: [], fromId: null },
      },
      tab,
    );

    expect(sessionStore.has(`${PENDING_JUMP_SESSION_PREFIX}99`)).toBe(true);
    expect(sessionStore.has(`${PENDING_FOLDER_SESSION_PREFIX}99`)).toBe(true);

    mocks.onRemovedListener?.(99);
    await Promise.resolve();

    expect(sessionStore.has(`${PENDING_JUMP_SESSION_PREFIX}99`)).toBe(false);
    expect(sessionStore.has(`${PENDING_FOLDER_SESSION_PREFIX}99`)).toBe(false);
  });

  it('clears all tab handoffs while keeping SESSION_SECRET_KEY and unrelated session keys intact', async () => {
    const tab1 = makeTabSender(101);
    const tab2 = makeTabSender(202);
    sessionStore.set(SESSION_SECRET_KEY, { encrypted: 'keep-me' });
    sessionStore.set('anexo:otherSession', { keep: true });

    await sendRuntimeMessage(
      {
        type: 'handoff:setPendingJump',
        payload: { conversationId: 'c1', messageIndex: 0, preview: 'jump 1' },
      },
      tab1,
    );
    await sendRuntimeMessage(
      {
        type: 'handoff:setPendingFolder',
        payload: { folderId: 'f1', knownIds: [], fromId: null },
      },
      tab1,
    );
    await sendRuntimeMessage(
      {
        type: 'handoff:setPendingJump',
        payload: { conversationId: 'c2', messageIndex: 1, preview: 'jump 2' },
      },
      tab2,
    );

    await clearAllTabHandoffs();

    expect(sessionStore.has(`${PENDING_JUMP_SESSION_PREFIX}101`)).toBe(false);
    expect(sessionStore.has(`${PENDING_FOLDER_SESSION_PREFIX}101`)).toBe(false);
    expect(sessionStore.has(`${PENDING_JUMP_SESSION_PREFIX}202`)).toBe(false);
    expect(sessionStore.get(SESSION_SECRET_KEY)).toEqual({ encrypted: 'keep-me' });
    expect(sessionStore.get('anexo:otherSession')).toEqual({ keep: true });

    // Calling again when no handoff keys exist does not call remove unnecessarily.
    mocks.storageSession.remove.mockClear();
    await clearAllTabHandoffs();
    expect(mocks.storageSession.remove).not.toHaveBeenCalled();
  });

  it('preserves optional anchor fields on pending jumps and rejects out-of-bounds values', async () => {
    const tab = makeTabSender(404);

    const setAnchored = await sendRuntimeMessage(
      {
        type: 'handoff:setPendingJump',
        payload: {
          conversationId: 'conv-anchored',
          messageId: 'msg-anchored',
          messageIndex: 3,
          preview: 'rate limits',
          role: 'assistant',
          anchorText: 'rate limits',
          anchorOccurrence: 2,
          anchorPrefix: 'second note about',
          anchorSuffix: 'in beta.',
        },
      },
      tab,
    );
    expect(setAnchored).toEqual({ ok: true, data: true });

    const peeked = await sendRuntimeMessage(
      { type: 'handoff:getPendingJump', conversationId: 'conv-anchored' },
      tab,
    );
    expect(peeked.ok).toBe(true);
    if (peeked.ok) {
      expect(peeked.data).toMatchObject({
        conversationId: 'conv-anchored',
        messageId: 'msg-anchored',
        messageIndex: 3,
        preview: 'rate limits',
        role: 'assistant',
        anchorText: 'rate limits',
        anchorOccurrence: 2,
        anchorPrefix: 'second note about',
        anchorSuffix: 'in beta.',
      });
    }

    const tooLongAnchor = await sendRuntimeMessage(
      {
        type: 'handoff:setPendingJump',
        payload: {
          conversationId: 'conv-anchored',
          messageIndex: 0,
          preview: 'ok',
          anchorText: 'a'.repeat(2_001),
        },
      },
      tab,
    );
    expect(tooLongAnchor.ok).toBe(false);

    const negativeOccurrence = await sendRuntimeMessage(
      {
        type: 'handoff:setPendingJump',
        payload: {
          conversationId: 'conv-anchored',
          messageIndex: 0,
          preview: 'ok',
          anchorOccurrence: -1,
        },
      },
      tab,
    );
    expect(negativeOccurrence.ok).toBe(false);

    const tooLongPrefix = await sendRuntimeMessage(
      {
        type: 'handoff:setPendingJump',
        payload: {
          conversationId: 'conv-anchored',
          messageIndex: 0,
          preview: 'ok',
          anchorPrefix: 'p'.repeat(121),
        },
      },
      tab,
    );
    expect(tooLongPrefix.ok).toBe(false);

    const tooLongSuffix = await sendRuntimeMessage(
      {
        type: 'handoff:setPendingJump',
        payload: {
          conversationId: 'conv-anchored',
          messageIndex: 0,
          preview: 'ok',
          anchorSuffix: 's'.repeat(121),
        },
      },
      tab,
    );
    expect(tooLongSuffix.ok).toBe(false);
  });
});
