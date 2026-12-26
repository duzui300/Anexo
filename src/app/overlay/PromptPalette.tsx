import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CornerDownLeft, Search } from 'lucide-react';
import {
  clearComposerSelection,
  insertComposerText,
  restoreComposerFocus,
} from '@/chatgpt/composer';
import { getComposer } from '@/chatgpt/selectors';
import type { Prompt } from '@/data/schema';
import { rankByQuery } from '@/domain/command-search';
import { extractPromptVariables } from '@/domain/prompt-variables';
import { t } from '@/i18n';
import { useDbStore, useSettings } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import { PromptVariableForm } from './PromptVariableForm';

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
  const [notice, setNotice] = useState<string | null>(null);
  const [bottomInset, setBottomInset] = useState(96);
  const [maxHeight, setMaxHeight] = useState(560);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const firstVarRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      setSelectedPrompt(null);
      setNotice(null);
      return;
    }
    setQuery('');
    setActive(0);
    setSelectedPrompt(null);
    setNotice(null);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (selectedPrompt) {
        setSelectedPrompt(null);
        setNotice(null);
        window.setTimeout(() => inputRef.current?.focus(), 0);
        return;
      }
      close();
      restoreComposerFocus();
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
    const ordered = Object.values(prompts)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((prompt) => ({
        prompt,
        label: prompt.label,
        hint: prompt.content,
      }));
    return rankByQuery(ordered, query).map((entry) => entry.prompt);
  }, [prompts, query, settings.features.promptLibrary]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    if (active >= items.length) setActive(Math.max(0, items.length - 1));
  }, [items.length, active]);

  useEffect(() => {
    if (!open || selectedPrompt) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-prompt-index="${active}"]`)
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [active, open, selectedPrompt]);

  if (!open) return null;

  const choose = (prompt: Prompt) => {
    setNotice(null);
    const variables = extractPromptVariables(prompt.content);
    if (variables.length === 0) {
      if (insertComposerText(prompt.content)) {
        close();
      } else {
        setNotice(t('palette.noComposer'));
      }
      return;
    }
    setSelectedPrompt(prompt);
    window.setTimeout(() => firstVarRef.current?.focus(), 0);
  };

  const goBack = () => {
    setSelectedPrompt(null);
    setNotice(null);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const submitRendered = (rendered: string) => {
    if (insertComposerText(rendered)) {
      setNotice(null);
      close();
      return;
    }
    setNotice(t('palette.noComposer'));
  };

  const dismiss = () => {
    clearComposerSelection();
    close();
  };

  return (
    <div
      className="ax-backdrop ax-prompt-backdrop"
      style={{ paddingBottom: bottomInset }}
      onClick={dismiss}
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

            <PromptVariableForm
              prompt={selectedPrompt}
              onSubmit={submitRendered}
              onCancel={goBack}
              cancelLabel={t('prompts.variablesBack')}
              notice={notice}
              hint={t('prompts.variablesHint')}
              firstInputRef={firstVarRef}
              showSubtitle
              compact
            />
          </>
        ) : (
          <>
            <div className="ax-prompt-palette__search">
              <Search size={15} />
              <input
                ref={inputRef}
                className="ax-input"
                role="combobox"
                aria-expanded="true"
                aria-controls="ax-prompt-palette-list"
                aria-autocomplete="list"
                aria-activedescendant={
                  items[active] ? `ax-prompt-palette-item-${items[active]!.id}` : undefined
                }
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
                  if (event.key === 'Home') {
                    event.preventDefault();
                    setActive(0);
                    return;
                  }
                  if (event.key === 'End') {
                    event.preventDefault();
                    setActive(Math.max(0, items.length - 1));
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
                    dismiss();
                    openCommandCenter('library');
                  }}
                >
                  {t('prompts.openLibrary')}
                </button>
              </div>
            ) : (
              <div
                ref={listRef}
                id="ax-prompt-palette-list"
                className="ax-prompt-palette__list"
                role="listbox"
              >
                {items.map((prompt, index) => (
                  <button
                    key={prompt.id}
                    id={`ax-prompt-palette-item-${prompt.id}`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={index === active}
                    data-prompt-index={index}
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
              <span>{notice ?? t('prompts.paletteHint')}</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
