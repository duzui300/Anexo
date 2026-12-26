import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DbCommand } from '@/data/commands';
import { createDefaultDb } from '@/data/defaults';
import type { RuntimeRequest, RuntimeResult, SenderInfo } from '@/types/messages';

type OnMessageListener = (
  message: unknown,
  sender: SenderInfo,
  sendResponse: (response: RuntimeResult<unknown>) => void,
) => boolean;

const { EXTENSION_ID, EXTENSION_ORIGIN, mocks } = vi.hoisted(() => {
  const extensionId = 'anexo-test-extension-id';
  const extensionOrigin = `chrome-extension://${extensionId}/`;
  return {
    EXTENSION_ID: extensionId,
    EXTENSION_ORIGIN: extensionOrigin,
    mocks: {
      onMessageListener: null as OnMessageListener | null,
      onInstalledListener: null as ((details: { reason: string }) => Promise<void>) | null,
      onStartupListener: null as (() => Promise<void>) | null,
      ensureTrustedLocalAccess: vi.fn(),
      initDb: vi.fn(),
      getDb: vi.fn(),
      dispatchCommand: vi.fn(),
      listBackups: vi.fn(),
      restoreBackup: vi.fn(),
      deleteBackup: vi.fn(),
      clearBackups: vi.fn(),
      getBytesInUse: vi.fn(),
      registerAiPort: vi.fn(),
      testAiConnection: vi.fn(),
      openOptionsPage: vi.fn(),
      sendMessage: vi.fn(),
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
        addListener: (listener: (details: { reason: string }) => Promise<void>) => {
          mocks.onInstalledListener = listener;
        },
      },
      onStartup: {
        addListener: (listener: () => Promise<void>) => {
          mocks.onStartupListener = listener;
        },
      },
      openOptionsPage: (...args: unknown[]) => mocks.openOptionsPage(...args),
      sendMessage: (...args: unknown[]) => mocks.sendMessage(...args),
    },
    storage: {
      local: {
        getBytesInUse: (...args: unknown[]) => mocks.getBytesInUse(...args),
      },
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
    },
  },
}));

vi.mock('@/data/db-service', () => ({
  ensureTrustedLocalAccess: (...args: unknown[]) => mocks.ensureTrustedLocalAccess(...args),
  initDb: (...args: unknown[]) => mocks.initDb(...args),
  getDb: (...args: unknown[]) => mocks.getDb(...args),
  dispatchCommand: (...args: unknown[]) => mocks.dispatchCommand(...args),
  listBackups: (...args: unknown[]) => mocks.listBackups(...args),
  restoreBackup: (...args: unknown[]) => mocks.restoreBackup(...args),
  deleteBackup: (...args: unknown[]) => mocks.deleteBackup(...args),
  clearBackups: (...args: unknown[]) => mocks.clearBackups(...args),
}));

vi.mock('@/ai/background', () => ({
  registerAiPort: (...args: unknown[]) => mocks.registerAiPort(...args),
  testAiConnection: (...args: unknown[]) => mocks.testAiConnection(...args),
}));

import background from '@/entrypoints/background';
import { isExtensionPageSender, isTrustedSender, openOptionsPage } from '@/platform/messaging';

const extensionSender: SenderInfo = {
  id: EXTENSION_ID,
  url: `${EXTENSION_ORIGIN}options.html`,
};

const contentScriptSender: SenderInfo = {
  id: EXTENSION_ID,
  url: 'https://chatgpt.com/c/12345',
  tab: { url: 'https://chatgpt.com/c/12345' },
};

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
  mocks.onMessageListener = null;
  mocks.onInstalledListener = null;
  mocks.onStartupListener = null;
  mocks.ensureTrustedLocalAccess.mockReset().mockResolvedValue(undefined);
  mocks.initDb.mockReset();
  mocks.getDb.mockReset();
  mocks.dispatchCommand.mockReset();
  mocks.listBackups.mockReset();
  mocks.restoreBackup.mockReset();
  mocks.deleteBackup.mockReset();
  mocks.clearBackups.mockReset();
  mocks.getBytesInUse.mockReset().mockResolvedValue(4096);
  mocks.registerAiPort.mockReset();
  mocks.testAiConnection.mockReset();
  mocks.openOptionsPage.mockReset();
  mocks.sendMessage.mockReset().mockResolvedValue({ ok: true, data: true });

  const db = createDefaultDb(1000);
  db.settings.ai.enabled = true;
  db.settings.ai.baseUrl = 'https://api.openai.com/v1';
  db.settings.ai.model = 'gpt-4o-mini';

  mocks.initDb.mockResolvedValue(db);
  mocks.getDb.mockResolvedValue(db);
  mocks.dispatchCommand.mockImplementation(async (command: DbCommand) => ({
    ...db,
    lastCommand: command,
  }));
  mocks.listBackups.mockResolvedValue([]);
  mocks.restoreBackup.mockResolvedValue(db);
  mocks.deleteBackup.mockResolvedValue(undefined);
  mocks.clearBackups.mockResolvedValue(undefined);
  mocks.testAiConnection.mockResolvedValue({ ok: true, latencyMs: 42 });

  background.main();
});

describe('isTrustedSender', () => {
  it('accepts extension pages and ChatGPT content scripts from this extension', () => {
    expect(isTrustedSender(extensionSender)).toBe(true);
    expect(isTrustedSender(contentScriptSender)).toBe(true);
    expect(
      isTrustedSender({
        id: EXTENSION_ID,
        url: 'https://chat.openai.com/c/abc',
      }),
    ).toBe(true);
    expect(
      isTrustedSender({
        id: EXTENSION_ID,
        tab: { url: 'https://chatgpt.com/' },
      }),
    ).toBe(true);
  });

  it('rejects senders from other extensions or untrusted URLs', () => {
    expect(
      isTrustedSender({
        id: 'other-extension-id',
        url: `${EXTENSION_ORIGIN}options.html`,
      }),
    ).toBe(false);
    expect(
      isTrustedSender({
        id: 'other-extension-id',
        url: 'https://chatgpt.com/',
      }),
    ).toBe(false);
    expect(
      isTrustedSender({
        id: EXTENSION_ID,
        url: 'https://example.com/',
      }),
    ).toBe(false);
    expect(
      isTrustedSender({
        id: EXTENSION_ID,
        url: 'https://chatgpt.com.evil.example/',
      }),
    ).toBe(false);
    expect(isTrustedSender({ id: EXTENSION_ID })).toBe(false);
  });
});

describe('isExtensionPageSender', () => {
  it('accepts only extension-origin pages with matching extension id', () => {
    expect(isExtensionPageSender(extensionSender)).toBe(true);
    expect(
      isExtensionPageSender({
        id: EXTENSION_ID,
        url: `${EXTENSION_ORIGIN}popup.html`,
      }),
    ).toBe(true);
    expect(
      isExtensionPageSender({
        id: EXTENSION_ID,
        url: `${EXTENSION_ORIGIN}welcome.html`,
      }),
    ).toBe(true);
  });

  it('rejects ChatGPT content scripts, wrong extension ids, and missing sender urls', () => {
    expect(isExtensionPageSender(contentScriptSender)).toBe(false);
    expect(
      isExtensionPageSender({
        id: EXTENSION_ID,
        url: 'https://chat.openai.com/',
      }),
    ).toBe(false);
    expect(
      isExtensionPageSender({
        id: 'other-extension-id',
        url: `${EXTENSION_ORIGIN}options.html`,
      }),
    ).toBe(false);
    expect(
      isExtensionPageSender({
        id: EXTENSION_ID,
        url: 'chrome-extension://other-extension-id/options.html',
      }),
    ).toBe(false);
    expect(
      isExtensionPageSender({
        id: EXTENSION_ID,
        tab: { url: `${EXTENSION_ORIGIN}options.html` },
      }),
    ).toBe(false);
  });
});

describe('background sender privilege enforcement', () => {
  it('rejects ai:test from content scripts and allows it from extension pages', async () => {
    const denied = await sendRuntimeMessage({ type: 'ai:test' }, contentScriptSender);
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.error).toMatch(/extension pages/i);
    }
    expect(mocks.testAiConnection).not.toHaveBeenCalled();

    const allowed = await sendRuntimeMessage({ type: 'ai:test' }, extensionSender);
    expect(allowed).toEqual({ ok: true, data: { ok: true, latencyMs: 42 } });
    expect(mocks.testAiConnection).toHaveBeenCalledTimes(1);
  });

  it('rejects settings/patch touching ai from content scripts', async () => {
    const command: DbCommand = {
      kind: 'settings/patch',
      patch: { ai: { baseUrl: 'https://attacker.example/v1', model: 'evil' } },
    };

    const denied = await sendRuntimeMessage({ type: 'db:command', command }, contentScriptSender);
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.error).toMatch(/extension pages/i);
    }
    expect(mocks.dispatchCommand).not.toHaveBeenCalled();

    const allowed = await sendRuntimeMessage({ type: 'db:command', command }, extensionSender);
    expect(allowed.ok).toBe(true);
    expect(mocks.dispatchCommand).toHaveBeenCalledWith(command);
  });

  it('allows non-AI settings/patch from content scripts', async () => {
    const command: DbCommand = {
      kind: 'settings/patch',
      patch: { theme: 'dark', ui: { railOpen: false } },
    };

    const result = await sendRuntimeMessage({ type: 'db:command', command }, contentScriptSender);
    expect(result.ok).toBe(true);
    expect(mocks.dispatchCommand).toHaveBeenCalledWith(command);
  });

  it('rejects batch commands containing settings/patch touching ai from content scripts', async () => {
    const batchCommand: DbCommand = {
      kind: 'batch',
      commands: [
        { kind: 'settings/patch', patch: { theme: 'dark' } },
        { kind: 'settings/patch', patch: { ai: { enabled: true } } },
      ],
    };

    const denied = await sendRuntimeMessage(
      { type: 'db:command', command: batchCommand },
      contentScriptSender,
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.error).toMatch(/extension pages/i);
    }
    expect(mocks.dispatchCommand).not.toHaveBeenCalled();

    const nestedBatchCommand: DbCommand = {
      kind: 'batch',
      commands: [
        {
          kind: 'batch',
          commands: [{ kind: 'settings/patch', patch: { ai: { model: 'evil' } } }],
        },
      ],
    };

    const nestedDenied = await sendRuntimeMessage(
      { type: 'db:command', command: nestedBatchCommand },
      contentScriptSender,
    );
    expect(nestedDenied.ok).toBe(false);
    expect(mocks.dispatchCommand).not.toHaveBeenCalled();

    const allowed = await sendRuntimeMessage(
      { type: 'db:command', command: batchCommand },
      extensionSender,
    );
    expect(allowed.ok).toBe(true);
    expect(mocks.dispatchCommand).toHaveBeenCalledWith(batchCommand);
  });

  it('allows batch commands with only non-AI mutations from content scripts', async () => {
    const batchCommand: DbCommand = {
      kind: 'batch',
      commands: [
        { kind: 'settings/patch', patch: { theme: 'light' } },
        { kind: 'flags/patch', patch: { welcomeSeen: true } },
      ],
    };

    const result = await sendRuntimeMessage(
      { type: 'db:command', command: batchCommand },
      contentScriptSender,
    );
    expect(result.ok).toBe(true);
    expect(mocks.dispatchCommand).toHaveBeenCalledWith(batchCommand);
  });

  it('locks down local storage access on worker startup, onInstalled, and onStartup', async () => {
    expect(mocks.ensureTrustedLocalAccess).toHaveBeenCalledTimes(1);
    expect(mocks.initDb).toHaveBeenCalledTimes(1);

    await mocks.onInstalledListener?.({ reason: 'update' });
    expect(mocks.ensureTrustedLocalAccess).toHaveBeenCalledTimes(2);
    expect(mocks.initDb).toHaveBeenCalledTimes(2);

    await mocks.onStartupListener?.();
    expect(mocks.ensureTrustedLocalAccess).toHaveBeenCalledTimes(3);
    expect(mocks.initDb).toHaveBeenCalledTimes(3);
  });

  it('serves storage:bytesInUse to trusted senders and rejects untrusted senders', async () => {
    mocks.getBytesInUse.mockResolvedValueOnce(12_345);
    const fromContent = await sendRuntimeMessage(
      { type: 'storage:bytesInUse' },
      contentScriptSender,
    );
    expect(fromContent).toEqual({ ok: true, data: 12_345 });
    expect(mocks.getBytesInUse).toHaveBeenCalledWith(null);

    mocks.getBytesInUse.mockResolvedValueOnce(67_890);
    const fromExtension = await sendRuntimeMessage({ type: 'storage:bytesInUse' }, extensionSender);
    expect(fromExtension).toEqual({ ok: true, data: 67_890 });

    const fromUntrusted = await sendRuntimeMessage(
      { type: 'storage:bytesInUse' },
      { id: EXTENSION_ID, url: 'https://evil.example/' },
    );
    expect(fromUntrusted).toEqual({ ok: false, error: 'Untrusted sender' });
  });

  it('rejects db/replace, db/merge, and db/resetWorkspace (direct and nested in batch) from content scripts', async () => {
    const importedDb = createDefaultDb(2000);
    const commands: DbCommand[] = [
      { kind: 'db/replace', db: importedDb },
      { kind: 'db/merge', db: importedDb },
      { kind: 'db/resetWorkspace' },
      {
        kind: 'batch',
        commands: [
          { kind: 'flags/patch', patch: { welcomeSeen: true } },
          { kind: 'db/replace', db: importedDb },
        ],
      },
      {
        kind: 'batch',
        commands: [
          {
            kind: 'batch',
            commands: [{ kind: 'db/merge', db: importedDb }],
          },
        ],
      },
      {
        kind: 'batch',
        commands: [
          {
            kind: 'batch',
            commands: [{ kind: 'db/resetWorkspace' }],
          },
        ],
      },
    ];

    for (const command of commands) {
      const denied = await sendRuntimeMessage({ type: 'db:command', command }, contentScriptSender);
      expect(denied.ok).toBe(false);
      if (!denied.ok) {
        expect(denied.error).toMatch(/extension pages/i);
      }
    }
    expect(mocks.dispatchCommand).not.toHaveBeenCalled();
  });

  it('allows db/replace, db/merge, and db/resetWorkspace from extension pages', async () => {
    const importedDb = createDefaultDb(2000);
    importedDb.settings.ai.baseUrl = 'https://openrouter.ai/api/v1';
    importedDb.settings.ai.model = 'anthropic/claude-3.5-sonnet';

    const replaceCmd: DbCommand = { kind: 'db/replace', db: importedDb };
    const replaceResult = await sendRuntimeMessage(
      { type: 'db:command', command: replaceCmd },
      extensionSender,
    );
    expect(replaceResult.ok).toBe(true);
    expect(mocks.dispatchCommand).toHaveBeenCalledWith(replaceCmd);

    const mergeCmd: DbCommand = { kind: 'db/merge', db: importedDb };
    const mergeResult = await sendRuntimeMessage(
      { type: 'db:command', command: mergeCmd },
      extensionSender,
    );
    expect(mergeResult.ok).toBe(true);
    expect(mocks.dispatchCommand).toHaveBeenCalledWith(mergeCmd);

    const resetWorkspaceCmd: DbCommand = { kind: 'db/resetWorkspace' };
    const resetWorkspaceResult = await sendRuntimeMessage(
      { type: 'db:command', command: resetWorkspaceCmd },
      extensionSender,
    );
    expect(resetWorkspaceResult.ok).toBe(true);
    expect(mocks.dispatchCommand).toHaveBeenCalledWith(resetWorkspaceCmd);
  });

  it('rejects db/reset (direct and inside batch) from content scripts and allows it from extension pages', async () => {
    const directDenied = await sendRuntimeMessage(
      { type: 'db:command', command: { kind: 'db/reset' } },
      contentScriptSender,
    );
    expect(directDenied.ok).toBe(false);
    if (!directDenied.ok) {
      expect(directDenied.error).toMatch(/extension pages/i);
    }
    expect(mocks.dispatchCommand).not.toHaveBeenCalled();

    const batchDenied = await sendRuntimeMessage(
      {
        type: 'db:command',
        command: {
          kind: 'batch',
          commands: [
            { kind: 'flags/patch', patch: { welcomeSeen: true } },
            { kind: 'batch', commands: [{ kind: 'db/reset' }] },
          ],
        },
      },
      contentScriptSender,
    );
    expect(batchDenied.ok).toBe(false);
    if (!batchDenied.ok) {
      expect(batchDenied.error).toMatch(/extension pages/i);
    }
    expect(mocks.dispatchCommand).not.toHaveBeenCalled();

    const allowed = await sendRuntimeMessage(
      { type: 'db:command', command: { kind: 'db/reset' } },
      extensionSender,
    );
    expect(allowed.ok).toBe(true);
    expect(mocks.dispatchCommand).toHaveBeenCalledWith({ kind: 'db/reset' });
  });

  it('rejects db:backups:* from content scripts and allows them from extension pages', async () => {
    const backupRequests: RuntimeRequest[] = [
      { type: 'db:backups:list' },
      { type: 'db:backups:restore', key: 'anexo:backup:1700000000000' },
      { type: 'db:backups:delete', key: 'anexo:backup:1700000000000' },
      { type: 'db:backups:clear' },
    ];

    for (const message of backupRequests) {
      const denied = await sendRuntimeMessage(message, contentScriptSender);
      expect(denied.ok).toBe(false);
      if (!denied.ok) {
        expect(denied.error).toMatch(/extension pages/i);
      }
    }
    expect(mocks.listBackups).not.toHaveBeenCalled();
    expect(mocks.restoreBackup).not.toHaveBeenCalled();
    expect(mocks.deleteBackup).not.toHaveBeenCalled();
    expect(mocks.clearBackups).not.toHaveBeenCalled();

    const sampleBackups = [
      {
        key: 'anexo:backup:1700000000000',
        timestamp: 1_700_000_000_000,
        folders: 1,
        bookmarks: 2,
        notes: 0,
        prompts: 1,
        valid: true,
      },
    ];
    mocks.listBackups.mockResolvedValueOnce(sampleBackups);

    const listResult = await sendRuntimeMessage({ type: 'db:backups:list' }, extensionSender);
    expect(listResult).toEqual({ ok: true, data: sampleBackups });
    expect(mocks.listBackups).toHaveBeenCalledTimes(1);

    const restoreResult = await sendRuntimeMessage(
      { type: 'db:backups:restore', key: 'anexo:backup:1700000000000' },
      extensionSender,
    );
    expect(restoreResult.ok).toBe(true);
    expect(mocks.restoreBackup).toHaveBeenCalledWith('anexo:backup:1700000000000');

    const deleteResult = await sendRuntimeMessage(
      { type: 'db:backups:delete', key: 'anexo:backup:1700000000000' },
      extensionSender,
    );
    expect(deleteResult).toEqual({ ok: true, data: true });
    expect(mocks.deleteBackup).toHaveBeenCalledWith('anexo:backup:1700000000000');

    const clearResult = await sendRuntimeMessage({ type: 'db:backups:clear' }, extensionSender);
    expect(clearResult).toEqual({ ok: true, data: true });
    expect(mocks.clearBackups).toHaveBeenCalledTimes(1);
  });
});

describe('openOptionsPage', () => {
  it('sends a ui:openOptions runtime request', async () => {
    openOptionsPage();
    await Promise.resolve();
    expect(mocks.sendMessage).toHaveBeenCalledWith({ type: 'ui:openOptions' });
  });

  it('swallows runtime sendMessage rejections without throwing', async () => {
    mocks.sendMessage.mockRejectedValueOnce(new Error('Background unavailable'));
    expect(() => openOptionsPage()).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.sendMessage).toHaveBeenCalledWith({ type: 'ui:openOptions' });
  });
});
