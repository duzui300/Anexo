import { AiError } from './errors';
import { AI_RUNTIME_LIMITS } from './types';

export const SSE_DONE = '[DONE]';

/**
 * Incremental SSE frame decoder. Handles UTF-8 across chunk boundaries, CRLF,
 * multi-line data fields and frames without a trailing blank line at EOF.
 */
export class SseDecoder {
  private buffer = '';
  private readonly decoder = new TextDecoder();
  private readonly maxBufferChars: number;

  constructor(maxBufferChars: number = AI_RUNTIME_LIMITS.maxSseFrameChars) {
    this.maxBufferChars = maxBufferChars;
  }

  push(chunk: Uint8Array): string[] {
    this.buffer += this.decoder.decode(chunk, { stream: true });
    return this.drain(false);
  }

  flush(): string[] {
    this.buffer += this.decoder.decode();
    return this.drain(true);
  }

  private drain(final: boolean): string[] {
    let pendingCarriageReturn = '';
    let source = this.buffer;
    if (!final && source.endsWith('\r')) {
      source = source.slice(0, -1);
      pendingCarriageReturn = '\r';
    }
    const normalized = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const parts = normalized.split('\n\n');
    const remainder = final ? '' : (parts.pop() ?? '') + pendingCarriageReturn;

    if (remainder.length > this.maxBufferChars) {
      this.buffer = '';
      throw new AiError('parse_error', 'The provider stream exceeded the maximum SSE frame size.');
    }

    const events: string[] = [];
    for (const part of parts) {
      if (part.length > this.maxBufferChars) {
        this.buffer = '';
        throw new AiError(
          'parse_error',
          'The provider stream exceeded the maximum SSE frame size.',
        );
      }
      const data = part
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n');
      if (data.length > 0) events.push(data);
    }

    this.buffer = remainder;
    return events;
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function contentToText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';

  return value
    .map((part) => {
      if (typeof part === 'string') return part;
      const record = asRecord(part);
      return typeof record.text === 'string' ? record.text : '';
    })
    .join('');
}

export interface ChatChunk {
  text: string;
  usage: unknown;
  done: boolean;
}

export function extractChatChunk(payload: unknown): ChatChunk {
  const record = asRecord(payload);
  const choices = Array.isArray(record.choices) ? record.choices : [];
  const choice = asRecord(choices[0]);
  const delta = asRecord(choice.delta);
  const message = asRecord(choice.message);

  const text =
    contentToText(delta.content) ||
    contentToText(message.content) ||
    (typeof choice.text === 'string' ? choice.text : '') ||
    (typeof record.output_text === 'string' ? record.output_text : '');

  const finishReason = choice.finish_reason;
  return {
    text,
    usage: record.usage ?? null,
    done: finishReason !== undefined && finishReason !== null,
  };
}

export function parseSseJson(data: string): unknown | null {
  if (data === SSE_DONE) return null;
  try {
    return JSON.parse(data) as unknown;
  } catch {
    return null;
  }
}
