export const PROMPT_DELIMITER_TAGS = [
  'snapshot',
  'inspected',
  'instruction',
  'context',
  'selection',
  'question',
  'input',
] as const;

export type PromptDelimiterTag = (typeof PROMPT_DELIMITER_TAGS)[number];

const CLOSING_DELIMITER_RE = new RegExp(
  `<\\s*\\/\\s*(${PROMPT_DELIMITER_TAGS.join('|')})\\b[^>]*>`,
  'gi',
);

export function neutralizeDelimiterTags(text: string): string {
  return text.replace(CLOSING_DELIMITER_RE, (_, tag: string) => `[/${tag.toLowerCase()}]`);
}

export function wrapDelimitedBlock(
  tag: PromptDelimiterTag,
  text: string,
  fallback?: string,
): string {
  const body = neutralizeDelimiterTags(text) || fallback || '';
  return `<${tag}>\n${body}\n</${tag}>`;
}
