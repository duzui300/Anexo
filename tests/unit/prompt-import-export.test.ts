import { describe, expect, it } from 'vitest';
import {
  buildPromptExport,
  buildPromptSaveCommand,
  readPromptImport,
  serializePromptExport,
} from '@/features/command-center/prompt-import-export';

describe('readPromptImport', () => {
  it('returns null for malformed JSON', () => {
    expect(readPromptImport('{not valid json')).toBeNull();
  });

  it('returns null for non-array roots, missing prompts array, or empty arrays', () => {
    expect(readPromptImport('null')).toBeNull();
    expect(readPromptImport('42')).toBeNull();
    expect(readPromptImport('{}')).toBeNull();
    expect(readPromptImport('[]')).toBeNull();
    expect(readPromptImport(JSON.stringify({ prompts: [] }))).toBeNull();
  });

  it('parses top-level arrays and wrapped { prompts } payloads', () => {
    const rawArray = JSON.stringify([{ label: 'Review', content: 'Check edge cases.' }]);
    expect(readPromptImport(rawArray)).toEqual({
      prompts: [{ label: 'Review', content: 'Check edge cases.' }],
      skipped: 0,
    });

    const wrapped = JSON.stringify({
      version: 1,
      prompts: [{ label: 'Summary', content: 'Summarize key points.' }],
    });
    expect(readPromptImport(wrapped)).toEqual({
      prompts: [{ label: 'Summary', content: 'Summarize key points.' }],
      skipped: 0,
    });
  });

  it('skips non-object rows, non-string fields, and blank trimmed fields', () => {
    const payload = JSON.stringify([
      null,
      42,
      'plain string',
      { label: 123, content: 'Missing string label' },
      { label: 'Missing string content', content: null },
      { label: '   ', content: 'Blank label' },
      { label: 'Blank content', content: '   \n\t  ' },
      { label: '  Valid label  ', content: '  Valid content  ' },
    ]);

    expect(readPromptImport(payload)).toEqual({
      prompts: [{ label: 'Valid label', content: 'Valid content' }],
      skipped: 7,
    });
  });

  it('returns null when every row is invalid', () => {
    const payload = JSON.stringify([null, { label: '   ', content: '   ' }, { label: 1 }]);
    expect(readPromptImport(payload)).toBeNull();
  });

  it('clamps label to 128 chars and content to 20,000 chars', () => {
    const longLabel = 'a'.repeat(200);
    const longContent = 'b'.repeat(25_000);
    const result = readPromptImport(JSON.stringify([{ label: longLabel, content: longContent }]));

    expect(result).toEqual({
      prompts: [{ label: 'a'.repeat(128), content: 'b'.repeat(20_000) }],
      skipped: 0,
    });
  });
});

describe('buildPromptExport and serializePromptExport', () => {
  it('builds a version 1 export payload with label and content fields only', () => {
    const payload = buildPromptExport(
      [
        { label: 'First', content: 'Body 1' },
        { label: 'Second', content: 'Body 2' },
      ],
      '2026-01-01T00:00:00.000Z',
    );

    expect(payload).toEqual({
      version: 1,
      exportedAt: '2026-01-01T00:00:00.000Z',
      prompts: [
        { label: 'First', content: 'Body 1' },
        { label: 'Second', content: 'Body 2' },
      ],
    });
  });

  it('serializes pretty-printed JSON with a valid ISO timestamp by default', () => {
    const serialized = serializePromptExport([{ label: 'Exported', content: 'Prompt body' }]);
    const parsed = JSON.parse(serialized) as {
      version: number;
      exportedAt: string;
      prompts: { label: string; content: string }[];
    };

    expect(parsed.version).toBe(1);
    expect(Number.isNaN(Date.parse(parsed.exportedAt))).toBe(false);
    expect(parsed.prompts).toEqual([{ label: 'Exported', content: 'Prompt body' }]);
  });
});

describe('buildPromptSaveCommand', () => {
  it('returns null when trimmed label or content is blank', () => {
    expect(buildPromptSaveCommand(null, '   ', 'Body', 'p1', 1000)).toBeNull();
    expect(buildPromptSaveCommand(null, 'Label', '  \n ', 'p1', 1000)).toBeNull();
  });

  it('builds a prompt/add command for new prompts and prompt/update for edits', () => {
    expect(buildPromptSaveCommand(null, '  New  ', '  Body  ', 'p1', 1000)).toEqual({
      kind: 'prompt/add',
      prompt: {
        id: 'p1',
        label: 'New',
        content: 'Body',
        source: 'manual',
        sourceMessageId: null,
        createdAt: 1000,
        updatedAt: 1000,
      },
    });
    expect(buildPromptSaveCommand('p1', '  Updated  ', '  New body  ', 'p2', 2000)).toEqual({
      kind: 'prompt/update',
      id: 'p1',
      patch: { label: 'Updated', content: 'New body' },
    });
  });
});
