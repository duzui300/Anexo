import { browser } from 'wxt/browser';
import { getDb } from '@/data/db-service';
import { isTrustedSender } from '@/platform/messaging';
import { getApiKey } from '@/platform/secrets';
import type { SenderInfo } from '@/types/messages';
import { completeChat, testProvider, type ConnectionTestResult } from './client';
import { buildProviderConfig, permissionPattern, providerOrigin } from './config';
import { AiError, errorPayload } from './errors';
import { buildPrompt } from './prompts';
import {
  AI_REQUEST_LIMITS,
  AI_RUNTIME_LIMITS,
  AiSemanticRequestSchema,
  SESSION_AGENT_LIMITS,
  type AiClientMessage,
  type AiSemanticRequest,
  type AiServerMessage,
} from './types';

export { AI_REQUEST_LIMITS, AI_RUNTIME_LIMITS, SESSION_AGENT_LIMITS };

async function resolveProvider(requestKind?: AiSemanticRequest['kind'], requireEnabled = true) {
  const db = await getDb();
  const ai = db.settings.ai;
  if (requireEnabled && !ai.enabled) {
    throw new AiError('not_configured', 'Enable AI in Options.');
  }
  const targetOrigin = providerOrigin(ai.baseUrl);
  const key = (await getApiKey(ai.keyStorage, targetOrigin)) ?? '';
  const config = buildProviderConfig(ai, key, key ? targetOrigin : null);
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

export function isSemanticRequest(value: unknown): value is AiSemanticRequest {
  return AiSemanticRequestSchema.safeParse(value).success;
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

function postError(
  port: { postMessage: (message: AiServerMessage) => void },
  requestId: string,
  error: unknown,
): void {
  const payload = errorPayload(error);
  try {
    port.postMessage({
      type: 'error',
      requestId,
      ...payload,
    } satisfies AiServerMessage);
  } catch {
    // Ignore disconnected port.
  }
}

export function registerAiPort(): void {
  const activeGlobalControllers = new Set<AbortController>();
  const startTimestamps: number[] = [];

  const pruneStartTimestamps = (now: number) => {
    const cutoff = now - AI_RUNTIME_LIMITS.rateWindowMs;
    while (startTimestamps.length > 0 && startTimestamps[0]! <= cutoff) {
      startTimestamps.shift();
    }
  };

  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== 'anexo-ai') return;
    if (!port.sender || !isTrustedSender(port.sender as SenderInfo)) {
      port.disconnect();
      return;
    }

    const controllers = new Map<string, AbortController>();

    const releaseController = (requestId: string, controller: AbortController) => {
      if (controllers.get(requestId) === controller) {
        controllers.delete(requestId);
      }
      activeGlobalControllers.delete(controller);
    };

    port.onMessage.addListener((message: unknown) => {
      const value = message as AiClientMessage;
      if (value?.type === 'cancel' && typeof value.requestId === 'string') {
        const existing = controllers.get(value.requestId);
        if (existing) {
          releaseController(value.requestId, existing);
          existing.abort();
        }
        return;
      }

      if (value?.type !== 'start' || typeof value.requestId !== 'string') {
        return;
      }

      const parsed = AiSemanticRequestSchema.safeParse(value.request);
      if (!parsed.success) {
        postError(
          port,
          value.requestId,
          new AiError('invalid_request', 'Unsupported AI request type.'),
        );
        return;
      }

      const existing = controllers.get(value.requestId);
      if (!existing) {
        if (controllers.size >= AI_RUNTIME_LIMITS.maxConcurrentPerPort) {
          postError(
            port,
            value.requestId,
            new AiError(
              'rate_limited',
              'Too many AI requests are already running in this tab. Wait for one to finish and try again.',
            ),
          );
          return;
        }
        if (activeGlobalControllers.size >= AI_RUNTIME_LIMITS.maxConcurrentGlobal) {
          postError(
            port,
            value.requestId,
            new AiError(
              'rate_limited',
              'Too many AI requests are already running. Wait for one to finish and try again.',
            ),
          );
          return;
        }
      }

      const now = Date.now();
      pruneStartTimestamps(now);
      if (startTimestamps.length >= AI_RUNTIME_LIMITS.maxStartsPerWindow) {
        postError(
          port,
          value.requestId,
          new AiError(
            'rate_limited',
            'Too many AI requests in a short period. Please wait a moment and try again.',
          ),
        );
        return;
      }

      startTimestamps.push(now);
      if (existing) {
        releaseController(value.requestId, existing);
        existing.abort();
      }

      const controller = new AbortController();
      controllers.set(value.requestId, controller);
      activeGlobalControllers.add(controller);
      void runRequest(
        port,
        value.requestId,
        parsed.data,
        controller,
        () => controllers.get(value.requestId) === controller,
      ).finally(() => {
        releaseController(value.requestId, controller);
      });
    });

    port.onDisconnect.addListener(() => {
      for (const controller of controllers.values()) {
        activeGlobalControllers.delete(controller);
        controller.abort();
      }
      controllers.clear();
    });
  });
}
