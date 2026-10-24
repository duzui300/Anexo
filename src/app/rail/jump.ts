function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function visibleTurns(): HTMLElement[] {
  const primary = Array.from(
    document.querySelectorAll<HTMLElement>('[data-content-search-turn-key]'),
  ).filter((element) => element.getBoundingClientRect().height > 0);
  const candidates =
    primary.length > 0
      ? primary
      : Array.from(document.querySelectorAll<HTMLElement>('[data-turn-key]')).filter(
          (element) => element.getBoundingClientRect().height > 0,
        );
  return candidates.filter(
    (element, index) =>
      !candidates.some((other, otherIndex) => otherIndex !== index && other.contains(element)),
  );
}

function flash(element: HTMLElement): void {
  const previous = {
    outline: element.style.outline,
    outlineOffset: element.style.outlineOffset,
    transition: element.style.transition,
  };
  element.scrollIntoView({ block: 'center', behavior: 'smooth' });
  element.style.transition = 'outline-color 160ms ease';
  element.style.outline = '2px solid #10a37f';
  element.style.outlineOffset = '4px';
  window.setTimeout(() => {
    element.style.outline = previous.outline;
    element.style.outlineOffset = previous.outlineOffset;
    element.style.transition = previous.transition;
  }, 1_600);
}

function threadScroller(): HTMLElement | null {
  const anchor =
    document.querySelector<HTMLElement>('[data-thread-find-target="conversation"]') ??
    document.querySelector<HTMLElement>('main');
  let current = anchor?.parentElement ?? null;
  while (current) {
    const style = getComputedStyle(current);
    if (
      (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
      current.clientHeight > 240
    ) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

/**
 * Jumps to a message by its backend message index. ChatGPT virtualizes long
 * conversations, so we first match visible turns by text, then by index, and finally
 * scroll proportionally and retry once.
 */
export async function jumpToMessage(
  index: number,
  total: number,
  preview = '',
): Promise<boolean> {
  const needle = normalize(preview).slice(0, 48);
  const find = (): HTMLElement | null => {
    const turns = visibleTurns();
    if (needle) {
      const byText = turns.find((turn) => normalize(turn.innerText).includes(needle));
      if (byText) return byText;
    }
    return turns[index] ?? null;
  };

  const direct = find();
  if (direct) {
    flash(direct);
    return true;
  }

  const scroller = threadScroller();
  if (!scroller) return false;
  const ratio = total > 1 ? index / (total - 1) : 0;
  scroller.scrollTop = Math.max(0, ratio * (scroller.scrollHeight - scroller.clientHeight));
  await new Promise((resolve) => window.setTimeout(resolve, 500));

  const afterScroll = find();
  if (!afterScroll) return false;
  flash(afterScroll);
  return true;
}
