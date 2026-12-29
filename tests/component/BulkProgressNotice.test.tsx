import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BulkProgress } from '@/domain/bulk-runner';
import { BulkProgressNotice } from '@/features/conversations/BulkProgressNotice';
import { t } from '@/i18n';

afterEach(() => {
  cleanup();
});

function makeProgress(overrides: Partial<BulkProgress> = {}): BulkProgress {
  return {
    status: 'running',
    completed: 1,
    total: 3,
    succeededIds: ['c1'],
    failedIds: [],
    remainingIds: ['c2', 'c3'],
    pausedReason: null,
    ...overrides,
  };
}

describe('BulkProgressNotice', () => {
  it('renders running progress with Stop button', () => {
    const onStop = vi.fn();
    render(
      <BulkProgressNotice
        progress={makeProgress({ status: 'running', completed: 1, total: 4 })}
        action="star"
        busy
        onResume={vi.fn()}
        onStop={onStop}
        onRetryFailed={vi.fn()}
      />,
    );

    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveTextContent('Processing 1 / 4…');
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Retry failed/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('renders rate-limit paused state with Resume and Stop buttons', () => {
    const onResume = vi.fn();
    const onStop = vi.fn();
    const { container } = render(
      <BulkProgressNotice
        progress={makeProgress({
          status: 'paused',
          pausedReason: 'rate_limit',
          completed: 2,
          total: 5,
        })}
        action="archive"
        busy
        actionsClassName="ax-board-bulk__actions"
        onResume={onResume}
        onStop={onStop}
        onRetryFailed={vi.fn()}
      />,
    );

    expect(
      screen.getByText('Rate limited by ChatGPT (2 / 5). Wait a moment, then resume or stop.'),
    ).toBeInTheDocument();
    expect(container.querySelector('.ax-board-bulk__actions')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(onResume).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('renders stopped state without action buttons when no failures exist', () => {
    render(
      <BulkProgressNotice
        progress={makeProgress({ status: 'stopped', completed: 2, total: 3, failedIds: [] })}
        action="star"
        busy={false}
        onResume={vi.fn()}
        onStop={vi.fn()}
        onRetryFailed={vi.fn()}
      />,
    );

    expect(screen.getByText('Stopped at 2 / 3.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders delete-failed and generic-failed states with Retry Failed button', () => {
    const onRetryFailed = vi.fn();
    const { rerender } = render(
      <BulkProgressNotice
        progress={makeProgress({
          status: 'completed',
          completed: 2,
          total: 2,
          failedIds: ['c2'],
          remainingIds: [],
        })}
        action="delete"
        busy={false}
        onResume={vi.fn()}
        onStop={vi.fn()}
        onRetryFailed={onRetryFailed}
      />,
    );

    expect(screen.getByText(t('sidebar.bulkDeleteFailed', { count: 1 }))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry failed (1)' }));
    expect(onRetryFailed).toHaveBeenCalledTimes(1);

    rerender(
      <BulkProgressNotice
        progress={makeProgress({
          status: 'completed',
          completed: 2,
          total: 2,
          failedIds: ['c1', 'c2'],
          remainingIds: [],
        })}
        action="archive"
        busy={false}
        onResume={vi.fn()}
        onStop={vi.fn()}
        onRetryFailed={onRetryFailed}
      />,
    );

    expect(screen.getByText(t('sidebar.bulkFailed', { count: 2 }))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry failed (2)' })).toBeInTheDocument();
  });

  it('renders Export fetched button only for non-busy export failures with buffered items', () => {
    const onExportFetched = vi.fn();
    const { rerender } = render(
      <BulkProgressNotice
        progress={makeProgress({
          status: 'completed',
          completed: 3,
          total: 3,
          succeededIds: ['c1', 'c3'],
          failedIds: ['c2'],
          remainingIds: [],
        })}
        action="export-zip"
        busy={false}
        exportFetchedCount={2}
        onResume={vi.fn()}
        onStop={vi.fn()}
        onRetryFailed={vi.fn()}
        onExportFetched={onExportFetched}
      />,
    );

    const exportBtn = screen.getByRole('button', { name: 'Export fetched (2)' });
    fireEvent.click(exportBtn);
    expect(onExportFetched).toHaveBeenCalledTimes(1);

    // Also renders for export-pdf
    rerender(
      <BulkProgressNotice
        progress={makeProgress({
          status: 'completed',
          completed: 2,
          total: 2,
          succeededIds: ['c1'],
          failedIds: ['c2'],
          remainingIds: [],
        })}
        action="export-pdf"
        busy={false}
        exportFetchedCount={1}
        onResume={vi.fn()}
        onStop={vi.fn()}
        onRetryFailed={vi.fn()}
        onExportFetched={onExportFetched}
      />,
    );
    expect(screen.getByRole('button', { name: 'Export fetched (1)' })).toBeInTheDocument();

    // Hidden when exportFetchedCount is 0
    rerender(
      <BulkProgressNotice
        progress={makeProgress({
          status: 'completed',
          completed: 1,
          total: 1,
          succeededIds: [],
          failedIds: ['c2'],
          remainingIds: [],
        })}
        action="export-zip"
        busy={false}
        exportFetchedCount={0}
        onResume={vi.fn()}
        onStop={vi.fn()}
        onRetryFailed={vi.fn()}
        onExportFetched={onExportFetched}
      />,
    );
    expect(screen.queryByRole('button', { name: /Export fetched/ })).toBeNull();

    // Hidden for non-export actions
    rerender(
      <BulkProgressNotice
        progress={makeProgress({
          status: 'completed',
          completed: 2,
          total: 2,
          succeededIds: ['c1'],
          failedIds: ['c2'],
          remainingIds: [],
        })}
        action="archive"
        busy={false}
        exportFetchedCount={1}
        onResume={vi.fn()}
        onStop={vi.fn()}
        onRetryFailed={vi.fn()}
        onExportFetched={onExportFetched}
      />,
    );
    expect(screen.queryByRole('button', { name: /Export fetched/ })).toBeNull();
  });

  it('renders Export fetched button for stopped export runs with buffered items and hides it otherwise', () => {
    const onExportFetched = vi.fn();
    const { rerender } = render(
      <BulkProgressNotice
        progress={makeProgress({
          status: 'stopped',
          completed: 2,
          total: 4,
          succeededIds: ['c1', 'c2'],
          failedIds: [],
          remainingIds: ['c3', 'c4'],
        })}
        action="export-zip"
        busy={false}
        exportFetchedCount={2}
        onResume={vi.fn()}
        onStop={vi.fn()}
        onRetryFailed={vi.fn()}
        onExportFetched={onExportFetched}
      />,
    );

    expect(screen.getByText('Stopped at 2 / 4.')).toBeInTheDocument();
    const exportBtn = screen.getByRole('button', { name: 'Export fetched (2)' });
    fireEvent.click(exportBtn);
    expect(onExportFetched).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /Retry failed/ })).toBeNull();

    // Also renders for stopped export-pdf
    rerender(
      <BulkProgressNotice
        progress={makeProgress({
          status: 'stopped',
          completed: 1,
          total: 3,
          succeededIds: ['c1'],
          failedIds: [],
          remainingIds: ['c2', 'c3'],
        })}
        action="export-pdf"
        busy={false}
        exportFetchedCount={1}
        onResume={vi.fn()}
        onStop={vi.fn()}
        onRetryFailed={vi.fn()}
        onExportFetched={onExportFetched}
      />,
    );
    expect(screen.getByRole('button', { name: 'Export fetched (1)' })).toBeInTheDocument();

    // Hidden when exportFetchedCount is 0
    rerender(
      <BulkProgressNotice
        progress={makeProgress({
          status: 'stopped',
          completed: 0,
          total: 2,
          succeededIds: [],
          failedIds: [],
          remainingIds: ['c1', 'c2'],
        })}
        action="export-zip"
        busy={false}
        exportFetchedCount={0}
        onResume={vi.fn()}
        onStop={vi.fn()}
        onRetryFailed={vi.fn()}
        onExportFetched={onExportFetched}
      />,
    );
    expect(screen.queryByRole('button')).toBeNull();

    // Hidden for stopped non-export actions
    rerender(
      <BulkProgressNotice
        progress={makeProgress({
          status: 'stopped',
          completed: 1,
          total: 2,
          succeededIds: ['c1'],
          failedIds: [],
          remainingIds: ['c2'],
        })}
        action="star"
        busy={false}
        exportFetchedCount={1}
        onResume={vi.fn()}
        onStop={vi.fn()}
        onRetryFailed={vi.fn()}
        onExportFetched={onExportFetched}
      />,
    );
    expect(screen.queryByRole('button')).toBeNull();
  });
});
