import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { FolderPlus, Lock, Search, Star, X } from 'lucide-react';
import { newId } from '@/domain/id';
import { isNotesInteractive } from '@/domain/feature-capabilities';
import { FOLDER_COLORS, folderColor } from '@/domain/folder-colors';
import { folderDescendantIds, nextFolderOrder } from '@/domain/folder-tree';
import { t, type MessageKey } from '@/i18n';
import { dispatchAndCommit } from '@/stores/actions';
import { useDbStore, useSettings } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import { useProjects } from '@/features/conversations/hooks';
import { useBoundedAutoPagination } from '@/features/conversations/use-bounded-auto-pagination';
import { useConversationFeed } from '@/features/conversations/use-conversation-feed';
import { ConversationSection } from './ConversationSection';
import { FolderSection, type FolderSelection } from './FolderSection';

const COLOR_NAME_KEYS: Record<(typeof FOLDER_COLORS)[number], MessageKey> = {
  '#6b4f3a': 'sidebar.colorBark',
  '#8b9d77': 'sidebar.colorSage',
  '#b08968': 'sidebar.colorClay',
  '#a65b45': 'sidebar.colorTerracotta',
  '#667a55': 'sidebar.colorMoss',
  '#c9a26b': 'sidebar.colorSand',
  '#7a6a58': 'sidebar.colorStone',
  '#9e8c6a': 'sidebar.colorWheat',
  '#4f7c85': 'sidebar.colorRiver',
  '#6a6f9e': 'sidebar.colorIris',
  '#8a5f7d': 'sidebar.colorPlum',
  '#a45f72': 'sidebar.colorRose',
};

export function SidebarBody({ open }: { open: boolean }) {
  const db = useDbStore((state) => state.db);
  const settings = useSettings();
  const organizerRequest = useUiStore((state) => state.organizerRequest);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<FolderSelection>('all');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [starredOnly, setStarredOnly] = useState(false);
  const [folderForm, setFolderForm] = useState<{ parentId: string | null } | null>(null);
  const [folderName, setFolderName] = useState('');
  const [folderColorDraft, setFolderColorDraft] = useState<string>(FOLDER_COLORS[0]);
  const [creating, setCreating] = useState(false);

  const {
    items,
    sourceItems,
    total,
    searchTotal,
    debouncedQuery: query,
    loading,
    error,
    hasNextPage,
    isFetchingNextPage,
    loadMore,
    retry,
  } = useConversationFeed({ query: search, enabled: open, debounceMode: 'settled' });
  const projectsQuery = useProjects(open);
  const projects = useMemo(() => projectsQuery.data ?? [], [projectsQuery.data]);
  const projectsById = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects],
  );
  const knownConversationIds = useMemo(() => items.map((item) => item.id), [items]);

  useEffect(() => {
    if (selected === 'all' || selected === 'unfiled') return;
    if (!db.folders[selected]) setSelected('all');
  }, [db.folders, selected]);

  useEffect(() => {
    if (selectedProjectId && !projectsById.has(selectedProjectId)) {
      setSelectedProjectId(null);
    }
  }, [projectsById, selectedProjectId]);

  useEffect(() => {
    if (organizerRequest) setSelected(organizerRequest.folderId);
  }, [organizerRequest]);

  const selectedSet = useMemo(() => {
    if (selected === 'all' || selected === 'unfiled') return null;
    return folderDescendantIds(db.folders, selected);
  }, [db.folders, selected]);

  const filtered = useMemo(() => {
    return sourceItems.filter((conversation) => {
      if (starredOnly && !conversation.isStarred) return false;
      if (selectedProjectId && conversation.gizmoId !== selectedProjectId) return false;
      if (selected === 'all') return true;
      const assigned = db.conversationFolders[conversation.id] ?? null;
      if (selected === 'unfiled') return assigned === null;
      return assigned !== null && selectedSet?.has(assigned) === true;
    });
  }, [sourceItems, starredOnly, selectedProjectId, selected, selectedSet, db.conversationFolders]);

  const unfiledCount = useMemo(
    () => items.filter((item) => !db.conversationFolders[item.id]).length,
    [items, db.conversationFolders],
  );

  const openFolderForm = (parentId: string | null) => {
    setFolderForm({ parentId });
    setFolderName('');
    const inherited =
      parentId && db.folders[parentId] ? folderColor(db.folders[parentId].color) : FOLDER_COLORS[0];
    setFolderColorDraft(
      (FOLDER_COLORS as readonly string[]).includes(inherited) ? inherited : FOLDER_COLORS[0],
    );
  };

  const createFolder = async () => {
    const form = folderForm;
    const name = folderName.trim();
    if (!form || !name || creating) return;

    const parentId = form.parentId && db.folders[form.parentId] ? form.parentId : null;
    const now = Date.now();
    const folder = {
      id: newId('folder'),
      name,
      color: folderColorDraft,
      parentId,
      order: nextFolderOrder(db.folders, parentId),
      createdAt: now,
      updatedAt: now,
    };

    setCreating(true);
    try {
      await dispatchAndCommit({ kind: 'folder/create', folder });
      setSelected(folder.id);
      setFolderForm(null);
      setFolderName('');
    } finally {
      setCreating(false);
    }
  };

  const selectionResetKey = useMemo(
    () => JSON.stringify([selected, selectedProjectId, starredOnly, search.trim()]),
    [selected, selectedProjectId, starredOnly, search],
  );
  const hasClientFilter = starredOnly || selected !== 'all' || selectedProjectId !== null;
  const { sentinelEnabled, autoPaused, onSentinelLoadMore, loadMoreManual, retryManual } =
    useBoundedAutoPagination({
      enabled: open,
      hasFilter: hasClientFilter,
      matchCount: filtered.length,
      loadedCount: sourceItems.length,
      hasNextPage,
      isFetchingNextPage,
      loading,
      error,
      resetKey: selectionResetKey,
      onLoadMore: loadMore,
      onRetry: retry,
    });
  const parentName = folderForm?.parentId ? db.folders[folderForm.parentId]?.name : null;
  const sourceTotal = query ? searchTotal : total;
  const viewTotal = hasClientFilter
    ? filtered.length
    : query
      ? Math.max(searchTotal ?? 0, filtered.length)
      : (total ?? filtered.length);

  return (
    <>
      <div className="ax-sidebar__toolbar">
        <div className="ax-sidebar__search-wrap">
          <Search className="ax-sidebar__search-icon" size={14} />
          <input
            className="ax-input ax-sidebar__search"
            value={search}
            placeholder={t('sidebar.search')}
            aria-label={t('sidebar.search')}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search ? (
            <button
              type="button"
              className="ax-icon-btn ax-sidebar__search-clear"
              aria-label={t('common.cancel')}
              onClick={() => setSearch('')}
            >
              <X size={13} />
            </button>
          ) : null}
        </div>
        <button
          type="button"
          className="ax-icon-btn ax-sidebar__new"
          title={t('sidebar.newFolder')}
          aria-label={t('sidebar.newFolder')}
          onClick={() => openFolderForm(null)}
        >
          <FolderPlus size={15} />
        </button>
        <button
          type="button"
          className="ax-icon-btn ax-sidebar__star-filter"
          data-active={starredOnly}
          aria-pressed={starredOnly}
          title={t('sidebar.starredOnly')}
          aria-label={t('sidebar.starredOnly')}
          onClick={() => setStarredOnly((value) => !value)}
        >
          <Star size={15} fill={starredOnly ? 'currentColor' : 'none'} />
        </button>
      </div>

      {folderForm ? (
        <form
          className="ax-folder-form"
          onSubmit={(event) => {
            event.preventDefault();
            void createFolder();
          }}
        >
          <div className="ax-folder-form__label">
            {parentName ? t('sidebar.subfolderIn', { name: parentName }) : t('sidebar.rootFolder')}
          </div>
          <input
            className="ax-input"
            value={folderName}
            autoFocus
            maxLength={120}
            aria-label={t('sidebar.folderName')}
            placeholder={t('sidebar.folderName')}
            onChange={(event) => setFolderName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                setFolderForm(null);
                setFolderName('');
              }
            }}
          />
          <div className="ax-folder-form__colors">
            <span className="ax-folder-form__label">{t('sidebar.folderColor')}</span>
            <div className="ax-folder-swatches" role="group" aria-label={t('sidebar.folderColor')}>
              {FOLDER_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className="ax-folder-swatch"
                  style={{ '--swatch': color } as CSSProperties}
                  data-selected={folderColorDraft === color}
                  aria-pressed={folderColorDraft === color}
                  aria-label={t(COLOR_NAME_KEYS[color])}
                  title={t(COLOR_NAME_KEYS[color])}
                  onClick={() => setFolderColorDraft(color)}
                />
              ))}
            </div>
          </div>
          <div className="ax-inline">
            <button
              type="submit"
              className="ax-btn ax-btn--primary"
              disabled={!folderName.trim() || creating}
            >
              {t('common.save')}
            </button>
            <button
              type="button"
              className="ax-btn"
              onClick={() => {
                setFolderForm(null);
                setFolderName('');
              }}
            >
              {t('common.cancel')}
            </button>
          </div>
        </form>
      ) : null}

      <div className="ax-sidebar__scroll">
        <FolderSection
          selected={selected}
          onSelect={setSelected}
          onNewSubfolder={openFolderForm}
          unfiledCount={unfiledCount}
          allCount={total}
        />

        {projects.length > 0 ? (
          <section className="ax-projects-strip" aria-label={t('sidebar.projects')}>
            <div className="ax-projects-strip__head">
              <span className="ax-projects-strip__title">{t('sidebar.projects')}</span>
              <span
                className="ax-projects-strip__lock"
                title={t('sidebar.projectsReadOnly')}
                aria-label={t('sidebar.projectsReadOnly')}
              >
                <Lock size={11} />
              </span>
            </div>
            <div
              className="ax-projects-strip__chips"
              role="group"
              aria-label={t('sidebar.projects')}
            >
              <button
                type="button"
                className="ax-project-chip"
                data-active={selectedProjectId === null}
                aria-pressed={selectedProjectId === null}
                onClick={() => setSelectedProjectId(null)}
              >
                {t('sidebar.projectsAll')}
              </button>
              {projects.map((project) => (
                <button
                  key={project.id}
                  type="button"
                  className="ax-project-chip"
                  data-active={selectedProjectId === project.id}
                  aria-pressed={selectedProjectId === project.id}
                  title={project.name}
                  onClick={() =>
                    setSelectedProjectId((current) => (current === project.id ? null : project.id))
                  }
                >
                  {project.name}
                </button>
              ))}
            </div>
          </section>
        ) : null}

        <ConversationSection
          items={filtered}
          total={viewTotal}
          loadedCount={sourceItems.length}
          totalCount={sourceTotal}
          isFiltered={hasClientFilter}
          loading={loading}
          error={error}
          hasNextPage={hasNextPage}
          isFetchingNextPage={isFetchingNextPage}
          sentinelEnabled={sentinelEnabled}
          autoPaused={autoPaused}
          onLoadMore={onSentinelLoadMore}
          onManualLoadMore={loadMoreManual}
          onRetry={retryManual}
          searchQuery={query}
          selected={selected}
          knownConversationIds={knownConversationIds}
          folders={db.folders}
          assignments={db.conversationFolders}
          projectsById={projectsById}
          selectionResetKey={selectionResetKey}
          bulkEnabled={settings.features.bulk}
          exportEnabled={settings.features.export}
          notesEnabled={isNotesInteractive(settings.features)}
        />
      </div>
    </>
  );
}
