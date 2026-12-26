import { t } from '@/i18n';
import { useUiStore, type JumpFeedbackSource } from '@/stores/ui-store';
import { jumpToMessage, type JumpOptions, type JumpOutcome, type JumpTarget } from './jump';

export interface RailJumpRequest {
  target: JumpTarget;
  conversationId: string | null;
  source: JumpFeedbackSource;
  options?: JumpOptions;
}

function normalizeJumpOutcome(result: JumpOutcome | boolean | void): JumpOutcome {
  if (result === 'found' || result === 'not_found' || result === 'superseded') {
    return result;
  }
  return result === false ? 'not_found' : 'found';
}

/**
 * Centralized rail jump coordinator. Clears stale feedback before jumping,
 * delegates to `jumpToMessage`, and records a localized failure notice only
 * when the jump genuinely fails (never when superseded by a newer jump).
 */
export async function runRailJump(request: RailJumpRequest): Promise<JumpOutcome> {
  useUiStore.getState().clearJumpFeedback();

  let rawResult: JumpOutcome | boolean | void;
  try {
    rawResult = request.options
      ? await jumpToMessage(request.target, request.options)
      : await jumpToMessage(request.target);
  } catch {
    rawResult = 'not_found';
  }

  const outcome = normalizeJumpOutcome(rawResult);
  if (outcome === 'not_found') {
    useUiStore.getState().setJumpFeedback({
      message: t('rail.jumpFailed'),
      conversationId: request.conversationId,
      source: request.source,
    });
  } else if (outcome === 'found') {
    useUiStore.getState().clearJumpFeedback();
  }
  return outcome;
}
