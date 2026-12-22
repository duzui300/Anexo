import { describe, expect, it } from 'vitest';
import { extractPromptVariables, renderPromptTemplate } from '@/domain/prompt-variables';

describe('extractPromptVariables', () => {
  it('returns an empty list when no placeholders exist', () => {
    expect(extractPromptVariables('Plain prompt with no variables.')).toEqual([]);
  });

  it('extracts simple variables and variables with defaults', () => {
    const template = 'Review this {{language:TypeScript}} snippet about {{topic}}.';
    expect(extractPromptVariables(template)).toEqual([
      { name: 'language', defaultValue: 'TypeScript' },
      { name: 'topic', defaultValue: '' },
    ]);
  });

  it('preserves colons inside default values and trims whitespace', () => {
    const template = 'Fetch {{ url : https://example.com/docs }} in {{ format : json }}';
    expect(extractPromptVariables(template)).toEqual([
      { name: 'url', defaultValue: 'https://example.com/docs' },
      { name: 'format', defaultValue: 'json' },
    ]);
  });

  it('deduplicates repeated variables in order of first appearance', () => {
    const template = 'Compare {{lang}} with {{other:Go}}. Show {{lang:TypeScript}} examples.';
    expect(extractPromptVariables(template)).toEqual([
      { name: 'lang', defaultValue: 'TypeScript' },
      { name: 'other', defaultValue: 'Go' },
    ]);
  });

  it('keeps the first non-empty default when repeated variables define multiple defaults', () => {
    const template = '{{lang:TypeScript}} and {{lang:Python}}';
    expect(extractPromptVariables(template)).toEqual([
      { name: 'lang', defaultValue: 'TypeScript' },
    ]);
  });

  it('ignores empty or malformed placeholders', () => {
    const template = 'Keep {{}} and {{   }} and {{:orphan}} but parse {{valid}}.';
    expect(extractPromptVariables(template)).toEqual([{ name: 'valid', defaultValue: '' }]);
  });
});

describe('renderPromptTemplate', () => {
  it('returns the template unchanged when there are no variables', () => {
    expect(renderPromptTemplate('Hello world', { name: 'Ignored' })).toBe('Hello world');
  });

  it('substitutes all occurrences of repeated variables', () => {
    const template = 'Write {{lang}} tests for this {{lang:TypeScript}} module about {{topic}}.';
    expect(renderPromptTemplate(template, { lang: 'Rust', topic: 'parsers' })).toBe(
      'Write Rust tests for this Rust module about parsers.',
    );
  });

  it('falls back to defaults when values are omitted or empty', () => {
    const template = 'Explain {{topic}} in {{language:TypeScript}} for {{audience:engineers}}.';
    expect(renderPromptTemplate(template, { topic: 'closures', audience: '' })).toBe(
      'Explain closures in TypeScript for engineers.',
    );
  });

  it('substitutes missing non-default variables with an empty string', () => {
    expect(renderPromptTemplate('Topic: {{topic}}!', {})).toBe('Topic: !');
  });

  it('preserves special replacement sequences like $& and $1 literally', () => {
    expect(renderPromptTemplate('Price: {{amount}}', { amount: '$100 ($&)' })).toBe(
      'Price: $100 ($&)',
    );
  });
});
