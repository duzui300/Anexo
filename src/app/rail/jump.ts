import {
  findClosestTurnKey,
  findMessageElementById,
  findThreadScrollContainer,
  getJumpTextCandidates,
  getThreadDomSignal,
  hasMessageIdAttributes,
} from '@/chatgpt/selectors';
import {
  findTextRange,
  normalizeSearchText,
  stripMarkdownToPlainText,
  type TextRangeMatchOptions,
} from '@/chatgpt/text-range';

export interface JumpTarget {
  messageId?: string | null;
  index: number;
  total: number;
  preview?: string | null;
  role?: string | null;
  anchorText?: string | null;
  anchorOccurrence?: number;
  anchorPrefix?: string;
  anchorSuffix?: string;
}

export type JumpOutcome = 'found' | 'not_found' | 'superseded';

export interface JumpOptions {
  /** Maximum milliseconds to wait for the thread scroll container or target to mount. */
  waitForDomMs?: number;
  /** Optional abort signal to cancel an in-flight jump cleanly on unmount or navigation. */
  signal?: AbortSignal;
}

export const DEFAULT_DOM_READY_TIMEOUT_MS = 5_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

const MAX_PLAIN_NEEDLE_RAW_LENGTH = 1_000;

/** Replace `<...>` tags with spaces in linear time without regex backtracking. */
function stripHtmlTags(text: string): string {
  const out: string[] = [];
  let i = 0;

  while (i < text.length) {
    const open = text.indexOf('<', i);
    if (open === -1) {
      out.push(text.slice(i));
      break;
    }
    if (open > i) out.push(text.slice(i, open));

    const close = text.indexOf('>', open + 1);
    if (close === -1) {
      out.push(text.slice(open));
      break;
    }

    out.push(close === open + 1 ? '<>' : ' ');
    i = close + 1;
  }

  return out.join('');
}

/** Strip the markdown syntax ChatGPT removes when it renders a message. */
function searchable(text: string): string {
  return normalizeSearchText(
    stripHtmlTags(stripMarkdownToPlainText(text)).replace(/[#>*_`~|]/g, ' '),
  );
}

/** A normalized needle that can still be located in the rendered text. */
function plainNeedle(text: string): string | null {
  const plain = normalizeSearchText(
    stripMarkdownToPlainText(text.slice(0, MAX_PLAIN_NEEDLE_RAW_LENGTH)).replace(/[>|]/g, ' '),
  );
  return plain.length >= 16 ? plain.slice(0, 100) : null;
}

interface TextCandidate {
  element: HTMLElement;
  text: string;
  user: boolean;
}

interface JumpHit {
  element: HTMLElement;
  text?: string;
  matchOptions?: TextRangeMatchOptions;
}

function matchOptionsFor(target: JumpTarget): TextRangeMatchOptions | undefined {
  if (target.anchorOccurrence === undefined && !target.anchorPrefix && !target.anchorSuffix) {
    return undefined;
  }
  return {
    occurrence: target.anchorOccurrence,
    prefix: target.anchorPrefix,
    suffix: target.anchorSuffix,
  };
}

function textCandidates(): TextCandidate[] {
  return getJumpTextCandidates().map(({ element, isUser }) => ({
    element,
    text: searchable(element.innerText || element.textContent || ''),
    user: isUser,
  }));
}

interface TextNeedle {
  value: string;
  exact: boolean;
}

function needlesFor(preview: string): TextNeedle[] {
  const clean = searchable(preview);
  if (!clean) return [];
  if (clean.length <= 24) return [{ value: clean, exact: true }];
  if (clean.length <= 240) return [{ value: clean, exact: false }];

  const middle = Math.floor(clean.length / 2) - 100;
  const values = [clean.slice(0, 200), clean.slice(middle, middle + 200), clean.slice(-200)];
  return values
    .filter((value, index) => value.length >= 24 && values.indexOf(value) === index)
    .map((value) => ({ value, exact: false }));
}

function pickMatch(matches: TextCandidate[], target: JumpTarget): TextCandidate | null {
  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0]!;
  const ratio = target.total > 1 ? Math.min(1, Math.max(0, target.index / (target.total - 1))) : 0;
  const position = Math.min(
    matches.length - 1,
    Math.max(0, Math.round(ratio * (matches.length - 1))),
  );
  return matches[position] ?? matches[0]!;
}

function findByText(target: JumpTarget, uniqueOnly = false): JumpHit | null {
  const matchOptions = matchOptionsFor(target);
  const explicitAnchor = target.anchorText?.trim() || undefined;
  const searchText = explicitAnchor ?? target.preview ?? '';
  const needles = needlesFor(searchText);
  if (needles.length === 0) return null;

  let candidates = textCandidates();
  if (target.role === 'user' && candidates.some((candidate) => candidate.user)) {
    candidates = candidates.filter((candidate) => candidate.user);
  } else if (target.role === 'assistant' && candidates.some((candidate) => !candidate.user)) {
    candidates = candidates.filter((candidate) => !candidate.user);
  }

  const plain = plainNeedle(searchText);
  const anchorText =
    explicitAnchor ?? (matchOptions && target.preview?.trim() ? target.preview.trim() : undefined);
  for (const needle of needles) {
    const exact = candidates.filter((candidate) => candidate.text === needle.value);
    const matches =
      exact.length > 0
        ? exact
        : needle.exact
          ? []
          : candidates.filter((candidate) => candidate.text.includes(needle.value));
    if (uniqueOnly) {
      // A missing id can mean ChatGPT merged several assistant messages into one
      // rendered response. Match its text only when exactly one node contains it.
      if (matches.length === 1) {
        return {
          element: matches[0]!.element,
          text: anchorText ?? (needle.exact ? undefined : (plain ?? undefined)),
          matchOptions,
        };
      }
      continue;
    }
    const picked = pickMatch(matches, target);
    if (picked) {
      return {
        element: picked.element,
        text:
          anchorText ?? (matches.length === 1 && !needle.exact ? (plain ?? undefined) : undefined),
        matchOptions,
      };
    }
  }

  return null;
}

function findTarget(target: JumpTarget): JumpHit | null {
  if (target.messageId) {
    const byId = findMessageElementById(target.messageId);
    if (byId) {
      const matchOptions = matchOptionsFor(target);
      const explicitAnchor = target.anchorText?.trim() || undefined;
      const previewText = explicitAnchor ?? (matchOptions ? target.preview?.trim() : undefined);
      return {
        element: byId,
        text: previewText || undefined,
        matchOptions,
      };
    }
    // ChatGPT renders some consecutive assistant messages as one node and keeps
    // only one id on it. A unique text match still lands on the right response.
    if (hasMessageIdAttributes()) return findByText(target, true);
  }
  return findByText(target);
}

interface FlashState {
  timer: number;
  outline: string;
  outlineOffset: string;
  transition: string;
}

const activeFlashes = new WeakMap<HTMLElement, FlashState>();

function flashElement(element: HTMLElement): void {
  let target = element;
  if (target.getBoundingClientRect().height === 0) {
    const turn = findClosestTurnKey(target);
    if (turn && turn.getBoundingClientRect().height > 0) target = turn;
  }
  const existing = activeFlashes.get(target);
  const previous = existing
    ? {
        outline: existing.outline,
        outlineOffset: existing.outlineOffset,
        transition: existing.transition,
      }
    : {
        outline: target.style.outline,
        outlineOffset: target.style.outlineOffset,
        transition: target.style.transition,
      };
  if (existing) window.clearTimeout(existing.timer);

  target.style.transition = 'outline-color 480ms ease-in-out';
  target.style.outline = '2px solid #8b9d77';
  target.style.outlineOffset = '4px';
  const timer = window.setTimeout(() => {
    target.style.outline = previous.outline;
    target.style.outlineOffset = previous.outlineOffset;
    target.style.transition = previous.transition;
    activeFlashes.delete(target);
  }, 1_600);
  activeFlashes.set(target, { timer, ...previous });
}

function flash(hit: JumpHit): void {
  const { element, text, matchOptions } = hit;
  const range = text ? findTextRange(document, element, text, matchOptions) : null;
  const rangeRect = range?.getBoundingClientRect();
  if (range && rangeRect && rangeRect.height > 0) {
    const scroller = findThreadScrollContainer();
    const start = range.startContainer.parentElement;
    const block =
      start?.closest<HTMLElement>('p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, table') ??
      start ??
      element;
    if (scroller) {
      const scrollerRect = scroller.getBoundingClientRect();
      const top =
        scroller.scrollTop + (rangeRect.top - scrollerRect.top) - scroller.clientHeight * 0.28;
      scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    } else {
      block.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    flashElement(block);
    return;
  }

  element.scrollIntoView({ block: 'center', behavior: 'smooth' });
  flashElement(element);
}

async function waitForGrowth(
  scroller: HTMLElement,
  height: number,
  signal: string,
  timeout: number,
): Promise<boolean> {
  const end = performance.now() + timeout;
  while (performance.now() < end) {
    await sleep(150);
    if (scroller.scrollHeight !== height || getThreadDomSignal() !== signal) return true;
  }
  return false;
}

let activeJumpSeq = 0;
let cancelActiveWaiter: (() => void) | null = null;

type DomReadyResult =
  | { kind: 'hit'; hit: JumpHit }
  | { kind: 'scroller'; scroller: HTMLElement }
  | { kind: 'timeout' }
  | { kind: 'superseded' };

function waitForThreadDomReady(
  target: JumpTarget,
  seq: number,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<DomReadyResult> {
  const isStale = () => seq !== activeJumpSeq || Boolean(signal?.aborted);
  if (isStale()) return Promise.resolve({ kind: 'superseded' });

  const initialHit = findTarget(target);
  if (initialHit) return Promise.resolve({ kind: 'hit', hit: initialHit });

  const initialScroller = findThreadScrollContainer();
  if (initialScroller) return Promise.resolve({ kind: 'scroller', scroller: initialScroller });

  if (timeoutMs <= 0) return Promise.resolve({ kind: 'timeout' });

  return new Promise<DomReadyResult>((resolve) => {
    let settled = false;
    let observer: MutationObserver | null = null;
    let timer: number | null = null;

    const finish = (result: DomReadyResult) => {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      observer?.disconnect();
      observer = null;
      signal?.removeEventListener('abort', onAbort);
      if (cancelActiveWaiter === onSuperseded) {
        cancelActiveWaiter = null;
      }
      resolve(result);
    };

    const check = () => {
      if (isStale()) {
        finish({ kind: 'superseded' });
        return;
      }
      const hit = findTarget(target);
      if (hit) {
        finish({ kind: 'hit', hit });
        return;
      }
      const scroller = findThreadScrollContainer();
      if (scroller) {
        finish({ kind: 'scroller', scroller });
      }
    };

    const onAbort = () => finish({ kind: 'superseded' });
    const onSuperseded = () => finish({ kind: 'superseded' });

    cancelActiveWaiter = onSuperseded;
    signal?.addEventListener('abort', onAbort, { once: true });

    const root = document.body ?? document.documentElement;
    if (typeof MutationObserver !== 'undefined' && root) {
      observer = new MutationObserver(() => {
        check();
      });
      observer.observe(root, { childList: true, subtree: true });
    }

    timer = window.setTimeout(() => {
      if (isStale()) {
        finish({ kind: 'superseded' });
        return;
      }
      const hit = findTarget(target);
      if (hit) {
        finish({ kind: 'hit', hit });
        return;
      }
      const scroller = findThreadScrollContainer();
      if (scroller) {
        finish({ kind: 'scroller', scroller });
        return;
      }
      finish({ kind: 'timeout' });
    }, timeoutMs);
  });
}

async function findAfterLoading(
  target: JumpTarget,
  scroller: HTMLElement,
  seq: number,
  signal?: AbortSignal,
): Promise<JumpHit | null> {
  const stale = () => seq !== activeJumpSeq || Boolean(signal?.aborted);
  const maxTop = (): number => Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const ratio = target.total > 1 ? Math.min(1, Math.max(0, target.index / (target.total - 1))) : 0;
  const initialTop = scroller.scrollTop;

  const attemptScroll = async (top: number): Promise<JumpHit | null> => {
    if (stale()) return null;
    scroller.scrollTop = Math.min(maxTop(), Math.max(0, top));
    await sleep(350);
    if (stale()) return null;
    return findTarget(target);
  };

  const proportional = await attemptScroll(ratio * maxTop());
  if (proportional || stale()) return proportional;

  let edge: 'top' | 'bottom' = ratio < 0.5 ? 'top' : 'bottom';
  let switched = false;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (stale()) return null;
    const height = scroller.scrollHeight;
    const signalStr = getThreadDomSignal();
    scroller.scrollTop = edge === 'top' ? 0 : maxTop();
    const grew = await waitForGrowth(scroller, height, signalStr, 1_400);
    if (stale()) return null;
    const found = findTarget(target);
    if (found) return found;

    if (!grew) {
      if (switched) break;
      edge = edge === 'top' ? 'bottom' : 'top';
      switched = true;
    }
  }

  for (const offset of [0, 0.1, -0.1, 0.22, -0.22]) {
    if (stale()) return null;
    const topRatio = Math.min(1, Math.max(0, ratio + offset));
    const found = await attemptScroll(topRatio * maxTop());
    if (found || stale()) return found;
  }

  if (!stale()) scroller.scrollTop = Math.min(initialTop, maxTop());
  return null;
}

/**
 * Jump to a backend message in ChatGPT's virtualized transcript. Message ids are
 * the only reliable mapping: a turn groups a prompt and its answer, so a backend
 * message index does not equal a DOM turn index. When the transcript is still
 * hydrating, waits within a bounded timeout for the scroll container or target
 * to mount, then progressively loads older history before matching.
 */
export async function jumpToMessage(
  target: JumpTarget,
  options?: JumpOptions,
): Promise<JumpOutcome> {
  const signal = options?.signal;
  if (signal?.aborted) return 'superseded';

  const seq = ++activeJumpSeq;
  cancelActiveWaiter?.();

  const direct = findTarget(target);
  if (direct) {
    flash(direct);
    return 'found';
  }

  let scroller = findThreadScrollContainer();
  if (!scroller) {
    const waitMs = options?.waitForDomMs ?? DEFAULT_DOM_READY_TIMEOUT_MS;
    const ready = await waitForThreadDomReady(target, seq, waitMs, signal);
    if (ready.kind === 'superseded') return 'superseded';
    if (ready.kind === 'hit') {
      if (seq !== activeJumpSeq || signal?.aborted) return 'superseded';
      flash(ready.hit);
      return 'found';
    }
    if (ready.kind === 'timeout') {
      return seq !== activeJumpSeq || signal?.aborted ? 'superseded' : 'not_found';
    }
    scroller = ready.scroller;
  }

  const loaded = await findAfterLoading(target, scroller, seq, signal);
  if (seq !== activeJumpSeq || signal?.aborted) return 'superseded';
  if (!loaded) return 'not_found';
  flash(loaded);
  return 'found';
}
