import type { CSSProperties, ReactNode } from 'react';
import { Download, Trash2, Upload } from 'lucide-react';
import { t } from '@/i18n';
import { BackupList } from './BackupList';
import type { DataTransferController } from './useDataTransfer';

export interface DataManagementSectionProps {
  transfer: DataTransferController;
  exportDisabled?: boolean;
  resetLabel: string;
  resetConfirmText: string;
  resetConfirmRole?: 'alert' | 'note';
  resetConfirmClassName?: string;
  resetConfirmStyle?: CSSProperties;
  workspaceResetLabel?: string;
  workspaceResetConfirmText?: string;
  actionsClassName?: string;
  actionsStyle?: CSSProperties;
  middleSlot?: ReactNode;
}

export function DataManagementSection({
  transfer,
  exportDisabled = false,
  resetLabel,
  resetConfirmText,
  resetConfirmRole = 'alert',
  resetConfirmClassName,
  resetConfirmStyle,
  workspaceResetLabel,
  workspaceResetConfirmText,
  actionsClassName = 'ax-inline ax-settings-actions',
  actionsStyle,
  middleSlot,
}: DataManagementSectionProps) {
  return (
    <>
      <div className={actionsClassName} style={actionsStyle}>
        <button
          type="button"
          className="ax-btn"
          onClick={transfer.onExport}
          disabled={exportDisabled}
        >
          <Download size={14} />
          {t('settings.exportData')}
        </button>
        <button
          type="button"
          className="ax-btn"
          onClick={() => transfer.importRef.current?.click()}
        >
          <Upload size={14} />
          {t('settings.importData')}
        </button>
        <input
          ref={transfer.importRef}
          type="file"
          accept="application/json"
          tabIndex={-1}
          className="ax-visually-hidden"
          onChange={(event) => void transfer.onImport(event)}
        />
        {workspaceResetLabel ? (
          transfer.confirmWorkspaceReset ? (
            <>
              <button
                type="button"
                className="ax-btn ax-btn--danger"
                onClick={() => void transfer.onWorkspaceReset()}
              >
                <Trash2 size={14} />
                {t('common.confirm')}
              </button>
              <button
                type="button"
                className="ax-btn"
                onClick={() => transfer.setConfirmWorkspaceReset(false)}
              >
                {t('common.cancel')}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="ax-btn ax-btn--danger"
              onClick={() => void transfer.onWorkspaceReset()}
            >
              <Trash2 size={14} />
              {workspaceResetLabel}
            </button>
          )
        ) : null}
        {transfer.confirmReset ? (
          <>
            <button
              type="button"
              className="ax-btn ax-btn--danger"
              onClick={() => void transfer.onReset()}
            >
              <Trash2 size={14} />
              {t('common.confirm')}
            </button>
            <button
              type="button"
              className="ax-btn"
              onClick={() => transfer.setConfirmReset(false)}
            >
              {t('common.cancel')}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="ax-btn ax-btn--danger"
            onClick={() => void transfer.onReset()}
          >
            <Trash2 size={14} />
            {resetLabel}
          </button>
        )}
      </div>
      {transfer.confirmWorkspaceReset && workspaceResetConfirmText ? (
        <p className={resetConfirmClassName} role="note" style={resetConfirmStyle}>
          {workspaceResetConfirmText}
        </p>
      ) : null}
      {transfer.confirmReset ? (
        <p className={resetConfirmClassName} role={resetConfirmRole} style={resetConfirmStyle}>
          {resetConfirmText}
        </p>
      ) : null}
      {middleSlot}
      <BackupList
        backups={transfer.backups}
        restoringKey={transfer.restoringKey}
        deletingKey={transfer.deletingBackupKey}
        clearingBackups={transfer.clearingBackups}
        onRestore={transfer.onRestoreBackup}
        onDelete={transfer.onDeleteBackup}
        onClearAll={transfer.onClearBackups}
      />
    </>
  );
}
