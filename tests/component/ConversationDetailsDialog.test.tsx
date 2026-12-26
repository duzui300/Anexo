import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationDetailsDialog } from '@/app/overlay/ConversationDetailsDialog';
import { setLocale } from '@/i18n';
import { useUiStore } from '@/stores/ui-store';
import type { ConversationSummary } from '@/types/chatgpt';
import {
  makeBookmark,
  makeFolder,
  makeNote,
  resetUiStore,
  seedDbStore,
} from '../helpers/test-harness';

const mocks = vi.hoisted(() => ({
  projects: [{ id: 'g-1', name: 'Apollo' }] as Array<{ id: string; name: string }>,
}));

vi.mock('@/features/conversations/hooks', () => ({
  useProjects: () => ({
    data: mocks.projects,
    isLoading: false,
    error: null,
  }),
}));

const originalLocation = window.location;

beforeEach(() => {
  setLocale('en');
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...originalLocation, origin: 'https://chatgpt.com' },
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

describe('ConversationDetailsDialog', () => {
  it('renders conversation metadata, folder, project, status, and local note/bookmark counts', () => {
    const conversation: ConversationSummary = {
      id: 'conv-42',
      title: 'Architecture Review',
      createTime: Date.UTC(2025, 0, 15, 10, 30),
      updateTime: Date.UTC(2025, 0, 16, 14, 45),
      isArchived: false,
      isStarred: true,
      gizmoId: 'g-1',
    };

    seedDbStore((db) => {
      db.folders.f1 = makeFolder({ id: 'f1', name: 'Engineering' });
      db.conversationFolders['conv-42'] = 'f1';
      db.notes.n1 = makeNote({ id: 'n1', conversationId: 'conv-42', text: 'Note 1' });
      db.notes.n2 = makeNote({ id: 'n2', conversationId: 'conv-42', text: 'Note 2' });
      db.notes.nOther = makeNote({ id: 'nOther', conversationId: 'conv-99', text: 'Other' });
      db.bookmarks.b1 = makeBookmark({ id: 'b1', conversationId: 'conv-42' });
    });

    resetUiStore({ detailsConversation: conversation });
    render(<ConversationDetailsDialog />);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Architecture Review')).toBeInTheDocument();
    expect(screen.getByText('conv-42')).toBeInTheDocument();
    expect(screen.getByText('https://chatgpt.com/c/conv-42')).toBeInTheDocument();
    expect(screen.getByText('Engineering')).toBeInTheDocument();
    expect(screen.getByText('Apollo')).toBeInTheDocument();
    expect(screen.getByText('Starred')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
  });

  it('handles null timestamps, null gizmoId, and unfiled folder gracefully and closes on Escape', () => {
    const conversation: ConversationSummary = {
      id: 'conv-nulls',
      title: 'Minimal Chat',
      createTime: null,
      updateTime: null,
      isArchived: false,
      isStarred: false,
      gizmoId: null,
    };

    resetUiStore({ detailsConversation: conversation });
    render(<ConversationDetailsDialog />);

    expect(screen.getAllByText('Unknown')).toHaveLength(2);
    expect(screen.getByText('Unfiled')).toBeInTheDocument();
    expect(screen.getByText('None')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(useUiStore.getState().detailsConversation).toBeNull();
  });
});
