import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createDefaultDb } from '@/data/defaults';
import type { BackupSummary } from '@/data/db-service';
import { BackupList } from '@/features/data/BackupList';
import { ImportPreviewDialog } from '@/features/data/ImportPreviewDialog';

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
});
