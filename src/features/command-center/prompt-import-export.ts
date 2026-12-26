import type { DbCommand } from '@/data/commands';
import type { Prompt } from '@/data/schema';

export interface ImportedPrompt {
  label: string;
  content: string;
}

export interface PromptImport {
  prompts: ImportedPrompt[];
  skipped: number;
}

export interface PromptExportPayload {
  version: 1;
  exportedAt: string;
  prompts: ImportedPrompt[];
}

export function readPromptImport(text: string): PromptImport | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return null;
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as { prompts?: unknown }).prompts)
      ? (parsed as { prompts: unknown[] }).prompts
      : null;
  if (!list || list.length === 0) return null;

  const prompts: ImportedPrompt[] = [];
  let skipped = 0;
  for (const item of list) {
    if (!item || typeof item !== 'object') {
      skipped += 1;
      continue;
    }
    const record = item as { label?: unknown; content?: unknown };
    if (typeof record.label !== 'string' || typeof record.content !== 'string') {
      skipped += 1;
      continue;
    }
    const label = record.label.trim().slice(0, 128);
    const content = record.content.trim().slice(0, 20_000);
    if (!label || !content) {
      skipped += 1;
      continue;
    }
    prompts.push({ label, content });
  }
  if (prompts.length === 0) return null;
  return { prompts, skipped };
}

export function buildPromptExport(
  prompts: readonly Pick<Prompt, 'label' | 'content'>[],
  exportedAt = new Date().toISOString(),
): PromptExportPayload {
  return {
    version: 1,
    exportedAt,
    prompts: prompts.map((prompt) => ({
      label: prompt.label,
      content: prompt.content,
    })),
  };
}

export function serializePromptExport(
  prompts: readonly Pick<Prompt, 'label' | 'content'>[],
  exportedAt?: string,
): string {
  return JSON.stringify(buildPromptExport(prompts, exportedAt), null, 2);
}

export function createPromptRecord(
  id: string,
  label: string,
  content: string,
  source: Prompt['source'],
  now: number,
): Prompt {
  return { id, label, content, source, sourceMessageId: null, createdAt: now, updatedAt: now };
}

export function buildPromptSaveCommand(
  editingId: string | null,
  rawLabel: string,
  rawContent: string,
  id: string,
  now: number,
): DbCommand | null {
  const label = rawLabel.trim().slice(0, 128);
  const content = rawContent.trim().slice(0, 20_000);
  if (!label || !content) return null;
  if (editingId) return { kind: 'prompt/update', id: editingId, patch: { label, content } };
  return { kind: 'prompt/add', prompt: createPromptRecord(id, label, content, 'manual', now) };
}
