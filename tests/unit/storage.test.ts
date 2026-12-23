import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getBytesInUse: vi.fn<(keys?: string | string[] | null) => Promise<number>>(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        getBytesInUse: (keys?: string | string[] | null) => mocks.getBytesInUse(keys),
      },
    },
  },
}));

import { getLocalBytesInUse } from '@/platform/storage';

describe('platform storage adapter', () => {
  beforeEach(() => {
    mocks.getBytesInUse.mockReset();
  });

  it('delegates to browser.storage.local.getBytesInUse(null)', async () => {
    mocks.getBytesInUse.mockResolvedValueOnce(42_195);

    await expect(getLocalBytesInUse()).resolves.toBe(42_195);
    expect(mocks.getBytesInUse).toHaveBeenCalledTimes(1);
    expect(mocks.getBytesInUse).toHaveBeenCalledWith(null);
  });

  it('propagates errors from browser.storage.local.getBytesInUse', async () => {
    mocks.getBytesInUse.mockRejectedValueOnce(new Error('Storage quota read failed'));

    await expect(getLocalBytesInUse()).rejects.toThrow('Storage quota read failed');
  });
});
