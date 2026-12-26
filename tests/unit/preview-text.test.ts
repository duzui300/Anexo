import { describe, expect, it } from 'vitest';
import { previewText } from '@/domain/preview-text';

describe('previewText', () => {
  it('collapses internal whitespace and trims outer whitespace', () => {
    expect(previewText('  hello   world\n\tfoo\r\n  bar  ')).toBe('hello world foo bar');
  });

  it('truncates to 180 characters by default', () => {
    const longText = 'a'.repeat(250);
    expect(previewText(longText)).toHaveLength(180);
    expect(previewText(longText)).toBe('a'.repeat(180));
  });

  it('respects custom length limits', () => {
    expect(previewText('  one   two   three   four  ', 11)).toBe('one two thr');
    expect(previewText('x'.repeat(200), 140)).toHaveLength(140);
    expect(previewText('hello', 0)).toBe('');
  });

  it('returns empty string for empty or whitespace-only inputs', () => {
    expect(previewText('')).toBe('');
    expect(previewText('   \n\t  ')).toBe('');
  });
});
