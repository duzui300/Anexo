export interface PromptVariable {
  name: string;
  defaultValue: string;
}

const VARIABLE_PATTERN = /\{\{([^{}:\r\n]+?)(?::([^{}\r\n]*))?\}\}/g;

export function extractPromptVariables(template: string): PromptVariable[] {
  const seen = new Map<string, PromptVariable>();
  VARIABLE_PATTERN.lastIndex = 0;

  for (const match of template.matchAll(VARIABLE_PATTERN)) {
    const name = match[1]?.trim() ?? '';
    if (!name) continue;
    const defaultValue = match[2]?.trim() ?? '';

    const existing = seen.get(name);
    if (!existing) {
      seen.set(name, { name, defaultValue });
    } else if (!existing.defaultValue && defaultValue) {
      existing.defaultValue = defaultValue;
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
