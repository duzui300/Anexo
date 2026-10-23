import { useEffect } from 'react';
import { Folder, FolderPlus, Settings } from 'lucide-react';
import { t } from '@/i18n';
import { useFeatures } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import { AnexoMark } from '@/ui/AnexoMark';

export function SidebarApp({ host }: { host: HTMLElement }) {
  const features = useFeatures();
  const openCommandCenter = useUiStore((state) => state.openCommandCenter);

  useEffect(() => {
    host.style.display = features.sidebar ? '' : 'none';
  }, [host, features.sidebar]);

  if (!features.sidebar) return null;

  return (
    <div className="ax-sidebar" aria-label={t('sidebar.title')}>
      <div className="ax-sidebar__header">
        <div className="ax-sidebar__brand">
          <AnexoMark />
          <span className="ax-sidebar__title">{t('sidebar.title')}</span>
          <span className="ax-badge">{t('common.phase1')}</span>
        </div>
        <button
          type="button"
          className="ax-icon-btn"
          title={t('sidebar.openSettings')}
          aria-label={t('sidebar.openSettings')}
          onClick={openCommandCenter}
        >
          <Settings size={15} />
        </button>
      </div>

      <input
        className="ax-input"
        placeholder={t('sidebar.search')}
        aria-label={t('sidebar.search')}
        disabled
      />

      <div className="ax-sidebar__actions">
        <button type="button" className="ax-btn ax-sidebar__new" disabled>
          <FolderPlus size={14} />
          {t('sidebar.newFolder')}
        </button>
      </div>

      <div className="ax-sidebar__section">
        <div className="ax-sidebar__section-title">
          <span>{t('sidebar.folders')}</span>
          <span className="ax-badge">{t('common.phase1')}</span>
        </div>
        <div className="ax-folder-row">
          <Folder className="ax-row-icon" size={16} />
          <span className="ax-row-label">{t('sidebar.unfiled')}</span>
          <span className="ax-row-badge">0</span>
        </div>
        <div className="ax-empty">
          {t('sidebar.emptyFolders')}
          <br />
          {t('sidebar.emptyHint')}
        </div>
      </div>

      <div className="ax-note">{t('sidebar.phaseNote')}</div>
    </div>
  );
}
