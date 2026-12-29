import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, GitMerge, Replace, X } from 'lucide-react';
import type { AnexoDb } from '@/data/schema';
import {
  previewDatabaseMerge,
  type DbMergeOptions,
  type MergeConflictStrategy,
} from '@/domain/db-merge';
import { t, type MessageKey } from '@/i18n';
import { Segmented } from '@/ui/primitives/Segmented';
import { useDialogFocus } from '@/ui/use-dialog-focus';

export type ImportDecision = { mode: 'merge'; options: DbMergeOptions } | { mode: 'replace' };

interface ImportPreviewDialogProps {
  currentDb: AnexoDb;
  incomingDb: AnexoDb;
  fileName: string;
  error?: string | null;
  onClearError?: () => void;
  onConfirm: (decision: ImportDecision) => Promise<void>;
  onCancel: () => void;
}

const STRATEGIES: { value: MergeConflictStrategy; labelKey: MessageKey }[] = [
  { value: 'keep-local', labelKey: 'dataTransfer.strategyKeepLocal' },
  { value: 'prefer-incoming', labelKey: 'dataTransfer.strategyPreferIncoming' },
  { value: 'newest', labelKey: 'dataTransfer.strategyNewest' },
];

export function ImportPreviewDialog({
  currentDb,
  incomingDb,
  fileName,
  error,
  onClearError,
  onConfirm,
  onCancel,
}: ImportPreviewDialogProps) {
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [strategy, setStrategy] = useState<MergeConflictStrategy>('keep-local');
  const [mergeSettings, setMergeSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useDialogFocus(dialogRef, onCancel, cancelRef, () => busy);

  const preview = useMemo(
    () => previewDatabaseMerge(currentDb, incomingDb),
    [currentDb, incomingDb],
  );

  const rows: {
    key: string;
    labelKey: MessageKey;
    added: number;
    conflicts: number;
    totalIncoming: number;
    skipped?: number;
  }[] = [
    { key: 'folders', labelKey: 'dataTransfer.colFolders', ...preview.folders },
    {
      key: 'conversationFolders',
      labelKey: 'dataTransfer.colAssignments',
      ...preview.conversationFolders,
    },
    { key: 'bookmarks', labelKey: 'dataTransfer.colBookmarks', ...preview.bookmarks },
    { key: 'notes', labelKey: 'dataTransfer.colNotes', ...preview.notes },
    { key: 'prompts', labelKey: 'dataTransfer.colPrompts', ...preview.prompts },
    { key: 'installedPacks', labelKey: 'dataTransfer.colPacks', ...preview.installedPacks },
  ];

  const handleConfirm = async () => {
    onClearError?.();
    setBusy(true);
    try {
      if (mode === 'merge') {
        await onConfirm({ mode: 'merge', options: { strategy, mergeSettings } });
      } else {
        await onConfirm({ mode: 'replace' });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="ax-backdrop"
      style={{ zIndex: 1060 }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ax-import-preview-title"
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: 'min(540px, 92vw)',
          maxHeight: '88vh',
          overflow: 'hidden',
          border: '1px solid var(--ax-border)',
          borderRadius: '22px 16px 20px 18px',
          backgroundColor: 'var(--ax-surface)',
          backgroundImage: 'var(--ax-paper-texture)',
          boxShadow: 'var(--ax-shadow-lg)',
          color: 'var(--ax-text)',
        }}
      >
        <header
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '16px 20px',
            borderBottom: '1px solid var(--ax-border)',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <h2
              id="ax-import-preview-title"
              style={{
                margin: 0,
                fontFamily: 'var(--ax-font-serif)',
                fontSize: 'var(--ax-text-xl)',
                fontWeight: 600,
              }}
            >
              {t('dataTransfer.importTitle')}
            </h2>
            <p
              style={{
                margin: '4px 0 0',
                color: 'var(--ax-text-muted)',
                fontSize: 'var(--ax-text-xs)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {t('dataTransfer.importFile', { name: fileName })}
            </p>
          </div>
          <button
            type="button"
            className="ax-icon-btn"
            aria-label={t('common.close')}
            disabled={busy}
            onClick={onCancel}
          >
            <X size={16} />
          </button>
        </header>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            padding: '16px 20px',
            overflowY: 'auto',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span
              style={{
                fontSize: 'var(--ax-text-xs)',
                fontWeight: 600,
                color: 'var(--ax-text-muted)',
              }}
            >
              {t('dataTransfer.modeLabel')}
            </span>
            <Segmented
              label={t('dataTransfer.modeLabel')}
              value={mode}
              onChange={(value) => {
                if (value !== mode) {
                  setMode(value);
                  onClearError?.();
                }
              }}
              options={[
                { value: 'merge', label: t('dataTransfer.modeMerge') },
                { value: 'replace', label: t('dataTransfer.modeReplace') },
              ]}
            />
          </div>

          {mode === 'merge' ? (
            <>
              <p
                style={{
                  margin: 0,
                  fontSize: 'var(--ax-text-sm)',
                  color: 'var(--ax-text-muted)',
                  lineHeight: 1.5,
                }}
              >
                {t('dataTransfer.mergeDesc')}
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span
                  style={{
                    fontSize: 'var(--ax-text-xs)',
                    fontWeight: 600,
                    color: 'var(--ax-text-muted)',
                  }}
                >
                  {t('dataTransfer.strategyLabel')}
                </span>
                <Segmented
                  label={t('dataTransfer.strategyLabel')}
                  value={strategy}
                  onChange={(value) => setStrategy(value)}
                  options={STRATEGIES.map((item) => ({
                    value: item.value,
                    label: t(item.labelKey),
                  }))}
                />
              </div>
            </>
          ) : (
            <div
              role="alert"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 10,
                padding: '12px 14px',
                borderRadius: 'var(--ax-radius-sm)',
                border: '1px solid var(--ax-danger)',
                background: 'var(--ax-danger-bg)',
                color: 'var(--ax-danger)',
                fontSize: 'var(--ax-text-sm)',
                lineHeight: 1.5,
              }}
            >
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{t('dataTransfer.replaceWarning')}</span>
            </div>
          )}

          <div
            style={{
              border: '1px solid var(--ax-border)',
              borderRadius: 'var(--ax-radius-sm)',
              background: 'var(--ax-surface-sunken)',
              padding: '12px 14px',
            }}
          >
            <div
              style={{
                fontSize: 'var(--ax-text-xs)',
                fontWeight: 600,
                color: 'var(--ax-text-muted)',
                marginBottom: 8,
              }}
            >
              {t('dataTransfer.summaryTitle')}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {rows.map((row) => (
                <div
                  key={row.key}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    fontSize: 'var(--ax-text-sm)',
                  }}
                >
                  <span>{t(row.labelKey)}</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {mode === 'merge' ? (
                      <>
                        <span className="ax-badge">
                          {t('dataTransfer.countNew', { count: String(row.added) })}
                        </span>
                        <span className="ax-badge">
                          {t('dataTransfer.countConflicts', { count: String(row.conflicts) })}
                        </span>
                        {row.skipped ? (
                          <span className="ax-badge">
                            {t('dataTransfer.countSkipped', { count: String(row.skipped) })}
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <span className="ax-badge">
                        {t('dataTransfer.countIncoming', { count: String(row.totalIncoming) })}
                      </span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {mode === 'merge' ? (
            <label
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 10,
                cursor: 'pointer',
                fontSize: 'var(--ax-text-sm)',
              }}
            >
              <input
                type="checkbox"
                checked={mergeSettings}
                disabled={busy}
                onChange={(event) => setMergeSettings(event.target.checked)}
                style={{ marginTop: 3 }}
              />
              <span>
                <span style={{ display: 'block', fontWeight: 500 }}>
                  {t('dataTransfer.mergeSettings')}
                </span>
                <span
                  style={{
                    display: 'block',
                    marginTop: 2,
                    fontSize: 'var(--ax-text-xs)',
                    color: 'var(--ax-text-subtle)',
                  }}
                >
                  {t('dataTransfer.mergeSettingsHint')}
                </span>
              </span>
            </label>
          ) : null}
        </div>

        {error ? (
          <div
            style={{
              flexShrink: 0,
              padding: '12px 20px',
              borderTop: '1px solid var(--ax-border)',
            }}
          >
            <div className="ax-error" role="alert">
              {error}
            </div>
          </div>
        ) : null}

        <footer
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 8,
            padding: '12px 20px',
            borderTop: '1px solid var(--ax-border)',
          }}
        >
          <button
            ref={cancelRef}
            type="button"
            className="ax-btn"
            disabled={busy}
            onClick={onCancel}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className={mode === 'replace' ? 'ax-btn ax-btn--danger' : 'ax-btn ax-btn--primary'}
            disabled={busy}
            onClick={() => void handleConfirm()}
          >
            {mode === 'replace' ? <Replace size={14} /> : <GitMerge size={14} />}
            {busy
              ? t('dataTransfer.importing')
              : mode === 'replace'
                ? t('dataTransfer.confirmReplace')
                : t('dataTransfer.confirmMerge')}
          </button>
        </footer>
      </div>
    </div>
  );
}
