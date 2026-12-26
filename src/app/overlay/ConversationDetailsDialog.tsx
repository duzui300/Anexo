import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, ExternalLink, X } from 'lucide-react';
import { buildConversationPath, buildConversationUrl } from '@/chatgpt/origin';
import { useProjects } from '@/features/conversations/hooks';
import { getLocale, t } from '@/i18n';
import { useDbStore } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import type { ConversationSummary } from '@/types/chatgpt';
import { useDialogFocus } from '@/ui/use-dialog-focus';

function formatTimestamp(value: number | null): string {
  if (value === null) return t('details.unknown');
  try {
    return new Intl.DateTimeFormat(getLocale(), {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(value);
  } catch {
    return t('details.unknown');
  }
}

function safeConversationUrl(conversationId: string): string | null {
  try {
    return buildConversationUrl(conversationId);
  } catch {
    try {
      return buildConversationPath(conversationId);
    } catch {
      return null;
    }
  }
}

function safeConversationPath(conversationId: string): string | null {
  try {
    return buildConversationPath(conversationId);
  } catch {
    return null;
  }
}

function ConversationDetailsDialogInner({
  conversation,
  onClose,
}: {
  conversation: ConversationSummary;
  onClose: () => void;
}) {
  const db = useDbStore((state) => state.db);
  const projectsQuery = useProjects(true);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState(false);

  useDialogFocus(dialogRef, onClose, closeButtonRef);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const folderName = useMemo(() => {
    const folderId = db.conversationFolders[conversation.id];
    if (!folderId) return t('sidebar.unfiled');
    return db.folders[folderId]?.name ?? t('sidebar.unfiled');
  }, [db.conversationFolders, db.folders, conversation.id]);

  const projectName = useMemo(() => {
    if (!conversation.gizmoId) return t('details.none');
    const matched = projectsQuery.data?.find((project) => project.id === conversation.gizmoId);
    return matched?.name ?? conversation.gizmoId;
  }, [conversation.gizmoId, projectsQuery.data]);

  const noteCount = useMemo(
    () => Object.values(db.notes).filter((note) => note.conversationId === conversation.id).length,
    [db.notes, conversation.id],
  );

  const bookmarkCount = useMemo(
    () => Object.values(db.bookmarks).filter((bm) => bm.conversationId === conversation.id).length,
    [db.bookmarks, conversation.id],
  );

  const statusLabel = useMemo(() => {
    const flags: string[] = [];
    if (conversation.isStarred) flags.push(t('details.statusStarred'));
    if (conversation.isArchived) flags.push(t('details.statusArchived'));
    return flags.length > 0 ? flags.join(', ') : t('details.statusActive');
  }, [conversation.isArchived, conversation.isStarred]);

  const linkUrl = safeConversationUrl(conversation.id);
  const linkPath = safeConversationPath(conversation.id);

  const copyLink = async () => {
    if (!linkUrl) return;
    try {
      await navigator.clipboard.writeText(linkUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const openInNewTab = () => {
    if (!linkPath) return;
    window.open(linkPath, '_blank', 'noopener,noreferrer');
  };

  return (
    <div
      className="ax-backdrop ax-details-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="ax-details-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ax-details-dialog-title"
      >
        <header className="ax-details-dialog__header">
          <div className="ax-details-dialog__heading">
            <h2 id="ax-details-dialog-title" className="ax-details-dialog__title">
              {conversation.title || t('rail.untitled')}
            </h2>
            <span className="ax-details-dialog__subtitle">{t('details.title')}</span>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="ax-icon-btn"
            aria-label={t('common.close')}
            title={t('common.close')}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </header>

        <div className="ax-details-dialog__body">
          <dl className="ax-details-list">
            <div className="ax-details-list__row">
              <dt>{t('details.id')}</dt>
              <dd className="ax-details-list__mono">{conversation.id}</dd>
            </div>
            <div className="ax-details-list__row">
              <dt>{t('details.link')}</dt>
              <dd className="ax-details-list__link">
                <span>{linkUrl ?? t('details.unknown')}</span>
                {linkUrl ? (
                  <span className="ax-inline">
                    <button
                      type="button"
                      className="ax-icon-btn"
                      aria-label={copied ? t('sidebar.copied') : t('sidebar.copyLink')}
                      title={copied ? t('sidebar.copied') : t('sidebar.copyLink')}
                      onClick={() => void copyLink()}
                    >
                      <Copy size={13} />
                    </button>
                    {linkPath ? (
                      <button
                        type="button"
                        className="ax-icon-btn"
                        aria-label={t('sidebar.openInNewTab')}
                        title={t('sidebar.openInNewTab')}
                        onClick={openInNewTab}
                      >
                        <ExternalLink size={13} />
                      </button>
                    ) : null}
                  </span>
                ) : null}
              </dd>
            </div>
            <div className="ax-details-list__row">
              <dt>{t('details.created')}</dt>
              <dd>{formatTimestamp(conversation.createTime)}</dd>
            </div>
            <div className="ax-details-list__row">
              <dt>{t('details.updated')}</dt>
              <dd>{formatTimestamp(conversation.updateTime)}</dd>
            </div>
            <div className="ax-details-list__row">
              <dt>{t('details.folder')}</dt>
              <dd>{folderName}</dd>
            </div>
            <div className="ax-details-list__row">
              <dt>{t('details.project')}</dt>
              <dd>{projectName}</dd>
            </div>
            <div className="ax-details-list__row">
              <dt>{t('details.status')}</dt>
              <dd>{statusLabel}</dd>
            </div>
            <div className="ax-details-list__row">
              <dt>{t('details.notes')}</dt>
              <dd>{noteCount}</dd>
            </div>
            <div className="ax-details-list__row">
              <dt>{t('details.bookmarks')}</dt>
              <dd>{bookmarkCount}</dd>
            </div>
          </dl>
        </div>

        <footer className="ax-details-dialog__footer">
          <button type="button" className="ax-btn" onClick={onClose}>
            {t('common.close')}
          </button>
        </footer>
      </div>
    </div>
  );
}

export function ConversationDetailsDialog() {
  const conversation = useUiStore((state) => state.detailsConversation);
  const close = useUiStore((state) => state.closeConversationDetails);

  if (!conversation) return null;
  return (
    <ConversationDetailsDialogInner
      key={conversation.id}
      conversation={conversation}
      onClose={close}
    />
  );
}
