import type { ConversationMessage } from '@/types/chatgpt';

export interface ToolStep {
  id: string;
  toolName: string;
  label: string;
  summary: string;
  text: string;
  kind: 'call' | 'output';
  contentType: string | null;
  createTime: number | null;
}

export interface GroupedTurn {
  message: ConversationMessage;
  role: 'user' | 'assistant';
  index: number;
  toolSteps: ToolStep[];
}

export function isToolStepMessage(message: ConversationMessage): boolean {
  if (message.role === 'tool') return true;
  if (message.role === 'assistant') {
    const recipient = message.recipient?.trim();
    return Boolean(recipient && recipient !== 'all');
  }
  return false;
}

export function formatToolLabel(rawName: string | null | undefined): string {
  const trimmed = rawName?.trim();
  if (!trimmed) return 'Tool';
  const normalized = trimmed.toLowerCase();

  if (
    normalized === 'web' ||
    normalized.startsWith('web.') ||
    normalized === 'browser' ||
    normalized.startsWith('browser.') ||
    normalized.includes('tether_browsing') ||
    normalized === 'search'
  ) {
    return 'Web search';
  }
  if (
    normalized === 'python' ||
    normalized === 'code_interpreter' ||
    normalized.startsWith('python.')
  ) {
    return 'Python';
  }
  if (
    normalized === 'dalle' ||
    normalized.startsWith('dalle.') ||
    normalized === 'image_gen' ||
    normalized.startsWith('image_gen.')
  ) {
    return 'Image';
  }
  if (normalized === 'file_search' || normalized === 'myfiles_browser') {
    return 'File search';
  }

  return trimmed
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\w/, (char) => char.toUpperCase());
}

export function toolStepPreview(text: string, maxLength = 120): string {
  const cleaned = text
    .replace(/```[a-z]*\n?/gi, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

function toToolStep(message: ConversationMessage): ToolStep {
  const isCall = message.role === 'assistant';
  const rawName = (isCall ? message.recipient : message.toolName) ?? message.contentType ?? 'tool';
  return {
    id: message.id,
    toolName: rawName,
    label: formatToolLabel(rawName),
    summary: toolStepPreview(message.text),
    text: message.text,
    kind: isCall ? 'call' : 'output',
    contentType: message.contentType ?? null,
    createTime: message.createTime,
  };
}

/**
 * Groups consecutive `tool` messages and intermediate assistant tool-invocation
 * messages (`recipient` set to a tool name rather than `all`) onto the following
 * or enclosing final assistant turn. Preserves original message IDs and 0-based
 * turn indices for user and assistant turns.
 */
export function groupConversationTurns(messages: ConversationMessage[]): GroupedTurn[] {
  const turns: GroupedTurn[] = [];
  let pendingSteps: ToolStep[] = [];
  let currentAssistantTurn: GroupedTurn | null = null;

  const flushTrailingToEnclosing = () => {
    if (pendingSteps.length === 0) return;
    if (currentAssistantTurn) {
      currentAssistantTurn.toolSteps.push(...pendingSteps);
    }
    pendingSteps = [];
  };

  for (const message of messages) {
    if (isToolStepMessage(message)) {
      pendingSteps.push(toToolStep(message));
      continue;
    }

    if (message.role === 'user') {
      flushTrailingToEnclosing();
      currentAssistantTurn = null;
      turns.push({
        message,
        role: 'user',
        index: turns.length,
        toolSteps: [],
      });
      continue;
    }

    if (message.role === 'assistant') {
      const turn: GroupedTurn = {
        message,
        role: 'assistant',
        index: turns.length,
        toolSteps: pendingSteps,
      };
      pendingSteps = [];
      turns.push(turn);
      currentAssistantTurn = turn;
    }
  }

  flushTrailingToEnclosing();
  return turns;
}
