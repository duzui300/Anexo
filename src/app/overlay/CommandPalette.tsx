import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  BookOpen,
  Bookmark,
  CornerDownLeft,
  Download,
  Folder,
  FolderTree,
  KeyRound,
  LayoutGrid,
  Lightbulb,
  Link2,
  Map as MapIcon,
  MessageSquare,
  Plus,
  Search,
  Settings,
  Sparkles,
  StickyNote,
  type LucideIcon,
} from 'lucide-react';
import { captureComposerSelection, insertComposerText } from '@/chatgpt/composer';
import { buildConversationPath, buildConversationUrl } from '@/chatgpt/origin';
import { useCurrentConversationId } from '@/chatgpt/use-current-conversation';
import type { UiSettings } from '@/data/schema';
import { mergeConversationSummaries } from '@/domain/conversation-list';
import { rankByQuery } from '@/domain/command-search';
import {
  isBoardAvailable,
  isOrganizerAvailable,
  isRailTabAvailable,
} from '@/domain/feature-capabilities';
import { buildFolderTree, flattenFolderTree } from '@/domain/folder-tree';
import { extractPromptVariables } from '@/domain/prompt-variables';
import {
  conversationItems,
  useConversationIndex,
  useConversationSearch,
} from '@/features/conversations/hooks';
import { useDebouncedValue } from '@/features/conversations/use-debounced-value';
import { t, type MessageKey } from '@/i18n';
import { request } from '@/platform/messaging';
import { updateSettings } from '@/stores/actions';
import { useDbStore, useSettings } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import { useDialogFocus } from '@/ui/use-dialog-focus';
import { useConversationExport } from '../sidebar/use-conversation-export';

type PaletteGroupKey = 'action' | 'conversation' | 'folder' | 'prompt';

interface PaletteEntry {
  id: string;
  group: PaletteGroupKey;
  label: string;
  hint?: string;
  icon: LucideIcon;
  run: () => boolean | void;
}

interface PaletteGroup {
  key: PaletteGroupKey;
  title: string;
  items: PaletteEntry[];
}

const GROUP_TITLES: Record<PaletteGroupKey, MessageKey> = {
  action: 'palette.actions',
  conversation: 'palette.chats',
  folder: 'palette.folders',
  prompt: 'palette.prompts',
};

export function CommandPalette() {
  const close = useUiStore((state) => state.closePalette);
  const openCommandCenter = useUiStore((state) => state.openCommandCenter);
  const openBoard = useUiStore((state) => state.openBoard);
  const requestOrganizer = useUiStore((state) => state.requestOrganizer);
  const openPromptVariables = useUiStore((state) => state.openPromptVariables);
  const settings = useSettings();
  const db = useDbStore((state) => state.db);
  const currentConversationId = useCurrentConversationId();
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query.trim(), 200);
  const [active, setActive] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const { exportingId, exportNotice, exportConversation } = useConversationExport({
    onExportSuccess: close,
  });
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const initialModalsRef = useRef({
    commandCenterOpen: useUiStore.getState().commandCenterOpen,
    boardOpen: useUiStore.getState().boardOpen,
    optimizerOpen: useUiStore.getState().optimizerOpen,
    promptPaletteOpen: useUiStore.getState().promptPaletteOpen,
    pendingPrompt: Boolean(useUiStore.getState().pendingPrompt),
  });

  const index = useConversationIndex(true);
  const indexItems = useMemo(() => conversationItems(index.data), [index.data]);
  const serverSearch = useConversationSearch(debouncedQuery.length >= 2 ? debouncedQuery : '');
  const serverItems = useMemo(() => conversationItems(serverSearch.data), [serverSearch.data]);

  useDialogFocus(dialogRef, close, inputRef, undefined, () => {
    const ui = useUiStore.getState();
    const initial = initialModalsRef.current;
    return !(
      (!initial.commandCenterOpen && ui.commandCenterOpen) ||
      (!initial.boardOpen && ui.boardOpen) ||
      (!initial.optimizerOpen && ui.optimizerOpen) ||
      (!initial.promptPaletteOpen && ui.promptPaletteOpen) ||
      (!initial.pendingPrompt && Boolean(ui.pendingPrompt))
    );
  });

  useEffect(() => {
    setActive(0);
  }, [debouncedQuery, query]);

  const actions = useMemo(() => {
    const list: PaletteEntry[] = [];
    const push = (entry: Omit<PaletteEntry, 'group'>) => list.push({ ...entry, group: 'action' });

    if (isOrganizerAvailable(settings.features)) {
      push({
        id: 'action-organizer',
        label: t('palette.openOrganizer'),
        icon: FolderTree,
        run: () => requestOrganizer('all'),
      });
    }
    if (isBoardAvailable(settings.features)) {
      push({
        id: 'action-board',
        label: t('sidebar.openBoard'),
        icon: LayoutGrid,
        run: () => openBoard(),
      });
    }
    push({
      id: 'action-command-center',
      label: t('settings.title'),
      icon: Settings,
      run: () => openCommandCenter(),
    });
    if (settings.features.promptLibrary) {
      push({
        id: 'action-library',
        label: t('settings.library'),
        icon: BookOpen,
        run: () => openCommandCenter('library'),
      });
    }
    push({
      id: 'action-options',
      label: t('palette.openSettings'),
      icon: KeyRound,
      run: () => {
        void request({ type: 'ui:openOptions' }).catch(() => {});
      },
    });
    push({
      id: 'action-new-chat',
      label: t('palette.newChat'),
      icon: Plus,
      run: () => window.location.assign('/'),
    });

    const rail = (id: string, label: string, icon: LucideIcon, tab: UiSettings['railTab']) => {
      if (!isRailTabAvailable(settings.features, tab)) return;
      push({
        id,
        label,
        icon,
        run: () => {
          void updateSettings({ ui: { railTab: tab, railOpen: true } }).catch(() => {});
        },
      });
    };
    rail('action-minimap', t('rail.minimap'), MapIcon, 'minimap');
    rail('action-bookmarks', t('rail.bookmarks'), Bookmark, 'bookmarks');
    rail('action-notes', t('rail.notes'), StickyNote, 'notes');
    rail('action-side-chat', t('rail.sideChat'), MessageSquare, 'sideChat');
    rail('action-followups', t('rail.followups'), Lightbulb, 'followups');

    if (currentConversationId) {
      push({
        id: 'action-copy-link',
        label: t('palette.copyLink'),
        icon: Link2,
        run: () => {
          let url: string;
          try {
            url = buildConversationUrl(currentConversationId);
          } catch (urlError) {
            setNotice(urlError instanceof Error ? urlError.message : String(urlError));
            return false;
          }
          void navigator.clipboard.writeText(url).catch(() => {});
        },
      });
      if (settings.features.export) {
        push({
          id: 'action-export-md',
          label: t('palette.exportMarkdown'),
          icon: Download,
          run: () => {
            void exportConversation(currentConversationId, 'md');
            return false;
          },
        });
        push({
          id: 'action-export-html',
          label: t('palette.exportHtml'),
          icon: Download,
          run: () => {
            void exportConversation(currentConversationId, 'html');
            return false;
          },
        });
        push({
          id: 'action-export-pdf',
          label: t('palette.exportPdf'),
          icon: Download,
          run: () => {
            void exportConversation(currentConversationId, 'pdf');
            return false;
          },
        });
      }
    }

    return list;
  }, [
    currentConversationId,
    exportConversation,
    openBoard,
    openCommandCenter,
    requestOrganizer,
    settings.features,
  ]);

  const chatEntries = useMemo(() => {
    const immediate = query.trim();
    const pending = immediate !== debouncedQuery;
    const needle = (pending ? immediate : debouncedQuery).toLowerCase();
    const localMatches = needle
      ? indexItems.filter((conversation) => conversation.title.toLowerCase().includes(needle))
      : indexItems.slice(0, 6);
    // While the query is still settling, show local title matches immediately.
    // Server results can match message content, not the title, so once they
    // arrive they are kept without title filtering.
    const source = pending
      ? localMatches
      : needle
        ? mergeConversationSummaries(serverItems, localMatches)
        : localMatches;
    return source.map<PaletteEntry>((conversation) => ({
      id: `chat:${conversation.id}`,
      group: 'conversation',
      label: conversation.title,
      hint: conversation.isStarred ? '★' : undefined,
      icon: MessageSquare,
      run: () => {
        if (conversation.id === currentConversationId) return;
        let targetPath: string;
        try {
          targetPath = buildConversationPath(conversation.id);
        } catch (pathError) {
          setNotice(pathError instanceof Error ? pathError.message : String(pathError));
          return false;
        }
        window.location.assign(targetPath);
      },
    }));
  }, [currentConversationId, debouncedQuery, indexItems, query, serverItems]);

  const folderEntries = useMemo(() => {
    if (!isOrganizerAvailable(settings.features)) return [];
    const flattened = flattenFolderTree(buildFolderTree(db.folders), new Set());
    const names = new Map(Object.values(db.folders).map((folder) => [folder.id, folder.name]));
    const pathFor = (id: string): string => {
      const parts: string[] = [];
      const seen = new Set<string>([id]);
      let current = db.folders[id];
      while (current) {
        const parentId = current.parentId;
        if (!parentId || seen.has(parentId)) break;
        const parentName = names.get(parentId);
        if (!parentName) break;
        parts.unshift(parentName);
        seen.add(parentId);
        current = db.folders[parentId];
      }
      return parts.join(' / ');
    };

    const entries: PaletteEntry[] = [
      {
        id: 'folder:all',
        group: 'folder',
        label: t('sidebar.allChats'),
        icon: Folder,
        run: () => requestOrganizer('all'),
      },
      {
        id: 'folder:unfiled',
        group: 'folder',
        label: t('sidebar.unfiled'),
        icon: Folder,
        run: () => requestOrganizer('unfiled'),
      },
    ];
    for (const { folder, depth } of flattened) {
      entries.push({
        id: `folder:${folder.id}`,
        group: 'folder',
        label: folder.name,
        hint: depth > 0 ? pathFor(folder.id) : undefined,
        icon: Folder,
        run: () => requestOrganizer(folder.id),
      });
    }
    return entries;
  }, [db.folders, requestOrganizer, settings.features]);

  const promptEntries = useMemo(() => {
    if (!settings.features.promptLibrary) return [];
    return Object.values(db.prompts).map<PaletteEntry>((prompt) => ({
      id: `prompt:${prompt.id}`,
      group: 'prompt',
      label: prompt.label,
      hint: prompt.content.replace(/\s+/g, ' ').slice(0, 90),
      icon: Sparkles,
      run: () => {
        if (extractPromptVariables(prompt.content).length > 0) {
          openPromptVariables(prompt);
          return;
        }
        if (insertComposerText(prompt.content)) return;
        setNotice(t('palette.noComposer'));
        return false;
      },
    }));
  }, [db.prompts, openPromptVariables, settings.features.promptLibrary]);

  const groups = useMemo(() => {
    const byGroup: PaletteGroup[] = [
      {
        key: 'action',
        title: t(GROUP_TITLES.action),
        items: rankByQuery(actions, query),
      },
      {
        key: 'conversation',
        title: t(GROUP_TITLES.conversation),
        items: chatEntries.slice(0, debouncedQuery ? 8 : 6),
      },
      {
        key: 'folder',
        title: t(GROUP_TITLES.folder),
        items: rankByQuery(folderEntries, query).slice(0, 8),
      },
      {
        key: 'prompt',
        title: t(GROUP_TITLES.prompt),
        items: rankByQuery(promptEntries, query).slice(0, debouncedQuery ? 8 : 4),
      },
    ];
    return byGroup.filter((group) => group.items.length > 0);
  }, [actions, chatEntries, debouncedQuery, folderEntries, promptEntries, query]);

  const entries = useMemo(() => groups.flatMap((group) => group.items), [groups]);

  useEffect(() => {
    if (active >= entries.length) setActive(Math.max(0, entries.length - 1));
  }, [active, entries.length]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-palette-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (entry: PaletteEntry | undefined) => {
    if (!entry) return;
    setNotice(null);
    const keepOpen = entry.run() === false;
    if (!keepOpen) close();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      if (event.defaultPrevented) return;
      event.preventDefault();
      close();
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((current) => Math.min(Math.max(0, entries.length - 1), current + 1));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((current) => Math.max(0, current - 1));
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      setActive(0);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      setActive(Math.max(0, entries.length - 1));
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      choose(entries[active]);
    }
  };

  let flatIndex = 0;

  return (
    <div
      className="ax-backdrop ax-palette-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        ref={dialogRef}
        className="ax-palette"
        role="dialog"
        aria-modal="true"
        aria-label={t('palette.title')}
      >
        <div className="ax-palette__search">
          <Search size={17} />
          <input
            ref={inputRef}
            className="ax-input"
            role="combobox"
            aria-expanded="true"
            aria-controls="ax-palette-list"
            aria-autocomplete="list"
            aria-activedescendant={
              entries[active] ? `ax-palette-item-${entries[active]!.id}` : undefined
            }
            value={query}
            placeholder={t('palette.placeholder')}
            aria-label={t('palette.placeholder')}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
          />
          {serverSearch.isFetching && debouncedQuery ? (
            <span className="ax-palette__status">{t('palette.searching')}</span>
          ) : null}
        </div>

        <div ref={listRef} id="ax-palette-list" className="ax-palette__list" role="listbox">
          {groups.length === 0 ? <div className="ax-empty">{t('palette.empty')}</div> : null}
          {groups.map((group) => (
            <div
              key={group.key}
              className="ax-palette__group"
              role="group"
              aria-label={group.title}
            >
              <div className="ax-palette__group-title">{group.title}</div>
              {group.items.map((entry) => {
                const index = flatIndex;
                flatIndex += 1;
                const Icon = entry.icon;
                const selected = index === active;
                return (
                  <button
                    key={entry.id}
                    id={`ax-palette-item-${entry.id}`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={selected}
                    data-palette-index={index}
                    data-active={selected}
                    className="ax-palette__item"
                    onMouseEnter={() => setActive(index)}
                    onClick={() => choose(entry)}
                  >
                    <span className="ax-palette__icon">
                      <Icon size={15} />
                    </span>
                    <span className="ax-palette__text">
                      <span className="ax-palette__label">{entry.label}</span>
                      {entry.hint ? <span className="ax-palette__hint">{entry.hint}</span> : null}
                    </span>
                    {selected ? (
                      <span className="ax-palette__enter">
                        <CornerDownLeft size={13} />
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <div className="ax-palette__footer">
          <span>
            {exportingId ? t('sidebar.exporting') : (exportNotice ?? notice ?? t('palette.hint'))}
          </span>
        </div>
      </div>
    </div>
  );
}

export function CommandPaletteShortcut() {
  const openPalette = useUiStore((state) => state.openPalette);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey) return;
      if (event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      captureComposerSelection();
      openPalette();
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [openPalette]);

  return null;
}
