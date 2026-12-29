import { useEffect, useState } from 'react';
import { Pencil, Plus, Sparkles, Square } from 'lucide-react';
import { isAiSettingsError } from '@/ai/errors';
import { extractEnhanced } from '@/ai/prompts/optimizer';
import { clipSemanticRequest } from '@/ai/types';
import { useAiStream } from '@/ai/use-ai-stream';
import { t } from '@/i18n';
import { openOptionsPage } from '@/platform/messaging';

export interface PromptEditorFormProps {
  editingId: string | null;
  label: string;
  content: string;
  resetToken: number;
  aiEnabled: boolean;
  showOptimizer: boolean;
  onLabelChange: (value: string) => void;
  onContentChange: (value: string) => void;
  onError: (message: string | null) => void;
  onSave: () => void;
  onCancel: () => void;
}

export function PromptEditorForm({
  editingId,
  label,
  content,
  resetToken,
  aiEnabled,
  showOptimizer,
  onLabelChange,
  onContentChange,
  onError,
  onSave,
  onCancel,
}: PromptEditorFormProps) {
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const {
    text: aiText,
    status: aiStatus,
    error: aiError,
    start: startAi,
    cancel: cancelAi,
    reset: resetAi,
  } = useAiStream();
  const optimizing = aiStatus === 'streaming';

  useEffect(() => {
    if (resetToken === 0) return;
    cancelAi();
    setAiNotice(null);
  }, [cancelAi, resetToken]);

  useEffect(() => {
    if (aiStatus !== 'done') return;
    const next = extractEnhanced(aiText);
    if (next) {
      onContentChange(next);
      setAiNotice(t('prompts.aiOptimized'));
    } else {
      onError(t('prompts.aiEmpty'));
    }
    resetAi();
  }, [aiStatus, aiText, onContentChange, onError, resetAi]);

  const optimize = () => {
    const draft = content.trim();
    if (!draft || optimizing) return;
    onError(null);
    setAiNotice(null);
    if (!aiEnabled) {
      setAiNotice(t('prompts.aiNeedsSetup'));
      return;
    }
    startAi(clipSemanticRequest({ kind: 'optimizer', input: draft, context: [] }));
  };

  const stopOptimize = () => {
    cancelAi();
    setAiNotice(null);
  };

  return (
    <>
      {aiError ? (
        <div className="ax-error">
          <span>{aiError.message}</span>
          {isAiSettingsError(aiError.code) ? (
            <button type="button" className="ax-btn" onClick={openOptionsPage}>
              {t('optimizer.openSettings')}
            </button>
          ) : null}
        </div>
      ) : null}
      {aiNotice ? (
        <div className="ax-note ax-inline">
          <span>{aiNotice}</span>
          {!aiEnabled ? (
            <button type="button" className="ax-btn" onClick={openOptionsPage}>
              {t('optimizer.openSettings')}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="ax-card">
        <h3 className="ax-inline">
          {editingId ? <Pencil size={15} /> : <Plus size={15} />}
          {editingId ? t('prompts.edit') : t('prompts.new')}
        </h3>
        <div className="ax-stack">
          <label className="ax-field">
            <span>{t('prompts.label')}</span>
            <input
              className="ax-input"
              value={label}
              maxLength={128}
              onChange={(event) => onLabelChange(event.target.value)}
              placeholder={t('prompts.labelPlaceholder')}
            />
          </label>
          <label className="ax-field">
            <span>{t('prompts.content')}</span>
            <textarea
              className="ax-input"
              rows={4}
              value={content}
              maxLength={20_000}
              readOnly={optimizing}
              onChange={(event) => {
                onContentChange(event.target.value);
                setAiNotice(null);
              }}
              placeholder={t('prompts.contentPlaceholder')}
            />
          </label>
          <div className="ax-inline">
            <button
              type="button"
              className="ax-btn ax-btn--primary"
              disabled={!label.trim() || !content.trim() || optimizing}
              onClick={onSave}
            >
              {editingId ? t('common.save') : t('prompts.add')}
            </button>
            {showOptimizer ? (
              <button
                type="button"
                className="ax-btn"
                disabled={!content.trim() || optimizing}
                onClick={optimize}
              >
                <Sparkles size={13} />
                {optimizing ? t('prompts.aiOptimizing') : t('prompts.aiOptimize')}
              </button>
            ) : null}
            {optimizing ? (
              <button type="button" className="ax-btn ax-btn--danger" onClick={stopOptimize}>
                <Square size={13} />
                {t('common.stop')}
              </button>
            ) : null}
            {editingId ? (
              <button type="button" className="ax-btn" onClick={onCancel}>
                {t('common.cancel')}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}
