import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultDb } from '@/data/defaults';
import type { BackupSummary } from '@/data/db-service';
import { BackupList } from '@/features/data/BackupList';
import { ImportPreviewDialog } from '@/features/data/ImportPreviewDialog';

afterEach(() => {
  cleanup();
});

describe('ImportPreviewDialog', () => {
  it('defaults to Merge mode with keep-local strategy and dispatches merge options on confirm', async () => {
    const user = userEvent.setup();
    const currentDb = createDefaultDb(1000);
    currentDb.folders.f1 = {
      id: 'f1',
      name: 'Local F1',
      color: null,
      parentId: null,
      order: 100,
      createdAt: 1000,
      updatedAt: 1000,
    };

    const incomingDb = createDefaultDb(2000);
    incomingDb.folders.f1 = {
      id: 'f1',
      name: 'Incoming F1',
      color: null,
      parentId: null,
      order: 100,
      createdAt: 1000,
      updatedAt: 2000,
    };
    incomingDb.folders.f2 = {
      id: 'f2',
      name: 'Incoming F2',
      color: null,
      parentId: null,
      order: 200,
      createdAt: 2000,
      updatedAt: 2000,
    };

    const onConfirm = vi.fn(async () => {});
    const onCancel = vi.fn();

    render(
      <ImportPreviewDialog
        currentDb={currentDb}
        incomingDb={incomingDb}
        fileName="anexo-backup-2026.json"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/anexo-backup-2026\.json/)).toBeInTheDocument();
    expect(screen.getByText('+1 new')).toBeInTheDocument();
    expect(screen.getByText('1 conflicts')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Keep newest' }));
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Merge backup' }));

    expect(onConfirm).toHaveBeenCalledWith({
      mode: 'merge',
      options: { strategy: 'newest', mergeSettings: true },
    });
  });

  it('requires switching to Replace all and shows a warning before replacing', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn(async () => {});

    render(
      <ImportPreviewDialog
        currentDb={createDefaultDb(1000)}
        incomingDb={createDefaultDb(2000)}
        fileName="backup.json"
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Replace all' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/overwrite your local folders/i);

    await user.click(screen.getByRole('button', { name: 'Replace all data' }));
    expect(onConfirm).toHaveBeenCalledWith({ mode: 'replace' });
  });

  it('closes on Escape when idle and blocks Escape while an import is running', async () => {
    const user = userEvent.setup();
    const onCancelIdle = vi.fn();
    const { unmount } = render(
      <ImportPreviewDialog
        currentDb={createDefaultDb(1000)}
        incomingDb={createDefaultDb(2000)}
        fileName="idle.json"
        onConfirm={vi.fn(async () => {})}
        onCancel={onCancelIdle}
      />,
    );

    await user.keyboard('{Escape}');
    expect(onCancelIdle).toHaveBeenCalledTimes(1);
    unmount();

    let resolveConfirm!: () => void;
    const onConfirm = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveConfirm = resolve;
        }),
    );
    const onCancelBusy = vi.fn();

    render(
      <ImportPreviewDialog
        currentDb={createDefaultDb(1000)}
        incomingDb={createDefaultDb(2000)}
        fileName="busy.json"
        onConfirm={onConfirm}
        onCancel={onCancelBusy}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Merge backup' }));
    expect(screen.getByRole('button', { name: 'Importing…' })).toBeDisabled();

    await user.keyboard('{Escape}');
    expect(onCancelBusy).not.toHaveBeenCalled();

    await act(async () => {
      resolveConfirm();
    });
    await vi.waitFor(() => {
      expect(screen.getByRole('button', { name: 'Merge backup' })).toBeEnabled();
    });

    await user.keyboard('{Escape}');
    expect(onCancelBusy).toHaveBeenCalledTimes(1);
  });

  it('renders commit errors inline with role="alert" and clears them on mode switch or retry', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn(async () => {});
    const onClearError = vi.fn();

    render(
      <ImportPreviewDialog
        currentDb={createDefaultDb(1000)}
        incomingDb={createDefaultDb(2000)}
        fileName="backup.json"
        error="Storage quota exceeded"
        onClearError={onClearError}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveClass('ax-error');
    expect(alert).toHaveTextContent('Storage quota exceeded');

    // Clicking the already-active Merge mode does not trigger onClearError
    await user.click(screen.getByRole('button', { name: 'Merge (recommended)' }));
    expect(onClearError).not.toHaveBeenCalled();

    // Preserves chosen merge options and clears error when retrying
    await user.click(screen.getByRole('button', { name: 'Prefer incoming' }));
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Merge backup' }));

    expect(onClearError).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith({
      mode: 'merge',
      options: { strategy: 'prefer-incoming', mergeSettings: true },
    });

    // Switching to Replace mode clears the inline commit error
    await user.click(screen.getByRole('button', { name: 'Replace all' }));
    expect(onClearError).toHaveBeenCalledTimes(2);
  });
});

describe('BackupList', () => {
  it('lists backups and requires confirmation before restoring', async () => {
    const user = userEvent.setup();
    const onRestore = vi.fn(async () => {});
    const backups: BackupSummary[] = [
      {
        key: 'anexo:backup:1700000000000',
        timestamp: 1_700_000_000_000,
        folders: 3,
        bookmarks: 2,
        notes: 1,
        prompts: 4,
        valid: true,
      },
    ];

    render(<BackupList backups={backups} restoringKey={null} onRestore={onRestore} />);

    expect(screen.getByText(/3 folders · 2 bookmarks · 1 notes · 4 prompts/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Restore' }));
    expect(onRestore).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onRestore).toHaveBeenCalledWith('anexo:backup:1700000000000');
  });

  it('supports deleting single backups (including invalid ones) and clearing all backups with inline confirmation', async () => {
    const user = userEvent.setup();
    const onRestore = vi.fn(async () => {});
    const onDelete = vi.fn(async () => {});
    const onClearAll = vi.fn(async () => {});
    const backups: BackupSummary[] = [
      {
        key: 'anexo:backup:1700000002000',
        timestamp: 1_700_000_002_000,
        folders: 0,
        bookmarks: 0,
        notes: 0,
        prompts: 0,
        valid: false,
      },
      {
        key: 'anexo:backup:1700000001000',
        timestamp: 1_700_000_001_000,
        folders: 1,
        bookmarks: 0,
        notes: 0,
        prompts: 0,
        valid: true,
      },
    ];

    render(
      <BackupList
        backups={backups}
        restoringKey={null}
        onRestore={onRestore}
        onDelete={onDelete}
        onClearAll={onClearAll}
      />,
    );

    const restoreButtons = screen.getAllByRole('button', { name: 'Restore' });
    expect(restoreButtons[0]).toBeDisabled();

    const deleteButtons = screen.getAllByRole('button', { name: 'Delete' });
    expect(deleteButtons[0]).toBeEnabled();

    await user.click(deleteButtons[0]!);
    expect(onDelete).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onDelete).toHaveBeenCalledWith('anexo:backup:1700000002000');

    await user.click(screen.getByRole('button', { name: 'Clear all backups' }));
    expect(onClearAll).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClearAll).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Clear all backups' }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onClearAll).toHaveBeenCalledTimes(1);
  });
});
