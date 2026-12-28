import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BulkActionBar, type BulkActionBarProps } from '@/features/conversations/BulkActionBar';
import { t } from '@/i18n';

afterEach(() => {
  cleanup();
});

function renderBar(overrides: Partial<BulkActionBarProps> = {}) {
  const props: BulkActionBarProps = {
    variant: 'sidebar',
    selectedCount: 2,
    exportEnabled: true,
    folderOptions: [
      { value: 'f1', label: 'Work' },
      { value: 'f2', label: 'Work / Specs' },
    ],
    moveTarget: 'unfiled',
    confirmDelete: false,
    progress: null,
    action: null,
    busy: false,
    exportNotice: null,
    onCancel: vi.fn(),
    onMoveTargetChange: vi.fn(),
    onMove: vi.fn(),
    onStar: vi.fn(),
    onArchive: vi.fn(),
    onDelete: vi.fn(),
    onExportZip: vi.fn(),
    onExportPdf: vi.fn(),
    onResume: vi.fn(),
    onStop: vi.fn(),
    onRetryFailed: vi.fn(),
    ...overrides,
  };
  return { ...render(<BulkActionBar {...props} />), props };
}

describe('BulkActionBar', () => {
  it('wires all sidebar bulk action buttons and move select', () => {
    const { container, props } = renderBar({ variant: 'sidebar' });

    expect(container.querySelector('.ax-bulk-bar')).not.toBeNull();
    expect(container.querySelector('.ax-bulk-bar__summary')).toHaveTextContent('2 selected');

    fireEvent.click(screen.getByRole('button', { name: 'Export ZIP' }));
    fireEvent.click(screen.getByRole('button', { name: 'Export PDF' }));
    fireEvent.click(screen.getByRole('button', { name: 'Star' }));
    fireEvent.click(screen.getByRole('button', { name: t('sidebar.bulkUnstar') }));
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Move to folder' }), {
      target: { value: 'f1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(props.onExportZip).toHaveBeenCalledTimes(1);
    expect(props.onExportPdf).toHaveBeenCalledTimes(1);
    expect(props.onStar).toHaveBeenNthCalledWith(1, true);
    expect(props.onStar).toHaveBeenNthCalledWith(2, false);
    expect(props.onArchive).toHaveBeenCalledTimes(1);
    expect(props.onMoveTargetChange).toHaveBeenCalledWith('f1');
    expect(props.onMove).toHaveBeenCalledTimes(1);
    expect(props.onDelete).toHaveBeenCalledTimes(1);
    expect(props.onCancel).toHaveBeenCalledTimes(1);
  });

  it('renders board layout with placeholder move option and delete confirmation banner', () => {
    const { container } = renderBar({
      variant: 'board',
      moveTarget: '',
      confirmDelete: true,
      exportEnabled: false,
    });

    expect(container.querySelector('.ax-board-bulk')).not.toBeNull();
    expect(container.querySelector('.ax-board-bulk__confirm')).toHaveTextContent(
      t('board.confirmDelete', { count: 2 }),
    );
    expect(screen.queryByRole('button', { name: 'Export ZIP' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Export PDF' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Move' })).toBeDisabled();
    const confirmBtn = screen.getByRole('button', { name: 'Confirm' });
    expect(confirmBtn).toHaveClass('ax-btn--danger');
  });

  it('disables actions when empty or busy and renders busy labels, export notice, and progress', () => {
    const { rerender } = renderBar({ selectedCount: 0 });
    expect(screen.getByRole('button', { name: 'Star' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();

    rerender(
      <BulkActionBar
        variant="sidebar"
        selectedCount={2}
        exportEnabled
        folderOptions={[]}
        moveTarget="unfiled"
        confirmDelete={false}
        progress={{
          status: 'running',
          completed: 1,
          total: 2,
          succeededIds: ['c1'],
          failedIds: [],
          remainingIds: ['c2'],
          pausedReason: null,
        }}
        action="export-zip"
        busy
        exportNotice="Exported 2 conversations."
        onCancel={vi.fn()}
        onMoveTargetChange={vi.fn()}
        onMove={vi.fn()}
        onStar={vi.fn()}
        onArchive={vi.fn()}
        onDelete={vi.fn()}
        onExportZip={vi.fn()}
        onExportPdf={vi.fn()}
        onResume={vi.fn()}
        onStop={vi.fn()}
        onRetryFailed={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Exporting…' })).toBeDisabled();
    expect(screen.getByText('Exported 2 conversations.')).toBeInTheDocument();
    expect(screen.getByText('Processing 1 / 2…')).toBeInTheDocument();
  });

  it('disables Move for an unknown moveTarget and forwards Export fetched to BulkProgressNotice', () => {
    const onExportFetched = vi.fn();
    renderBar({
      moveTarget: 'deleted-folder',
      progress: {
        status: 'completed',
        completed: 2,
        total: 2,
        succeededIds: ['c1'],
        failedIds: ['c2'],
        remainingIds: [],
        pausedReason: null,
      },
      action: 'export-zip',
      busy: false,
      exportFetchedCount: 1,
      onExportFetched,
    });

    expect(screen.getByRole('button', { name: 'Move' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Export fetched (1)' }));
    expect(onExportFetched).toHaveBeenCalledTimes(1);
  });
});
