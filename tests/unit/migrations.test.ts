import { describe, expect, it } from 'vitest';
import { createDefaultDb, DEFAULT_SETTINGS } from '../../src/data/defaults';
import { DbTooNewError, normalizeDb } from '../../src/data/migrations';

describe('normalizeDb', () => {
  it('returns null when nothing is stored', () => {
    expect(normalizeDb(undefined)).toBeNull();
    expect(normalizeDb(null)).toBeNull();
  });

  it('migrates a partial v1 document and fills defaults', () => {
    const db = normalizeDb({
      schemaVersion: 1,
      revision: 4,
      folders: {},
      settings: { features: { sidebar: false } },
    });

    expect(db).not.toBeNull();
    expect(db?.revision).toBe(4);
    expect(db?.settings.features.sidebar).toBe(false);
    expect(db?.settings.features.timestamps).toBe(DEFAULT_SETTINGS.features.timestamps);
    expect(db?.settings.ui.railWidth).toBe(DEFAULT_SETTINGS.ui.railWidth);
    expect(db?.flags.welcomeSeen).toBe(false);
  });

  it('round-trips a default document', () => {
    const original = createDefaultDb(1234);
    const parsed = normalizeDb(original);
    expect(parsed).toEqual(original);
  });

  it('rejects documents from a newer schema', () => {
    expect(() => normalizeDb({ schemaVersion: 99 })).toThrow(DbTooNewError);
  });

  it('rejects non-object payloads', () => {
    expect(() => normalizeDb('nope')).toThrow(/not an object/);
  });

  it('rejects invalid folder data', () => {
    expect(() =>
      normalizeDb({
        schemaVersion: 1,
        folders: {
          x: {
            id: 'x',
            name: '',
            color: null,
            parentId: null,
            order: 0,
            createdAt: 1,
            updatedAt: 1,
          },
        },
      }),
    ).toThrow();
  });

  it('drops malformed legacy conversationId entries during local load while preserving valid data', () => {
    const validDb = createDefaultDb(2000);
    validDb.folders.f1 = {
      id: 'f1',
      name: 'Work',
      color: null,
      parentId: null,
      order: 0,
      createdAt: 2000,
      updatedAt: 2000,
    };
    validDb.conversationFolders['valid-conv-1'] = 'f1';
    validDb.conversationFolders['../auth/logout'] = 'f1';
    validDb.conversationFolders['%2e%2e'] = 'f1';
    validDb.bookmarks.good = {
      id: 'good',
      conversationId: 'valid-conv-1',
      messageId: 'm1',
      messageIndex: 0,
      role: 'user',
      preview: 'Good bookmark',
      conversationTitle: 'Good chat',
      createdAt: 2000,
    };
    validDb.bookmarks.bad = {
      id: 'bad',
      conversationId: '/api/auth/session',
      messageId: 'm2',
      messageIndex: 1,
      role: 'assistant',
      preview: 'Bad bookmark',
      conversationTitle: 'Bad chat',
      createdAt: 2000,
    };
    validDb.notes.good = {
      id: 'good',
      conversationId: 'local-chatgpt:abc-123',
      messageId: 'm1',
      messageIndex: 0,
      role: 'assistant',
      anchorText: 'Anchor',
      text: 'Good note',
      conversationTitle: 'Good chat',
      createdAt: 2000,
      updatedAt: 2000,
      orphaned: false,
    };
    validDb.notes.bad = {
      id: 'bad',
      conversationId: '?foo=1',
      messageId: 'm2',
      messageIndex: 1,
      role: 'assistant',
      anchorText: 'Anchor',
      text: 'Bad note',
      conversationTitle: 'Bad chat',
      createdAt: 2000,
      updatedAt: 2000,
      orphaned: false,
    };

    const migrated = normalizeDb(validDb);
    expect(migrated).not.toBeNull();
    expect(migrated?.folders.f1?.name).toBe('Work');
    expect(migrated?.conversationFolders).toEqual({ 'valid-conv-1': 'f1' });
    expect(Object.keys(migrated?.bookmarks ?? {})).toEqual(['good']);
    expect(Object.keys(migrated?.notes ?? {})).toEqual(['good']);

    expect(() => normalizeDb(validDb, { sanitizeLegacyConversationIds: false })).toThrow(
      /Invalid conversation ID/,
    );
  });
});
