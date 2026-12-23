import { describe, expect, it, vi } from 'vitest';
import { observeTheme, resolveTheme } from '@/app/theme';

describe('theme adapter (Node / SSR fallback)', () => {
  it('returns explicit light/dark themes and falls back to light when document is undefined', () => {
    expect(typeof document).toBe('undefined');
    expect(resolveTheme('light')).toBe('light');
    expect(resolveTheme('dark')).toBe('dark');
    expect(resolveTheme('system')).toBe('light');
  });

  it('returns a no-op cleanup function from observeTheme when document is undefined', () => {
    const onChange = vi.fn();
    const dispose = observeTheme('system', onChange);

    expect(dispose).toBeTypeOf('function');
    expect(() => dispose()).not.toThrow();
    expect(onChange).not.toHaveBeenCalled();
  });
});
