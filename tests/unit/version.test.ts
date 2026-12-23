import { afterEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { getExtensionVersion } from '@/platform/version';

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      getManifest: vi.fn(),
    },
  },
}));

afterEach(() => {
  vi.clearAllMocks();
});

describe('getExtensionVersion', () => {
  it('returns the manifest version when available', () => {
    vi.mocked(browser.runtime.getManifest).mockReturnValue({ version: '1.2.3' } as ReturnType<
      typeof browser.runtime.getManifest
    >);
    expect(getExtensionVersion()).toBe('1.2.3');
  });

  it('falls back to 0.0.0 when getManifest throws', () => {
    vi.mocked(browser.runtime.getManifest).mockImplementation(() => {
      throw new Error('runtime unavailable');
    });
    expect(getExtensionVersion()).toBe('0.0.0');
  });
});
