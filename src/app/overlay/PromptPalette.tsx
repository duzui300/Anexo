import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, CornerDownLeft, Search } from 'lucide-react';
import { setComposerText } from '@/chatgpt/composer';
import { getComposer } from '@/chatgpt/selectors';
import type { Prompt } from '@/data/schema';
import { extractPromptVariables, renderPromptTemplate } from '@/domain/prompt-variables';
import { t } from '@/i18n';
import { useDbStore, useSettings } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';

function preview(text: string, length = 140): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, length);
}

export function PromptPalette() {
  const open = useUiStore((state) => state.promptPaletteOpen);
  const close = useUiStore((state) => state.closePromptPalette);
  const openCommandCenter = useUiStore((state) => state.openCommandCenter);
  const prompts = useDbStore((state) => state.db.prompts);
  const settings = useSettings();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [selectedPrompt, setSelectedPrompt] = useState<Prompt | null>(null);
  const [variableValues, setVariableValues] = useState<Record<string, string>>({});
  const [bottomInset, setBottomInset] = useState(96);
  const [maxHeight, setMaxHeight] = useState(560);
  const inputRef = useRef<HTMLInputElement>(null);
  const firstVarRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setSelectedPrompt(null);
      setVariableValues({});
      return;
    }
    setQuery('');
    setActive(0);
    setSelectedPrompt(null);
    setVariableValues({});
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (selectedPrompt) {
        setSelectedPrompt(null);
        setVariableValues({});
        window.setTimeout(() => inputRef.current?.focus(), 0);
        return;
      }
      close();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [close, open, selectedPrompt]);

  useEffect(() => {
    if (!open) return;
    const update = () => {
      const composer = getComposer();
      const top = composer?.getBoundingClientRect().top;
      if (!top || top <= 0) {
        setBottomInset(96);
        setMaxHeight(Math.min(window.innerHeight * 0.62, 640));
        return;
      }
      setBottomInset(Math.max(24, window.innerHeight - top + 8));
      setMaxHeight(Math.max(200, Math.min(window.innerHeight * 0.62, top - 32)));
    };
    update();
    const interval = window.setInterval(update, 1000);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open]);

  const items = useMemo(() => {
    if (!settings.features.promptLibrary) return [];
    const needle = query.trim().toLowerCase();
    return Object.values(prompts)
      .filter(
        (prompt) =>
          !needle ||
          prompt.label.toLowerCase().includes(needle) ||
          prompt.content.toLowerCase().includes(needle),
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [prompts, query, settings.features.promptLibrary]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    if (active >= items.length) setActive(Math.max(0, items.length - 1));
  }, [items.length, active]);

  const selectedVariables = useMemo(
    () => (selectedPrompt ? extractPromptVariables(selectedPrompt.content) : []),
    [selectedPrompt],
  );

  if (!open) return null;

  const choose = (prompt: Prompt) => {
    const variables = extractPromptVariables(prompt.content);
    if (variables.length === 0) {
      if (setComposerText(prompt.content)) close();
      return;
    }
    const initial: Record<string, string> = {};
    for (const variable of variables) {
      initial[variable.name] = variable.defaultValue;
    }
    setSelectedPrompt(prompt);
    setVariableValues(initial);
    window.setTimeout(() => firstVarRef.current?.focus(), 0);
  };

  const goBack = () => {
    setSelectedPrompt(null);
    setVariableValues({});
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const submitVariables = (event: FormEvent) => {
    event.preventDefault();
    if (!selectedPrompt) return;
    const rendered = renderPromptTemplate(selectedPrompt.content, variableValues);
    if (setComposerText(rendered)) close();
  };

  return (
    <div
      className="ax-backdrop ax-prompt-backdrop"
      style={{ paddingBottom: bottomInset }}
      onClick={close}
    >
      <div
        className="ax-prompt-palette"
        role="dialog"
        aria-modal="true"
        aria-label={t('prompts.title')}
        style={{ maxHeight }}
        onClick={(event) => event.stopPropagation()}
      >
        {selectedPrompt ? (
          <>
            <div className="ax-prompt-palette__search">
              <button
                type="button"
                className="ax-icon-btn"
                aria-label={t('prompts.variablesBack')}
                onClick={goBack}
              >
                <ArrowLeft size={14} />
              </button>
              <strong className="ax-prompt-palette__label">{selectedPrompt.label}</strong>
            </div>

            <form
              className="ax-prompt-palette__list"
              style={{ padding: '12px 14px', gap: 10 }}
              onSubmit={submitVariables}
            >
              <span className="ax-prompt-palette__preview">{t('prompts.variablesFill')}</span>
              {selectedVariables.map((variable, index) => (
                <label key={variable.name} className="ax-field">
                  <span>{variable.name}</span>
                  <input
                    ref={index === 0 ? firstVarRef : undefined}
                    className="ax-input"
                    value={variableValues[variable.name] ?? ''}
                    onChange={(event) =>
                      setVariableValues((current) => ({
                        ...current,
                        [variable.name]: event.target.value,
                      }))
                    }
                    placeholder={
                      variable.defaultValue ||
                      t('prompts.variablePlaceholder', { name: variable.name })
                    }
                  />
                </label>
              ))}
              <div className="ax-note" style={{ whiteSpace: 'pre-wrap' }}>
                {preview(renderPromptTemplate(selectedPrompt.content, variableValues), 240)}
              </div>
              <div className="ax-inline">
                <button type="submit" className="ax-btn ax-btn--primary">
                  {t('prompts.insert')}
                </button>
                <button type="button" className="ax-btn" onClick={goBack}>
                  {t('prompts.variablesBack')}
                </button>
              </div>
            </form>

            <div className="ax-prompt-palette__footer">
              <span>{t('prompts.variablesHint')}</span>
            </div>
          </>
        ) : (
          <>
            <div className="ax-prompt-palette__search">
              <Search size={15} />
              <input
                ref={inputRef}
                className="ax-input"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('prompts.palettePlaceholder')}
                aria-label={t('prompts.palettePlaceholder')}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setActive((current) => Math.min(Math.max(0, items.length - 1), current + 1));
                    return;
                  }
                  if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    setActive((current) => Math.max(0, current - 1));
                    return;
                  }
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    const prompt = items[active];
                    if (prompt) choose(prompt);
                  }
                }}
              />
            </div>

            {!settings.features.promptLibrary ? (
              <div className="ax-empty">{t('prompts.disabled')}</div>
            ) : items.length === 0 ? (
              <div className="ax-empty">
                {t('prompts.noResults')}
                <br />
                <button
                  type="button"
                  className="ax-btn"
                  style={{ marginTop: 8 }}
                  onClick={() => {
                    close();
                    openCommandCenter('library');
                  }}
                >
                  {t('prompts.openLibrary')}
                </button>
              </div>
            ) : (
              <div className="ax-prompt-palette__list" role="listbox">
                {items.map((prompt, index) => (
                  <button
                    key={prompt.id}
                    type="button"
                    role="option"
                    aria-selected={index === active}
                    className="ax-prompt-palette__item"
                    data-active={index === active}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => choose(prompt)}
                  >
                    <span className="ax-prompt-palette__label">{prompt.label}</span>
                    <span className="ax-prompt-palette__preview">{preview(prompt.content)}</span>
                    {index === active ? (
                      <span className="ax-prompt-palette__enter">
                        <CornerDownLeft size={12} />
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            )}

            <div className="ax-prompt-palette__footer">
              <span>{t('prompts.paletteHint')}</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
