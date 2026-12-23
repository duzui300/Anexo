import { useMemo, useState, type CSSProperties, type DragEvent } from 'react';
import { Folder, FolderKanban, Inbox, Lock, Star } from 'lucide-react';
import { folderColor } from '@/domain/folder-colors';
import type { FolderPathRow } from '@/domain/session-board';
import type { ProjectSummary } from '@/types/chatgpt';
import { t } from '@/i18n';

export type BoardScope =
  'all' | 'starred' | 'unfiled' | { folderId: string } | { projectId: string };

export interface SessionBoardRailProps {
  scope: BoardScope;
  total: number | null;
  starredCount: number;
  unfiledCount: number;
  folderRows: FolderPathRow[];
  folderCounts: Record<string, number>;
  projects?: ProjectSummary[];
  projectCounts?: Record<string, number>;
  dropTarget: string | null;
  onSelectScope: (scope: BoardScope) => void;
  onDragOverTarget: (event: DragEvent<HTMLElement>, target: string) => void;
  onDragLeaveTarget: (event: DragEvent<HTMLElement>, target: string) => void;
  onDropOnTarget: (event: DragEvent<HTMLElement>, folderId: string | null) => void;
}

export function SessionBoardRail({
  scope,
  total,
  starredCount,
  unfiledCount,
  folderRows,
  folderCounts,
  projects = [],
  projectCounts = {},
  dropTarget,
  onSelectScope,
  onDragOverTarget,
  onDragLeaveTarget,
  onDropOnTarget,
}: SessionBoardRailProps) {
  const [folderFilter, setFolderFilter] = useState('');
  const folderNeedle = folderFilter.trim().toLowerCase();
  const visibleFolders = useMemo(
    () =>
      folderNeedle
        ? folderRows.filter((row) => row.fullPath.toLowerCase().includes(folderNeedle))
        : folderRows,
    [folderRows, folderNeedle],
  );

  return (
    <aside className="ax-board__rail">
      <button
        type="button"
        className="ax-board-rail__row"
        data-active={scope === 'all'}
        onClick={() => onSelectScope('all')}
      >
        <Inbox className="ax-board-rail__icon" size={15} />
        <span className="ax-board-rail__label">{t('sidebar.allChats')}</span>
        {total !== null && total > 0 ? <span className="ax-row-badge">{total}</span> : null}
      </button>

      <button
        type="button"
        className="ax-board-rail__row"
        data-active={scope === 'starred'}
        onClick={() => onSelectScope('starred')}
      >
        <Star className="ax-board-rail__icon" size={15} />
        <span className="ax-board-rail__label">{t('board.starred')}</span>
        {starredCount > 0 ? <span className="ax-row-badge">{starredCount}</span> : null}
      </button>

      <button
        type="button"
        className="ax-board-rail__row"
        data-active={scope === 'unfiled'}
        data-drop-active={dropTarget === 'unfiled'}
        onClick={() => onSelectScope('unfiled')}
        onDragOver={(event) => onDragOverTarget(event, 'unfiled')}
        onDragLeave={(event) => onDragLeaveTarget(event, 'unfiled')}
        onDrop={(event) => onDropOnTarget(event, null)}
      >
        <Folder className="ax-board-rail__icon" size={15} />
        <span className="ax-board-rail__label">{t('sidebar.unfiled')}</span>
        {unfiledCount > 0 ? <span className="ax-row-badge">{unfiledCount}</span> : null}
      </button>

      <div className="ax-board-rail__label-title">{t('sidebar.folders')}</div>

      {folderRows.length > 0 ? (
        <input
          className="ax-input ax-board-rail__filter"
          value={folderFilter}
          placeholder={t('board.folderFilter')}
          aria-label={t('board.folderFilter')}
          onChange={(event) => setFolderFilter(event.target.value)}
        />
      ) : null}

      <div className="ax-board-rail__folders">
        {visibleFolders.map(({ folder, parentPath, fullPath }) => {
          const active =
            typeof scope === 'object' && 'folderId' in scope && scope.folderId === folder.id;
          const count = folderCounts[folder.id] ?? 0;
          return (
            <button
              key={folder.id}
              type="button"
              className="ax-board-rail__row ax-board-rail__folder"
              data-active={active}
              data-drop-active={dropTarget === folder.id}
              style={{ '--ax-folder-color': folderColor(folder.color) } as CSSProperties}
              title={fullPath}
              onClick={() => onSelectScope({ folderId: folder.id })}
              onDragOver={(event) => onDragOverTarget(event, folder.id)}
              onDragLeave={(event) => onDragLeaveTarget(event, folder.id)}
              onDrop={(event) => onDropOnTarget(event, folder.id)}
            >
              <span
                className="ax-folder-dot ax-folder-dot--small"
                style={{ background: folderColor(folder.color) }}
              />
              <span className="ax-board-rail__path">
                {parentPath ? <span className="ax-board-rail__parent">{parentPath} / </span> : null}
                <span className="ax-board-rail__name">{folder.name}</span>
              </span>
              {count > 0 ? <span className="ax-row-badge">{count}</span> : null}
            </button>
          );
        })}

        {folderRows.length > 0 && visibleFolders.length === 0 ? (
          <div className="ax-board-rail__empty">{t('board.noFolders')}</div>
        ) : null}

        {folderRows.length === 0 ? (
          <div className="ax-board-rail__empty">
            {t('sidebar.emptyFolders')}
            <br />
            {t('sidebar.emptyHint')}
          </div>
        ) : null}
      </div>

      {projects.length > 0 ? (
        <div className="ax-board-rail__projects" aria-label={t('board.projects')}>
          <div className="ax-board-rail__label-title ax-board-rail__label-title--projects">
            <span>{t('board.projects')}</span>
            <span
              className="ax-board-rail__lock"
              title={t('sidebar.projectsReadOnly')}
              aria-label={t('sidebar.projectsReadOnly')}
            >
              <Lock size={11} />
            </span>
          </div>
          <div className="ax-board-rail__folders">
            {projects.map((project) => {
              const active =
                typeof scope === 'object' && 'projectId' in scope && scope.projectId === project.id;
              const count = projectCounts[project.id] ?? 0;
              return (
                <button
                  key={project.id}
                  type="button"
                  className="ax-board-rail__row ax-board-rail__project"
                  data-active={active}
                  title={project.name}
                  onClick={() => onSelectScope({ projectId: project.id })}
                >
                  <FolderKanban className="ax-board-rail__icon" size={14} />
                  <span className="ax-board-rail__label">{project.name}</span>
                  {count > 0 ? <span className="ax-row-badge">{count}</span> : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </aside>
  );
}
