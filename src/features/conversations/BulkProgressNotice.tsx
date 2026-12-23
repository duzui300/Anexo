import type { BulkProgress } from '@/domain/bulk-runner';
import { t } from '@/i18n';
import type { BulkActionKind } from './use-bulk-conversation-actions';

export interface BulkProgressNoticeProps {
  progress: BulkProgress;
  action: BulkActionKind | null;
  busy: boolean;
  actionsClassName?: string;
  onResume: () => void;
  onStop: () => void;
  onRetryFailed: () => void;
}

export function BulkProgressNotice({
  progress,
  action,
  busy,
  actionsClassName = 'ax-bulk-bar__actions',
  onResume,
  onStop,
  onRetryFailed,
}: BulkProgressNoticeProps) {
  const statusText =
    progress.status === 'running'
      ? t('sidebar.bulkRunning', {
          completed: progress.completed,
          total: progress.total,
        })
      : progress.status === 'paused' && progress.pausedReason === 'rate_limit'
        ? t('sidebar.bulkPausedRateLimit', {
            completed: progress.completed,
            total: progress.total,
          })
        : progress.status === 'stopped'
          ? t('sidebar.bulkStopped', {
              completed: progress.completed,
              total: progress.total,
            })
          : action === 'delete'
            ? t('sidebar.bulkDeleteFailed', {
                count: progress.failedIds.length,
              })
            : t('sidebar.bulkFailed', {
                count: progress.failedIds.length,
              });

  return (
    <div className="ax-bulk-bar__notice" role="status" aria-live="polite">
      <div>{statusText}</div>
      {busy || progress.failedIds.length > 0 ? (
        <div className={actionsClassName} style={{ marginTop: 4 }}>
          {progress.status === 'paused' ? (
            <button type="button" className="ax-btn ax-btn--primary" onClick={onResume}>
              {t('sidebar.bulkResume')}
            </button>
          ) : null}
          {busy ? (
            <button type="button" className="ax-btn" onClick={onStop}>
              {t('common.stop')}
            </button>
          ) : null}
          {!busy && progress.failedIds.length > 0 ? (
            <button type="button" className="ax-btn" onClick={onRetryFailed}>
              {t('sidebar.bulkRetryFailed', { count: progress.failedIds.length })}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
