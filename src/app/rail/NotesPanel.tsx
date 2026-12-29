import { useEffect, useMemo, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { buildConversationPath } from '@/chatgpt/origin';
import { stripMarkdownToPlainText } from '@/chatgpt/text-range';
import { useCurrentConversationId } from '@/chatgpt/use-current-conversation';
import { useConversationDetail } from '@/features/conversations/hooks';
import { newId } from '@/domain/id';
import { previewText } from '@/domain/preview-text';
import { groupConversationTurns } from '@/domain/tool-steps';
import { t } from '@/i18n';
import { dispatchAndCommit } from '@/stores/actions';
import { useDbStore } from '@/stores/db-store';
import { useUiStore, type NoteTarget } from '@/stores/ui-store';
import { runRailJump } from './jump-controller';
import { setPendingJump } from './pending-jump';

const MAX_ANCHOR_RAW_LENGTH = 8_000;

function dateLabel(value: number): string {
  try {
    return new Date(value).toLocaleString();
  } catch {
    return '';
  }
}

function isConversationNote(note: {
  messageId: string | null;
  role: string;
  anchorText: string | null;
}): boolean {
  return note.messageId === null && note.role === 'unknown' && !note.anchorText?.trim();
}

export function NotesPanel() {
  const conversationId = useCurrentConversationId();
  const detail = useConversationDetail(conversationId);
  const db = useDbStore((state) => state.db);
  const noteTarget = useUiStore((state) => state.noteTarget);
  const closeNoteTarget = useUiStore((state) => state.closeNoteTarget);
  const jumpFeedback = useUiStore((state) => state.jumpFeedback);
  const clearJumpFeedback = useUiStore((state) => state.clearJumpFeedback);
  const [scope, setScope] = useState<'current' | 'all'>('current');
  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const turns = useMemo(() => groupConversationTurns(detail.data?.messages ?? []), [detail.data]);

  const target: NoteTarget | null = useMemo(() => {
    if (noteTarget) {
      return {
        ...noteTarget,
        conversationTitle: noteTarget.conversationTitle?.slice(0, 300) ?? null,
        anchorText: noteTarget.anchorText?.slice(0, 2_000) ?? null,
        previewText: noteTarget.previewText?.slice(0, 300) ?? null,
        anchorPrefix: noteTarget.anchorPrefix?.slice(0, 120),
        anchorSuffix: noteTarget.anchorSuffix?.slice(0, 120),
      };
    }
    if (!conversationId || turns.length === 0) return null;
    const lastTurn = turns[turns.length - 1]!;
    return {
      conversationId,
      conversationTitle: detail.data?.title ? detail.data.title.slice(0, 300) : null,
      messageId: lastTurn.message.id || null,
      messageIndex: lastTurn.index,
      role: lastTurn.role,
      anchorText: null,
      previewText: stripMarkdownToPlainText(
        lastTurn.message.text.slice(0, MAX_ANCHOR_RAW_LENGTH),
      ).slice(0, 300),
    };
  }, [noteTarget, conversationId, turns, detail.data]);

  useEffect(() => {
    setDraft('');
    setEditingId(null);
    setEditText('');
    setError(null);
    clearJumpFeedback();
  }, [
    conversationId,
    noteTarget?.conversationId,
    noteTarget?.messageId,
    noteTarget?.messageIndex,
    clearJumpFeedback,
  ]);

  const notes = useMemo(
    () =>
      Object.values(db.notes)
        .filter((note) => scope === 'all' || note.conversationId === conversationId)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [db.notes, scope, conversationId],
  );

  const save = async () => {
    const text = draft.trim().slice(0, 20_000);
    if (!text || !target) return;
    try {
      setError(null);
      await dispatchAndCommit({
        kind: 'note/add',
        note: {
          id: newId('note'),
          conversationId: target.conversationId,
          messageId: target.messageId,
          messageIndex: target.messageIndex,
          role: target.role,
          anchorText: target.anchorText,
          ...(target.anchorOccurrence !== undefined
            ? { anchorOccurrence: target.anchorOccurrence }
            : {}),
          ...(target.anchorPrefix !== undefined ? { anchorPrefix: target.anchorPrefix } : {}),
          ...(target.anchorSuffix !== undefined ? { anchorSuffix: target.anchorSuffix } : {}),
          text,
          conversationTitle: target.conversationTitle,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          orphaned: false,
        },
      });
      if (target.conversationId !== conversationId) {
        setScope('all');
      }
      setDraft('');
      closeNoteTarget();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    }
  };

  const saveEdit = async (id: string) => {
    const text = editText.trim().slice(0, 20_000);
    if (!text) return;
    try {
      setError(null);
      await dispatchAndCommit({ kind: 'note/update', id, patch: { text } });
      setEditingId(null);
      setEditText('');
    } catch (editError) {
      setError(editError instanceof Error ? editError.message : String(editError));
    }
  };

  const remove = async (id: string) => {
    try {
      setError(null);
      await dispatchAndCommit({ kind: 'note/remove', id });
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : String(removeError));
    }
  };

  const open = async (noteId: string) => {
    const note = db.notes[noteId];
    if (!note) return;
    if (note.conversationId === conversationId) {
      setError(null);
      if (isConversationNote(note)) {
        clearJumpFeedback();
        return;
      }
      await runRailJump({
        target: {
          messageId: note.messageId,
          index: note.messageIndex,
          total: turns.length || note.messageIndex + 1,
          preview: note.anchorText ?? '',
          role: note.role,
          ...(note.anchorText ? { anchorText: note.anchorText } : {}),
          ...(note.anchorOccurrence !== undefined
            ? { anchorOccurrence: note.anchorOccurrence }
            : {}),
          ...(note.anchorPrefix !== undefined ? { anchorPrefix: note.anchorPrefix } : {}),
          ...(note.anchorSuffix !== undefined ? { anchorSuffix: note.anchorSuffix } : {}),
        },
        conversationId,
        source: 'notes',
      });
      return;
    }
    let targetPath: string;
    try {
      targetPath = buildConversationPath(note.conversationId);
    } catch (pathError) {
      setError(pathError instanceof Error ? pathError.message : String(pathError));
      return;
    }
    setError(null);
    if (!isConversationNote(note)) {
      try {
        await setPendingJump({
          conversationId: note.conversationId,
          messageId: note.messageId,
          messageIndex: note.messageIndex,
          preview: note.anchorText ?? '',
          role: note.role,
          ...(note.anchorText ? { anchorText: note.anchorText } : {}),
          ...(note.anchorOccurrence !== undefined
            ? { anchorOccurrence: note.anchorOccurrence }
            : {}),
          ...(note.anchorPrefix !== undefined ? { anchorPrefix: note.anchorPrefix } : {}),
          ...(note.anchorSuffix !== undefined ? { anchorSuffix: note.anchorSuffix } : {}),
        });
      } catch {
        // Handoff failure should not prevent opening the target conversation.
      }
    }
    window.location.assign(targetPath);
  };

  const jumpError =
    jumpFeedback &&
    jumpFeedback.conversationId === conversationId &&
    (jumpFeedback.source === 'notes' || jumpFeedback.source === 'handoff')
      ? jumpFeedback.message
      : null;
  const visibleError = error ?? jumpError;

  return (
    <div className="ax-notes">
      <div className="ax-inline ax-rail__toolbar">
        <button
          type="button"
          className="ax-subtab"
          data-active={scope === 'current'}
          onClick={() => setScope('current')}
        >
          {t('rail.currentChat')}
        </button>
        <button
          type="button"
          className="ax-subtab"
          data-active={scope === 'all'}
          onClick={() => setScope('all')}
        >
          {t('rail.all')}
        </button>
      </div>

      {visibleError ? (
        <div className="ax-error" role="alert">
          {visibleError}
        </div>
      ) : null}

      {target ? (
        <div className="ax-note-editor">
          <div className="ax-note-editor__anchor">
            {isConversationNote(target) ? (
              <>
                <span>{t('rail.noteOnConversation')}</span>
                <span>
                  {previewText(
                    target.conversationTitle?.trim() ||
                      target.previewText?.trim() ||
                      t('rail.untitled'),
                    120,
                  )}
                </span>
              </>
            ) : (
              <>
                <span>{t('rail.noteOnMessage', { index: String(target.messageIndex + 1) })}</span>
                <span>{previewText(target.anchorText ?? target.previewText ?? '', 120)}</span>
              </>
            )}
          </div>
          <textarea
            className="ax-input ax-note-editor__input"
            rows={3}
            maxLength={20_000}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={t('rail.notesPlaceholder')}
            aria-label={t('rail.notesPlaceholder')}
          />
          <div className="ax-inline">
            <button
              type="button"
              className="ax-btn ax-btn--primary"
              disabled={!draft.trim()}
              onClick={() => void save()}
            >
              {t('rail.addNote')}
            </button>
            {noteTarget ? (
              <button type="button" className="ax-btn" onClick={closeNoteTarget}>
                {t('common.cancel')}
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="ax-empty">{t('rail.notesNoTarget')}</div>
      )}

      {notes.length === 0 ? (
        <div className="ax-empty">
          {scope === 'all' ? t('rail.notesAllEmpty') : t('rail.notesEmpty')}
        </div>
      ) : null}

      <div className="ax-outline">
        {notes.map((note) => {
          const isStaticSameChatConversationNote =
            isConversationNote(note) && note.conversationId === conversationId;
          const noteBody = (
            <>
              <span className="ax-outline-row__text">{previewText(note.text, 240)}</span>
              <span className="ax-outline-row__meta">
                {note.conversationTitle || t('rail.untitled')}
                {isConversationNote(note) ? '' : ` · #${note.messageIndex + 1}`} ·{' '}
                {dateLabel(note.updatedAt)}
              </span>
              {note.anchorText ? (
                <span className="ax-note-row__anchor">{previewText(note.anchorText, 90)}</span>
              ) : null}
              {note.orphaned ? (
                <span className="ax-note-row__orphaned" title={t('rail.noteOrphanedHint')}>
                  {t('rail.noteOrphaned')}
                </span>
              ) : null}
            </>
          );

          return (
            <div
              key={note.id}
              className="ax-note-row"
              data-orphaned={note.orphaned ? 'true' : undefined}
            >
              {editingId === note.id ? (
                <>
                  <textarea
                    className="ax-input ax-note-editor__input"
                    rows={3}
                    maxLength={20_000}
                    value={editText}
                    onChange={(event) => setEditText(event.target.value)}
                    aria-label={t('rail.notesPlaceholder')}
                  />
                  <div className="ax-inline">
                    <button
                      type="button"
                      className="ax-btn ax-btn--primary"
                      disabled={!editText.trim()}
                      onClick={() => void saveEdit(note.id)}
                    >
                      {t('common.save')}
                    </button>
                    <button
                      type="button"
                      className="ax-btn"
                      onClick={() => {
                        setEditingId(null);
                        setEditText('');
                      }}
                    >
                      {t('common.cancel')}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {isStaticSameChatConversationNote ? (
                    <div className="ax-outline-row__main ax-outline-row__main--stacked ax-outline-row__main--static">
                      {noteBody}
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="ax-outline-row__main ax-outline-row__main--stacked"
                      onClick={() => void open(note.id)}
                    >
                      {noteBody}
                    </button>
                  )}
                  <div className="ax-outline-row__actions">
                    <button
                      type="button"
                      className="ax-icon-btn"
                      title={t('rail.editNote')}
                      aria-label={t('rail.editNote')}
                      onClick={() => {
                        setEditingId(note.id);
                        setEditText(note.text);
                      }}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className="ax-icon-btn"
                      title={t('common.delete')}
                      aria-label={t('common.delete')}
                      onClick={() => void remove(note.id)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
