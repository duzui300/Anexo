import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RuntimeRequest } from '@/types/messages';

const mocks = vi.hoisted(() => ({
  request: vi.fn<(message: RuntimeRequest) => Promise<unknown>>(),
}));

vi.mock('@/platform/messaging', () => ({
  request: (message: RuntimeRequest) => mocks.request(message),
}));

import {
  clearPendingJump,
  getPendingJump,
  setPendingJump,
  takePendingJump,
} from '@/app/rail/pending-jump';

describe('pending-jump adapter', () => {
  beforeEach(() => {
    mocks.request.mockReset();
  });

  describe('setPendingJump', () => {
    it('validates and sends a complete PendingJumpInput payload', async () => {
      mocks.request.mockResolvedValueOnce(true);

      await setPendingJump({
        conversationId: 'conv-1',
        messageId: 'msg-42',
        messageIndex: 3,
        preview: 'Hello world',
        role: 'assistant',
      });

      expect(mocks.request).toHaveBeenCalledWith({
        type: 'handoff:setPendingJump',
        payload: {
          conversationId: 'conv-1',
          messageId: 'msg-42',
          messageIndex: 3,
          preview: 'Hello world',
          role: 'assistant',
        },
      });
    });

    it('rejects invalid input before sending a runtime request', async () => {
      await expect(
        setPendingJump({
          conversationId: '',
          messageIndex: -1,
          preview: 'Bad payload',
        }),
      ).rejects.toThrow();

      expect(mocks.request).not.toHaveBeenCalled();
    });

    it('preserves optional anchor fields and rejects out-of-bounds anchor metadata', async () => {
      mocks.request.mockResolvedValueOnce(true);

      await setPendingJump({
        conversationId: 'conv-1',
        messageId: 'msg-42',
        messageIndex: 3,
        preview: 'rate limits',
        role: 'assistant',
        anchorText: 'rate limits',
        anchorOccurrence: 1,
        anchorPrefix: 'about',
        anchorSuffix: 'in beta',
      });

      expect(mocks.request).toHaveBeenCalledWith({
        type: 'handoff:setPendingJump',
        payload: {
          conversationId: 'conv-1',
          messageId: 'msg-42',
          messageIndex: 3,
          preview: 'rate limits',
          role: 'assistant',
          anchorText: 'rate limits',
          anchorOccurrence: 1,
          anchorPrefix: 'about',
          anchorSuffix: 'in beta',
        },
      });

      mocks.request.mockClear();
      await expect(
        setPendingJump({
          conversationId: 'conv-1',
          messageIndex: 0,
          preview: 'ok',
          anchorPrefix: 'x'.repeat(121),
        }),
      ).rejects.toThrow();
      expect(mocks.request).not.toHaveBeenCalled();
    });
  });

  describe('takePendingJump', () => {
    it('rejects an invalid conversationId before sending a runtime request', async () => {
      await expect(takePendingJump('')).rejects.toThrow();
      expect(mocks.request).not.toHaveBeenCalled();
    });

    it('returns null when background responds with null or undefined', async () => {
      mocks.request.mockResolvedValueOnce(null);
      await expect(takePendingJump('conv-1')).resolves.toBeNull();

      mocks.request.mockResolvedValueOnce(undefined);
      await expect(takePendingJump('conv-1')).resolves.toBeNull();

      expect(mocks.request).toHaveBeenCalledWith({
        type: 'handoff:takePendingJump',
        conversationId: 'conv-1',
      });
    });

    it('returns null when the stored payload fails schema validation', async () => {
      mocks.request.mockResolvedValueOnce({
        conversationId: 'conv-1',
        messageIndex: 'not-a-number',
        preview: 'Malformed',
      });

      await expect(takePendingJump('conv-1')).resolves.toBeNull();
    });

    it('returns null when the stored payload belongs to a different conversationId', async () => {
      mocks.request.mockResolvedValueOnce({
        conversationId: 'conv-other',
        messageId: 'msg-1',
        messageIndex: 0,
        preview: 'Other chat',
        role: 'user',
        at: 1_700_000_000_000,
      });

      await expect(takePendingJump('conv-1')).resolves.toBeNull();
    });

    it('returns the validated stored jump when conversationId matches', async () => {
      const stored = {
        conversationId: 'conv-1',
        messageId: 'msg-7',
        messageIndex: 4,
        preview: 'Target message',
        role: 'assistant' as const,
        at: 1_700_000_000_000,
      };
      mocks.request.mockResolvedValueOnce(stored);

      await expect(takePendingJump('conv-1')).resolves.toEqual(stored);
    });
  });

  describe('getPendingJump', () => {
    it('validates conversationId and sends handoff:getPendingJump', async () => {
      await expect(getPendingJump('')).rejects.toThrow();
      expect(mocks.request).not.toHaveBeenCalled();

      const stored = {
        conversationId: 'conv-1',
        messageId: 'msg-9',
        messageIndex: 2,
        preview: 'Peeked message',
        role: 'user' as const,
        at: 1_700_000_000_000,
      };
      mocks.request.mockResolvedValueOnce(stored);

      await expect(getPendingJump('conv-1')).resolves.toEqual(stored);
      expect(mocks.request).toHaveBeenCalledWith({
        type: 'handoff:getPendingJump',
        conversationId: 'conv-1',
      });
    });

    it('returns null for null, invalid, or mismatched conversation payloads', async () => {
      mocks.request.mockResolvedValueOnce(null);
      await expect(getPendingJump('conv-1')).resolves.toBeNull();

      mocks.request.mockResolvedValueOnce({
        conversationId: 'conv-other',
        messageIndex: 0,
        preview: 'Wrong chat',
        at: 1_700_000_000_000,
      });
      await expect(getPendingJump('conv-1')).resolves.toBeNull();
    });

    it('preserves optional anchor fields on stored pending jumps', async () => {
      const stored = {
        conversationId: 'conv-1',
        messageId: 'msg-9',
        messageIndex: 2,
        preview: 'rate limits',
        role: 'assistant' as const,
        anchorText: 'rate limits',
        anchorOccurrence: 2,
        anchorPrefix: 'before',
        anchorSuffix: 'after',
        at: 1_700_000_000_000,
      };
      mocks.request.mockResolvedValueOnce(stored);

      await expect(getPendingJump('conv-1')).resolves.toEqual(stored);
    });
  });

  describe('clearPendingJump', () => {
    it('sends handoff:clearPendingJump', async () => {
      mocks.request.mockResolvedValueOnce(true);

      await clearPendingJump();
      expect(mocks.request).toHaveBeenCalledWith({ type: 'handoff:clearPendingJump' });
    });
  });
});
