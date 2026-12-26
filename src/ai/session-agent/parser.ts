import { SessionActionSchema, type SessionAction } from './schema';

export interface ParsedSessionAgentOutput {
  displayText: string;
  actions: SessionAction[];
  truncated: boolean;
}

const MAX_ACTIONS_PER_TURN = 30;

function salvageTruncatedJsonObjects(payload: string): unknown[] {
  const out: unknown[] = [];
  let scan = payload;
  const wrapperMatch = /^\s*\{\s*"actions"\s*:\s*\[/i.exec(scan);
  if (wrapperMatch) scan = scan.slice(wrapperMatch[0].length);

  let depth = 0;
  let inStr = false;
  let escaped = false;
  let start = -1;

  for (let i = 0; i < scan.length; i += 1) {
    const ch = scan[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        try {
          out.push(JSON.parse(scan.slice(start, i + 1)));
        } catch {
          // Ignore malformed partial object.
        }
        start = -1;
      } else if (depth < 0) {
        depth = 0;
        start = -1;
      }
    }
  }
  return out;
}

export interface ParseValidSessionActionsOptions {
  maxActions?: number;
  clampInspectIds?: boolean;
}

export function parseValidSessionActions(
  actions: readonly unknown[] | undefined,
  options: ParseValidSessionActionsOptions = {},
): SessionAction[] {
  if (!Array.isArray(actions)) return [];
  const { maxActions, clampInspectIds = false } = options;
  const valid: SessionAction[] = [];
  for (const item of actions) {
    if (maxActions !== undefined && valid.length >= maxActions) break;
    // Clamp inspect_conversations to max 5 IDs before schema check so valid requests aren't dropped.
    const normalized =
      clampInspectIds &&
      item &&
      typeof item === 'object' &&
      (item as { type?: unknown }).type === 'inspect_conversations' &&
      Array.isArray((item as { conversationIds?: unknown }).conversationIds)
        ? {
            ...(item as Record<string, unknown>),
            conversationIds: (item as { conversationIds: unknown[] }).conversationIds.slice(0, 5),
          }
        : item;
    const result = SessionActionSchema.safeParse(normalized);
    if (result.success) valid.push(result.data);
  }
  return valid;
}

function parseRawActions(rawPayload: string): SessionAction[] {
  const payload = rawPayload
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!payload) return [];

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(payload);
  } catch {
    const start = payload.indexOf('[');
    const end = payload.lastIndexOf(']');
    if (start !== -1 && end > start) {
      try {
        parsed = JSON.parse(payload.slice(start, end + 1));
      } catch {
        parsed = null;
      }
    }
  }

  let candidates: unknown[];
  if (Array.isArray(parsed)) {
    candidates = parsed;
  } else if (
    parsed &&
    typeof parsed === 'object' &&
    Array.isArray((parsed as { actions?: unknown }).actions)
  ) {
    candidates = (parsed as { actions: unknown[] }).actions;
  } else {
    candidates = salvageTruncatedJsonObjects(payload);
  }

  return parseValidSessionActions(candidates, {
    maxActions: MAX_ACTIONS_PER_TURN,
    clampInspectIds: true,
  });
}

export function extractSessionAgentOutput(rawText: string): ParsedSessionAgentOutput {
  let text = rawText;
  const collected: SessionAction[] = [];
  let truncated = false;

  const closedRe = /<session_actions>([\s\S]*?)<\/session_actions>/gi;
  text = text.replace(closedRe, (_, body: string) => {
    for (const action of parseRawActions(body)) {
      if (collected.length < MAX_ACTIONS_PER_TURN) collected.push(action);
    }
    return '';
  });

  const openMatch = /<session_actions>/i.exec(text);
  if (openMatch && openMatch.index !== undefined) {
    const body = text.slice(openMatch.index + openMatch[0].length);
    text = text.slice(0, openMatch.index);
    truncated = true;
    for (const action of parseRawActions(body)) {
      if (collected.length < MAX_ACTIONS_PER_TURN) collected.push(action);
    }
  }

  return {
    displayText: text.trim(),
    actions: collected,
    truncated,
  };
}
