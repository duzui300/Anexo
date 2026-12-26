import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  request: vi.fn<(message: unknown) => Promise<number>>(),
}));

vi.mock('@/platform/messaging', () => ({
  request: (message: unknown) => mocks.request(message),
}));

import { getLocalBytesInUse } from '@/platform/storage';

describe('platform storage adapter', () => {
  beforeEach(() => {
    mocks.request.mockReset();
  });

  it('delegates to background storage:bytesInUse RPC', async () => {
    mocks.request.mockResolvedValueOnce(42_195);

    await expect(getLocalBytesInUse()).resolves.toBe(42_195);
    expect(mocks.request).toHaveBeenCalledTimes(1);
    expect(mocks.request).toHaveBeenCalledWith({ type: 'storage:bytesInUse' });
  });

  it('propagates errors from the storage:bytesInUse RPC', async () => {
    mocks.request.mockRejectedValueOnce(new Error('Storage quota read failed'));

    await expect(getLocalBytesInUse()).rejects.toThrow('Storage quota read failed');
  });
});
