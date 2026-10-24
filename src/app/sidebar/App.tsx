import { useEffect } from 'react';
import { ChevronDown, ChevronUp, Settings } from 'lucide-react';
import { t } from '@/i18n';
import { updateSettings } from '@/stores/actions';
import { useSettings } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import { AnexoMark } from '@/ui/AnexoMark';
import { SidebarBody } from './SidebarBody';

export function SidebarApp({ host }: { host: HTMLElement }) {
  const settings = useSettings();
  const features = settings.features;
  const collapsed = settings.ui.sidebarCollapsed;
  const openCommandCenter = useUiStore((state) => state.openCommandCenter);

  useEffect(() => {
    host.style.display = features.sidebar ? '' : 'none';
  }, [host, features.sidebar]);

  if (!features.sidebar) return null;

  const toggleCollapsed = () => {
    void updateSettings({ ui: { sidebarCollapsed: !collapsed } }).catch(() => {});
  };

  return (
    <div
      className={`ax-sidebar${collapsed ? ' ax-sidebar--collapsed' : ''}`}
      data-collapsed={String(collapsed)}
      aria-label={t('sidebar.title')}
    >
      <div className="ax-sidebar__header">
        <div className="ax-sidebar__brand">
          <AnexoMark />
          <span className="ax-sidebar__title">{t('sidebar.title')}</span>
          {collapsed ? null : <span className="ax-badge">{t('common.phase1')}</span>}
        </div>
        <button
          type="button"
          className="ax-icon-btn ax-sidebar__collapse"
          title={t(collapsed ? 'sidebar.expand' : 'sidebar.collapse')}
          aria-label={t(collapsed ? 'sidebar.expand' : 'sidebar.collapse')}
          aria-expanded={!collapsed}
          onClick={toggleCollapsed}
        >
          {collapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </button>
        <button
          type="button"
          className="ax-icon-btn"
          title={t('sidebar.openSettings')}
          aria-label={t('sidebar.openSettings')}
          onClick={() => openCommandCenter()}
        >
          <Settings size={15} />
        </button>
      </div>

      {collapsed ? null : <SidebarBody host={host} />}
    </div>
  );
}
