import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotesPanel } from '@/app/rail/NotesPanel';
import type { JumpOutcome } from '@/app/rail/jump';
import { setLocale } from '@/i18n';
import { useUiStore } from '@/stores/ui-store';
import { makeNote, resetUiStore, seedDbStore } from '../helpers/test-harness';

const mocks = vi.hoisted(() => ({
  currentConversationId: 'conv-1' as string | null,
  messages: [
    { id: 'm1', role: 'user', text: 'How do retries work?', createTime: null },
    { id: 'm2', role: 'assistant', text: 'Retries use exponential backoff.', createTime: null },
  ] as Array<{ id: string; role: string; text: string; createTime: number | null }>,
  dispatchAndCommit: vi.fn(async (_cmd?: unknown) => {}),
  jumpToMessage: vi.fn(async (_target?: unknown): Promise<JumpOutcome> => 'found'),
  setPendingJump: vi.fn(async (_payload?: unknown) => {}),
}));

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => mocks.currentConversationId,
}));

vi.mock('@/features/conversations/hooks', () => ({
  useConversationDetail: () => ({
    data: mocks.currentConversationId
      ? {
          id: mocks.currentConversationId,
          title: 'Retry Design',
          messages: mocks.messages,
          createTime: null,
          updateTime: null,
        }
      : undefined,
    isLoading: false,
    error: null,
  }),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: (cmd: unknown) => mocks.dispatchAndCommit(cmd),
}));

vi.mock('@/app/rail/jump', () => ({
  jumpToMessage: (target: unknown) => mocks.jumpToMessage(target),
}));

vi.mock('@/app/rail/pending-jump', () => ({
  setPendingJump: (payload: unknown) => mocks.setPendingJump(payload),
}));

vi.mock('wxt/browser', async () => {
  const { createBrowserMock } = await import('../helpers/test-harness');
  return { browser: createBrowserMock() };
});

const originalLocation = window.location;
let assignMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mocks.currentConversationId = 'conv-1';
  mocks.messages = [
    { id: 'm1', role: 'user', text: 'How do retries work?', createTime: null },
    { id: 'm2', role: 'assistant', text: 'Retries use exponential backoff.', createTime: null },
  ];
  mocks.dispatchAndCommit.mockReset().mockResolvedValue(undefined);
  mocks.jumpToMessage.mockReset().mockResolvedValue('found');
  mocks.setPendingJump.mockReset().mockResolvedValue(undefined);
  setLocale('en');
  assignMock = vi.fn();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...originalLocation, assign: assignMock },
  });
  seedDbStore();
  resetUiStore();
});

afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: originalLocation,
  });
});

describe('NotesPanel', () => {
  it('shows the no-target state when no conversation messages exist', () => {
    mocks.currentConversationId = null;
    mocks.messages = [];

    render(<NotesPanel />);

    expect(screen.getByText('Open a chat with messages to add a note.')).toBeInTheDocument();
    expect(screen.getByText('No notes yet. Add one above.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText('No notes yet.')).toBeInTheDocument();
  });

  it('creates a note anchored to the latest message and supports explicit noteTarget cancellation', async () => {
    resetUiStore({
      noteTarget: {
        conversationId: 'conv-1',
        conversationTitle: 'Retry Design',
        messageId: 'm1',
        messageIndex: 0,
        role: 'user',
        anchorText: 'How do retries work?',
      },
    });

    render(<NotesPanel />);

    expect(screen.getByText('Note on message #1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();

    const textarea = screen.getByRole('textbox', { name: 'New note…' });
    const addButton = screen.getByRole('button', { name: 'Add note' });
    expect(addButton).toBeDisabled();

    fireEvent.change(textarea, { target: { value: 'Check jitter bounds' } });
    expect(addButton).toBeEnabled();
    fireEvent.click(addButton);

    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
        kind: 'note/add',
        note: expect.objectContaining({
          conversationId: 'conv-1',
          messageId: 'm1',
          messageIndex: 0,
          role: 'user',
          anchorText: 'How do retries work?',
          text: 'Check jitter bounds',
          orphaned: false,
        }),
      });
    });

    expect(useUiStore.getState().noteTarget).toBeNull();
    expect(screen.getByText('Note on message #2')).toBeInTheDocument();
  });

  it('edits and deletes existing notes and displays errors on failure', async () => {
    seedDbStore((db) => {
      db.notes.n1 = makeNote({
        id: 'n1',
        conversationId: 'conv-1',
        messageId: 'm2',
        messageIndex: 1,
        text: 'Initial note text',
        anchorText: 'Retries use exponential backoff.',
        updatedAt: 2_000,
      });
    });

    render(<NotesPanel />);

    expect(screen.getByText('Initial note text')).toBeInTheDocument();

    // Enter edit mode, cancel, then edit again and save
    fireEvent.click(screen.getByRole('button', { name: 'Edit note' }));
    const editBoxes = screen.getAllByRole('textbox', { name: 'New note…' });
    const editTextarea = editBoxes[editBoxes.length - 1]!;
    fireEvent.change(editTextarea, { target: { value: 'Temporary edit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Initial note text')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Edit note' }));
    const editBoxes2 = screen.getAllByRole('textbox', { name: 'New note…' });
    fireEvent.change(editBoxes2[editBoxes2.length - 1]!, {
      target: { value: 'Updated note text' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
        kind: 'note/update',
        id: 'n1',
        patch: { text: 'Updated note text' },
      });
    });

    // Delete note
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
        kind: 'note/remove',
        id: 'n1',
      });
    });

    // Surface error when remove rejects
    mocks.dispatchAndCommit.mockRejectedValueOnce(new Error('Cannot remove note'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Cannot remove note')).toBeInTheDocument();
  });

  it('jumps directly for same-conversation notes and stores pending jump for cross-conversation notes', async () => {
    seedDbStore((db) => {
      db.notes.localNote = makeNote({
        id: 'localNote',
        conversationId: 'conv-1',
        messageId: 'm2',
        messageIndex: 1,
        role: 'assistant',
        text: 'Local note',
        anchorText: 'Retries use exponential backoff.',
        updatedAt: 2_000,
      });
      db.notes.remoteNote = makeNote({
        id: 'remoteNote',
        conversationId: 'conv-2',
        messageId: 'm9',
        messageIndex: 4,
        role: 'user',
        text: 'Remote note',
        anchorText: 'Remote anchor',
        conversationTitle: null,
        updatedAt: 3_000,
      });
    });

    render(<NotesPanel />);

    // Same conversation jump
    fireEvent.click(screen.getByText('Local note'));
    await waitFor(() => {
      expect(mocks.jumpToMessage).toHaveBeenCalledWith({
        messageId: 'm2',
        index: 1,
        total: 2,
        preview: 'Retries use exponential backoff.',
        role: 'assistant',
      });
    });

    // Switch to All scope and open remote note
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText('Remote note')).toBeInTheDocument();
    expect(screen.getByText(/Untitled/)).toBeInTheDocument();

    fireEvent.click(screen.getByText('Remote note'));
    await waitFor(() => {
      expect(mocks.setPendingJump).toHaveBeenCalledWith({
        conversationId: 'conv-2',
        messageId: 'm9',
        messageIndex: 4,
        preview: 'Remote anchor',
        role: 'user',
      });
      expect(assignMock).toHaveBeenCalledWith('/c/conv-2');
    });

    // Still navigates even if setPendingJump throws
    mocks.setPendingJump.mockRejectedValueOnce(new Error('storage blocked'));
    assignMock.mockClear();
    fireEvent.click(screen.getByText('Remote note'));
    await waitFor(() => {
      expect(assignMock).toHaveBeenCalledWith('/c/conv-2');
    });
  });

  it('aborts navigation and shows an error for notes with an unsafe conversationId', async () => {
    seedDbStore((db) => {
      db.notes.nBad = makeNote({
        id: 'nBad',
        conversationId: '../auth/logout',
        text: 'Crafted note',
      });
    });

    render(<NotesPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    fireEvent.click(screen.getByText('Crafted note'));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Invalid conversation ID/);
    expect(mocks.setPendingJump).not.toHaveBeenCalled();
    expect(assignMock).not.toHaveBeenCalled();
  });

  it('strips Markdown for default turn preview while saving anchorText as null', async () => {
    mocks.messages = [
      { id: 'm1', role: 'user', text: 'Explain the API', createTime: null },
      {
        id: 'm2',
        role: 'assistant',
        text: '## **Overview**\nCall `applyNoteHighlights(doc)` from [the guide](https://example.com).',
        createTime: null,
      },
    ];

    render(<NotesPanel />);

    expect(
      screen.getByText('Overview Call applyNoteHighlights(doc) from the guide.'),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox', { name: 'New note…' }), {
      target: { value: 'Key API detail' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));

    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
        kind: 'note/add',
        note: expect.objectContaining({
          anchorText: null,
          text: 'Key API detail',
        }),
      });
    });
  });

  it('bounds very large malformed messages quickly when computing default turn preview', async () => {
    const hugeMalformed = `## **Heading**\n${'word '.repeat(500)}${'!['.repeat(25_000)}`;
    mocks.messages = [
      { id: 'm1', role: 'user', text: 'Summarize', createTime: null },
      { id: 'm2', role: 'assistant', text: hugeMalformed, createTime: null },
    ];

    const start = performance.now();
    render(<NotesPanel />);
    const elapsedMs = performance.now() - start;

    expect(elapsedMs).toBeLessThan(250);

    fireEvent.change(screen.getByRole('textbox', { name: 'New note…' }), {
      target: { value: 'Bounded anchor note' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));

    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
        kind: 'note/add',
        note: expect.objectContaining({
          anchorText: null,
          text: 'Bounded anchor note',
        }),
      });
    });
  });

  it('renders an orphaned badge when note.orphaned is true and passes occurrence metadata on jump', async () => {
    seedDbStore((db) => {
      db.notes.nOrphan = makeNote({
        id: 'nOrphan',
        conversationId: 'conv-1',
        messageId: 'm2',
        messageIndex: 1,
        role: 'assistant',
        text: 'Stale anchored note',
        anchorText: 'removed snippet',
        anchorOccurrence: 2,
        anchorPrefix: 'before',
        anchorSuffix: 'after',
        orphaned: true,
      });
    });

    render(<NotesPanel />);

    expect(screen.getByText('Anchor not found')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Stale anchored note'));
    await waitFor(() => {
      expect(mocks.jumpToMessage).toHaveBeenCalledWith({
        messageId: 'm2',
        index: 1,
        total: 2,
        preview: 'removed snippet',
        role: 'assistant',
        anchorOccurrence: 2,
        anchorPrefix: 'before',
        anchorSuffix: 'after',
      });
    });
  });

  it('keeps an explicit noteTarget editable even when its conversationId differs from the active chat', async () => {
    mocks.currentConversationId = 'conv-1';
    resetUiStore({
      noteTarget: {
        conversationId: 'conv-other',
        conversationTitle: 'Other Chat',
        messageId: null,
        messageIndex: 0,
        role: 'unknown',
        anchorText: null,
        previewText: 'Other Chat',
      },
    });

    render(<NotesPanel />);

    expect(screen.getByText('Other Chat')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'New note…' }), {
      target: { value: 'Follow-up note for other chat' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));

    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
        kind: 'note/add',
        note: expect.objectContaining({
          conversationId: 'conv-other',
          conversationTitle: 'Other Chat',
          messageId: null,
          messageIndex: 0,
          role: 'unknown',
          anchorText: null,
          text: 'Follow-up note for other chat',
        }),
      });
    });
  });

  it('shows localized error banner when a same-chat note jump fails and clears it on success', async () => {
    seedDbStore((db) => {
      db.notes.n1 = makeNote({
        id: 'n1',
        conversationId: 'conv-1',
        messageId: 'm2',
        messageIndex: 1,
        text: 'Unreachable note',
        anchorText: 'Missing anchor',
      });
    });

    render(<NotesPanel />);

    mocks.jumpToMessage.mockResolvedValueOnce('not_found');
    fireEvent.click(screen.getByText('Unreachable note'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not locate that message in this conversation.',
    );

    setLocale('zh-CN');
    mocks.jumpToMessage.mockResolvedValueOnce('not_found');
    fireEvent.click(screen.getByText('Unreachable note'));
    expect(await screen.findByRole('alert')).toHaveTextContent('无法在当前会话中定位到该消息。');

    mocks.jumpToMessage.mockResolvedValueOnce('found');
    fireEvent.click(screen.getByText('Unreachable note'));
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });
});
