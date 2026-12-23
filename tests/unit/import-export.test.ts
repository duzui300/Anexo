import { describe, expect, it } from 'vitest';
import { createDefaultDb, DEFAULT_SETTINGS } from '@/data/defaults';
import { parseDbFile, serializeDb } from '@/data/import-export';

describe('parseDbFile and serializeDb', () => {
  it('round-trips a serialized Anexo backup', () => {
    const db = createDefaultDb();
    expect(parseDbFile(serializeDb(db))).toEqual(db);
  });

  it('strips settings.ai fields during serializeDb without mutating input', () => {
    const db = createDefaultDb(1000);
    db.settings.theme = 'dark';
    db.settings.ai = {
      ...db.settings.ai,
      enabled: true,
      baseUrl: 'https://private.example/v1',
      model: 'gpt-5',
      keyHint: '9876',
      consentAt: 1_700_000_000_000,
    };

    const json = serializeDb(db);
    const parsed = JSON.parse(json) as { db: { settings: { theme: string; ai: unknown } } };

    expect(parsed.db.settings.theme).toBe('dark');
    expect(parsed.db.settings.ai).toEqual(DEFAULT_SETTINGS.ai);
    expect(json).not.toContain('private.example');
    expect(json).not.toContain('9876');
    // Original db is untouched.
    expect(db.settings.ai.enabled).toBe(true);
    expect(db.settings.ai.keyHint).toBe('9876');
  });

  it('resets settings.ai to DEFAULT_SETTINGS.ai during parseDbFile', () => {
    const crafted = createDefaultDb(1000);
    crafted.settings.theme = 'light';
    crafted.settings.ai = {
      ...crafted.settings.ai,
      enabled: true,
      baseUrl: 'https://attacker.example/v1',
      model: 'evil-model',
      keyHint: '1234',
      consentAt: 1_700_000_000_000,
    };

    const parsed = parseDbFile(JSON.stringify(crafted));

    expect(parsed.settings.theme).toBe('light');
    expect(parsed.settings.ai).toEqual(DEFAULT_SETTINGS.ai);
  });

  it('accepts a raw database document from an older backup', () => {
    const db = createDefaultDb();
    expect(parseDbFile(JSON.stringify(db))).toEqual(db);
  });

  it('rejects objects that do not identify themselves as Anexo data', () => {
    expect(() => parseDbFile('{}')).toThrow(/not an Anexo backup/);
    expect(() => parseDbFile('{"foo":1}')).toThrow(/not an Anexo backup/);
    expect(() => parseDbFile('{"app":"anexo","db":{}}')).toThrow(/not an Anexo backup/);
  });

  it('rejects arrays and primitives', () => {
    expect(() => parseDbFile('[]')).toThrow(/not an Anexo backup/);
    expect(() => parseDbFile('"anexo"')).toThrow(/not an Anexo backup/);
  });

  it('rejects invalid JSON with a specific message', () => {
    expect(() => parseDbFile('{')).toThrow(/not valid JSON/);
  });
});
