import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FolderSection, type FolderSelection } from '@/app/sidebar/FolderSection';
import { FOLDER_COLORS, nextFolderColor } from '@/domain/folder-colors';
import { setLocale } from '@/i18n';
import { makeFolder, seedDbStore } from '../helpers/test-harness';

const mocks = vi.hoisted(() => ({
  dispatchAndCommit: vi.fn(async (_cmd?: unknown) => {}),
  updateSettings: vi.fn(async (_patch?: unknown) => {}),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: (cmd: unknown) => mocks.dispatchAndCommit(cmd),
  updateSettings: (patch: unknown) => mocks.updateSettings(patch),
}));

vi.mock('wxt/browser', async () => {
  const { createBrowserMock } = await import('../helpers/test-harness');
  return { browser: createBrowserMock() };
});

function createDataTransfer() {
  return {
    effectAllowed: 'none',
    setData: vi.fn(),
    getData: vi.fn(),
  };
}

function dispatchDragWithY(target: HTMLElement, type: 'dragover' | 'drop', clientY: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
  fireEvent(target, event);
}

function mockRowRect(el: HTMLElement, top = 100, height = 40) {
  Object.defineProperty(el, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      top,
      bottom: top + height,
      height,
      left: 0,
      right: 200,
      width: 200,
      x: 0,
      y: top,
      toJSON: () => ({}),
    }),
  });
}

function renderFolderSection(overrides?: {
  selected?: FolderSelection;
  onSelect?: (selection: FolderSelection) => void;
  onNewSubfolder?: (parentId: string) => void;
  unfiledCount?: number;
  allCount?: number | null;
}) {
  const onSelect = overrides?.onSelect ?? vi.fn();
  const onNewSubfolder = overrides?.onNewSubfolder ?? vi.fn();
  const result = render(
    <FolderSection
      selected={overrides?.selected ?? 'all'}
      onSelect={onSelect}
      onNewSubfolder={onNewSubfolder}
      unfiledCount={overrides?.unfiledCount ?? 2}
      allCount={overrides?.allCount === undefined ? 5 : overrides.allCount}
    />,
  );
  return { ...result, onSelect, onNewSubfolder };
}

beforeEach(() => {
  mocks.dispatchAndCommit.mockReset();
  mocks.dispatchAndCommit.mockResolvedValue(undefined);
  mocks.updateSettings.mockReset();
  mocks.updateSettings.mockResolvedValue(undefined);
  seedDbStore();
});

afterEach(() => {
  cleanup();
  setLocale('en');
});

describe('FolderSection', () => {
  it('renders pinned views, empty folder hint, and toggles the folder shelf', () => {
    const { onSelect } = renderFolderSection({ allCount: 12, unfiledCount: 3 });

    expect(screen.getByText('All chats')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('Unfiled')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText(/No folders yet/)).toBeInTheDocument();

    fireEvent.keyDown(screen.getByText('All chats').closest('[role="button"]')!, { key: 'Enter' });
    fireEvent.keyDown(screen.getByText('Unfiled').closest('[role="button"]')!, { key: ' ' });
    expect(onSelect).toHaveBeenNthCalledWith(1, 'all');
    expect(onSelect).toHaveBeenNthCalledWith(2, 'unfiled');

    const toggle = screen.getByRole('button', { name: 'Folders' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/No folders yet/)).toBeNull();
  });

  it('expands and collapses nested folders and selects folders via keyboard or click', () => {
    seedDbStore((db) => {
      db.folders.f1 = makeFolder({ id: 'f1', name: 'Work', order: 0 });
      db.folders.f2 = makeFolder({ id: 'f2', name: 'Specs', parentId: 'f1', order: 0 });
      db.conversationFolders['c1'] = 'f2';
      db.settings.ui.collapsedFolderIds = ['f1'];
    });

    const { onSelect, onNewSubfolder } = renderFolderSection();

    expect(screen.getByText('Work')).toBeInTheDocument();
    expect(screen.queryByText('Specs')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      ui: { collapsedFolderIds: [] },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Add subfolder' }));
    expect(onNewSubfolder).toHaveBeenCalledWith('f1');

    const workRow = screen.getByText('Work').closest<HTMLElement>('.ax-folder-row')!;
    fireEvent.keyDown(workRow, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('f1');
  });

  it('supports inline rename commit, skip on unchanged/blank, and cancel on Escape', async () => {
    seedDbStore((db) => {
      db.folders.f1 = makeFolder({ id: 'f1', name: 'Original', order: 0 });
    });

    renderFolderSection();

    // Cancel rename with Escape
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const cancelInput = screen.getByRole('textbox', { name: 'Rename' });
    fireEvent.change(cancelInput, { target: { value: 'Discarded' } });
    fireEvent.keyDown(cancelInput, { key: 'Escape' });
    fireEvent.blur(cancelInput);
    expect(mocks.dispatchAndCommit).not.toHaveBeenCalled();
    expect(screen.getByText('Original')).toBeInTheDocument();

    // Unchanged name does not dispatch
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const unchangedInput = screen.getByRole('textbox', { name: 'Rename' });
    fireEvent.change(unchangedInput, { target: { value: '   ' } });
    fireEvent.blur(unchangedInput);
    expect(mocks.dispatchAndCommit).not.toHaveBeenCalled();

    // Commit changed name on Enter + blur
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const commitInput = screen.getByRole('textbox', { name: 'Rename' });
    fireEvent.change(commitInput, { target: { value: '  Renamed Folder  ' } });
    fireEvent.keyDown(commitInput, { key: 'Enter' });
    fireEvent.blur(commitInput);

    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
        kind: 'folder/update',
        id: 'f1',
        patch: { name: 'Renamed Folder' },
      });
    });
  });

  it('cycles folder color and handles two-step delete confirmation', async () => {
    const startColor = FOLDER_COLORS[0];
    seedDbStore((db) => {
      db.folders.f1 = makeFolder({ id: 'f1', name: 'Projects', color: startColor, order: 0 });
    });

    renderFolderSection();

    fireEvent.click(screen.getByRole('button', { name: 'Change color' }));
    expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
      kind: 'folder/update',
      id: 'f1',
      patch: { color: nextFolderColor(startColor) },
    });

    // Open delete confirmation then cancel
    fireEvent.click(screen.getByRole('button', { name: 'Delete folder' }));
    expect(screen.getByText(/Delete “Projects”/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(/Delete “Projects”/)).toBeNull();

    // Open delete confirmation then confirm
    fireEvent.click(screen.getByRole('button', { name: 'Delete folder' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
        kind: 'folder/delete',
        id: 'f1',
        reassignTo: null,
      });
    });
  });

  it('shows exact descendant subfolder count in delete confirmation for 1 child, multi-level subtree, and collapsed parent (English & Chinese)', () => {
    // 1) Parent with 1 child (English)
    seedDbStore((db) => {
      db.folders.p1 = makeFolder({ id: 'p1', name: 'Work', order: 0 });
      db.folders.c1 = makeFolder({ id: 'c1', name: 'Specs', parentId: 'p1', order: 0 });
    });

    const { unmount } = renderFolderSection();
    const deleteButtonsOne = screen.getAllByRole('button', { name: 'Delete folder' });
    fireEvent.click(deleteButtonsOne[0]!);
    expect(
      screen.getByText(
        'Delete “Work” and its 1 subfolder? All their conversations move to Unfiled.',
      ),
    ).toBeInTheDocument();

    // Leaf child still uses the flat confirmation prompt
    fireEvent.click(deleteButtonsOne[1]!);
    expect(
      screen.getByText('Delete “Specs”? Its conversations move to Unfiled.'),
    ).toBeInTheDocument();
    unmount();

    // 2) Multi-level subtree with collapsed parent (3 descendants: child1, grandchild, child2)
    seedDbStore((db) => {
      db.folders.root = makeFolder({ id: 'root', name: 'Engineering', order: 0 });
      db.folders.child1 = makeFolder({
        id: 'child1',
        name: 'Frontend',
        parentId: 'root',
        order: 0,
      });
      db.folders.grand = makeFolder({ id: 'grand', name: 'UI', parentId: 'child1', order: 0 });
      db.folders.child2 = makeFolder({ id: 'child2', name: 'Backend', parentId: 'root', order: 1 });
      db.settings.ui.collapsedFolderIds = ['root'];
    });

    const collapsedRender = renderFolderSection();
    expect(screen.queryByText('Frontend')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete folder' }));
    expect(
      screen.getByText(
        'Delete “Engineering” and its 3 subfolders? All their conversations move to Unfiled.',
      ),
    ).toBeInTheDocument();
    collapsedRender.unmount();

    // 3) Chinese locale for 1 child and multi-level subtree
    setLocale('zh-CN');
    seedDbStore((db) => {
      db.folders.p1 = makeFolder({ id: 'p1', name: '工作', order: 0 });
      db.folders.c1 = makeFolder({ id: 'c1', name: '文档', parentId: 'p1', order: 0 });
    });
    const zhOne = renderFolderSection();
    const zhButtonsOne = screen.getAllByRole('button', { name: '删除文件夹' });
    fireEvent.click(zhButtonsOne[0]!);
    expect(
      screen.getByText('删除“工作”及其 1 个子文件夹？其中的所有会话会移到未分类。'),
    ).toBeInTheDocument();
    fireEvent.click(zhButtonsOne[1]!);
    expect(screen.getByText('删除“文档”？其中的会话会移到未分类。')).toBeInTheDocument();
    zhOne.unmount();

    seedDbStore((db) => {
      db.folders.root = makeFolder({ id: 'root', name: '工程', order: 0 });
      db.folders.c1 = makeFolder({ id: 'c1', name: '前端', parentId: 'root', order: 0 });
      db.folders.g1 = makeFolder({ id: 'g1', name: '组件', parentId: 'c1', order: 0 });
    });
    renderFolderSection();
    const zhButtonsMany = screen.getAllByRole('button', { name: '删除文件夹' });
    fireEvent.click(zhButtonsMany[0]!);
    expect(
      screen.getByText('删除“工程”及其 2 个子文件夹？其中的所有会话会移到未分类。'),
    ).toBeInTheDocument();
  });

  it('handles before, inside, after, descendant-guard, and root drag-and-drop placements', async () => {
    seedDbStore((db) => {
      db.folders.f1 = makeFolder({ id: 'f1', name: 'Alpha', order: 0 });
      db.folders.f2 = makeFolder({ id: 'f2', name: 'Beta', order: 1 });
      db.folders.f3 = makeFolder({ id: 'f3', name: 'Gamma', order: 2 });
      db.folders.f1Child = makeFolder({
        id: 'f1Child',
        name: 'Alpha Child',
        parentId: 'f1',
        order: 0,
      });
    });

    const { container } = renderFolderSection();

    const rowFor = (name: string) => screen.getByText(name).closest<HTMLElement>('.ax-folder-row')!;

    const alphaRow = rowFor('Alpha');
    const betaRow = rowFor('Beta');
    const gammaRow = rowFor('Gamma');
    const childRow = rowFor('Alpha Child');
    mockRowRect(alphaRow, 100, 40);
    mockRowRect(betaRow, 140, 40);
    mockRowRect(gammaRow, 180, 40);
    mockRowRect(childRow, 220, 40);

    // 1) Drop Gamma "before" Alpha (ratio = 4/40 = 0.1 < 0.28)
    fireEvent.dragStart(gammaRow, { dataTransfer: createDataTransfer() });
    dispatchDragWithY(alphaRow, 'dragover', 104);
    expect(alphaRow).toHaveAttribute('data-drop-position', 'before');
    dispatchDragWithY(alphaRow, 'drop', 104);

    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'folder/update',
          id: 'f3',
          patch: expect.objectContaining({ parentId: null }),
        }),
      );
    });
    mocks.dispatchAndCommit.mockClear();

    // 2) Drop Gamma "after" Alpha (ratio = 36/40 = 0.9 > 0.72) -> between Alpha(0) and Beta(1)
    fireEvent.dragStart(gammaRow, { dataTransfer: createDataTransfer() });
    dispatchDragWithY(alphaRow, 'dragover', 136);
    expect(alphaRow).toHaveAttribute('data-drop-position', 'after');
    dispatchDragWithY(alphaRow, 'drop', 136);

    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
        kind: 'folder/update',
        id: 'f3',
        patch: { parentId: null, order: 0.5 },
      });
    });
    mocks.dispatchAndCommit.mockClear();

    // 3) Drop Gamma "inside" Beta (ratio = 20/40 = 0.5, between 0.28 and 0.72)
    fireEvent.dragStart(gammaRow, { dataTransfer: createDataTransfer() });
    dispatchDragWithY(betaRow, 'dragover', 160);
    expect(betaRow).toHaveAttribute('data-drop-position', 'inside');
    dispatchDragWithY(betaRow, 'drop', 160);

    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
        kind: 'folder/update',
        id: 'f3',
        patch: { parentId: 'f2', order: 100 },
      });
    });
    mocks.dispatchAndCommit.mockClear();

    // 4) Dropping Alpha inside its own descendant Alpha Child is ignored
    fireEvent.dragStart(alphaRow, { dataTransfer: createDataTransfer() });
    dispatchDragWithY(childRow, 'drop', 240);
    expect(mocks.dispatchAndCommit).not.toHaveBeenCalled();

    // 5) Dropping Alpha Child onto root dropzone moves it to top level (parentId: null)
    const dropzone = container.querySelector<HTMLElement>('.ax-folder-dropzone')!;
    fireEvent.dragStart(childRow, { dataTransfer: createDataTransfer() });
    expect(dropzone).toHaveTextContent('Drop to move to the top level');
    fireEvent.dragOver(dropzone);
    fireEvent.drop(dropzone);

    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
        kind: 'folder/update',
        id: 'f1Child',
        patch: { parentId: null, order: 102 },
      });
    });
  });

  it('dispatches a batch command when sibling orders collide during before/after drop', async () => {
    seedDbStore((db) => {
      db.folders.f1 = makeFolder({ id: 'f1', name: 'One', order: 1 });
      db.folders.f2 = makeFolder({ id: 'f2', name: 'Two', order: 1 });
      db.folders.f3 = makeFolder({ id: 'f3', name: 'Three', order: 2 });
    });

    renderFolderSection();

    const oneRow = screen.getByText('One').closest<HTMLElement>('.ax-folder-row')!;
    const threeRow = screen.getByText('Three').closest<HTMLElement>('.ax-folder-row')!;
    mockRowRect(oneRow, 100, 40);

    fireEvent.dragStart(threeRow, { dataTransfer: createDataTransfer() });
    dispatchDragWithY(oneRow, 'drop', 136); // after One, colliding with Two (both order 1)

    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'batch',
          commands: expect.arrayContaining([
            expect.objectContaining({ kind: 'folder/update', id: 'f3' }),
          ]),
        }),
      );
    });
  });

  it('allows typing spaces, committing with Enter, and canceling with Escape during folder rename without selecting the row', async () => {
    const user = userEvent.setup();
    seedDbStore((db) => {
      db.folders.f1 = makeFolder({ id: 'f1', name: 'Work', order: 0 });
    });

    const { onSelect } = renderFolderSection();

    await user.click(screen.getByRole('button', { name: 'Rename' }));
    const input = screen.getByRole('textbox', { name: 'Rename' });
    await user.type(input, ' Notes{Enter}');

    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
        kind: 'folder/update',
        id: 'f1',
        patch: { name: 'Work Notes' },
      });
    });
    expect(onSelect).not.toHaveBeenCalled();

    mocks.dispatchAndCommit.mockClear();

    await user.click(screen.getByRole('button', { name: 'Rename' }));
    const cancelInput = screen.getByRole('textbox', { name: 'Rename' });
    await user.type(cancelInput, ' Draft{Escape}');

    expect(mocks.dispatchAndCommit).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('disables row dragging while renaming and restores draggable afterward', async () => {
    const user = userEvent.setup();
    seedDbStore((db) => {
      db.folders.f1 = makeFolder({ id: 'f1', name: 'Projects', order: 0 });
    });

    renderFolderSection();

    const row = screen.getByText('Projects').closest<HTMLElement>('.ax-folder-row')!;
    expect(row).toHaveAttribute('draggable', 'true');

    await user.click(screen.getByRole('button', { name: 'Rename' }));
    expect(row).toHaveAttribute('draggable', 'false');

    const dataTransfer = createDataTransfer();
    fireEvent.dragStart(row, { dataTransfer });
    expect(dataTransfer.setData).not.toHaveBeenCalled();
    expect(row).toHaveAttribute('data-dragging', 'false');

    await user.keyboard('{Escape}');
    expect(row).toHaveAttribute('draggable', 'true');
  });

  it('activates nested folder buttons via Enter and Space without selecting the folder row', async () => {
    const user = userEvent.setup();
    const startColor = FOLDER_COLORS[0];
    seedDbStore((db) => {
      db.folders.f1 = makeFolder({ id: 'f1', name: 'Work', color: startColor, order: 0 });
      db.folders.f2 = makeFolder({ id: 'f2', name: 'Specs', parentId: 'f1', order: 0 });
      db.settings.ui.collapsedFolderIds = ['f1'];
    });

    const { onSelect, onNewSubfolder } = renderFolderSection();

    // Collapse/expand chevron via Enter and Space
    const expandBtn = screen.getByRole('button', { name: 'Expand' });
    expandBtn.focus();
    await user.keyboard('{Enter}');
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      ui: { collapsedFolderIds: [] },
    });
    expect(onSelect).not.toHaveBeenCalled();

    mocks.updateSettings.mockClear();
    expandBtn.focus();
    await user.keyboard(' ');
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      ui: { collapsedFolderIds: [] },
    });
    expect(onSelect).not.toHaveBeenCalled();

    // Color dot via Space
    const colorBtn = screen.getByRole('button', { name: 'Change color' });
    colorBtn.focus();
    await user.keyboard(' ');
    expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
      kind: 'folder/update',
      id: 'f1',
      patch: { color: nextFolderColor(startColor) },
    });
    expect(onSelect).not.toHaveBeenCalled();

    // Add subfolder button via Enter
    const addBtn = screen.getByRole('button', { name: 'Add subfolder' });
    addBtn.focus();
    await user.keyboard('{Enter}');
    expect(onNewSubfolder).toHaveBeenCalledWith('f1');
    expect(onSelect).not.toHaveBeenCalled();

    // Rename button via Space
    const renameBtn = screen.getByRole('button', { name: 'Rename' });
    renameBtn.focus();
    await user.keyboard(' ');
    expect(screen.getByRole('textbox', { name: 'Rename' })).toBeInTheDocument();
    expect(onSelect).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');

    // Delete button via Enter
    const deleteBtn = screen.getByRole('button', { name: 'Delete folder' });
    deleteBtn.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText(/Delete “Work”/)).toBeInTheDocument();
    expect(onSelect).not.toHaveBeenCalled();

    // Row itself still selects on Enter and Space
    const workRow = screen.getByText('Work').closest<HTMLElement>('.ax-folder-row')!;
    workRow.focus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onSelect).toHaveBeenNthCalledWith(1, 'f1');
    expect(onSelect).toHaveBeenNthCalledWith(2, 'f1');
  });
});
