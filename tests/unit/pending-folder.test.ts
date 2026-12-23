// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RuntimeRequest } from '@/types/messages';

const mocks = vi.hoisted(() => ({
  request: vi.fn<(message: RuntimeRequest) => Promise<unknown>>(),
}));

vi.mock('@/platform/messaging', () => ({
  request: (message: RuntimeRequest) => mocks.request(message),
}));

import {
  clearPendingFolderForNewChat,
  hydratePendingFolderAssignment,
  rememberFolderForNewChat,
  resetPendingFolderCache,
  takePendingFolderAssignment,
} from '../../src/app/sidebar/pending-folder';

describe('pending folder assignment', () => {
  beforeEach(() => {
    resetPendingFolderCache();
    mocks.request.mockReset();
    mocks.request.mockResolvedValue(true);
    sessionStorage.clear();
  });

  it('assigns the first new conversation, clears the pending value, and never writes sessionStorage', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    await rememberFolderForNewChat('folder-a', ['existing-1', 'existing-2'], null);
    const now = Date.now();

    expect(setItemSpy).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
    expect(mocks.request).toHaveBeenCalledWith({
      type: 'handoff:setPendingFolder',
      payload: {
        folderId: 'folder-a',
        knownIds: ['existing-1', 'existing-2'],
        fromId: null,
      },
    });

    expect(takePendingFolderAssignment('new-conversation', now)).toBe('folder-a');
    expect(mocks.request).toHaveBeenCalledWith({ type: 'handoff:clearPendingFolder' });
    expect(takePendingFolderAssignment('another-conversation', now)).toBeNull();
    setItemSpy.mockRestore();
  });

  it('skips the source conversation, then assigns the new one', async () => {
    await rememberFolderForNewChat('folder-a', ['existing-1'], 'existing-1');
    const now = Date.now();

    expect(takePendingFolderAssignment('existing-1', now)).toBeNull();
    expect(takePendingFolderAssignment('new-conversation', now)).toBe('folder-a');
  });

  it('does not consume the pending value for a known conversation', async () => {
    await rememberFolderForNewChat('folder-a', ['existing-1'], 'source-conversation');

    expect(takePendingFolderAssignment('existing-1', Date.now())).toBeNull();
    expect(takePendingFolderAssignment('new-conversation', Date.now())).toBe('folder-a');
  });

  it('drops stale and malformed pending values hydrated from background', async () => {
    await rememberFolderForNewChat('folder-a', [], null);
    expect(takePendingFolderAssignment('new-conversation', Date.now() + 11 * 60_000)).toBeNull();

    mocks.request.mockResolvedValueOnce({ folderId: 123, knownIds: 'bad', at: 'nope' });
    await hydratePendingFolderAssignment();
    expect(takePendingFolderAssignment('new-conversation', Date.now())).toBeNull();
    expect(mocks.request).toHaveBeenCalledWith({ type: 'handoff:clearPendingFolder' });
  });

  it('hydrates a valid pending folder assignment across full page reloads', async () => {
    const now = Date.now();
    mocks.request.mockResolvedValueOnce({
      folderId: 'folder-reloaded',
      knownIds: ['old-1'],
      fromId: 'source-1',
      at: now,
    });

    await hydratePendingFolderAssignment(now);
    expect(takePendingFolderAssignment('source-1', now)).toBeNull();
    expect(takePendingFolderAssignment('old-1', now)).toBeNull();
    expect(takePendingFolderAssignment('brand-new', now)).toBe('folder-reloaded');
  });

  it('can be cleared when opening a new chat from a non-folder view', async () => {
    await rememberFolderForNewChat('folder-a', [], null);
    await clearPendingFolderForNewChat();
    expect(takePendingFolderAssignment('new-conversation', Date.now())).toBeNull();
    expect(mocks.request).toHaveBeenLastCalledWith({ type: 'handoff:clearPendingFolder' });
  });
});
