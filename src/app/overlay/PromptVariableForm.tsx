import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import type { Prompt } from '@/data/schema';
import {
  extractPromptVariables,
  renderPromptTemplate,
  type PromptVariable,
} from '@/domain/prompt-variables';
import { t } from '@/i18n';

function buildInitialValues(variables: readonly PromptVariable[]): Record<string, string> {
  const initial: Record<string, string> = {};
  for (const variable of variables) {
    initial[variable.name] = variable.defaultValue;
  }
  return initial;
}

export interface PromptVariableFormProps {
  prompt: Prompt;
  onSubmit: (rendered: string) => void;
  onCancel: () => void;
  cancelLabel?: string;
  notice?: string | null;
  hint?: string;
  firstInputRef?: RefObject<HTMLElement | null>;
  showSubtitle?: boolean;
  compact?: boolean;
}

export function PromptVariableForm({
  prompt,
  onSubmit,
  onCancel,
  cancelLabel,
  notice,
  hint,
  firstInputRef,
  showSubtitle = false,
  compact = false,
}: PromptVariableFormProps) {
  const variables = useMemo(() => extractPromptVariables(prompt.content), [prompt.content]);
  const [values, setValues] = useState<Record<string, string>>(() => buildInitialValues(variables));

  useEffect(() => {
    setValues(buildInitialValues(variables));
  }, [prompt.id, prompt.content, variables]);

  const rendered = useMemo(
    () => renderPromptTemplate(prompt.content, values),
    [prompt.content, values],
  );

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit(rendered);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      onSubmit(rendered);
    }
  };

  return (
    <form
      className={`ax-prompt-var-form${compact ? ' ax-prompt-var-form--compact' : ''}`}
      onSubmit={handleSubmit}
      onKeyDown={handleKeyDown}
    >
      <div className="ax-prompt-var-form__body">
        {showSubtitle ? (
          <span className="ax-prompt-var-form__subtitle">{t('prompts.variablesFill')}</span>
        ) : null}

        {variables.map((variable, index) => {
          const placeholder =
            variable.defaultValue || t('prompts.variablePlaceholder', { name: variable.name });
          const bindRef =
            index === 0 && firstInputRef
              ? (node: HTMLInputElement | HTMLTextAreaElement | null) => {
                  firstInputRef.current = node;
                }
              : undefined;

          return (
            <label key={variable.name} className="ax-field">
              <span>{variable.name}</span>
              {variable.multiline ? (
                <textarea
                  ref={bindRef}
                  className="ax-input ax-prompt-var-form__textarea"
                  rows={compact ? 4 : 5}
                  value={values[variable.name] ?? ''}
                  onChange={(event) =>
                    setValues((current) => ({
                      ...current,
                      [variable.name]: event.target.value,
                    }))
                  }
                  placeholder={placeholder}
                  spellCheck={false}
                />
              ) : (
                <input
                  ref={bindRef}
                  type="text"
                  className="ax-input"
                  value={values[variable.name] ?? ''}
                  onChange={(event) =>
                    setValues((current) => ({
                      ...current,
                      [variable.name]: event.target.value,
                    }))
                  }
                  placeholder={placeholder}
                />
              )}
            </label>
          );
        })}

        <div className="ax-prompt-var-form__preview-wrap">
          <span className="ax-prompt-var-form__preview-label">{t('prompts.variablesPreview')}</span>
          <div className="ax-prompt-var-form__preview" style={{ whiteSpace: 'pre-wrap' }}>
            {rendered}
          </div>
        </div>

        {notice ? (
          <div className="ax-error" role="alert">
            {notice}
          </div>
        ) : null}
      </div>

      <div className="ax-prompt-var-form__footer">
        <div className="ax-prompt-var-form__actions">
          <button type="submit" className="ax-btn ax-btn--primary">
            {t('prompts.insert')}
          </button>
          <button type="button" className="ax-btn" onClick={onCancel}>
            {cancelLabel ?? t('common.cancel')}
          </button>
        </div>
        {hint ? <span className="ax-prompt-var-form__hint">{hint}</span> : null}
      </div>
    </form>
  );
}
