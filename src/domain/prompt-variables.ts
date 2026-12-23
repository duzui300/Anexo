export interface PromptVariable {
  name: string;
  defaultValue: string;
  multiline: boolean;
}

const VARIABLE_PATTERN = /\{\{([^{}:\r\n]+?)(?::([^{}\r\n]*))?\}\}/g;

const MULTILINE_VARIABLE_NAMES = new Set([
  'code',
  'error',
  'text',
  'notes',
  'message',
  'proposal',
  'source',
]);

function isStandaloneLine(template: string, start: number, end: number): boolean {
  const lineStart = start === 0 ? 0 : template.lastIndexOf('\n', start - 1) + 1;
  const nextNewline = template.indexOf('\n', end);
  const lineEnd = nextNewline === -1 ? template.length : nextNewline;
  if (lineStart === 0 && lineEnd === template.length) return false;
  const before = template.slice(lineStart, start);
  const after = template.slice(end, lineEnd);
  return before.trim().length === 0 && after.trim().length === 0;
}

export function extractPromptVariables(template: string): PromptVariable[] {
  const seen = new Map<string, PromptVariable>();
  VARIABLE_PATTERN.lastIndex = 0;

  for (const match of template.matchAll(VARIABLE_PATTERN)) {
    const name = match[1]?.trim() ?? '';
    if (!name) continue;
    const defaultValue = match[2]?.trim() ?? '';
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const multiline =
      MULTILINE_VARIABLE_NAMES.has(name.toLowerCase()) || isStandaloneLine(template, start, end);

    const existing = seen.get(name);
    if (!existing) {
      seen.set(name, { name, defaultValue, multiline });
    } else {
      if (!existing.defaultValue && defaultValue) {
        existing.defaultValue = defaultValue;
      }
      if (multiline) {
        existing.multiline = true;
      }
    }
  }

  return Array.from(seen.values());
}

export function renderPromptTemplate(template: string, values: Record<string, string>): string {
  const defaults = new Map<string, string>();
  for (const variable of extractPromptVariables(template)) {
    defaults.set(variable.name, variable.defaultValue);
  }

  VARIABLE_PATTERN.lastIndex = 0;
  return template.replace(
    VARIABLE_PATTERN,
    (fullMatch, rawName: string, rawDefault: string | undefined) => {
      const name = rawName.trim();
      if (!name) return fullMatch;

      const provided = values[name];
      if (provided !== undefined && provided.length > 0) {
        return provided;
      }

      const inlineDefault = rawDefault?.trim() ?? '';
      if (inlineDefault.length > 0) {
        return inlineDefault;
      }

      return defaults.get(name) ?? '';
    },
  );
}
