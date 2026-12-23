import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FolderSection, type FolderSelection } from '@/app/sidebar/FolderSection';
import { FOLDER_COLORS, nextFolderColor } from '@/domain/folder-colors';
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
});
