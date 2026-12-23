import { browser } from 'wxt/browser';
import { getDb } from '@/data/db-service';
import { isTrustedSender } from '@/platform/messaging';
import { getApiKey } from '@/platform/secrets';
import type { SenderInfo } from '@/types/messages';
import { completeChat, testProvider, type ConnectionTestResult } from './client';
import { buildProviderConfig, permissionPattern } from './config';
import { AiError, errorPayload } from './errors';
import { buildPrompt } from './prompts';
import type { AiClientMessage, AiSemanticRequest, AiServerMessage } from './types';

async function resolveProvider(requestKind?: AiSemanticRequest['kind'], requireEnabled = true) {
  const db = await getDb();
  const ai = db.settings.ai;
  if (requireEnabled && !ai.enabled) {
    throw new AiError('not_configured', 'Enable AI in Options.');
  }
  const key = (await getApiKey(ai.keyStorage)) ?? '';
  const config = buildProviderConfig(ai, key);
  if (requestKind === 'followups' && ai.utilityModel.trim()) {
    config.model = ai.utilityModel.trim();
  }
  permissionPattern(config.baseUrl);
  return config;
}

async function ensureHostPermission(config: { baseUrl: string }): Promise<void> {
  const pattern = permissionPattern(config.baseUrl);
  const granted = await browser.permissions.contains({ origins: [pattern] });
  if (!granted) {
    throw new AiError(
      'host_permission_required',
      `Grant Anexo access to ${pattern} from the Options page.`,
    );
  }
}

export async function testAiConnection(): Promise<ConnectionTestResult> {
  const config = await resolveProvider(undefined, false);
  await ensureHostPermission(config);
  return testProvider(config);
}

export const SESSION_AGENT_LIMITS = {
  maxInstructionChars: 4_000,
  maxSnapshotChars: 64_000,
  maxInspectedChars: 24_000,
  maxHistoryTurns: 20,
  maxHistoryTurnChars: 12_000,
  maxHistoryTotalChars: 48_000,
} as const;

function isValidSessionAgentRequest(value: Record<string, unknown>): boolean {
  const { instruction, snapshot, inspected, history } = value;
  if (
    typeof instruction !== 'string' ||
    instruction.trim().length === 0 ||
    instruction.length > SESSION_AGENT_LIMITS.maxInstructionChars
  ) {
    return false;
  }
  if (typeof snapshot !== 'string' || snapshot.length > SESSION_AGENT_LIMITS.maxSnapshotChars) {
    return false;
  }
  if (
    inspected !== undefined &&
    (typeof inspected !== 'string' || inspected.length > SESSION_AGENT_LIMITS.maxInspectedChars)
  ) {
    return false;
  }
  if (!Array.isArray(history) || history.length > SESSION_AGENT_LIMITS.maxHistoryTurns) {
    return false;
  }
  let totalHistoryChars = 0;
  for (const turn of history) {
    if (turn === null || typeof turn !== 'object') return false;
    const role = (turn as { role?: unknown }).role;
    const content = (turn as { content?: unknown }).content;
    if (role !== 'user' && role !== 'assistant') return false;
    if (typeof content !== 'string' || content.length > SESSION_AGENT_LIMITS.maxHistoryTurnChars) {
      return false;
    }
    totalHistoryChars += content.length;
    if (totalHistoryChars > SESSION_AGENT_LIMITS.maxHistoryTotalChars) return false;
  }
  return true;
}

export function isSemanticRequest(value: unknown): value is AiSemanticRequest {
  if (value === null || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  const kind = record.kind;
  if (kind === 'sessionAgent') {
    return isValidSessionAgentRequest(record);
  }
  return kind === 'optimizer' || kind === 'sideChat' || kind === 'followups';
}

const REQUEST_TIMEOUT_MS: Record<AiSemanticRequest['kind'], number> = {
  sideChat: 180_000,
  sessionAgent: 180_000,
  optimizer: 60_000,
  followups: 60_000,
};

async function runRequest(
  port: { postMessage: (message: AiServerMessage) => void },
  requestId: string,
  request: AiSemanticRequest,
  controller: AbortController,
  isActive: () => boolean,
): Promise<void> {
  const post = (message: AiServerMessage) => {
    if (!isActive()) return;
    try {
      port.postMessage(message);
    } catch {
      // The tab or port is gone.
    }
  };

  try {
    const config = await resolveProvider(request.kind);
    await ensureHostPermission(config);
    const prompt = buildPrompt(request);

    const maxTokens =
      request.kind === 'sessionAgent'
        ? Math.min(32_768, Math.max(prompt.maxTokens, config.maxOutputTokens))
        : Math.min(prompt.maxTokens, config.maxOutputTokens);

    await completeChat(config, {
      messages: prompt.messages,
      maxTokens,
      stream: config.stream,
      signal: controller.signal,
      timeoutMs: REQUEST_TIMEOUT_MS[request.kind],
      onDelta: (text) => post({ type: 'delta', requestId, text }),
    }).then((result) => {
      post({ type: 'done', requestId, text: result.text });
    });
  } catch (error) {
    const payload = errorPayload(error);
    post({ type: 'error', requestId, ...payload });
  }
}

export function registerAiPort(): void {
  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== 'anexo-ai') return;
    if (!port.sender || !isTrustedSender(port.sender as SenderInfo)) {
      port.disconnect();
      return;
    }

    const controllers = new Map<string, AbortController>();

    port.onMessage.addListener((message: unknown) => {
      const value = message as AiClientMessage;
      if (value?.type === 'cancel' && typeof value.requestId === 'string') {
        controllers.get(value.requestId)?.abort();
        return;
      }

      if (value?.type !== 'start' || typeof value.requestId !== 'string') {
        return;
      }

      if (!isSemanticRequest(value.request)) {
        try {
          port.postMessage({
            type: 'error',
            requestId: value.requestId,
            code: 'invalid_request',
            message: 'Unsupported AI request type.',
          } satisfies AiServerMessage);
        } catch {
          // Ignore disconnected port.
        }
        return;
      }

      controllers.get(value.requestId)?.abort();
      const controller = new AbortController();
      controllers.set(value.requestId, controller);
      void runRequest(
        port,
        value.requestId,
        value.request,
        controller,
        () => controllers.get(value.requestId) === controller,
      ).finally(() => {
        if (controllers.get(value.requestId) === controller) {
          controllers.delete(value.requestId);
        }
      });
    });

    port.onDisconnect.addListener(() => {
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
    });
  });
}
