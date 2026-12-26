import { describe, expect, it } from 'vitest';
import { AiError } from '../../src/ai/errors';
import { extractEnhanced } from '../../src/ai/prompts/optimizer';
import { parseFollowups } from '../../src/ai/prompts/followups';
import { extractChatChunk, parseSseJson, SseDecoder } from '../../src/ai/sse';
import { AI_RUNTIME_LIMITS } from '../../src/ai/types';

const encoder = new TextEncoder();

describe('SseDecoder', () => {
  it('reassembles frames split across chunks', () => {
    const decoder = new SseDecoder();
    expect(decoder.push(encoder.encode('data: {"a":'))).toEqual([]);
    expect(decoder.push(encoder.encode('1}\n\n'))).toEqual(['{"a":1}']);
  });

  it('handles CRLF and multiple data lines', () => {
    const decoder = new SseDecoder();
    const events = decoder.push(encoder.encode('data: line one\r\ndata: line two\r\n\r\n'));
    expect(events).toEqual(['line one\nline two']);
  });

  it('handles CRLF split across chunk boundaries without prematurely ending an event', () => {
    const decoder = new SseDecoder();
    expect(decoder.push(encoder.encode('data: line one\r'))).toEqual([]);
    expect(decoder.push(encoder.encode('\ndata: line two\r\n\r\n'))).toEqual([
      'line one\nline two',
    ]);
  });

  it('flushes a final frame without a trailing blank line', () => {
    const decoder = new SseDecoder();
    decoder.push(encoder.encode('data: last'));
    expect(decoder.flush()).toEqual(['last']);
  });

  it('preserves the [DONE] marker', () => {
    const decoder = new SseDecoder();
    expect(decoder.push(encoder.encode('data: [DONE]\n\n'))).toEqual(['[DONE]']);
  });

  it('throws a typed AiError and clears the buffer when incomplete frames exceed the cap', () => {
    const decoder = new SseDecoder(32);
    expect(decoder.push(encoder.encode('data: 0123456789'))).toEqual([]);
    expect(decoder.push(encoder.encode('0123456789'))).toEqual([]);

    let thrown: unknown = null;
    try {
      decoder.push(encoder.encode('0123456789abcdef'));
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AiError);
    expect(thrown).toMatchObject({
      code: 'parse_error',
      message: 'The provider stream exceeded the maximum SSE frame size.',
    });

    // Buffer was cleared on overflow so subsequent valid frames are decoded cleanly.
    expect(decoder.push(encoder.encode('data: ok\n\n'))).toEqual(['ok']);
  });

  it('rejects a completed frame exceeding maxBufferChars while allowing many small frames in one chunk', () => {
    const decoder = new SseDecoder(40);
    const multiFrameChunk = Array.from({ length: 10 }, (_, i) => `data: item-${i}\n\n`).join('');
    expect(multiFrameChunk.length).toBeGreaterThan(40);
    expect(decoder.push(encoder.encode(multiFrameChunk))).toEqual(
      Array.from({ length: 10 }, (_, i) => `item-${i}`),
    );

    expect(() => decoder.push(encoder.encode(`data: ${'x'.repeat(50)}\n\n`))).toThrow(AiError);
  });

  it('enforces the default AI_RUNTIME_LIMITS.maxSseFrameChars cap', () => {
    const decoder = new SseDecoder();
    const half = Math.floor(AI_RUNTIME_LIMITS.maxSseFrameChars / 2);
    expect(decoder.push(encoder.encode('a'.repeat(half)))).toEqual([]);
    expect(() => decoder.push(encoder.encode('b'.repeat(half + 2)))).toThrow(AiError);
  });
});

describe('extractChatChunk', () => {
  it('reads string deltas and usage', () => {
    expect(
      extractChatChunk({
        choices: [{ delta: { content: 'hello' }, finish_reason: null }],
        usage: { total_tokens: 3 },
      }),
    ).toEqual({ text: 'hello', usage: { total_tokens: 3 }, done: false });
  });

  it('reads content-block arrays and finish reasons', () => {
    expect(
      extractChatChunk({
        choices: [
          {
            delta: { content: [{ type: 'text', text: 'a' }, { text: 'b' }] },
            finish_reason: 'stop',
          },
        ],
      }),
    ).toEqual({ text: 'ab', usage: null, done: true });
  });

  it('reads non-streaming message content', () => {
    expect(extractChatChunk({ choices: [{ message: { content: 'full' } }] }).text).toBe('full');
  });

  it('ignores malformed SSE data', () => {
    expect(parseSseJson('{oops')).toBeNull();
    expect(parseSseJson('[DONE]')).toBeNull();
  });
});

describe('prompt helpers', () => {
  it('extracts the enhanced block without stripping trailing code fences from prose', () => {
    expect(extractEnhanced('<enhanced>Better prompt</enhanced>')).toBe('Better prompt');
    expect(extractEnhanced('plain')).toBe('plain');
    expect(extractEnhanced('<enhanced>```md\nWrapped prompt\n```</enhanced>')).toBe(
      'Wrapped prompt',
    );
    expect(extractEnhanced('<enhanced>Explain:\n```ts\nconst x = 1;\n```</enhanced>')).toBe(
      'Explain:\n```ts\nconst x = 1;\n```',
    );
  });

  it('parses follow-up JSON', () => {
    expect(parseFollowups('{"items":["a","b","c","d"]}')).toEqual(['a', 'b', 'c']);
    expect(parseFollowups('not json')).toEqual([]);
  });
});
