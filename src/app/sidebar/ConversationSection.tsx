import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { CheckSquare, Download, Plus, Square, Star, MoreHorizontal } from 'lucide-react';
import { addOutsidePointerDownListener } from '@/app/surface-host';
import { getConversation } from '@/chatgpt/conversations';
import { getConversationId } from '@/chatgpt/selectors';
import type { Folder } from '@/data/schema';
import { downloadBlob, downloadText } from '@/data/import-export';
import { folderColor } from '@/domain/folder-colors';
import { buildFolderTree, flattenFolderTree } from '@/domain/folder-tree';
import {
  conversationFileName,
  conversationToHtml,
  conversationToMarkdown,
  printConversationAsPdf,
} from '@/domain/export-conversation';
import { buildConversationZip, printBulkConversationsAsPdf } from '@/domain/export-bulk';
import { groupByTimeBucket, type TimeBucket } from '@/domain/time-buckets';
import type { ConversationDetail, ConversationSummary, ProjectSummary } from '@/types/chatgpt';
import { t, type MessageKey } from '@/i18n';
import { dispatchAndCommit } from '@/stores/actions';
import { formatConversationError } from '@/features/conversations/format-conversation-error';
import { useConversationDelete, useConversationPatch } from '@/features/conversations/hooks';
import { useBulkConversationActions } from '@/features/conversations/use-bulk-conversation-actions';
import { computeFloatingMenuPlacement } from '@/ui/floating-menu-placement';
import { useInfiniteScrollSentinel } from '@/ui/use-infinite-scroll-sentinel';
import type { FolderSelection } from './FolderSection';
import { clearPendingFolderForNewChat, rememberFolderForNewChat } from './pending-folder';

export const TIME_KEYS: Record<TimeBucket, MessageKey> = {
  today: 'time.today',
  yesterday: 'time.yesterday',
  previousWeek: 'time.previousWeek',
  previousMonth: 'time.previousMonth',
  older: 'time.older',
};

function ChatRenameInput({
  value,
  onCommit,
  onCancel,
}: {
  value: string;
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const cancelled = useRef(false);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.currentTarget.blur();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelled.current = true;
      event.currentTarget.blur();
    }
  };

  return (
    <input
      className="ax-input ax-conv-rename"
      value={draft}
      autoFocus
      aria-label={t('sidebar.renameChat')}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => {
        if (cancelled.current) onCancel();
        else onCommit(draft);
      }}
    />
  );
}

interface ConversationSectionProps {
  items: ConversationSummary[];
  total: number | null;
  loading: boolean;
  error: unknown;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  onLoadMore: () => void;
  onRetry: () => void;
  searchQuery: string;
  selected: FolderSelection;
  knownConversationIds: string[];
  folders: Record<string, Folder>;
  assignments: Record<string, string>;
  projectsById?: ReadonlyMap<string, ProjectSummary>;
  bulkEnabled: boolean;
  exportEnabled: boolean;
}

export function ConversationSection({
  items,
  total,
  loading,
  error,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  onRetry,
  searchQuery,
  selected,
  knownConversationIds,
  folders,
  assignments,
  projectsById,
  bulkEnabled,
  exportEnabled,
}: ConversationSectionProps) {
  const patch = useConversationPatch();
  const deleteChat = useConversationDelete();
  const [menuId, setMenuId] = useState<string | null>(null);
  const [menuPlacement, setMenuPlacement] = useState({
    top: 0,
    left: 0,
    up: false,
    maxHeight: 320,
  });
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [bulkExporting, setBulkExporting] = useState(false);
  const [bulkExportNotice, setBulkExportNotice] = useState<string | null>(null);
  const sentinelRef = useInfiniteScrollSentinel({ enabled: hasNextPage, onLoadMore });
  const {
    selecting,
    selectedIds,
    bulkMoveTarget,
    setBulkMoveTarget,
    bulkConfirm,
    bulkProgress,
    bulkAction,
    bulkBusy,
    toggleSelectMode,
    toggleSelected,
    bulkStar,
    bulkArchive,
    bulkDelete,
    bulkMove,
    retryBulkFailed,
    resumeBulk,
    stopBulk,
  } = useBulkConversationActions({
    enabled: bulkEnabled,
    initialMoveTarget: 'unfiled',
    autoEnterSelection: false,
    exitOnComplete: false,
    awaitMove: false,
    resetMoveTargetAfterMove: false,
    patchConversation: (input) => patch.mutateAsync(input),
    deleteConversation: (id) => deleteChat.mutateAsync(id),
  });

  const folderOptions = useMemo(
    () => flattenFolderTree(buildFolderTree(folders), new Set()),
    [folders],
  );
  const groups = useMemo(() => groupByTimeBucket(items, (item) => item.updateTime), [items]);

  useEffect(() => {
    if (!copiedId) return;
    const timer = window.setTimeout(() => setCopiedId(null), 1500);
    return () => window.clearTimeout(timer);
  }, [copiedId]);

  useEffect(() => {
    if (!menuId) return;
    const close = () => setMenuId(null);
    const root = menuButtonRef.current?.getRootNode();
    const removePointerDown = addOutsidePointerDownListener(
      [root instanceof ShadowRoot ? root : null],
      (path) =>
        path.some(
          (node) =>
            node instanceof Element &&
            (node.classList.contains('ax-conv-menu') ||
              node.classList.contains('ax-conv-row__menu-btn')),
        ),
      close,
    );
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // The organizer also listens for Escape on the document. Consume the
      // event so closing the row menu does not also close the drawer.
      event.preventDefault();
      close();
    };
    const scroller = menuButtonRef.current?.closest('.ax-conv-section');
    scroller?.addEventListener('scroll', close, { passive: true });
    window.addEventListener('scroll', close, { passive: true });
    window.addEventListener('resize', close);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      scroller?.removeEventListener('scroll', close);
      window.removeEventListener('scroll', close);
      window.removeEventListener('resize', close);
      removePointerDown();
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [menuId]);

  const toggleMenu = (conversationId: string, button: HTMLButtonElement) => {
    if (menuId === conversationId) {
      setMenuId(null);
      return;
    }
    setMenuPlacement(
      computeFloatingMenuPlacement(
        button.getBoundingClientRect(),
        { width: window.innerWidth, height: window.innerHeight },
        { width: 240, flipThreshold: 300, maxHeightCap: 460, align: 'end' },
      ),
    );
    menuButtonRef.current = button;
    setMenuId(conversationId);
    setConfirmDeleteId(null);
    setDeleteError(null);
  };

  const title =
    selected === 'all'
      ? t('sidebar.allChats')
      : selected === 'unfiled'
        ? t('sidebar.unfiled')
        : (folders[selected]?.name ?? t('sidebar.unfiled'));

  const move = async (id: string, folderId: string | null) => {
    setMenuId(null);
    await dispatchAndCommit({ kind: 'conversation/move', conversationId: id, folderId });
  };

  const copyLink = async (id: string) => {
    try {
      await navigator.clipboard.writeText(`https://chatgpt.com/c/${id}`);
      setCopiedId(id);
    } catch {
      setCopiedId(null);
    }
  };

  const exportConversation = async (id: string, format: 'md' | 'html') => {
    if (exportingId) return;
    setExportingId(id);
    setMenuId(null);
    setExportNotice(null);
    try {
      const detail = await getConversation(id);
      if (!detail) throw new Error(t('sidebar.exportFailed'));
      const text = format === 'md' ? conversationToMarkdown(detail) : conversationToHtml(detail);
      downloadText(
        conversationFileName(detail, format),
        text,
        format === 'md' ? 'text/markdown;charset=utf-8' : 'text/html;charset=utf-8',
      );
    } catch {
      setExportNotice(t('sidebar.exportFailed'));
      window.setTimeout(() => setExportNotice(null), 3000);
    } finally {
      setExportingId(null);
    }
  };

  const exportPdf = async (id: string) => {
    if (exportingId) return;
    setExportingId(id);
    setMenuId(null);
    setExportNotice(null);
    try {
      const detail = await getConversation(id);
      if (!detail) throw new Error(t('sidebar.exportFailed'));
      const ok = await printConversationAsPdf(detail);
      if (!ok) throw new Error(t('sidebar.exportFailed'));
    } catch {
      setExportNotice(t('sidebar.exportFailed'));
      window.setTimeout(() => setExportNotice(null), 3000);
    } finally {
      setExportingId(null);
    }
  };

  const removeConversation = async (id: string) => {
    if (deletingId) return;
    setDeletingId(id);
    setDeleteError(null);
    try {
      await deleteChat.mutateAsync(id);
      setConfirmDeleteId(null);
      setMenuId(null);
    } catch (error) {
      setDeleteError(formatConversationError(error, 'sidebar.deleteFailed'));
    } finally {
      setDeletingId(null);
    }
  };

  const bulkExport = async () => {
    if (selectedIds.size === 0 || bulkExporting) return;
    setBulkExporting(true);
    setBulkExportNotice(null);
    try {
      const fetched = await Promise.all([...selectedIds].map((id) => getConversation(id)));
      const details = fetched.filter((detail): detail is ConversationDetail => detail !== null);
      if (details.length === 0) {
        setBulkExportNotice(t('sidebar.bulkExportNone'));
        return;
      }
      const result = buildConversationZip(details, new Date(), { includePrintableHtml: true });
      downloadBlob(
        `anexo-conversations-${new Date().toISOString().slice(0, 10)}.zip`,
        result.bytes,
        'application/zip',
      );
      setBulkExportNotice(t('sidebar.bulkExportDone', { count: String(details.length) }));
    } catch {
      setBulkExportNotice(t('sidebar.exportFailed'));
    } finally {
      setBulkExporting(false);
    }
  };

  const bulkPrintPdf = async () => {
    if (selectedIds.size === 0 || bulkExporting) return;
    setBulkExporting(true);
    setBulkExportNotice(null);
    try {
      const fetched = await Promise.all([...selectedIds].map((id) => getConversation(id)));
      const details = fetched.filter((detail): detail is ConversationDetail => detail !== null);
      if (details.length === 0) {
        setBulkExportNotice(t('sidebar.bulkExportNone'));
        return;
      }
      const ok = await printBulkConversationsAsPdf(details);
      if (!ok) throw new Error(t('sidebar.exportFailed'));
    } catch {
      setBulkExportNotice(t('sidebar.exportFailed'));
    } finally {
      setBulkExporting(false);
    }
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
              title={selecting ? t('sidebar.cancelSelect') : t('sidebar.select')}
              aria-label={selecting ? t('sidebar.cancelSelect') : t('sidebar.select')}
              onClick={toggleSelectMode}
            >
              {selecting ? <CheckSquare size={14} /> : <Square size={14} />}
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
        <div className="ax-empty">{emptyText}</div>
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
            const open = menuId === conversation.id;
            const renaming = renamingId === conversation.id;
            const confirmingDelete = confirmDeleteId === conversation.id;

            return (
              <div key={conversation.id} className="ax-conv-item">
                <div className="ax-conv-row" data-open={open}>
                  {selecting ? (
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
                  <a className="ax-conv-row__link" href={`/c/${conversation.id}`}>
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
                    <ChatRenameInput
                      value={conversation.title}
                      onCancel={() => setRenamingId(null)}
                      onCommit={(name) => {
                        setRenamingId(null);
                        const title = name.trim();
                        if (!title || title === conversation.title) return;
                        patch.mutate({ id: conversation.id, patch: { title } });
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
                  <div
                    className="ax-conv-menu"
                    data-placement={menuPlacement.up ? 'above' : 'below'}
                    style={{
                      top: menuPlacement.top,
                      left: menuPlacement.left,
                      maxHeight: menuPlacement.maxHeight,
                    }}
                  >
                    <div className="ax-conv-menu__label">{t('sidebar.moveTo')}</div>
                    <div className="ax-conv-menu__folders">
                      <button
                        type="button"
                        data-active={assignedId === null}
                        onClick={() => void move(conversation.id, null)}
                      >
                        {t('sidebar.moveToUnfiled')}
                      </button>
                      {folderOptions.map(({ folder, depth }) => (
                        <button
                          key={folder.id}
                          type="button"
                          data-active={assignedId === folder.id}
                          style={{ paddingLeft: 8 + depth * 12 }}
                          onClick={() => void move(conversation.id, folder.id)}
                        >
                          <span
                            className="ax-folder-dot ax-folder-dot--small"
                            style={{ background: folderColor(folder.color) }}
                          />
                          {folder.name}
                        </button>
                      ))}
                    </div>

                    <div className="ax-divider" />

                    <button
                      type="button"
                      onClick={() => {
                        patch.mutate({
                          id: conversation.id,
                          patch: { isStarred: !conversation.isStarred },
                        });
                        setMenuId(null);
                      }}
                    >
                      {conversation.isStarred ? t('sidebar.unstar') : t('sidebar.star')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRenamingId(conversation.id);
                        setMenuId(null);
                      }}
                    >
                      {t('sidebar.renameChat')}
                    </button>
                    <button type="button" onClick={() => void copyLink(conversation.id)}>
                      {copiedId === conversation.id ? t('sidebar.copied') : t('sidebar.copyLink')}
                    </button>
                    {exportEnabled ? (
                      <>
                        <button
                          type="button"
                          disabled={exportingId === conversation.id}
                          onClick={() => void exportConversation(conversation.id, 'md')}
                        >
                          <Download size={12} style={{ verticalAlign: 'middle' }} />
                          {exportingId === conversation.id
                            ? t('sidebar.exporting')
                            : t('sidebar.exportMarkdown')}
                        </button>
                        <button
                          type="button"
                          disabled={exportingId === conversation.id}
                          onClick={() => void exportConversation(conversation.id, 'html')}
                        >
                          <Download size={12} style={{ verticalAlign: 'middle' }} />
                          {exportingId === conversation.id
                            ? t('sidebar.exporting')
                            : t('sidebar.exportHtml')}
                        </button>
                        <button
                          type="button"
                          disabled={exportingId === conversation.id}
                          onClick={() => void exportPdf(conversation.id)}
                        >
                          <Download size={12} style={{ verticalAlign: 'middle' }} />
                          {exportingId === conversation.id
                            ? t('sidebar.exporting')
                            : t('sidebar.exportPdf')}
                        </button>
                      </>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => {
                        patch.mutate({ id: conversation.id, patch: { isArchived: true } });
                        setMenuId(null);
                      }}
                    >
                      {t('sidebar.archive')}
                    </button>

                    {confirmingDelete ? (
                      <div className="ax-conv-menu__confirm">
                        <span>{t('sidebar.deleteChatConfirm')}</span>
                        <div className="ax-inline">
                          <button
                            type="button"
                            className="ax-btn ax-btn--danger"
                            disabled={deletingId === conversation.id}
                            onClick={() => void removeConversation(conversation.id)}
                          >
                            {deletingId === conversation.id
                              ? t('sidebar.deleting')
                              : t('common.delete')}
                          </button>
                          <button
                            type="button"
                            className="ax-btn"
                            disabled={deletingId === conversation.id}
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            {t('common.cancel')}
                          </button>
                        </div>
                        {deleteError ? <div className="ax-error">{deleteError}</div> : null}
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="ax-conv-menu__danger"
                        onClick={() => {
                          setDeleteError(null);
                          setConfirmDeleteId(conversation.id);
                        }}
                      >
                        {t('sidebar.deleteChat')}
                      </button>
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ))}

      {hasNextPage ? (
        <div ref={sentinelRef} className="ax-conv-sentinel">
          {isFetchingNextPage ? t('sidebar.loading') : null}
        </div>
      ) : null}

      {selecting ? (
        <div className="ax-bulk-bar">
          <div className="ax-bulk-bar__summary">
            {t('sidebar.selectedCount', { count: String(selectedIds.size) })}
            <button type="button" className="ax-link" onClick={toggleSelectMode}>
              {t('common.cancel')}
            </button>
          </div>
          <div className="ax-bulk-bar__actions">
            {exportEnabled ? (
              <>
                <button
                  type="button"
                  className="ax-btn ax-btn--primary"
                  disabled={selectedIds.size === 0 || bulkExporting || bulkBusy}
                  onClick={() => void bulkExport()}
                >
                  {bulkExporting ? t('sidebar.bulkExporting') : t('sidebar.bulkExport')}
                </button>
                <button
                  type="button"
                  className="ax-btn"
                  disabled={selectedIds.size === 0 || bulkExporting || bulkBusy}
                  onClick={() => void bulkPrintPdf()}
                >
                  {bulkExporting ? t('sidebar.bulkExporting') : t('sidebar.exportPdf')}
                </button>
              </>
            ) : null}
            <button
              type="button"
              className="ax-btn"
              disabled={selectedIds.size === 0 || bulkBusy}
              onClick={() => bulkStar(true)}
            >
              {t('sidebar.bulkStar')}
            </button>
            <button
              type="button"
              className="ax-btn"
              disabled={selectedIds.size === 0 || bulkBusy}
              onClick={() => bulkStar(false)}
            >
              {t('sidebar.bulkUnstar')}
            </button>
            <button
              type="button"
              className="ax-btn"
              disabled={selectedIds.size === 0 || bulkBusy}
              onClick={bulkArchive}
            >
              {t('sidebar.bulkArchive')}
            </button>
            <select
              className="ax-select"
              style={{ maxWidth: 140 }}
              value={bulkMoveTarget}
              disabled={bulkBusy}
              onChange={(event) => setBulkMoveTarget(event.target.value)}
              aria-label={t('sidebar.moveTo')}
            >
              <option value="unfiled">{t('sidebar.moveToUnfiled')}</option>
              {folderOptions.map(({ folder, depth }) => (
                <option key={folder.id} value={folder.id}>
                  {' '.repeat(Math.min(depth, 4))}
                  {folder.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="ax-btn"
              disabled={selectedIds.size === 0 || bulkBusy}
              onClick={() => void bulkMove()}
            >
              {t('sidebar.bulkMove')}
            </button>
            <button
              type="button"
              className={`ax-btn${bulkConfirm ? ' ax-btn--danger' : ''}`}
              disabled={selectedIds.size === 0 || bulkBusy}
              onClick={bulkDelete}
            >
              {bulkBusy && bulkAction === 'delete'
                ? t('sidebar.bulkDeleting')
                : bulkConfirm
                  ? t('common.confirm')
                  : t('sidebar.bulkDelete')}
            </button>
          </div>
          {bulkExportNotice ? <div className="ax-bulk-bar__notice">{bulkExportNotice}</div> : null}
          {bulkProgress ? (
            <div className="ax-bulk-bar__notice" role="status" aria-live="polite">
              <div>
                {bulkProgress.status === 'running'
                  ? t('sidebar.bulkRunning', {
                      completed: bulkProgress.completed,
                      total: bulkProgress.total,
                    })
                  : bulkProgress.status === 'paused' && bulkProgress.pausedReason === 'rate_limit'
                    ? t('sidebar.bulkPausedRateLimit', {
                        completed: bulkProgress.completed,
                        total: bulkProgress.total,
                      })
                    : bulkProgress.status === 'stopped'
                      ? t('sidebar.bulkStopped', {
                          completed: bulkProgress.completed,
                          total: bulkProgress.total,
                        })
                      : bulkAction === 'delete'
                        ? t('sidebar.bulkDeleteFailed', {
                            count: bulkProgress.failedIds.length,
                          })
                        : t('sidebar.bulkFailed', {
                            count: bulkProgress.failedIds.length,
                          })}
              </div>
              {bulkBusy || bulkProgress.failedIds.length > 0 ? (
                <div className="ax-bulk-bar__actions" style={{ marginTop: 4 }}>
                  {bulkProgress.status === 'paused' ? (
                    <button type="button" className="ax-btn ax-btn--primary" onClick={resumeBulk}>
                      {t('sidebar.bulkResume')}
                    </button>
                  ) : null}
                  {bulkBusy ? (
                    <button type="button" className="ax-btn" onClick={stopBulk}>
                      {t('common.stop')}
                    </button>
                  ) : null}
                  {!bulkBusy && bulkProgress.failedIds.length > 0 ? (
                    <button type="button" className="ax-btn" onClick={retryBulkFailed}>
                      {t('sidebar.bulkRetryFailed', { count: bulkProgress.failedIds.length })}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {error && items.length > 0 ? (
        <button type="button" className="ax-btn" onClick={onRetry}>
          {t('sidebar.retry')}
        </button>
      ) : null}
    </div>
  );
}
