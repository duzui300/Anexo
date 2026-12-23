import { useCallback, useEffect, useRef, useState } from 'react';
import { findThreadScrollContainer, indexMessageElementsById } from '@/chatgpt/selectors';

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
  notifyJumpEnd: () => void;
}

function pickPrimaryTurnIndex(
  intersecting: ReadonlyMap<Element, IntersectionObserverEntry>,
  elementToIndex: ReadonlyMap<Element, number>,
  scroller: HTMLElement,
): number | null {
  if (intersecting.size === 0) return null;

  const fallbackBounds = scroller.getBoundingClientRect();
  let bestIndex: number | null = null;
  let bestBandDistance = Number.POSITIVE_INFINITY;
  let bestTopDistance = Number.POSITIVE_INFINITY;
  let bestRatio = -1;

  for (const [element, entry] of intersecting) {
    if (!entry.isIntersecting) continue;
    const turnIndex = elementToIndex.get(element);
    if (turnIndex === undefined) continue;

    const rootBounds = entry.rootBounds ?? fallbackBounds;
    const bandTop = rootBounds.top + rootBounds.height * UPPER_READING_BAND_RATIO;
    const rect = entry.boundingClientRect;

    const spansBand = rect.top <= bandTop && rect.bottom >= bandTop;
    const bandDistance = spansBand
      ? 0
      : Math.min(Math.abs(rect.top - bandTop), Math.abs(rect.bottom - bandTop));
    const topDistance = Math.abs(rect.top - bandTop);
    const ratio = entry.intersectionRatio;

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
 * using `IntersectionObserver` + a lightweight `MutationObserver`.
 * Degrades gracefully when no scroll container or `IntersectionObserver` exists.
 */
export function useActiveTurn(
  conversationId: string | null,
  turns: readonly ActiveTurnItem[],
): ActiveTurnController {
  const [activeTurnIndex, setActiveTurnIndex] = useState<number | null>(null);
  const isJumpingRef = useRef(false);
  const jumpSeqRef = useRef(0);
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
      jumpSeqRef.current += 1;
      isJumpingRef.current = true;
      setActiveTurnIndex(turnIndex);
    },
    [clearSettleTimer],
  );

  const notifyJumpEnd = useCallback(() => {
    const seq = jumpSeqRef.current;
    clearSettleTimer();
    settleTimerRef.current = window.setTimeout(() => {
      if (jumpSeqRef.current === seq) {
        isJumpingRef.current = false;
        settleTimerRef.current = null;
      }
    }, JUMP_SETTLE_MS);
  }, [clearSettleTimer]);

  useEffect(() => {
    clearSettleTimer();
    isJumpingRef.current = false;
    setActiveTurnIndex(null);
  }, [conversationId, clearSettleTimer]);

  useEffect(() => {
    const currentTurns = turnsRef.current;
    if (!conversationId || currentTurns.length === 0) return;
    if (typeof IntersectionObserver === 'undefined') return;

    const scroller = findThreadScrollContainer();
    if (!scroller) return;

    const turnIndexById = new Map<string, number>();
    for (const turn of currentTurns) {
      if (turn.message.id && !turnIndexById.has(turn.message.id)) {
        turnIndexById.set(turn.message.id, turn.index);
      }
    }
    if (turnIndexById.size === 0) return;

    const observedElements = new Set<Element>();
    const elementToIndex = new Map<Element, number>();
    const intersecting = new Map<Element, IntersectionObserverEntry>();

    let updateRafId: number | null = null;
    let mutationRafId: number | null = null;

    const scheduleFrame = (fn: () => void): number => {
      if (typeof requestAnimationFrame === 'function') {
        return requestAnimationFrame(fn);
      }
      return window.setTimeout(fn, 0);
    };

    const cancelFrame = (id: number | null): void => {
      if (id === null) return;
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(id);
      } else {
        window.clearTimeout(id);
      }
    };

    const flushActiveTurn = () => {
      updateRafId = null;
      if (isJumpingRef.current) return;
      const next = pickPrimaryTurnIndex(intersecting, elementToIndex, scroller);
      if (next !== null) {
        setActiveTurnIndex((current) => (current === next ? current : next));
      }
    };

    const scheduleActiveUpdate = () => {
      if (updateRafId !== null) return;
      updateRafId = scheduleFrame(flushActiveTurn);
    };

    const intersectionObserver = new IntersectionObserver(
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
        root: scroller,
        threshold: [0, 0.1, 0.25, 0.5, 0.75, 1],
      },
    );

    const syncObservedElements = () => {
      mutationRafId = null;
      const byId = indexMessageElementsById(scroller);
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

    syncObservedElements();

    let mutationObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver(() => {
        if (mutationRafId !== null) return;
        mutationRafId = scheduleFrame(syncObservedElements);
      });
      mutationObserver.observe(scroller, { childList: true, subtree: true });
    }

    return () => {
      cancelFrame(updateRafId);
      cancelFrame(mutationRafId);
      clearSettleTimer();
      intersectionObserver.disconnect();
      mutationObserver?.disconnect();
    };
  }, [conversationId, turnSignature, clearSettleTimer]);

  return {
    activeTurnIndex,
    isJumpingRef,
    notifyJumpStart,
    notifyJumpEnd,
  };
}
