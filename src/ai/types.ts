import { z } from 'zod';
import type { ReasoningEffort } from '@/data/schema';

export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ProviderConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  apiKeyOrigin?: string | null;
  temperature: number;
  maxOutputTokens: number;
  stream: boolean;
  reasoningEffort: ReasoningEffort;
  thinkingBudget: number;
}

export const SESSION_AGENT_LIMITS = {
  maxInstructionChars: 4_000,
  maxSnapshotChars: 64_000,
  maxInspectedChars: 24_000,
  maxHistoryTurns: 20,
  maxHistoryTurnChars: 12_000,
  maxHistoryTotalChars: 48_000,
} as const;

export const SIDE_CHAT_LIMITS = {
  maxQuestionChars: 4_000,
  maxSelectionChars: 24_000,
  maxContextChars: 64_000,
  maxHistoryTurns: 20,
  maxHistoryTurnChars: 12_000,
  maxHistoryTotalChars: 48_000,
} as const;

export const OPTIMIZER_LIMITS = {
  maxInputChars: 20_000,
  maxContextMessages: 20,
  maxContextMessageChars: 8_000,
  maxContextTotalChars: 32_000,
} as const;

export const FOLLOWUPS_LIMITS = {
  maxContextChars: 16_000,
} as const;

export const AI_REQUEST_LIMITS = {
  sessionAgent: SESSION_AGENT_LIMITS,
  sideChat: SIDE_CHAT_LIMITS,
  optimizer: OPTIMIZER_LIMITS,
  followups: FOLLOWUPS_LIMITS,
} as const;

export const AI_RUNTIME_LIMITS = {
  maxConcurrentPerPort: 2,
  maxConcurrentGlobal: 4,
  maxStartsPerWindow: 20,
  rateWindowMs: 60_000,
  maxSseFrameChars: 256 * 1024,
  maxStreamTextChars: 512 * 1024,
  maxStreamBytes: 16 * 1024 * 1024,
  maxJsonResponseBytes: 4 * 1024 * 1024,
  maxErrorBodyBytes: 64 * 1024,
} as const;

const nonEmptyTrimmedString = (maxChars: number) =>
  z
    .string()
    .max(maxChars)
    .refine((value) => value.trim().length > 0, 'Expected a non-empty string');

const ConversationRoleSchema = z.enum(['user', 'assistant']);

function boundedHistorySchema(maxTurns: number, maxTurnChars: number, maxTotalChars: number) {
  return z
    .array(
      z.object({
        role: ConversationRoleSchema,
        content: z.string().max(maxTurnChars),
      }),
    )
    .max(maxTurns)
    .refine(
      (turns) => turns.reduce((total, turn) => total + turn.content.length, 0) <= maxTotalChars,
      'Conversation history exceeds character budget',
    );
}

export const OptimizerContextMessageSchema = z.object({
  role: ConversationRoleSchema,
  content: z.string().max(OPTIMIZER_LIMITS.maxContextMessageChars),
});

export type OptimizerContextMessage = z.infer<typeof OptimizerContextMessageSchema>;

export const OptimizerRequestSchema = z.object({
  kind: z.literal('optimizer'),
  input: nonEmptyTrimmedString(OPTIMIZER_LIMITS.maxInputChars),
  context: boundedHistorySchema(
    OPTIMIZER_LIMITS.maxContextMessages,
    OPTIMIZER_LIMITS.maxContextMessageChars,
    OPTIMIZER_LIMITS.maxContextTotalChars,
  ),
});

export const SideChatRequestSchema = z.object({
  kind: z.literal('sideChat'),
  question: nonEmptyTrimmedString(SIDE_CHAT_LIMITS.maxQuestionChars),
  selection: z.string().max(SIDE_CHAT_LIMITS.maxSelectionChars),
  context: z.string().max(SIDE_CHAT_LIMITS.maxContextChars),
  history: boundedHistorySchema(
    SIDE_CHAT_LIMITS.maxHistoryTurns,
    SIDE_CHAT_LIMITS.maxHistoryTurnChars,
    SIDE_CHAT_LIMITS.maxHistoryTotalChars,
  ),
});

export const FollowupsRequestSchema = z.object({
  kind: z.literal('followups'),
  context: nonEmptyTrimmedString(FOLLOWUPS_LIMITS.maxContextChars),
});

export const SessionAgentRequestSchema = z.object({
  kind: z.literal('sessionAgent'),
  instruction: nonEmptyTrimmedString(SESSION_AGENT_LIMITS.maxInstructionChars),
  snapshot: z.string().max(SESSION_AGENT_LIMITS.maxSnapshotChars),
  inspected: z.string().max(SESSION_AGENT_LIMITS.maxInspectedChars).optional(),
  history: boundedHistorySchema(
    SESSION_AGENT_LIMITS.maxHistoryTurns,
    SESSION_AGENT_LIMITS.maxHistoryTurnChars,
    SESSION_AGENT_LIMITS.maxHistoryTotalChars,
  ),
});

export const AiSemanticRequestSchema = z.discriminatedUnion('kind', [
  OptimizerRequestSchema,
  SideChatRequestSchema,
  FollowupsRequestSchema,
  SessionAgentRequestSchema,
]);

export type AiSemanticRequest = z.infer<typeof AiSemanticRequestSchema>;

function clipBoundedHistory(
  turns: readonly { role: 'user' | 'assistant'; content: string }[],
  maxTurns: number,
  maxTurnChars: number,
  maxTotalChars: number,
): { role: 'user' | 'assistant'; content: string }[] {
  if (!Array.isArray(turns)) {
    return turns as unknown as { role: 'user' | 'assistant'; content: string }[];
  }
  const recent = turns.slice(-maxTurns);
  const clipped: { role: 'user' | 'assistant'; content: string }[] = [];
  let total = 0;

  for (let index = recent.length - 1; index >= 0; index -= 1) {
    const turn = recent[index];
    if (!turn || typeof turn !== 'object' || typeof turn.content !== 'string') continue;
    const remaining = maxTotalChars - total;
    if (remaining <= 0) break;
    const limit = Math.min(maxTurnChars, remaining);
    if (turn.content.length <= limit) {
      clipped.unshift({ role: turn.role, content: turn.content });
      total += turn.content.length;
      continue;
    }
    if (clipped.length === 0) {
      clipped.unshift({ role: turn.role, content: turn.content.slice(0, limit) });
    }
    break;
  }

  return clipped;
}

/**
 * Clips legitimate UI payloads to the transport schema limits before sending over the AI port,
 * matching the head/tail/newest-turn clipping semantics of the prompt builders.
 */
export function clipSemanticRequest<T extends AiSemanticRequest>(request: T): T {
  switch (request.kind) {
    case 'sideChat':
      return {
        kind: 'sideChat',
        question: request.question.trim().slice(0, SIDE_CHAT_LIMITS.maxQuestionChars),
        selection: request.selection.slice(0, SIDE_CHAT_LIMITS.maxSelectionChars),
        context: request.context.slice(-SIDE_CHAT_LIMITS.maxContextChars),
        history: clipBoundedHistory(
          request.history,
          SIDE_CHAT_LIMITS.maxHistoryTurns,
          SIDE_CHAT_LIMITS.maxHistoryTurnChars,
          SIDE_CHAT_LIMITS.maxHistoryTotalChars,
        ),
      } as T;
    case 'optimizer':
      return {
        kind: 'optimizer',
        input: request.input.trim().slice(0, OPTIMIZER_LIMITS.maxInputChars),
        context: clipBoundedHistory(
          request.context,
          OPTIMIZER_LIMITS.maxContextMessages,
          OPTIMIZER_LIMITS.maxContextMessageChars,
          OPTIMIZER_LIMITS.maxContextTotalChars,
        ),
      } as T;
    case 'followups':
      return {
        kind: 'followups',
        context: request.context.trim().slice(-FOLLOWUPS_LIMITS.maxContextChars),
      } as T;
    case 'sessionAgent':
      return {
        kind: 'sessionAgent',
        instruction: request.instruction.trim().slice(0, SESSION_AGENT_LIMITS.maxInstructionChars),
        snapshot: request.snapshot.slice(0, SESSION_AGENT_LIMITS.maxSnapshotChars),
        inspected:
          request.inspected !== undefined
            ? request.inspected.slice(0, SESSION_AGENT_LIMITS.maxInspectedChars)
            : undefined,
        history: clipBoundedHistory(
          request.history,
          SESSION_AGENT_LIMITS.maxHistoryTurns,
          SESSION_AGENT_LIMITS.maxHistoryTurnChars,
          SESSION_AGENT_LIMITS.maxHistoryTotalChars,
        ),
      } as T;
  }
}

export interface AiStartMessage {
  type: 'start';
  requestId: string;
  request: AiSemanticRequest;
}

export interface AiCancelMessage {
  type: 'cancel';
  requestId: string;
}

export type AiClientMessage = AiStartMessage | AiCancelMessage;

export type AiServerMessage =
  | { type: 'delta'; requestId: string; text: string }
  | { type: 'done'; requestId: string; text: string }
  | { type: 'error'; requestId: string; code: string; message: string };
