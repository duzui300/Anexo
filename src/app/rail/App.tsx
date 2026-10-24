import { useEffect } from 'react';
import {
  Bookmark,
  Lightbulb,
  Map,
  MessageSquare,
  Settings,
  StickyNote,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { UiSettings } from '@/data/schema';
import { t, type MessageKey } from '@/i18n';
import { updateSettings } from '@/stores/actions';
import { useSettings } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import { AnexoMark } from '@/ui/AnexoMark';
import { FollowupsPanel } from './FollowupsPanel';
import { SideChatPanel } from './SideChatPanel';

type RailTab = UiSettings['railTab'];

const TABS: { id: RailTab; label: MessageKey; icon: LucideIcon }[] = [
  { id: 'minimap', label: 'rail.minimap', icon: Map },
  { id: 'bookmarks', label: 'rail.bookmarks', icon: Bookmark },
  { id: 'notes', label: 'rail.notes', icon: StickyNote },
  { id: 'sideChat', label: 'rail.sideChat', icon: MessageSquare },
  { id: 'followups', label: 'rail.followups', icon: Lightbulb },
];

function RailBody({ tab }: { tab: RailTab }) {
  if (tab === 'minimap') {
    return (
      <div className="ax-stack">
        <div className="ax-inline">
          <button type="button" className="ax-btn" disabled>
            {t('rail.viewPrompts')}
          </button>
          <button type="button" className="ax-btn" disabled>
            {t('rail.code')}
          </button>
        </div>
        <input className="ax-input" placeholder={t('rail.filter')} aria-label={t('rail.filter')} disabled />
        <div className="ax-empty">
          {t('rail.minimapEmpty')}
          <br />
          {t('rail.minimapHint')}
        </div>
      </div>
    );
  }

  if (tab === 'bookmarks') {
    return (
      <div className="ax-stack">
        <div className="ax-inline">
          <button type="button" className="ax-subtab" data-active="true">
            {t('rail.currentChat')}
          </button>
          <button type="button" className="ax-subtab">
            {t('rail.all')}
          </button>
        </div>
        <div className="ax-empty">{t('rail.bookmarksEmpty')}</div>
      </div>
    );
  }

  if (tab === 'notes') {
    return (
      <div className="ax-stack">
        <div className="ax-inline">
          <button type="button" className="ax-subtab" data-active="true">
            {t('rail.currentChat')}
          </button>
          <button type="button" className="ax-subtab">
            {t('rail.all')}
          </button>
        </div>
        <input className="ax-input" placeholder={t('rail.notesPlaceholder')} aria-label={t('rail.notesPlaceholder')} disabled />
        <div className="ax-empty">{t('rail.notesEmpty')}</div>
      </div>
    );
  }

  if (tab === 'followups') return <FollowupsPanel />;

  return <SideChatPanel />;
}

export function RailApp({ host }: { host: HTMLElement }) {
  const settings = useSettings();
  const openCommandCenter = useUiStore((state) => state.openCommandCenter);
  const { railOpen, railTab, railWidth } = settings.ui;

  useEffect(() => {
    host.style.width = railOpen ? `${railWidth}px` : '44px';
    host.dataset.open = String(railOpen);
    host.style.display = settings.features.rightRail ? '' : 'none';
  }, [host, railOpen, railWidth, settings.features.rightRail]);

  if (!settings.features.rightRail) return null;

  const selectTab = (tab: RailTab) => {
    const nextOpen = railTab === tab ? !railOpen : true;
    void updateSettings({ ui: { railTab: tab, railOpen: nextOpen } }).catch(() => {});
  };

  const close = () => {
    void updateSettings({ ui: { railOpen: false } }).catch(() => {});
  };

  const active = TABS.find((tab) => tab.id === railTab) ?? TABS[0]!;

  return (
    <div className="ax-rail">
      <div className="ax-rail__whisker" role="tablist" aria-orientation="vertical" aria-label="Anexo tools">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={railOpen && railTab === tab.id}
              aria-label={t(tab.label)}
              title={t(tab.label)}
              className="ax-whisker-tab"
              data-active={railOpen && railTab === tab.id}
              onClick={() => selectTab(tab.id)}
            >
              <Icon size={15} />
            </button>
          );
        })}
      </div>

      {railOpen ? (
        <section className="ax-rail__panel" aria-label={t(active.label)}>
          <div className="ax-rail__header">
            <span className="ax-rail__title">{t(active.label)}</span>
            <button
              type="button"
              className="ax-icon-btn"
              title={t('rail.close')}
              aria-label={t('rail.close')}
              onClick={close}
            >
              <X size={15} />
            </button>
          </div>
          <div className="ax-rail__body">
            <RailBody tab={railTab} />
          </div>
          <div className="ax-rail__footer">
            <span className="ax-rail__footer-brand">
              <AnexoMark size={20} />
              {t('rail.footer')}
            </span>
            <button
              type="button"
              className="ax-icon-btn"
              title={t('overlay.openSettings')}
              aria-label={t('overlay.openSettings')}
              onClick={openCommandCenter}
            >
              <Settings size={14} />
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
