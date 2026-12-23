import { describe, expect, it } from 'vitest';
import { PROMPT_PACKS } from '@/domain/prompt-packs';
import { extractPromptVariables, renderPromptTemplate } from '@/domain/prompt-variables';

describe('extractPromptVariables', () => {
  it('returns an empty list when no placeholders exist', () => {
    expect(extractPromptVariables('Plain prompt with no variables.')).toEqual([]);
  });

  it('extracts simple variables and variables with defaults', () => {
    const template = 'Review this {{language:TypeScript}} snippet about {{topic}}.';
    expect(extractPromptVariables(template)).toEqual([
      { name: 'language', defaultValue: 'TypeScript', multiline: false },
      { name: 'topic', defaultValue: '', multiline: false },
    ]);
  });

  it('preserves colons inside default values and trims whitespace', () => {
    const template = 'Fetch {{ url : https://example.com/docs }} in {{ format : json }}';
    expect(extractPromptVariables(template)).toEqual([
      { name: 'url', defaultValue: 'https://example.com/docs', multiline: false },
      { name: 'format', defaultValue: 'json', multiline: false },
    ]);
  });

  it('deduplicates repeated variables in order of first appearance', () => {
    const template = 'Compare {{lang}} with {{other:Go}}. Show {{lang:TypeScript}} examples.';
    expect(extractPromptVariables(template)).toEqual([
      { name: 'lang', defaultValue: 'TypeScript', multiline: false },
      { name: 'other', defaultValue: 'Go', multiline: false },
    ]);
  });

  it('keeps the first non-empty default when repeated variables define multiple defaults', () => {
    const template = '{{lang:TypeScript}} and {{lang:Python}}';
    expect(extractPromptVariables(template)).toEqual([
      { name: 'lang', defaultValue: 'TypeScript', multiline: false },
    ]);
  });

  it('ignores empty or malformed placeholders', () => {
    const template = 'Keep {{}} and {{   }} and {{:orphan}} but parse {{valid}}.';
    expect(extractPromptVariables(template)).toEqual([
      { name: 'valid', defaultValue: '', multiline: false },
    ]);
  });

  it('classifies known block variable names as multiline even when inline', () => {
    const template =
      'Check {{code}}, {{error}}, {{text}}, {{notes}}, {{message}}, {{proposal}}, {{source}} for {{topic}}.';
    const vars = extractPromptVariables(template);
    expect(vars.map((v) => [v.name, v.multiline])).toEqual([
      ['code', true],
      ['error', true],
      ['text', true],
      ['notes', true],
      ['message', true],
      ['proposal', true],
      ['source', true],
      ['topic', false],
    ]);
  });

  it('classifies placeholders standing alone on their own line as multiline', () => {
    const template = 'Summarize for {{audience:engineers}}:\n\n  {{payload}}  \n\nKeep it brief.';
    expect(extractPromptVariables(template)).toEqual([
      { name: 'audience', defaultValue: 'engineers', multiline: false },
      { name: 'payload', defaultValue: '', multiline: true },
    ]);
  });

  it('promotes repeated variable to multiline if any occurrence stands alone on its own line', () => {
    const template = 'Intro about {{snippet}}:\n\n{{snippet}}';
    expect(extractPromptVariables(template)).toEqual([
      { name: 'snippet', defaultValue: '', multiline: true },
    ]);
  });

  it('classifies block variables across all built-in starter packs', () => {
    const multilineLabels = PROMPT_PACKS.flatMap((pack) => pack.prompts)
      .filter((item) => extractPromptVariables(item.content).some((variable) => variable.multiline))
      .map((item) => item.label);
    expect(multilineLabels).toEqual([
      'Review diff',
      'Diagnose error',
      'Write unit tests',
      'Tighten prose',
      'Executive summary',
      'Draft reply',
      'Design critique',
      'Extract takeaways',
    ]);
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
