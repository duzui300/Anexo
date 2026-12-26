import { createDefaultDb, DEFAULT_FLAGS, DEFAULT_SETTINGS } from './defaults';
import { DbSchema, isValidConversationId, SCHEMA_VERSION, type AnexoDb } from './schema';

type RawRecord = Record<string, unknown>;

export interface NormalizeDbOptions {
  /**
   * When true (default, used for local storage reads), drop legacy bookmarks,
   * notes, and conversationFolders entries with invalid conversation IDs before
   * strict schema validation so existing local profiles do not reset on upgrade.
   * Pass false for untrusted backup imports to reject invalid IDs strictly.
   */
  sanitizeLegacyConversationIds?: boolean;
}

function isPlainRecord(value: unknown): value is RawRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asRecord(value: unknown): RawRecord {
  return isPlainRecord(value) ? value : {};
}

function sanitizeConversationFolders(raw: unknown): unknown {
  if (!isPlainRecord(raw)) return raw;
  const cleaned: RawRecord = {};
  for (const [conversationId, folderId] of Object.entries(raw)) {
    if (!isValidConversationId(conversationId)) continue;
    Object.defineProperty(cleaned, conversationId, {
      value: folderId,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return cleaned;
}

function sanitizeConversationRecordCollection(raw: unknown): unknown {
  if (!isPlainRecord(raw)) return raw;
  const cleaned: RawRecord = {};
  for (const [key, entry] of Object.entries(raw)) {
    if (
      isPlainRecord(entry) &&
      typeof entry.conversationId === 'string' &&
      !isValidConversationId(entry.conversationId)
    ) {
      continue;
    }
    Object.defineProperty(cleaned, key, {
      value: entry,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return cleaned;
}

function normalizeSettings(raw: unknown): RawRecord {
  const value = asRecord(raw);
  const features = asRecord(value.features);
  const ui = asRecord(value.ui);
  const ai = asRecord(value.ai);
  return {
    ...DEFAULT_SETTINGS,
    ...value,
    features: { ...DEFAULT_SETTINGS.features, ...features },
    ui: { ...DEFAULT_SETTINGS.ui, ...ui },
    ai: { ...DEFAULT_SETTINGS.ai, ...ai },
  };
}

function normalizeFlags(raw: unknown): RawRecord {
  return { ...DEFAULT_FLAGS, ...asRecord(raw) };
}

/**
 * Pure migration map. Each entry upgrades from its key version to the next.
 * Version 0 covers an absent/unknown document: merge over defaults and adopt v1.
 */
const migrations: Record<number, (input: RawRecord) => RawRecord> = {
  0: (input) => {
    const base = createDefaultDb() as unknown as RawRecord;
    return {
      ...base,
      ...input,
      schemaVersion: 1,
      settings: normalizeSettings(input.settings),
      flags: normalizeFlags(input.flags),
    };
  },
};

export class DbTooNewError extends Error {
  constructor(version: number) {
    super(`Anexo data was created by a newer version (schema ${version})`);
    this.name = 'DbTooNewError';
  }
}

/** Validate and migrate an unknown stored payload. Returns null when nothing is stored. */
export function normalizeDb(raw: unknown, options: NormalizeDbOptions = {}): AnexoDb | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Stored Anexo data is not an object');
  }

  let document = asRecord(raw);
  if (
    document.schemaVersion !== undefined &&
    (typeof document.schemaVersion !== 'number' ||
      !Number.isInteger(document.schemaVersion) ||
      document.schemaVersion < 0)
  ) {
    throw new Error(`Invalid Anexo schema version: ${String(document.schemaVersion)}`);
  }
  let version = typeof document.schemaVersion === 'number' ? document.schemaVersion : 0;

  if (version > SCHEMA_VERSION) throw new DbTooNewError(version);

  while (version < SCHEMA_VERSION) {
    const migrate = migrations[version];
    if (!migrate) throw new Error(`Missing migration from schema ${version}`);
    document = migrate(document);
    version += 1;
  }

  // Fill any fields missing from an older-but-known document before strict validation.
  const base = createDefaultDb() as unknown as RawRecord;
  document = {
    ...base,
    ...document,
    schemaVersion: SCHEMA_VERSION,
    settings: normalizeSettings(document.settings),
    flags: normalizeFlags(document.flags),
  };

  if (options.sanitizeLegacyConversationIds ?? true) {
    document = {
      ...document,
      conversationFolders: sanitizeConversationFolders(document.conversationFolders),
      bookmarks: sanitizeConversationRecordCollection(document.bookmarks),
      notes: sanitizeConversationRecordCollection(document.notes),
    };
  }

  return DbSchema.parse(document);
}
