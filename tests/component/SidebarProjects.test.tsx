import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarBody } from '@/app/sidebar/SidebarBody';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';
import type { ConversationSummary, ProjectSummary } from '@/types/chatgpt';

const mocks = vi.hoisted(() => ({
  items: [] as ConversationSummary[],
  projects: [] as ProjectSummary[],
}));

vi.mock('@/features/conversations/use-conversation-feed', () => ({
  useConversationFeed: () => ({
    items: mocks.items,
    sourceItems: mocks.items,
    total: mocks.items.length,
    searchTotal: null,
    debouncedQuery: '',
    immediateQuery: '',
    loading: false,
    isSearching: false,
    error: null,
    hasNextPage: false,
    isFetchingNextPage: false,
    loadMore: vi.fn(),
    retry: vi.fn(),
  }),
}));

vi.mock('@/features/conversations/hooks', () => ({
  useProjects: () => ({ data: mocks.projects, isPending: false, error: null }),
  useConversationPatch: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(async () => {}) }),
  useConversationDelete: () => ({ mutateAsync: vi.fn(async () => {}) }),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: vi.fn(async () => {}),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      id: 'test-extension',
      sendMessage: vi.fn(),
      getURL: vi.fn(() => 'chrome-extension://test-extension/'),
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    storage: {
      local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}));

beforeEach(() => {
  const now = Date.now();
  mocks.items = [
    {
      id: 'c1',
      title: 'Q4 pricing tiers & margin check',
      createTime: now,
      updateTime: now,
      isArchived: false,
      isStarred: false,
      gizmoId: 'g-q4',
    },
    {
      id: 'c2',
      title: 'API migration checklist',
      createTime: now,
      updateTime: now,
      isArchived: false,
      isStarred: false,
      gizmoId: 'g-docs',
    },
    {
      id: 'c3',
      title: 'General brainstorm',
      createTime: now,
      updateTime: now,
      isArchived: false,
      isStarred: false,
      gizmoId: null,
    },
  ];
  mocks.projects = [
    { id: 'g-q4', name: 'Q4 Launch' },
    { id: 'g-docs', name: 'Docs Audit' },
  ];
  useDbStore.setState({ db: createDefaultDb(1000), hydrated: true, error: null });
});

afterEach(() => {
  cleanup();
});

describe('SidebarBody native ChatGPT Projects', () => {
  it('renders read-only project filter chips, row badges, and filters conversations by gizmoId', () => {
    const { container } = render(<SidebarBody open />);

    expect(screen.getByText('ChatGPT Projects')).toBeInTheDocument();
    expect(container.querySelectorAll('.ax-project-badge')).toHaveLength(2);

    const q4Chip = screen.getByRole('button', { name: 'Q4 Launch' });
    fireEvent.click(q4Chip);

    expect(q4Chip).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Q4 pricing tiers & margin check')).toBeInTheDocument();
    expect(screen.queryByText('API migration checklist')).toBeNull();
    expect(screen.queryByText('General brainstorm')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText('API migration checklist')).toBeInTheDocument();
    expect(screen.getByText('General brainstorm')).toBeInTheDocument();
  });

  it('hides the ChatGPT Projects filter strip when no projects are available', () => {
    mocks.projects = [];
    const { container } = render(<SidebarBody open />);

    expect(screen.queryByText('ChatGPT Projects')).toBeNull();
    expect(container.querySelector('.ax-projects-strip')).toBeNull();
    expect(container.querySelector('.ax-project-badge')).toBeNull();
  });
});
