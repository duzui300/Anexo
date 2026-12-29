import type { RefObject } from 'react';
import { Bookmark, CheckSquare, Search, Sparkles, Square, StickyNote, X } from 'lucide-react';
import type { BoardScopeTitleLabels } from '@/domain/session-board';
import { t } from '@/i18n';
import { AnexoMark } from '@/ui/AnexoMark';

export function getBoardScopeLabels(): BoardScopeTitleLabels {
  return {
    all: t('sidebar.allChats'),
    starred: t('board.starred'),
    unfiled: t('sidebar.unfiled'),
    projects: t('board.projects'),
  };
}

export interface SessionBoardHeaderProps {
  searchRef: RefObject<HTMLInputElement | null>;
  query: string;
  isSearching: boolean;
  aiOpen: boolean;
  closeDisabled?: boolean;
  onQueryChange: (value: string) => void;
  onToggleAi: () => void;
  onClose: () => void;
}

export function SessionBoardHeader({
  searchRef,
  query,
  isSearching,
  aiOpen,
  closeDisabled = false,
  onQueryChange,
  onToggleAi,
  onClose,
}: SessionBoardHeaderProps) {
  return (
    <header className="ax-board__header">
      <div className="ax-board__brand">
        <AnexoMark size={26} />
        <h2 id="ax-board-title" className="ax-board__title">
          {t('board.title')}
        </h2>
      </div>
      <div className="ax-board__search">
        <Search className="ax-board__search-icon" size={15} />
        <input
          ref={searchRef}
          className="ax-input ax-board__search-input"
          value={query}
          placeholder={t('board.search')}
          aria-label={t('board.search')}
          onChange={(event) => onQueryChange(event.target.value)}
        />
      </div>
      {isSearching ? <span className="ax-board__search-status">{t('board.searching')}</span> : null}
      <span className="ax-spacer" />
      <button
        type="button"
        className="ax-board-chip ax-board-ai-toggle"
        data-active={aiOpen}
        aria-pressed={aiOpen}
        onClick={onToggleAi}
      >
        <Sparkles size={14} />
        {t('boardAi.title')}
      </button>
      <button
        type="button"
        className="ax-icon-btn"
        aria-label={t('common.close')}
        title={t('common.close')}
        disabled={closeDisabled}
        onClick={onClose}
      >
        <X size={18} />
      </button>
    </header>
  );
}

export interface SessionBoardToolbarProps {
  scopeTitle: string;
  visibleCount: number;
  features: { notes: boolean; bookmarks: boolean; bulk: boolean };
  notesOnly: boolean;
  bookmarksOnly: boolean;
  hasActiveFilters: boolean;
  selectionActive: boolean;
  notice?: { text: string; error: boolean } | null;
  searchQuery?: string;
  onToggleNotesOnly: () => void;
  onToggleBookmarksOnly: () => void;
  onClearFilters: () => void;
  onToggleSelectMode: () => void;
}

export function SessionBoardToolbar({
  scopeTitle,
  visibleCount,
  features,
  notesOnly,
  bookmarksOnly,
  hasActiveFilters,
  selectionActive,
  notice = null,
  searchQuery = '',
  onToggleNotesOnly,
  onToggleBookmarksOnly,
  onClearFilters,
  onToggleSelectMode,
}: SessionBoardToolbarProps) {
  return (
    <>
      <div className="ax-board-main__toolbar">
        <div className="ax-board-main__scope">
          <h3 className="ax-board-main__title" title={scopeTitle}>
            {scopeTitle}
          </h3>
          <span className="ax-badge">{visibleCount}</span>
        </div>
        <div className="ax-board-main__filters">
          {features.notes ? (
            <button
              type="button"
              className="ax-board-chip"
              data-active={notesOnly}
              aria-pressed={notesOnly}
              onClick={onToggleNotesOnly}
            >
              <StickyNote size={13} />
              {t('board.notes')}
            </button>
          ) : null}
          {features.bookmarks ? (
            <button
              type="button"
              className="ax-board-chip"
              data-active={bookmarksOnly}
              aria-pressed={bookmarksOnly}
              onClick={onToggleBookmarksOnly}
            >
              <Bookmark size={13} />
              {t('board.bookmarks')}
            </button>
          ) : null}
          {hasActiveFilters ? (
            <button type="button" className="ax-board-clear" onClick={onClearFilters}>
              {t('board.clearFilters')}
            </button>
          ) : null}
          {features.bulk ? (
            <button
              type="button"
              className="ax-icon-btn ax-board-main__select"
              title={selectionActive ? t('sidebar.cancelSelect') : t('sidebar.select')}
              aria-label={selectionActive ? t('sidebar.cancelSelect') : t('sidebar.select')}
              aria-pressed={selectionActive}
              onClick={onToggleSelectMode}
            >
              {selectionActive ? <CheckSquare size={15} /> : <Square size={15} />}
            </button>
          ) : null}
        </div>
      </div>
      {notice ? (
        <div className="ax-board__notice" data-error={notice.error}>
          {notice.text}
        </div>
      ) : null}
      {searchQuery ? (
        <div className="ax-board__search-note">
          {t('sidebar.searchResults', { query: searchQuery })}
        </div>
      ) : null}
    </>
  );
}
