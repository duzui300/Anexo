import type { BulkProgress } from '@/domain/bulk-runner';
import { t } from '@/i18n';
import { BulkProgressNotice } from './BulkProgressNotice';
import type { BulkActionKind } from './use-bulk-conversation-actions';

export interface BulkMoveOption {
  value: string;
  label: string;
}

export interface BulkActionBarProps {
  variant: 'sidebar' | 'board';
  selectedCount: number;
  exportEnabled: boolean;
  folderOptions: readonly BulkMoveOption[];
  moveTarget: string;
  confirmDelete: boolean;
  progress: BulkProgress | null;
  action: BulkActionKind | null;
  busy: boolean;
  exportNotice: string | null;
  exportFetchedCount?: number;
  onCancel: () => void;
  onMoveTargetChange: (target: string) => void;
  onMove: () => void;
  onStar: (isStarred: boolean) => void;
  onArchive: () => void;
  onDelete: () => void;
  onExportZip: () => void;
  onExportPdf: () => void;
  onResume: () => void;
  onStop: () => void;
  onRetryFailed: () => void;
  onExportFetched?: () => void;
}

export function BulkActionBar({
  variant,
  selectedCount,
  exportEnabled,
  folderOptions,
  moveTarget,
  confirmDelete,
  progress,
  action,
  busy,
  exportNotice,
  exportFetchedCount,
  onCancel,
  onMoveTargetChange,
  onMove,
  onStar,
  onArchive,
  onDelete,
  onExportZip,
  onExportPdf,
  onResume,
  onStop,
  onRetryFailed,
  onExportFetched,
}: BulkActionBarProps) {
  const isBoard = variant === 'board';
  const rootClassName = isBoard ? 'ax-board-bulk' : 'ax-bulk-bar';
  const summaryClassName = isBoard ? 'ax-board-bulk__summary' : 'ax-bulk-bar__summary';
  const actionsClassName = isBoard ? 'ax-board-bulk__actions' : 'ax-bulk-bar__actions';
  const cancelClassName = isBoard ? 'ax-board-clear' : 'ax-link';
  const actionsDisabled = selectedCount === 0 || busy;
  const hasValidMoveTarget =
    moveTarget === 'unfiled' || folderOptions.some((option) => option.value === moveTarget);

  const moveControls = (
    <>
      <select
        className="ax-select"
        style={isBoard ? undefined : { maxWidth: 140 }}
        value={moveTarget}
        disabled={busy}
        onChange={(event) => onMoveTargetChange(event.target.value)}
        aria-label={t('sidebar.moveTo')}
      >
        {isBoard ? (
          <option value="" disabled>
            {t('sidebar.moveTo')}
          </option>
        ) : null}
        <option value="unfiled">{t('sidebar.moveToUnfiled')}</option>
        {folderOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="ax-btn"
        disabled={actionsDisabled || !hasValidMoveTarget}
        onClick={onMove}
      >
        {t('sidebar.bulkMove')}
      </button>
    </>
  );

  return (
    <div className={rootClassName}>
      <div className={summaryClassName}>
        <span>{t('sidebar.selectedCount', { count: selectedCount })}</span>
        {isBoard && confirmDelete ? (
          <span className="ax-board-bulk__confirm">
            {t('board.confirmDelete', { count: selectedCount })}
          </span>
        ) : null}
        <button type="button" className={cancelClassName} onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </div>
      <div className={actionsClassName}>
        {exportEnabled ? (
          <>
            <button
              type="button"
              className="ax-btn ax-btn--primary"
              disabled={actionsDisabled}
              onClick={onExportZip}
            >
              {busy && action === 'export-zip'
                ? t('sidebar.bulkExporting')
                : t('sidebar.bulkExport')}
            </button>
            <button
              type="button"
              className="ax-btn"
              disabled={actionsDisabled}
              onClick={onExportPdf}
            >
              {busy && action === 'export-pdf'
                ? t('sidebar.bulkExporting')
                : t('sidebar.exportPdf')}
            </button>
          </>
        ) : null}
        {isBoard ? moveControls : null}
        <button
          type="button"
          className="ax-btn"
          disabled={actionsDisabled}
          onClick={() => onStar(true)}
        >
          {t('sidebar.bulkStar')}
        </button>
        <button
          type="button"
          className="ax-btn"
          disabled={actionsDisabled}
          onClick={() => onStar(false)}
        >
          {t('sidebar.bulkUnstar')}
        </button>
        <button type="button" className="ax-btn" disabled={actionsDisabled} onClick={onArchive}>
          {t('sidebar.bulkArchive')}
        </button>
        {isBoard ? null : moveControls}
        <button
          type="button"
          className={`ax-btn${confirmDelete ? ' ax-btn--danger' : ''}`}
          disabled={actionsDisabled}
          onClick={onDelete}
        >
          {busy && action === 'delete'
            ? t('sidebar.bulkDeleting')
            : confirmDelete
              ? t('common.confirm')
              : t('sidebar.bulkDelete')}
        </button>
      </div>
      {exportNotice ? (
        <div className="ax-bulk-bar__notice" role="status" aria-live="polite">
          {exportNotice}
        </div>
      ) : null}
      {progress ? (
        <BulkProgressNotice
          progress={progress}
          action={action}
          busy={busy}
          exportFetchedCount={exportFetchedCount}
          actionsClassName={actionsClassName}
          onResume={onResume}
          onStop={onStop}
          onRetryFailed={onRetryFailed}
          onExportFetched={onExportFetched}
        />
      ) : null}
    </div>
  );
}
