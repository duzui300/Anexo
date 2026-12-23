import { useState } from 'react';
import { History, RotateCcw, Trash2 } from 'lucide-react';
import type { BackupSummary } from '@/data/db-service';
import { t } from '@/i18n';

interface BackupListProps {
  backups: BackupSummary[];
  restoringKey: string | null;
  deletingKey?: string | null;
  clearingBackups?: boolean;
  onRestore: (key: string) => Promise<void>;
  onDelete?: (key: string) => Promise<void>;
  onClearAll?: () => Promise<void>;
}

type ConfirmAction =
  { type: 'restore'; key: string } | { type: 'delete'; key: string } | { type: 'clearAll' };

function formatBackupTime(timestamp: number): string {
  if (!timestamp) return '—';
  try {
    return new Date(timestamp).toLocaleString();
  } catch {
    return String(timestamp);
  }
}

export function BackupList({
  backups,
  restoringKey,
  deletingKey = null,
  clearingBackups = false,
  onRestore,
  onDelete,
  onClearAll,
}: BackupListProps) {
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const isBusy = restoringKey !== null || deletingKey !== null || clearingBackups;

  const handleRestore = async (key: string) => {
    setConfirmAction(null);
    await onRestore(key);
  };

  const handleDelete = async (key: string) => {
    if (!onDelete) return;
    setConfirmAction(null);
    await onDelete(key);
  };

  const handleClearAll = async () => {
    if (!onClearAll) return;
    setConfirmAction(null);
    await onClearAll();
  };

  return (
    <div style={{ marginTop: 18 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
          marginBottom: 4,
        }}
      >
        <h4
          className="ax-inline"
          style={{
            margin: 0,
            fontFamily: 'var(--ax-font-serif)',
            fontSize: 'var(--ax-text-md)',
            fontWeight: 600,
          }}
        >
          <History size={14} />
          {t('dataTransfer.backupsTitle')}
        </h4>
        {backups.length > 0 && onClearAll ? (
          <div className="ax-inline" style={{ gap: 6 }}>
            {confirmAction?.type === 'clearAll' ? (
              <>
                <button
                  type="button"
                  className="ax-btn ax-btn--danger"
                  disabled={isBusy}
                  onClick={() => void handleClearAll()}
                >
                  <Trash2 size={13} />
                  {t('common.confirm')}
                </button>
                <button
                  type="button"
                  className="ax-btn"
                  disabled={isBusy}
                  onClick={() => setConfirmAction(null)}
                >
                  {t('common.cancel')}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="ax-btn ax-btn--danger"
                disabled={isBusy}
                onClick={() => setConfirmAction({ type: 'clearAll' })}
              >
                <Trash2 size={13} />
                {clearingBackups
                  ? t('dataTransfer.backupsClearing')
                  : t('dataTransfer.backupsClearAll')}
              </button>
            )}
          </div>
        ) : null}
      </div>
      <p
        style={{
          margin: '0 0 10px',
          color: 'var(--ax-text-muted)',
          fontSize: 'var(--ax-text-xs)',
          lineHeight: 1.5,
        }}
      >
        {t('dataTransfer.backupsDesc')}
      </p>

      {backups.length === 0 ? (
        <p
          style={{
            margin: 0,
            color: 'var(--ax-text-subtle)',
            fontSize: 'var(--ax-text-xs)',
          }}
        >
          {t('dataTransfer.backupsEmpty')}
        </p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {backups.map((backup) => {
            const isRestoring = restoringKey === backup.key;
            const isDeleting = deletingKey === backup.key;
            const isConfirmingRestore =
              confirmAction?.type === 'restore' && confirmAction.key === backup.key;
            const isConfirmingDelete =
              confirmAction?.type === 'delete' && confirmAction.key === backup.key;
            return (
              <div
                key={backup.key}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                  padding: '10px 12px',
                  border: '1px solid var(--ax-border)',
                  borderRadius: 'var(--ax-radius-sm)',
                  background: 'var(--ax-surface-sunken)',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 'var(--ax-text-sm)', fontWeight: 600 }}>
                    {formatBackupTime(backup.timestamp)}
                  </div>
                  <div
                    style={{
                      fontSize: 'var(--ax-text-xs)',
                      color: 'var(--ax-text-muted)',
                      marginTop: 2,
                    }}
                  >
                    {backup.valid
                      ? t('dataTransfer.backupCounts', {
                          folders: String(backup.folders),
                          bookmarks: String(backup.bookmarks),
                          notes: String(backup.notes),
                          prompts: String(backup.prompts),
                        })
                      : t('dataTransfer.backupInvalid')}
                  </div>
                </div>
                <div className="ax-inline" style={{ gap: 6 }}>
                  {isConfirmingRestore ? (
                    <>
                      <button
                        type="button"
                        className="ax-btn ax-btn--primary"
                        disabled={isBusy || !backup.valid}
                        onClick={() => void handleRestore(backup.key)}
                      >
                        <RotateCcw size={13} />
                        {t('common.confirm')}
                      </button>
                      <button
                        type="button"
                        className="ax-btn"
                        disabled={isBusy}
                        onClick={() => setConfirmAction(null)}
                      >
                        {t('common.cancel')}
                      </button>
                    </>
                  ) : isConfirmingDelete ? (
                    <>
                      <button
                        type="button"
                        className="ax-btn ax-btn--danger"
                        disabled={isBusy}
                        onClick={() => void handleDelete(backup.key)}
                      >
                        <Trash2 size={13} />
                        {t('common.confirm')}
                      </button>
                      <button
                        type="button"
                        className="ax-btn"
                        disabled={isBusy}
                        onClick={() => setConfirmAction(null)}
                      >
                        {t('common.cancel')}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="ax-btn"
                        disabled={isBusy || !backup.valid}
                        onClick={() => setConfirmAction({ type: 'restore', key: backup.key })}
                      >
                        <RotateCcw size={13} />
                        {isRestoring
                          ? t('dataTransfer.backupRestoring')
                          : t('dataTransfer.backupRestore')}
                      </button>
                      {onDelete ? (
                        <button
                          type="button"
                          className="ax-btn ax-btn--danger"
                          disabled={isBusy}
                          onClick={() => setConfirmAction({ type: 'delete', key: backup.key })}
                        >
                          <Trash2 size={13} />
                          {isDeleting
                            ? t('dataTransfer.backupDeleting')
                            : t('dataTransfer.backupDelete')}
                        </button>
                      ) : null}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
