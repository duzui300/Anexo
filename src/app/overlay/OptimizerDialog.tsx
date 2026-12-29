import { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCcw, Sparkles, X } from 'lucide-react';
import { isAiSettingsError } from '@/ai/errors';
import { extractEnhanced } from '@/ai/prompts/optimizer';
import { clipSemanticRequest } from '@/ai/types';
import { useAiStream } from '@/ai/use-ai-stream';
import { getComposerText, setComposerText } from '@/chatgpt/composer';
import { getConversationContextForChat } from '@/chatgpt/context';
import { t } from '@/i18n';
import { openOptionsPage } from '@/platform/messaging';
import { useUiStore } from '@/stores/ui-store';
import { useDialogFocus } from '@/ui/use-dialog-focus';

function OptimizerDialogInner({ initial, onClose }: { initial: string; onClose: () => void }) {
  const stream = useAiStream();
  const [input, setInput] = useState(() => initial.trim() || getComposerText().trim());
  const [preparing, setPreparing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const skipFocusRestoreRef = useRef(false);
  const initialInputRef = useRef(input);
  const startRef = useRef(stream.start);
  startRef.current = stream.start;
  const mountedRef = useRef(true);
  const runIdRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runIdRef.current += 1;
    };
  }, []);

  const run = useCallback(async (value: string) => {
    const prompt = value.trim();
    if (!prompt) return;
    setNotice(null);
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    setPreparing(true);
    try {
      const context = await getConversationContextForChat(4_000);
      if (!mountedRef.current || runIdRef.current !== runId) return;
      startRef.current(clipSemanticRequest({ kind: 'optimizer', input: prompt, context }));
    } finally {
      if (mountedRef.current && runIdRef.current === runId) setPreparing(false);
    }
  }, []);

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run(initialInputRef.current);
  }, [run]);

  const handleClose = () => {
    stream.cancel();
    onClose();
  };

  useDialogFocus(
    dialogRef,
    handleClose,
    textareaRef,
    undefined,
    () => !skipFocusRestoreRef.current,
  );

  const busy = preparing || stream.status === 'streaming';
  const display = busy
    ? stream.text.replace(/<\/?enhanced>/gi, '').trim()
    : extractEnhanced(stream.text);
  const canUse = !busy && stream.status === 'done' && display.length > 0;

  const usePrompt = () => {
    if (!canUse) return;
    if (setComposerText(display)) {
      skipFocusRestoreRef.current = true;
      setNotice(null);
      onClose();
      return;
    }
    skipFocusRestoreRef.current = false;
    setNotice(t('palette.noComposer'));
  };

  return (
    <div
      className="ax-backdrop ax-optimizer-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      <div
        ref={dialogRef}
        className="ax-optimizer"
        role="dialog"
        aria-modal="true"
        aria-label={t('optimizer.title')}
      >
        <div className="ax-optimizer__header">
          <Sparkles size={16} />
          <div className="ax-optimizer__heading">
            <strong>{t('optimizer.title')}</strong>
            <span>{t('optimizer.note')}</span>
          </div>
          <button
            type="button"
            className="ax-icon-btn"
            aria-label={t('common.close')}
            onClick={handleClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="ax-optimizer__body">
          <label className="ax-optimizer__column">
            <span className="ax-optimizer__label">{t('optimizer.original')}</span>
            <textarea
              ref={textareaRef}
              className="ax-input ax-optimizer__textarea"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              spellCheck={false}
            />
          </label>

          <div className="ax-optimizer__column">
            <span className="ax-optimizer__label">{t('optimizer.result')}</span>
            <div className="ax-optimizer__output" aria-live="polite">
              {display ? (
                <pre>{display}</pre>
              ) : busy ? (
                <span className="ax-optimizer__thinking">{t('optimizer.thinking')}</span>
              ) : (
                <span className="ax-optimizer__thinking">{t('optimizer.empty')}</span>
              )}
            </div>
          </div>
        </div>

        {stream.error ? (
          <div className="ax-optimizer__error">
            <span>{stream.error.message}</span>
            {isAiSettingsError(stream.error.code) ? (
              <button type="button" className="ax-btn" onClick={openOptionsPage}>
                {t('optimizer.openSettings')}
              </button>
            ) : null}
          </div>
        ) : null}

        {notice ? (
          <div className="ax-optimizer__error" role="alert">
            <span>{notice}</span>
          </div>
        ) : null}

        <div className="ax-optimizer__footer">
          <button
            type="button"
            className="ax-btn"
            disabled={busy || !input.trim()}
            onClick={() => void run(input)}
          >
            <RotateCcw size={14} />
            {t('optimizer.regenerate')}
          </button>
          <span className="ax-spacer" />
          <button type="button" className="ax-btn" onClick={handleClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="ax-btn ax-btn--primary"
            disabled={!canUse}
            onClick={usePrompt}
          >
            {t('optimizer.use')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function OptimizerDialog() {
  const open = useUiStore((state) => state.optimizerOpen);
  const initial = useUiStore((state) => state.optimizerInput);
  const close = useUiStore((state) => state.closeOptimizer);

  if (!open) return null;
  return <OptimizerDialogInner key={initial} initial={initial} onClose={close} />;
}
