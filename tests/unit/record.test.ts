import { describe, expect, it } from 'vitest';
import { asRecord } from '@/domain/record';

describe('asRecord', () => {
  it('returns plain objects as-is', () => {
    const input = { a: 1, nested: { b: true } };
    expect(asRecord(input)).toBe(input);
    expect(asRecord({})).toEqual({});
  });

  it('returns an empty object for null, undefined, and primitives', () => {
    expect(asRecord(null)).toEqual({});
    expect(asRecord(undefined)).toEqual({});
    expect(asRecord('text')).toEqual({});
    expect(asRecord(42)).toEqual({});
    expect(asRecord(true)).toEqual({});
    expect(asRecord(Symbol('s'))).toEqual({});
  });

  it('excludes arrays and returns an empty object', () => {
    expect(asRecord([])).toEqual({});
    expect(asRecord([1, 2, 3])).toEqual({});
  });
});
