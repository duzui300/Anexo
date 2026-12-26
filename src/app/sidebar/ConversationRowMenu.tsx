import { useEffect, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { addOutsidePointerDownListener } from '@/app/surface-host';
import { buildConversationUrl } from '@/chatgpt/origin';
import type { Folder } from '@/data/schema';
import { folderColor } from '@/domain/folder-colors';
import { formatConversationError } from '@/features/conversations/format-conversation-error';
import { t } from '@/i18n';
import type { ConversationSummary } from '@/types/chatgpt';
import { computeFloatingMenuPlacement } from '@/ui/floating-menu-placement';
import type { ConversationExportFormat } from './use-conversation-export';

export interface ConversationRowMenuFolderOption {
  folder: Folder;
  depth: number;
}

export interface ConversationRowMenuProps {
  conversation: ConversationSummary;
  assignedId: string | null;
  folderOptions: readonly ConversationRowMenuFolderOption[];
  anchor: HTMLElement | null;
  exportEnabled: boolean;
  exporting: boolean;
  notesEnabled: boolean;
  onClose: () => void;
  onMove: (folderId: string | null) => Promise<void> | void;
  onOpenInNewTab: () => void;
  onAddNote: () => void;
  onOpenDetails: () => void;
  onToggleStar: () => void;
  onRename: () => void;
  onExport: (format: ConversationExportFormat) => Promise<void> | void;
  onArchive: () => void;
  onDelete: () => Promise<unknown>;
}

export function ConversationRowMenu({
  conversation,
  assignedId,
  folderOptions,
  anchor,
  exportEnabled,
  exporting,
  notesEnabled,
  onClose,
  onMove,
  onOpenInNewTab,
  onAddNote,
  onOpenDetails,
  onToggleStar,
  onRename,
  onExport,
  onArchive,
  onDelete,
}: ConversationRowMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const onCloseRef = useRef(onClose);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    const close = () => onCloseRef.current();
    const root = anchor?.getRootNode() ?? menuRef.current?.getRootNode();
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
    const scroller =
      anchor?.closest('.ax-conv-section') ?? menuRef.current?.closest('.ax-conv-section');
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
  }, [anchor]);

  const placement = useMemo(() => {
    if (!anchor) {
      return { top: 0, left: 0, up: false, maxHeight: 320 };
    }
    return computeFloatingMenuPlacement(
      anchor.getBoundingClientRect(),
      { width: window.innerWidth, height: window.innerHeight },
      { width: 240, flipThreshold: 300, maxHeightCap: 460, align: 'end' },
    );
  }, [anchor]);

  const copyLink = async () => {
    try {
      const url = buildConversationUrl(conversation.id);
      await navigator.clipboard.writeText(url);
      if (mountedRef.current) setCopied(true);
    } catch {
      if (mountedRef.current) setCopied(false);
    }
  };

  const removeConversation = async () => {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDelete();
      if (!mountedRef.current) return;
      setConfirmingDelete(false);
      onClose();
    } catch (error) {
      if (mountedRef.current) {
        setDeleteError(formatConversationError(error, 'sidebar.deleteFailed'));
      }
    } finally {
      if (mountedRef.current) setDeleting(false);
    }
  };

  return (
    <div
      ref={menuRef}
      className="ax-conv-menu"
      data-placement={placement.up ? 'above' : 'below'}
      style={{
        top: placement.top,
        left: placement.left,
        maxHeight: placement.maxHeight,
      }}
    >
      <div className="ax-conv-menu__label">{t('sidebar.moveTo')}</div>
      <div className="ax-conv-menu__folders">
        <button
          type="button"
          data-active={assignedId === null}
          onClick={() => {
            onClose();
            void onMove(null);
          }}
        >
          {t('sidebar.moveToUnfiled')}
        </button>
        {folderOptions.map(({ folder, depth }) => (
          <button
            key={folder.id}
            type="button"
            data-active={assignedId === folder.id}
            style={{ paddingLeft: 8 + depth * 12 }}
            onClick={() => {
              onClose();
              void onMove(folder.id);
            }}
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
          onOpenInNewTab();
          onClose();
        }}
      >
        {t('sidebar.openInNewTab')}
      </button>
      {notesEnabled ? (
        <button
          type="button"
          onClick={() => {
            onAddNote();
            onClose();
          }}
        >
          {t('sidebar.addNote')}
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => {
          onOpenDetails();
          onClose();
        }}
      >
        {t('sidebar.details')}
      </button>
      <button
        type="button"
        onClick={() => {
          onToggleStar();
          onClose();
        }}
      >
        {conversation.isStarred ? t('sidebar.unstar') : t('sidebar.star')}
      </button>
      <button
        type="button"
        onClick={() => {
          onRename();
          onClose();
        }}
      >
        {t('sidebar.renameChat')}
      </button>
      <button type="button" onClick={() => void copyLink()}>
        {copied ? t('sidebar.copied') : t('sidebar.copyLink')}
      </button>
      {exportEnabled ? (
        <>
          <button type="button" disabled={exporting} onClick={() => void onExport('md')}>
            <Download size={12} style={{ verticalAlign: 'middle' }} />
            {exporting ? t('sidebar.exporting') : t('sidebar.exportMarkdown')}
          </button>
          <button type="button" disabled={exporting} onClick={() => void onExport('html')}>
            <Download size={12} style={{ verticalAlign: 'middle' }} />
            {exporting ? t('sidebar.exporting') : t('sidebar.exportHtml')}
          </button>
          <button type="button" disabled={exporting} onClick={() => void onExport('pdf')}>
            <Download size={12} style={{ verticalAlign: 'middle' }} />
            {exporting ? t('sidebar.exporting') : t('sidebar.exportPdf')}
          </button>
        </>
      ) : null}
      <button
        type="button"
        onClick={() => {
          onArchive();
          onClose();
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
              disabled={deleting}
              onClick={() => void removeConversation()}
            >
              {deleting ? t('sidebar.deleting') : t('common.delete')}
            </button>
            <button
              type="button"
              className="ax-btn"
              disabled={deleting}
              onClick={() => setConfirmingDelete(false)}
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
            setConfirmingDelete(true);
          }}
        >
          {t('sidebar.deleteChat')}
        </button>
      )}
    </div>
  );
}
