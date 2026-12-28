import { useMemo, useState } from 'react';
import { CheckSquare, MoreHorizontal, Plus, Square, Star } from 'lucide-react';
import { buildConversationPath } from '@/chatgpt/origin';
import { getConversationId } from '@/chatgpt/selectors';
import type { Folder } from '@/data/schema';
import { folderColor } from '@/domain/folder-colors';
import { buildFolderTree, flattenFolderTree } from '@/domain/folder-tree';
import { groupByTimeBucket, type TimeBucket } from '@/domain/time-buckets';
import { BulkActionBar } from '@/features/conversations/BulkActionBar';
import { formatConversationError } from '@/features/conversations/format-conversation-error';
import { useConversationDelete, useConversationPatch } from '@/features/conversations/hooks';
import { useBulkConversationActions } from '@/features/conversations/use-bulk-conversation-actions';
import { t, type MessageKey } from '@/i18n';
import { dispatchAndCommit, updateSettings } from '@/stores/actions';
import { useUiStore } from '@/stores/ui-store';
import type { ConversationSummary, ProjectSummary } from '@/types/chatgpt';
import { InlineRenameInput } from '@/ui/primitives/InlineRenameInput';
import { useInfiniteScrollSentinel } from '@/ui/use-infinite-scroll-sentinel';
import { ConversationRowMenu } from './ConversationRowMenu';
import type { FolderSelection } from './FolderSection';
import { clearPendingFolderForNewChat, rememberFolderForNewChat } from './pending-folder';
import { useConversationExport } from './use-conversation-export';

export const TIME_KEYS: Record<TimeBucket, MessageKey> = {
  today: 'time.today',
  yesterday: 'time.yesterday',
  previousWeek: 'time.previousWeek',
  previousMonth: 'time.previousMonth',
  older: 'time.older',
};

function safeConversationHref(conversationId: string): string | undefined {
  try {
    return buildConversationPath(conversationId);
  } catch {
    return undefined;
  }
}

interface ConversationSectionProps {
  items: ConversationSummary[];
  total: number | null;
  loadedCount?: number;
  totalCount?: number | null;
  isFiltered?: boolean;
  loading: boolean;
  error: unknown;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  sentinelEnabled?: boolean;
  autoPaused?: boolean;
  onLoadMore: () => void;
  onManualLoadMore?: () => void;
  onRetry: () => void;
  searchQuery: string;
  selected: FolderSelection;
  knownConversationIds: string[];
  folders: Record<string, Folder>;
  assignments: Record<string, string>;
  projectsById?: ReadonlyMap<string, ProjectSummary>;
  selectionResetKey?: string;
  bulkEnabled: boolean;
  exportEnabled: boolean;
  notesEnabled?: boolean;
}

export function ConversationSection({
  items,
  total,
  loadedCount,
  totalCount,
  isFiltered = false,
  loading,
  error,
  hasNextPage,
  isFetchingNextPage,
  sentinelEnabled,
  autoPaused = false,
  onLoadMore,
  onManualLoadMore,
  onRetry,
  searchQuery,
  selected,
  knownConversationIds,
  folders,
  assignments,
  projectsById,
  selectionResetKey,
  bulkEnabled,
  exportEnabled,
  notesEnabled = false,
}: ConversationSectionProps) {
  const patch = useConversationPatch();
  const deleteChat = useConversationDelete();
  const openNoteTarget = useUiStore((state) => state.openNoteTarget);
  const openConversationDetails = useUiStore((state) => state.openConversationDetails);
  const [menu, setMenu] = useState<{ conversationId: string; anchor: HTMLButtonElement } | null>(
    null,
  );
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const { exportingId, exportNotice, exportConversation } = useConversationExport({
    onExportStart: () => setMenu(null),
  });
  const effectiveLoadedCount = loadedCount ?? items.length;
  const effectiveTotalCount = totalCount === undefined ? total : totalCount;
  const handleManualLoadMore = onManualLoadMore ?? onLoadMore;
  const sentinelRef = useInfiniteScrollSentinel({
    enabled: sentinelEnabled ?? (hasNextPage && !error),
    busy: isFetchingNextPage,
    triggerKey: effectiveLoadedCount,
    onLoadMore,
  });
  const visibleIds = useMemo(() => items.map((item) => item.id), [items]);
  const validFolderIds = useMemo(() => Object.keys(folders), [folders]);
  const {
    selectionActive,
    selectedIds,
    bulkMoveTarget,
    setBulkMoveTarget,
    bulkConfirm,
    bulkProgress,
    bulkAction,
    bulkBusy,
    bulkExportNotice,
    bulkExportFetchedCount,
    toggleSelectMode,
    toggleSelected,
    bulkStar,
    bulkArchive,
    bulkDelete,
    bulkExportZip,
    bulkExportPdf,
    exportBulkFetched,
    bulkMove,
    retryBulkFailed,
    resumeBulk,
    stopBulk,
  } = useBulkConversationActions({
    enabled: bulkEnabled,
    resetKey: selectionResetKey,
    visibleIds,
    validFolderIds,
    initialMoveTarget: 'unfiled',
    autoEnterSelection: false,
    exitOnComplete: false,
    awaitMove: false,
    resetMoveTargetAfterMove: false,
    patchConversation: (input) => patch.mutateAsync(input),
    deleteConversation: (input) => deleteChat.mutateAsync(input),
  });

  const folderOptions = useMemo(
    () => flattenFolderTree(buildFolderTree(folders), new Set()),
    [folders],
  );
  const bulkFolderOptions = useMemo(
    () =>
      folderOptions.map(({ folder, depth }) => ({
        value: folder.id,
        label: `${'\u00a0'.repeat(Math.min(depth, 4))}${folder.name}`,
      })),
    [folderOptions],
  );
  const groups = useMemo(() => groupByTimeBucket(items, (item) => item.updateTime), [items]);

  const toggleMenu = (conversationId: string, button: HTMLButtonElement) => {
    setMenu((current) =>
      current?.conversationId === conversationId ? null : { conversationId, anchor: button },
    );
  };

  const title =
    selected === 'all'
      ? t('sidebar.allChats')
      : selected === 'unfiled'
        ? t('sidebar.unfiled')
        : (folders[selected]?.name ?? t('sidebar.unfiled'));

  const move = async (id: string, folderId: string | null) => {
    await dispatchAndCommit({ kind: 'conversation/move', conversationId: id, folderId });
  };

  const openInNewTab = (conversationId: string) => {
    let path: string;
    try {
      path = buildConversationPath(conversationId);
    } catch {
      return;
    }
    window.open(path, '_blank', 'noopener,noreferrer');
  };

  const addConversationNote = (conversation: ConversationSummary) => {
    openNoteTarget({
      conversationId: conversation.id,
      conversationTitle: conversation.title,
      messageId: null,
      messageIndex: 0,
      role: 'unknown',
      anchorText: null,
      previewText: conversation.title,
    });
    void updateSettings({ ui: { railTab: 'notes', railOpen: true } }).catch(() => {});
  };

  const emptyText = searchQuery
    ? t('sidebar.noResults')
    : selected !== 'all' && selected !== 'unfiled'
      ? t('sidebar.noFolderConversations')
      : t('sidebar.noConversations');

  return (
    <div className="ax-conv-section">
      <div className="ax-sidebar__section-title ax-conv-section__head">
        <span>{title}</span>
        <span className="ax-inline">
          {total !== null ? <span className="ax-badge">{total}</span> : null}
          {bulkEnabled && items.length > 0 ? (
            <button
              type="button"
              className="ax-icon-btn"
              title={selectionActive ? t('sidebar.cancelSelect') : t('sidebar.select')}
              aria-label={selectionActive ? t('sidebar.cancelSelect') : t('sidebar.select')}
              onClick={toggleSelectMode}
            >
              {selectionActive ? <CheckSquare size={14} /> : <Square size={14} />}
            </button>
          ) : null}
          <a
            className="ax-icon-btn"
            href="/"
            title={t('sidebar.newChat')}
            aria-label={t('sidebar.newChat')}
            onClick={(event) => {
              if (
                event.defaultPrevented ||
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
              ) {
                return;
              }
              event.preventDefault();
              const handoff =
                selected === 'all' || selected === 'unfiled'
                  ? clearPendingFolderForNewChat()
                  : rememberFolderForNewChat(selected, knownConversationIds, getConversationId());
              void handoff.finally(() => {
                window.location.assign('/');
              });
            }}
          >
            <Plus size={14} />
          </a>
        </span>
      </div>

      {searchQuery ? (
        <div className="ax-conv-search-note">
          {t('sidebar.searchResults', { query: searchQuery })}
        </div>
      ) : null}
      {hasNextPage && isFiltered && items.length > 0 ? (
        <div className="ax-conv-partial-note">
          {effectiveTotalCount !== null
            ? t('sidebar.partialLoadedNoteWithTotal', {
                loaded: effectiveLoadedCount,
                total: effectiveTotalCount,
              })
            : t('sidebar.partialLoadedNote', { loaded: effectiveLoadedCount })}
        </div>
      ) : null}
      {exportNotice ? <div className="ax-sidebar__notice">{exportNotice}</div> : null}

      {loading && items.length === 0 ? (
        <div className="ax-stack ax-conv-skeleton" aria-label={t('sidebar.loading')}>
          <div className="ax-skeleton-row" />
          <div className="ax-skeleton-row" />
          <div className="ax-skeleton-row" />
        </div>
      ) : null}

      {error && items.length === 0 ? (
        <div className="ax-stack">
          <div className="ax-empty">{formatConversationError(error)}</div>
          <button type="button" className="ax-btn" onClick={onRetry}>
            {t('sidebar.retry')}
          </button>
        </div>
      ) : null}

      {!loading && !error && items.length === 0 ? (
        hasNextPage ? (
          <div className="ax-empty ax-conv-partial-empty">
            <span>
              {isFetchingNextPage
                ? t('sidebar.loading')
                : effectiveTotalCount !== null
                  ? t('sidebar.partialEmptyWithTotal', {
                      loaded: effectiveLoadedCount,
                      total: effectiveTotalCount,
                    })
                  : t('sidebar.partialEmpty', { loaded: effectiveLoadedCount })}
            </span>
            {autoPaused && !isFetchingNextPage ? <span>{t('sidebar.autoLoadPaused')}</span> : null}
            {!isFetchingNextPage ? (
              <button
                type="button"
                className="ax-btn ax-conv-load-more"
                onClick={handleManualLoadMore}
              >
                {t('sidebar.loadMore')}
              </button>
            ) : null}
          </div>
        ) : (
          <div className="ax-empty">{emptyText}</div>
        )
      ) : null}

      {groups.map((group) => (
        <div key={group.bucket} className="ax-conv-group">
          <div className="ax-conv-group__title">{t(TIME_KEYS[group.bucket])}</div>
          {group.items.map((conversation) => {
            const assignedId = assignments[conversation.id] ?? null;
            const assigned = assignedId ? folders[assignedId] : null;
            const project = conversation.gizmoId
              ? (projectsById?.get(conversation.gizmoId) ?? null)
              : null;
            const open = menu?.conversationId === conversation.id;
            const renaming = renamingId === conversation.id;
            const href = safeConversationHref(conversation.id);

            return (
              <div key={conversation.id} className="ax-conv-item">
                <div className="ax-conv-row" data-open={open}>
                  {selectionActive ? (
                    <label className="ax-conv-check">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(conversation.id)}
                        disabled={bulkBusy}
                        onClick={(event) => event.stopPropagation()}
                        onChange={(event) => toggleSelected(conversation.id, event.target.checked)}
                        aria-label={conversation.title}
                      />
                    </label>
                  ) : null}
                  <a
                    className="ax-conv-row__link"
                    href={href}
                    aria-disabled={href === undefined ? true : undefined}
                  >
                    {assigned ? (
                      <span
                        className="ax-folder-dot ax-folder-dot--small"
                        style={{ background: folderColor(assigned.color) }}
                        title={assigned.name}
                      />
                    ) : null}
                    {renaming ? null : <span className="ax-row-label">{conversation.title}</span>}
                    {!renaming && project ? (
                      <span className="ax-project-badge" title={project.name}>
                        {project.name}
                      </span>
                    ) : null}
                    {conversation.isStarred ? (
                      <Star className="ax-conv-row__star" size={13} fill="currentColor" />
                    ) : null}
                  </a>

                  {renaming ? (
                    <InlineRenameInput
                      className="ax-conv-rename"
                      value={conversation.title}
                      ariaLabel={t('sidebar.renameChat')}
                      onCancel={() => setRenamingId(null)}
                      onCommit={(name) => {
                        setRenamingId(null);
                        const nextTitle = name.trim();
                        if (!nextTitle || nextTitle === conversation.title) return;
                        patch.mutate({ id: conversation.id, patch: { title: nextTitle } });
                      }}
                    />
                  ) : null}

                  <button
                    type="button"
                    className="ax-icon-btn ax-conv-row__menu-btn"
                    aria-label={t('sidebar.more')}
                    title={t('sidebar.more')}
                    aria-expanded={open}
                    onClick={(event) => toggleMenu(conversation.id, event.currentTarget)}
                  >
                    <MoreHorizontal size={15} />
                  </button>
                </div>

                {open ? (
                  <ConversationRowMenu
                    key={conversation.id}
                    conversation={conversation}
                    assignedId={assignedId}
                    folderOptions={folderOptions}
                    anchor={menu.anchor}
                    exportEnabled={exportEnabled}
                    exporting={exportingId === conversation.id}
                    notesEnabled={notesEnabled}
                    onClose={() => setMenu(null)}
                    onMove={(folderId) => move(conversation.id, folderId)}
                    onOpenInNewTab={() => openInNewTab(conversation.id)}
                    onAddNote={() => addConversationNote(conversation)}
                    onOpenDetails={() => openConversationDetails(conversation)}
                    onToggleStar={() =>
                      patch.mutate({
                        id: conversation.id,
                        patch: { isStarred: !conversation.isStarred },
                      })
                    }
                    onRename={() => setRenamingId(conversation.id)}
                    onExport={(format) => exportConversation(conversation.id, format)}
                    onArchive={() =>
                      patch.mutate({ id: conversation.id, patch: { isArchived: true } })
                    }
                    onDelete={() => deleteChat.mutateAsync(conversation.id)}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      ))}

      {hasNextPage ? (
        <div ref={sentinelRef} className="ax-conv-sentinel">
          {isFetchingNextPage ? (
            t('sidebar.loading')
          ) : !error && items.length > 0 ? (
            <>
              {autoPaused ? <span>{t('sidebar.autoLoadPaused')}</span> : null}
              <button
                type="button"
                className="ax-btn ax-conv-load-more"
                onClick={handleManualLoadMore}
              >
                {t('sidebar.loadMore')}
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {selectionActive ? (
        <BulkActionBar
          variant="sidebar"
          selectedCount={selectedIds.size}
          exportEnabled={exportEnabled}
          folderOptions={bulkFolderOptions}
          moveTarget={bulkMoveTarget}
          confirmDelete={bulkConfirm}
          progress={bulkProgress}
          action={bulkAction}
          busy={bulkBusy}
          exportNotice={bulkExportNotice}
          exportFetchedCount={bulkExportFetchedCount}
          onCancel={toggleSelectMode}
          onMoveTargetChange={setBulkMoveTarget}
          onMove={() => void bulkMove()}
          onStar={bulkStar}
          onArchive={bulkArchive}
          onDelete={bulkDelete}
          onExportZip={bulkExportZip}
          onExportPdf={bulkExportPdf}
          onResume={resumeBulk}
          onStop={stopBulk}
          onRetryFailed={retryBulkFailed}
          onExportFetched={exportBulkFetched}
        />
      ) : null}

      {error && items.length > 0 ? (
        <button type="button" className="ax-btn" onClick={onRetry}>
          {t('sidebar.retry')}
        </button>
      ) : null}
    </div>
  );
}
