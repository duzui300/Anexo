import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';

export interface InlineRenameInputProps {
  value: string;
  ariaLabel: string;
  className?: string;
  maxLength?: number;
  stopClickPropagation?: boolean;
  onCommit: (name: string) => void;
  onCancel: () => void;
}

export function InlineRenameInput({
  value,
  ariaLabel,
  className,
  maxLength,
  stopClickPropagation = false,
  onCommit,
  onCancel,
}: InlineRenameInputProps) {
  const [draft, setDraft] = useState(value);
  const cancelled = useRef(false);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      event.currentTarget.blur();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelled.current = true;
      event.currentTarget.blur();
    }
  };

  return (
    <input
      className={className ? `ax-input ${className}` : 'ax-input'}
      value={draft}
      autoFocus
      maxLength={maxLength}
      aria-label={ariaLabel}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => {
        if (cancelled.current) onCancel();
        else onCommit(draft);
      }}
      onClick={stopClickPropagation ? (event) => event.stopPropagation() : undefined}
    />
  );
}
