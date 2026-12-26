import type { QueryClient } from '@tanstack/react-query';
import { createDebouncedObserver, type ObserverHandle } from '@/chatgpt/observers';
import {
  getThreadDomSignal,
  indexMessageElementsById,
  probeCapabilities,
} from '@/chatgpt/selectors';
import type { ConversationDetail } from '@/types/chatgpt';
import { conversationKeys } from './query-keys';

const DEFAULT_DEBOUNCE_MS = 300;
const DEFAULT_COOLDOWN_MS = 1_500;
const DEFAULT_TRAILING_RECHECK_MS = 1_500;
const DEFAULT_MAX_TRAILING_RETRIES = 1;

const LIVE_TURN_ATTRIBUTE_FILTER = [
  'class',
  'data-message-streaming',
  'data-testid',
  'data-message-id',
  'data-message-uuid',
  'data-turn-key',
  'data-chatgpt-search-message-ids',
  'data-chatgpt-selection-message-id',
  'data-dil-message-id',
];

export interface LiveTurnWatcherOptions {
  conversationId: string;
  queryClient: QueryClient;
  target?: Node;
  debounceMs?: number;
  cooldownMs?: number;
  trailingRecheckMs?: number;
  maxTrailingRetries?: number;
}

interface DomTurnSnapshot {
  signal: string;
  domMessageIds: Map<string, HTMLElement>;
  streaming: boolean;
}

function readDomTurnSnapshot(root: ParentNode): DomTurnSnapshot {
  const domMessageIds = indexMessageElementsById(root);
  const signal = `${getThreadDomSignal(root)}|${domMessageIds.size}`;
  const streaming = probeCapabilities().streaming;
  return { signal, domMessageIds, streaming };
}

function countCachedMessageIds(detail: ConversationDetail | null | undefined): number {
  if (!detail?.messages.length) return 0;
  return new Set(detail.messages.map((message) => message.id)).size;
}

function hasUncachedDomMessages(
  domMessageIds: Map<string, HTMLElement>,
  detail: ConversationDetail,
): boolean {
  if (domMessageIds.size === 0) return false;
  const cachedIds = new Set(detail.messages.map((message) => message.id));
  for (const id of domMessageIds.keys()) {
    if (!cachedIds.has(id)) return true;
  }
  return false;
}

/**
 * Watches the active ChatGPT thread DOM for new turns and streaming completion,
 * invalidating `conversationKeys.detail(conversationId)` with cooldown,
 * visibility-aware pausing, and a bounded trailing recheck for backend lag.
 */
export function createLiveTurnWatcher(options: LiveTurnWatcherOptions): ObserverHandle {
  const {
    conversationId,
    queryClient,
    target = document.body,
    debounceMs = DEFAULT_DEBOUNCE_MS,
    cooldownMs = DEFAULT_COOLDOWN_MS,
    trailingRecheckMs = DEFAULT_TRAILING_RECHECK_MS,
    maxTrailingRetries = DEFAULT_MAX_TRAILING_RETRIES,
  } = options;

  const root: ParentNode =
    target instanceof Document || target instanceof Element || target instanceof DocumentFragment
      ? target
      : document;
  const detailKey = conversationKeys.detail(conversationId);

  let started = false;
  let stopped = false;
  let lastSignal = '';
  let wasStreaming = false;
  let lastInvalidatedAt = -Infinity;

  let cooldownTimer: number | null = null;
  let trailingTimer: number | null = null;
  let pendingCooldown = false;
  let pendingStreamingEnd = false;
  let pendingTrailingOnVisible = false;
  let trailingAttempts = 0;

  const clearCooldownTimer = () => {
    if (cooldownTimer === null) return;
    window.clearTimeout(cooldownTimer);
    cooldownTimer = null;
  };

  const clearTrailingTimer = () => {
    if (trailingTimer === null) return;
    window.clearTimeout(trailingTimer);
    trailingTimer = null;
  };

  const scheduleTrailingRecheck = () => {
    if (stopped || trailingAttempts >= maxTrailingRetries) return;
    if (trailingTimer !== null) return;

    if (typeof document !== 'undefined' && document.hidden) {
      pendingTrailingOnVisible = true;
      return;
    }

    trailingAttempts += 1;
    trailingTimer = window.setTimeout(() => {
      trailingTimer = null;
      if (stopped) return;
      if (typeof document !== 'undefined' && document.hidden) {
        pendingTrailingOnVisible = true;
        return;
      }
      void runInvalidation(false);
    }, trailingRecheckMs);
  };

  const maybeScheduleTrailingRecheck = () => {
    if (stopped || trailingAttempts >= maxTrailingRetries) return;
    const queryState = queryClient.getQueryState<ConversationDetail | null>(detailKey);
    if (queryState?.status === 'error') return;

    const cachedDetail = queryClient.getQueryData<ConversationDetail | null>(detailKey);
    if (!cachedDetail) return;

    const domCount = indexMessageElementsById(root).size;
    const cachedCount = countCachedMessageIds(cachedDetail);
    if (domCount > cachedCount) {
      scheduleTrailingRecheck();
    }
  };

  const runInvalidation = async (isStreamingEnd: boolean) => {
    if (stopped) return;
    lastInvalidatedAt = Date.now();
    try {
      await queryClient.invalidateQueries({ queryKey: detailKey });
    } catch {
      return;
    }
    if (stopped) return;
    if (isStreamingEnd) {
      maybeScheduleTrailingRecheck();
    }
  };

  const requestInvalidation = (isStreamingEnd: boolean) => {
    if (stopped) return;

    if (isStreamingEnd) {
      trailingAttempts = 0;
      clearTrailingTimer();
      pendingTrailingOnVisible = false;
    }

    if (typeof document !== 'undefined' && document.hidden) {
      pendingCooldown = true;
      pendingStreamingEnd = pendingStreamingEnd || isStreamingEnd;
      return;
    }

    const elapsed = Date.now() - lastInvalidatedAt;
    if (elapsed >= cooldownMs) {
      clearCooldownTimer();
      const shouldCheckTrailing = pendingStreamingEnd || isStreamingEnd;
      pendingCooldown = false;
      pendingStreamingEnd = false;
      void runInvalidation(shouldCheckTrailing);
      return;
    }

    pendingCooldown = true;
    pendingStreamingEnd = pendingStreamingEnd || isStreamingEnd;
    if (cooldownTimer !== null) return;

    const remaining = Math.max(0, cooldownMs - elapsed);
    cooldownTimer = window.setTimeout(() => {
      cooldownTimer = null;
      if (stopped) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      const shouldCheckTrailing = pendingStreamingEnd;
      pendingCooldown = false;
      pendingStreamingEnd = false;
      void runInvalidation(shouldCheckTrailing);
    }, remaining);
  };

  const inspectDom = () => {
    if (stopped) return;
    const next = readDomTurnSnapshot(root);
    const streamingEnded = wasStreaming && !next.streaming;
    const signalChanged = next.signal !== lastSignal;

    lastSignal = next.signal;
    wasStreaming = next.streaming;

    if (streamingEnded) {
      requestInvalidation(true);
      return;
    }

    if (!signalChanged) return;

    const cachedDetail = queryClient.getQueryData<ConversationDetail | null>(detailKey);
    if (cachedDetail) {
      if (hasUncachedDomMessages(next.domMessageIds, cachedDetail)) {
        requestInvalidation(false);
      }
      return;
    }

    const queryState = queryClient.getQueryState<ConversationDetail | null>(detailKey);
    if (queryState?.fetchStatus === 'fetching') return;

    requestInvalidation(false);
  };

  const observer = createDebouncedObserver(target, inspectDom, {
    debounceMs,
    attributes: true,
    attributeFilter: LIVE_TURN_ATTRIBUTE_FILTER,
  });

  const onVisibility = () => {
    if (stopped) return;
    if (document.hidden) {
      if (cooldownTimer !== null) {
        clearCooldownTimer();
        pendingCooldown = true;
      }
      if (trailingTimer !== null) {
        clearTrailingTimer();
        trailingAttempts = Math.max(0, trailingAttempts - 1);
        pendingTrailingOnVisible = true;
      }
      return;
    }

    if (pendingCooldown) {
      const shouldCheckTrailing = pendingStreamingEnd;
      pendingCooldown = false;
      pendingStreamingEnd = false;
      requestInvalidation(shouldCheckTrailing);
    }
    if (pendingTrailingOnVisible) {
      pendingTrailingOnVisible = false;
      maybeScheduleTrailingRecheck();
    }
  };

  return {
    start() {
      if (started) return;
      started = true;
      stopped = false;
      const initial = readDomTurnSnapshot(root);
      lastSignal = initial.signal;
      wasStreaming = initial.streaming;
      document.addEventListener('visibilitychange', onVisibility);
      observer.start();
    },
    stop() {
      if (!started) return;
      started = false;
      stopped = true;
      observer.stop();
      document.removeEventListener('visibilitychange', onVisibility);
      clearCooldownTimer();
      clearTrailingTimer();
      pendingCooldown = false;
      pendingStreamingEnd = false;
      pendingTrailingOnVisible = false;
      trailingAttempts = 0;
    },
  };
}
