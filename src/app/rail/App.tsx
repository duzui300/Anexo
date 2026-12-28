import { useEffect, useRef } from 'react';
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
import { addOutsidePointerDownListener, getSurfaceShadowRoot } from '@/app/surface-host';
import { useCurrentConversationId } from '@/chatgpt/use-current-conversation';
import { isRailTabAvailable, type RailTab } from '@/domain/feature-capabilities';
import { groupConversationTurns } from '@/domain/tool-steps';
import { useConversationDetail } from '@/features/conversations/hooks';
import { t, type MessageKey } from '@/i18n';
import { updateSettings } from '@/stores/actions';
import { useSettings } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import { AnexoMark } from '@/ui/AnexoMark';
import { BookmarksPanel } from './BookmarksPanel';
import { FollowupsPanel } from './FollowupsPanel';
import { runRailJump } from './jump-controller';
import { MinimapPanel } from './MinimapPanel';
import { NotesPanel } from './NotesPanel';
import { clearPendingJump, getPendingJump } from './pending-jump';
import { SideChatPanel } from './SideChatPanel';

const CLOSED_RAIL_NOTICE_MS = 6_000;

const TABS: { id: RailTab; label: MessageKey; icon: LucideIcon }[] = [
  { id: 'minimap', label: 'rail.minimap', icon: Map },
  { id: 'bookmarks', label: 'rail.bookmarks', icon: Bookmark },
  { id: 'notes', label: 'rail.notes', icon: StickyNote },
  { id: 'sideChat', label: 'rail.sideChat', icon: MessageSquare },
  { id: 'followups', label: 'rail.followups', icon: Lightbulb },
];

function RailBody({ tab }: { tab: RailTab }) {
  if (tab === 'minimap') return <MinimapPanel />;
  if (tab === 'bookmarks') return <BookmarksPanel />;
  if (tab === 'notes') return <NotesPanel />;
  if (tab === 'followups') return <FollowupsPanel />;
  return <SideChatPanel />;
}

export function RailApp({ host }: { host: HTMLElement }) {
  const settings = useSettings();
  const openCommandCenter = useUiStore((state) => state.openCommandCenter);
  const jumpFeedback = useUiStore((state) => state.jumpFeedback);
  const clearJumpFeedback = useUiStore((state) => state.clearJumpFeedback);
  const conversationId = useCurrentConversationId();
  const { railOpen, railTab, railWidth } = settings.ui;
  const detail = useConversationDetail(conversationId, railOpen);
  const detailDataRef = useRef(detail.data);
  detailDataRef.current = detail.data;

  useEffect(() => {
    clearJumpFeedback();
  }, [conversationId, clearJumpFeedback]);

  useEffect(() => {
    if (!conversationId) return;
    let active = true;
    const controller = new AbortController();

    void getPendingJump(conversationId)
      .then(async (pending) => {
        if (!active || !pending) return;
        const currentDetail = detailDataRef.current;
        const visibleCount =
          currentDetail && currentDetail.id === conversationId
            ? groupConversationTurns(currentDetail.messages).length
            : 0;
        await runRailJump({
          target: {
            messageId: pending.messageId ?? null,
            index: pending.messageIndex,
            total: visibleCount || pending.messageIndex + 1,
            preview: pending.preview,
            role: pending.role ?? null,
            ...(pending.anchorText ? { anchorText: pending.anchorText } : {}),
            ...(pending.anchorOccurrence !== undefined
              ? { anchorOccurrence: pending.anchorOccurrence }
              : {}),
            ...(pending.anchorPrefix !== undefined ? { anchorPrefix: pending.anchorPrefix } : {}),
            ...(pending.anchorSuffix !== undefined ? { anchorSuffix: pending.anchorSuffix } : {}),
          },
          conversationId,
          source: 'handoff',
          options: { signal: controller.signal },
        });
        if (!active || controller.signal.aborted) return;
        await clearPendingJump().catch(() => {});
      })
      .catch(() => {});

    return () => {
      active = false;
      controller.abort();
    };
  }, [conversationId]);
  const availableTabs = TABS.filter((tab) => isRailTabAvailable(settings.features, tab.id));
  const active = availableTabs.find((tab) => tab.id === railTab) ?? availableTabs[0] ?? null;
  const hasTools = active !== null;

  const panelDisplaysJumpError =
    railOpen &&
    active !== null &&
    (active.id === 'minimap' || active.id === 'bookmarks' || active.id === 'notes');
  const floatingJumpNotice =
    !panelDisplaysJumpError && jumpFeedback && jumpFeedback.conversationId === conversationId
      ? jumpFeedback
      : null;

  useEffect(() => {
    if (!floatingJumpNotice) return;
    const timer = window.setTimeout(() => {
      clearJumpFeedback();
    }, CLOSED_RAIL_NOTICE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [floatingJumpNotice, clearJumpFeedback]);

  useEffect(() => {
    host.style.width = railOpen ? `${railWidth}px` : '44px';
    host.dataset.open = String(railOpen);
    host.style.display = hasTools ? '' : 'none';
  }, [host, railOpen, railWidth, hasTools]);

  useEffect(() => {
    if (!railOpen) return;
    const overlayShadow = getSurfaceShadowRoot(document.getElementById('anexo-overlay-host'));
    return addOutsidePointerDownListener(
      [overlayShadow],
      (path) =>
        path.includes(host) ||
        path.some(
          (node) => node instanceof Element && node.classList.contains('ax-selection-actions'),
        ),
      () => {
        void updateSettings({ ui: { railOpen: false } }).catch(() => {});
      },
    );
  }, [host, railOpen]);

  if (!active) return null;

  const selectTab = (tab: RailTab) => {
    const nextOpen = railTab === tab ? !railOpen : true;
    void updateSettings({ ui: { railTab: tab, railOpen: nextOpen } }).catch(() => {});
  };

  const close = () => {
    void updateSettings({ ui: { railOpen: false } }).catch(() => {});
  };

  return (
    <div className={`ax-rail${railOpen ? ' ax-rail--open' : ''}`}>
      <div
        className="ax-rail__whisker"
        role="tablist"
        aria-orientation={railOpen ? 'horizontal' : 'vertical'}
        aria-label="Anexo tools"
      >
        {availableTabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={railOpen && active.id === tab.id}
              aria-label={t(tab.label)}
              title={t(tab.label)}
              className="ax-whisker-tab"
              data-active={railOpen && active.id === tab.id}
              onClick={() => selectTab(tab.id)}
            >
              <Icon size={15} />
            </button>
          );
        })}
      </div>

      {floatingJumpNotice ? (
        <div className="ax-error ax-rail__notice" role="alert">
          <span className="ax-rail__notice-text">{floatingJumpNotice.message}</span>
          <button
            type="button"
            className="ax-icon-btn ax-rail__notice-close"
            title={t('common.close')}
            aria-label={t('common.close')}
            onClick={clearJumpFeedback}
          >
            <X size={13} />
          </button>
        </div>
      ) : null}

      {railOpen ? (
        <section className="ax-rail__panel" data-tab={active.id} aria-label={t(active.label)}>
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
            <RailBody tab={active.id} />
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
              onClick={() => openCommandCenter()}
            >
              <Settings size={14} />
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
