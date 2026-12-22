import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DbCommand } from '@/data/commands';
import { createDefaultDb } from '@/data/defaults';
import type { AnexoDb } from '@/data/schema';

const mocks = vi.hoisted(() => ({
  dispatchDbCommand: vi.fn<(command: DbCommand) => Promise<AnexoDb>>(),
}));

vi.mock('@/data/repository', () => ({
  dispatchDbCommand: (command: DbCommand) => mocks.dispatchDbCommand(command),
}));

import { dispatchAndCommit, resetData, updateFlags, updateSettings } from '@/stores/actions';
import { useDbStore } from '@/stores/db-store';
import { useSideChatStore } from '@/stores/sidechat-store';
import { useUiStore, type NoteTarget, type PromptDraft } from '@/stores/ui-store';

function resetStores(): void {
  useDbStore.setState({
    db: createDefaultDb(1_000),
    hydrated: false,
    error: null,
  });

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
    promptDraft: null,
  });

  useSideChatStore.getState().clear();
}

beforeEach(() => {
  mocks.dispatchDbCommand.mockReset();
  resetStores();
});

describe('stores/actions', () => {
  it('dispatchAndCommit dispatches command, commits to db-store, and returns next DB', async () => {
    const nextDb = createDefaultDb(2_000);
    nextDb.revision = 3;
    nextDb.flags.welcomeSeen = true;
    mocks.dispatchDbCommand.mockResolvedValue(nextDb);

    useDbStore.getState().setError('previous error');

    const command: DbCommand = { kind: 'flags/patch', patch: { welcomeSeen: true } };
    const result = await dispatchAndCommit(command);

    expect(mocks.dispatchDbCommand).toHaveBeenCalledTimes(1);
    expect(mocks.dispatchDbCommand).toHaveBeenCalledWith(command);
    expect(result).toBe(nextDb);
    expect(useDbStore.getState().db).toBe(nextDb);
    expect(useDbStore.getState().hydrated).toBe(true);
    expect(useDbStore.getState().error).toBeNull();
  });

  it('updateSettings dispatches settings/patch and commits to db-store', async () => {
    const nextDb = createDefaultDb(3_000);
    nextDb.revision = 1;
    nextDb.settings.theme = 'dark';
    nextDb.settings.ui.railOpen = true;
    mocks.dispatchDbCommand.mockResolvedValue(nextDb);

    await updateSettings({ theme: 'dark', ui: { railOpen: true } });

    expect(mocks.dispatchDbCommand).toHaveBeenCalledTimes(1);
    expect(mocks.dispatchDbCommand).toHaveBeenCalledWith({
      kind: 'settings/patch',
      patch: { theme: 'dark', ui: { railOpen: true } },
    });
    expect(useDbStore.getState().db).toBe(nextDb);
    expect(useDbStore.getState().hydrated).toBe(true);
  });

  it('updateFlags dispatches flags/patch and commits to db-store', async () => {
    const nextDb = createDefaultDb(4_000);
    nextDb.revision = 2;
    nextDb.flags.welcomeSeen = true;
    nextDb.flags.onboardingSeenAt = 4_000;
    mocks.dispatchDbCommand.mockResolvedValue(nextDb);

    await updateFlags({ welcomeSeen: true, onboardingSeenAt: 4_000 });

    expect(mocks.dispatchDbCommand).toHaveBeenCalledTimes(1);
    expect(mocks.dispatchDbCommand).toHaveBeenCalledWith({
      kind: 'flags/patch',
      patch: { welcomeSeen: true, onboardingSeenAt: 4_000 },
    });
    expect(useDbStore.getState().db).toBe(nextDb);
    expect(useDbStore.getState().hydrated).toBe(true);
  });

  it('resetData dispatches db/reset and commits to db-store', async () => {
    const resetDb = createDefaultDb(5_000);
    resetDb.revision = 5;
    mocks.dispatchDbCommand.mockResolvedValue(resetDb);

    await resetData();

    expect(mocks.dispatchDbCommand).toHaveBeenCalledTimes(1);
    expect(mocks.dispatchDbCommand).toHaveBeenCalledWith({ kind: 'db/reset' });
    expect(useDbStore.getState().db).toBe(resetDb);
    expect(useDbStore.getState().hydrated).toBe(true);
  });

  it('propagates errors from dispatchDbCommand without mutating db-store', async () => {
    const initialDb = useDbStore.getState().db;
    mocks.dispatchDbCommand.mockRejectedValue(new Error('Background offline'));

    await expect(updateSettings({ theme: 'light' })).rejects.toThrow('Background offline');

    expect(useDbStore.getState().db).toBe(initialDb);
    expect(useDbStore.getState().hydrated).toBe(false);
  });

  it('ignores stale revisions when db-store is already hydrated', async () => {
    const newerDb = createDefaultDb(6_000);
    newerDb.revision = 10;
    newerDb.settings.theme = 'dark';
    useDbStore.getState().setDb(newerDb);

    const staleDb = createDefaultDb(5_000);
    staleDb.revision = 9;
    staleDb.settings.theme = 'light';
    mocks.dispatchDbCommand.mockResolvedValue(staleDb);

    await updateSettings({ theme: 'light' });

    expect(useDbStore.getState().db).toBe(newerDb);
    expect(useDbStore.getState().db.revision).toBe(10);
  });
});

describe('stores/ui-store', () => {
  it('enforces mutual exclusion between command center and board', () => {
    const ui = useUiStore.getState();
    expect(ui.commandCenterOpen).toBe(false);
    expect(ui.commandCenterSection).toBe('general');
    expect(ui.boardOpen).toBe(false);

    useUiStore.getState().openBoard();
    expect(useUiStore.getState().boardOpen).toBe(true);
    expect(useUiStore.getState().commandCenterOpen).toBe(false);

    useUiStore.getState().openCommandCenter('library');
    expect(useUiStore.getState().commandCenterOpen).toBe(true);
    expect(useUiStore.getState().commandCenterSection).toBe('library');
    expect(useUiStore.getState().boardOpen).toBe(false);

    useUiStore.getState().openBoard();
    expect(useUiStore.getState().boardOpen).toBe(true);
    expect(useUiStore.getState().commandCenterOpen).toBe(false);

    useUiStore.getState().closeBoard();
    expect(useUiStore.getState().boardOpen).toBe(false);
  });

  it('defaults openCommandCenter section to general and resets section on close', () => {
    useUiStore.getState().openCommandCenter('about');
    expect(useUiStore.getState().commandCenterOpen).toBe(true);
    expect(useUiStore.getState().commandCenterSection).toBe('about');

    useUiStore.getState().closeCommandCenter();
    expect(useUiStore.getState().commandCenterOpen).toBe(false);
    expect(useUiStore.getState().commandCenterSection).toBe('general');

    useUiStore.getState().openCommandCenter();
    expect(useUiStore.getState().commandCenterOpen).toBe(true);
    expect(useUiStore.getState().commandCenterSection).toBe('general');
  });

  it('increments organizerRequest nonce on each call and defaults folderId to all', () => {
    useUiStore.getState().requestOrganizer();
    const first = useUiStore.getState().organizerRequest;
    expect(first).not.toBeNull();
    expect(first?.folderId).toBe('all');

    useUiStore.getState().requestOrganizer('folder-1');
    const second = useUiStore.getState().organizerRequest;
    expect(second?.folderId).toBe('folder-1');
    expect(second?.nonce).toBe((first?.nonce ?? 0) + 1);

    useUiStore.getState().requestOrganizer('folder-1');
    const third = useUiStore.getState().organizerRequest;
    expect(third?.folderId).toBe('folder-1');
    expect(third?.nonce).toBe((second?.nonce ?? 0) + 1);
  });

  it('manages optimizer, palettes, noteTarget, and promptDraft state', () => {
    useUiStore.getState().openOptimizer('Summarize this');
    expect(useUiStore.getState().optimizerOpen).toBe(true);
    expect(useUiStore.getState().optimizerInput).toBe('Summarize this');
    useUiStore.getState().closeOptimizer();
    expect(useUiStore.getState().optimizerOpen).toBe(false);

    useUiStore.getState().openPromptPalette();
    expect(useUiStore.getState().promptPaletteOpen).toBe(true);
    useUiStore.getState().closePromptPalette();
    expect(useUiStore.getState().promptPaletteOpen).toBe(false);

    useUiStore.getState().openPalette();
    expect(useUiStore.getState().paletteOpen).toBe(true);
    useUiStore.getState().closePalette();
    expect(useUiStore.getState().paletteOpen).toBe(false);

    const target: NoteTarget = {
      conversationId: 'conv-1',
      conversationTitle: 'Planning',
      messageId: 'msg-1',
      messageIndex: 2,
      role: 'assistant',
      anchorText: 'Key takeaway',
    };
    useUiStore.getState().openNoteTarget(target);
    expect(useUiStore.getState().noteTarget).toEqual(target);
    useUiStore.getState().closeNoteTarget();
    expect(useUiStore.getState().noteTarget).toBeNull();

    const draft: PromptDraft = { label: 'Refactor', content: 'Refactor this function' };
    useUiStore.getState().openPromptDraft(draft);
    expect(useUiStore.getState().promptDraft).toEqual(draft);
    expect(useUiStore.getState().commandCenterOpen).toBe(true);
    expect(useUiStore.getState().commandCenterSection).toBe('library');

    useUiStore.getState().closePromptDraft();
    expect(useUiStore.getState().promptDraft).toBeNull();
  });
});

describe('stores/sidechat-store', () => {
  it('starts empty, appends messages immutably in order, and clears them', () => {
    expect(useSideChatStore.getState().messages).toEqual([]);

    const initialRef = useSideChatStore.getState().messages;
    useSideChatStore.getState().add({ role: 'user', content: 'Hello' });
    const afterFirst = useSideChatStore.getState().messages;

    expect(afterFirst).not.toBe(initialRef);
    expect(afterFirst).toEqual([{ role: 'user', content: 'Hello' }]);

    useSideChatStore.getState().add({ role: 'assistant', content: 'Hi there!' });
    const afterSecond = useSideChatStore.getState().messages;

    expect(afterSecond).not.toBe(afterFirst);
    expect(afterSecond).toEqual([
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: 'Hi there!' },
    ]);

    useSideChatStore.getState().clear();
    expect(useSideChatStore.getState().messages).toEqual([]);
  });
});
