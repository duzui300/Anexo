import { useState } from 'react';
import { History, RotateCcw } from 'lucide-react';
import type { BackupSummary } from '@/data/db-service';
import { t } from '@/i18n';

interface BackupListProps {
  backups: BackupSummary[];
  restoringKey: string | null;
  onRestore: (key: string) => Promise<void>;
}

function formatBackupTime(timestamp: number): string {
  if (!timestamp) return '—';
  try {
    return new Date(timestamp).toLocaleString();
  } catch {
    return String(timestamp);
  }
}

export function BackupList({ backups, restoringKey, onRestore }: BackupListProps) {
  const [confirmKey, setConfirmKey] = useState<string | null>(null);

  const handleRestore = async (key: string) => {
    setConfirmKey(null);
    await onRestore(key);
  };

  return (
    <div style={{ marginTop: 18 }}>
      <h4
        className="ax-inline"
        style={{
          margin: '0 0 4px',
          fontFamily: 'var(--ax-font-serif)',
          fontSize: 'var(--ax-text-md)',
          fontWeight: 600,
        }}
      >
        <History size={14} />
        {t('dataTransfer.backupsTitle')}
      </h4>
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
            const isConfirming = confirmKey === backup.key;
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
                  {isConfirming ? (
                    <>
                      <button
                        type="button"
                        className="ax-btn ax-btn--primary"
                        disabled={restoringKey !== null || !backup.valid}
                        onClick={() => void handleRestore(backup.key)}
                      >
                        <RotateCcw size={13} />
                        {t('common.confirm')}
                      </button>
                      <button
                        type="button"
                        className="ax-btn"
                        disabled={restoringKey !== null}
                        onClick={() => setConfirmKey(null)}
                      >
                        {t('common.cancel')}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="ax-btn"
                      disabled={restoringKey !== null || !backup.valid}
                      onClick={() => setConfirmKey(backup.key)}
                    >
                      <RotateCcw size={13} />
                      {isRestoring
                        ? t('dataTransfer.backupRestoring')
                        : t('dataTransfer.backupRestore')}
                    </button>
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
