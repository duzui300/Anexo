import { useCallback, useEffect, useRef, useState } from 'react';
import { findThreadScrollContainer, indexMessageElementsById } from '@/chatgpt/selectors';
import type { JumpOutcome } from './jump';

export interface ActiveTurnItem {
  index: number;
  message: { id: string };
}

const JUMP_SETTLE_MS = 450;
const UPPER_READING_BAND_RATIO = 0.2;

export interface ActiveTurnController {
  activeTurnIndex: number | null;
  isJumpingRef: React.RefObject<boolean>;
  notifyJumpStart: (turnIndex: number) => void;
  notifyJumpEnd: (outcome?: JumpOutcome) => void;
}

function hasMeasuredRect(rect: DOMRectReadOnly): boolean {
  return rect.height > 0 || rect.width > 0 || rect.top !== 0 || rect.bottom !== 0;
}

function computeIntersectionRatio(rect: DOMRectReadOnly, rootBounds: DOMRectReadOnly): number {
  if (rect.height <= 0 || rootBounds.height <= 0) return 0;
  const visibleTop = Math.max(rect.top, rootBounds.top);
  const visibleBottom = Math.min(rect.bottom, rootBounds.bottom);
  const visibleHeight = Math.max(0, visibleBottom - visibleTop);
  return Math.min(1, visibleHeight / rect.height);
}

function pickPrimaryTurnIndex(
  intersecting: ReadonlyMap<Element, IntersectionObserverEntry>,
  elementToIndex: ReadonlyMap<Element, number>,
  scroller: HTMLElement,
): number | null {
  if (intersecting.size === 0) return null;

  const liveScrollerRect = scroller.getBoundingClientRect();
  const scrollerMeasured = hasMeasuredRect(liveScrollerRect);
  let bestIndex: number | null = null;
  let bestBandDistance = Number.POSITIVE_INFINITY;
  let bestTopDistance = Number.POSITIVE_INFINITY;
  let bestRatio = -1;

  for (const [element, entry] of intersecting) {
    if (!entry.isIntersecting || !element.isConnected) continue;
    const turnIndex = elementToIndex.get(element);
    if (turnIndex === undefined) continue;

    const liveRect = element.getBoundingClientRect();
    const elementMeasured = hasMeasuredRect(liveRect);
    const rect = elementMeasured ? liveRect : entry.boundingClientRect;
    const rootBounds = scrollerMeasured ? liveScrollerRect : (entry.rootBounds ?? liveScrollerRect);

    if (
      elementMeasured &&
      rootBounds.height > 0 &&
      (rect.bottom <= rootBounds.top || rect.top >= rootBounds.bottom)
    ) {
      continue;
    }

    const bandTop = rootBounds.top + rootBounds.height * UPPER_READING_BAND_RATIO;
    const spansBand = rect.top <= bandTop && rect.bottom >= bandTop;
    const bandDistance = spansBand
      ? 0
      : Math.min(Math.abs(rect.top - bandTop), Math.abs(rect.bottom - bandTop));
    const topDistance = Math.abs(rect.top - bandTop);
    const ratio = elementMeasured
      ? computeIntersectionRatio(rect, rootBounds)
      : entry.intersectionRatio;

    const isBetter =
      bestIndex === null ||
      bandDistance < bestBandDistance - 0.5 ||
      (Math.abs(bandDistance - bestBandDistance) <= 0.5 &&
        (topDistance < bestTopDistance - 0.5 ||
          (Math.abs(topDistance - bestTopDistance) <= 0.5 && ratio > bestRatio)));

    if (isBetter) {
      bestIndex = turnIndex;
      bestBandDistance = bandDistance;
      bestTopDistance = topDistance;
      bestRatio = ratio;
    }
  }

  return bestIndex;
}

/**
 * Tracks which conversation turn is currently primary in ChatGPT's viewport
 * using `IntersectionObserver` for candidate tracking, live `getBoundingClientRect()`
 * geometry on scroll, and reactive scroller binding via `MutationObserver`.
 * Degrades gracefully when no scroll container or `IntersectionObserver` exists.
 */
export function useActiveTurn(
  conversationId: string | null,
  turns: readonly ActiveTurnItem[],
): ActiveTurnController {
  const [activeTurnIndex, setActiveTurnIndex] = useState<number | null>(null);
  const activeTurnIndexRef = useRef<number | null>(null);
  activeTurnIndexRef.current = activeTurnIndex;

  const isJumpingRef = useRef(false);
  const jumpSeqRef = useRef(0);
  const preJumpActiveTurnRef = useRef<number | null>(null);
  const recomputeActiveTurnRef = useRef<(() => number | null) | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const turnsRef = useRef(turns);
  turnsRef.current = turns;

  const turnSignature = turns.map((turn) => `${turn.index}:${turn.message.id}`).join('|');

  const clearSettleTimer = useCallback(() => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  }, []);

  const notifyJumpStart = useCallback(
    (turnIndex: number) => {
      clearSettleTimer();
      if (!isJumpingRef.current) {
        preJumpActiveTurnRef.current = activeTurnIndexRef.current;
      }
      jumpSeqRef.current += 1;
      isJumpingRef.current = true;
      setActiveTurnIndex(turnIndex);
    },
    [clearSettleTimer],
  );

  const notifyJumpEnd = useCallback(
    (outcome: JumpOutcome = 'found') => {
      if (outcome === 'superseded') return;

      const seq = jumpSeqRef.current;
      clearSettleTimer();

      if (outcome === 'not_found') {
        isJumpingRef.current = false;
        const restored = recomputeActiveTurnRef.current?.() ?? preJumpActiveTurnRef.current;
        preJumpActiveTurnRef.current = null;
        setActiveTurnIndex(restored);
        return;
      }

      settleTimerRef.current = window.setTimeout(() => {
        if (jumpSeqRef.current === seq) {
          isJumpingRef.current = false;
          preJumpActiveTurnRef.current = null;
          settleTimerRef.current = null;
        }
      }, JUMP_SETTLE_MS);
    },
    [clearSettleTimer],
  );

  useEffect(() => {
    clearSettleTimer();
    isJumpingRef.current = false;
    preJumpActiveTurnRef.current = null;
    setActiveTurnIndex(null);
  }, [conversationId, clearSettleTimer]);

  useEffect(() => {
    const currentTurns = turnsRef.current;
    if (!conversationId || currentTurns.length === 0) return;
    if (typeof IntersectionObserver === 'undefined') return;

    const turnIndexById = new Map<string, number>();
    for (const turn of currentTurns) {
      if (turn.message.id && !turnIndexById.has(turn.message.id)) {
        turnIndexById.set(turn.message.id, turn.index);
      }
    }
    if (turnIndexById.size === 0) return;

    let activeScroller: HTMLElement | null = null;
    let intersectionObserver: IntersectionObserver | null = null;
    let scrollerMutationObserver: MutationObserver | null = null;
    let bodyMutationObserver: MutationObserver | null = null;

    const observedElements = new Set<Element>();
    const elementToIndex = new Map<Element, number>();
    const intersecting = new Map<Element, IntersectionObserverEntry>();

    let cancelUpdateFrame: (() => void) | null = null;
    let cancelMutationFrame: (() => void) | null = null;
    let cancelBodyMutationFrame: (() => void) | null = null;

    const scheduleFrame = (fn: () => void): (() => void) => {
      if (typeof requestAnimationFrame === 'function') {
        const cancel = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : null;
        const id = requestAnimationFrame(fn);
        return () => cancel?.(id);
      }
      const id = window.setTimeout(fn, 0);
      return () => window.clearTimeout(id);
    };

    const flushActiveTurn = () => {
      cancelUpdateFrame = null;
      if (isJumpingRef.current || !activeScroller || !activeScroller.isConnected) return;
      const next = pickPrimaryTurnIndex(intersecting, elementToIndex, activeScroller);
      if (next !== null) {
        setActiveTurnIndex((current) => (current === next ? current : next));
      }
    };

    const scheduleActiveUpdate = () => {
      if (cancelUpdateFrame !== null) return;
      cancelUpdateFrame = scheduleFrame(flushActiveTurn);
    };

    const syncObservedElements = () => {
      cancelMutationFrame = null;
      if (!activeScroller || !intersectionObserver) return;

      const byId = indexMessageElementsById(activeScroller);
      const nextMap = new Map<Element, number>();

      for (const [messageId, turnIndex] of turnIndexById) {
        const element = byId.get(messageId);
        if (element && !nextMap.has(element)) {
          nextMap.set(element, turnIndex);
        }
      }

      for (const existing of Array.from(observedElements)) {
        if (!nextMap.has(existing)) {
          intersectionObserver.unobserve(existing);
          observedElements.delete(existing);
          elementToIndex.delete(existing);
          intersecting.delete(existing);
        }
      }

      for (const [element, turnIndex] of nextMap) {
        elementToIndex.set(element, turnIndex);
        if (!observedElements.has(element)) {
          observedElements.add(element);
          intersectionObserver.observe(element);
        }
      }
    };

    const detachScroller = () => {
      cancelUpdateFrame?.();
      cancelUpdateFrame = null;
      cancelMutationFrame?.();
      cancelMutationFrame = null;

      if (activeScroller) {
        activeScroller.removeEventListener('scroll', scheduleActiveUpdate);
        activeScroller = null;
      }
      intersectionObserver?.disconnect();
      intersectionObserver = null;
      scrollerMutationObserver?.disconnect();
      scrollerMutationObserver = null;
      observedElements.clear();
      elementToIndex.clear();
      intersecting.clear();
      recomputeActiveTurnRef.current = null;
    };

    const attachScroller = (nextScroller: HTMLElement) => {
      activeScroller = nextScroller;
      recomputeActiveTurnRef.current = () => {
        if (!activeScroller || !activeScroller.isConnected) return null;
        return pickPrimaryTurnIndex(intersecting, elementToIndex, activeScroller);
      };

      intersectionObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              intersecting.set(entry.target, entry);
            } else {
              intersecting.delete(entry.target);
            }
          }
          scheduleActiveUpdate();
        },
        {
          root: nextScroller,
          threshold: [0, 0.1, 0.25, 0.5, 0.75, 1],
        },
      );

      nextScroller.addEventListener('scroll', scheduleActiveUpdate, { passive: true });
      syncObservedElements();

      if (typeof MutationObserver !== 'undefined') {
        scrollerMutationObserver = new MutationObserver(() => {
          if (cancelMutationFrame !== null) return;
          cancelMutationFrame = scheduleFrame(syncObservedElements);
        });
        scrollerMutationObserver.observe(nextScroller, { childList: true, subtree: true });
      }
    };

    const reconcileScroller = () => {
      cancelBodyMutationFrame = null;
      const nextScroller = findThreadScrollContainer();
      if (
        nextScroller === activeScroller &&
        (activeScroller === null || activeScroller.isConnected)
      ) {
        return;
      }
      detachScroller();
      if (nextScroller) {
        attachScroller(nextScroller);
      }
    };

    reconcileScroller();

    if (typeof MutationObserver !== 'undefined' && document.body) {
      bodyMutationObserver = new MutationObserver(() => {
        if (cancelBodyMutationFrame !== null) return;
        cancelBodyMutationFrame = scheduleFrame(reconcileScroller);
      });
      bodyMutationObserver.observe(document.body, { childList: true, subtree: true });
    }

    return () => {
      cancelBodyMutationFrame?.();
      cancelBodyMutationFrame = null;
      bodyMutationObserver?.disconnect();
      detachScroller();
      clearSettleTimer();
    };
  }, [conversationId, turnSignature, clearSettleTimer]);

  return {
    activeTurnIndex,
    isJumpingRef,
    notifyJumpStart,
    notifyJumpEnd,
  };
}
