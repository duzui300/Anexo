import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { insertComposerText } from '@/chatgpt/composer';
import type { Prompt } from '@/data/schema';
import { t } from '@/i18n';
import { useUiStore } from '@/stores/ui-store';
import { useDialogFocus } from '@/ui/use-dialog-focus';
import { PromptVariableForm } from './PromptVariableForm';

function PromptVariableDialogInner({ prompt, onClose }: { prompt: Prompt; onClose: () => void }) {
  const [notice, setNotice] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstInputRef = useRef<HTMLElement | null>(null);
  const skipFocusRestoreRef = useRef(false);

  useDialogFocus(dialogRef, onClose, firstInputRef, undefined, () => !skipFocusRestoreRef.current);

  const handleSubmit = (rendered: string) => {
    if (insertComposerText(rendered)) {
      skipFocusRestoreRef.current = true;
      setNotice(null);
      const ui = useUiStore.getState();
      if (ui.commandCenterOpen) {
        ui.closeCommandCenter({ restoreFocus: false });
      }
      onClose();
      return;
    }
    setNotice(t('palette.noComposer'));
  };

  return (
    <div
      className="ax-backdrop ax-prompt-variables-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="ax-prompt-variables"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ax-prompt-variables-title"
      >
        <header className="ax-prompt-variables__header">
          <div className="ax-prompt-variables__heading">
            <h2 id="ax-prompt-variables-title" className="ax-prompt-variables__title">
              {prompt.label}
            </h2>
            <span className="ax-prompt-variables__subtitle">{t('prompts.variablesFill')}</span>
          </div>
          <button
            type="button"
            className="ax-icon-btn"
            aria-label={t('common.close')}
            title={t('common.close')}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </header>

        <PromptVariableForm
          prompt={prompt}
          onSubmit={handleSubmit}
          onCancel={onClose}
          cancelLabel={t('common.cancel')}
          notice={notice}
          hint={t('prompts.variablesModalHint')}
          firstInputRef={firstInputRef}
        />
      </div>
    </div>
  );
}

export function PromptVariableDialog() {
  const pendingPrompt = useUiStore((state) => state.pendingPrompt);
  const close = useUiStore((state) => state.closePromptVariables);

  if (!pendingPrompt) return null;
  return (
    <PromptVariableDialogInner
      key={`${pendingPrompt.id}:${pendingPrompt.updatedAt}`}
      prompt={pendingPrompt}
      onClose={close}
    />
  );
}
