import { readFile } from 'node:fs/promises';
import { expect, test } from './fixtures';

test('exports JSON backup, performs two-step factory reset, and imports backup', async ({
  openChatGptPage,
  openCommandCenter,
  closeCommandCenter,
  openSidebar,
}) => {
  const page = await openChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2, { timeout: 20_000 });

  // Create a folder so the exported backup contains user data.
  await sidebar.locator('.ax-sidebar__new').click();
  await sidebar.locator('.ax-folder-form input').fill('Backup Folder');
  await sidebar.locator('.ax-folder-form button[type="submit"]').click();
  await expect(
    sidebar.locator('.ax-folder-row').filter({ hasText: 'Backup Folder' }),
  ).toBeVisible();

  await openCommandCenter(page);
  const command = page.locator('#anexo-overlay-host .ax-command');

  // 1. Export JSON database backup.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    command.getByRole('button', { name: 'Export data' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  const backupPath = await download.path();
  expect(backupPath).toBeTruthy();

  const rawBackup = await readFile(backupPath!, 'utf8');
  const parsedBackup = JSON.parse(rawBackup) as {
    app?: string;
    db?: { folders?: Record<string, { name?: string }> };
  };
  expect(parsedBackup.app).toBe('anexo');
  expect(
    Object.values(parsedBackup.db?.folders ?? {}).some((f) => f.name === 'Backup Folder'),
  ).toBe(true);

  // 2. Two-step workspace reset: first click asks for confirmation, Cancel aborts.
  await command.getByRole('button', { name: 'Clear workspace data' }).click();
  const confirmResetButton = command.getByRole('button', { name: 'Confirm', exact: true });
  const cancelResetButton = command.getByRole('button', { name: 'Cancel', exact: true });
  await expect(confirmResetButton).toBeVisible();
  await cancelResetButton.click();
  await expect(command.getByRole('button', { name: 'Clear workspace data' })).toBeVisible();

  // Confirm reset on second attempt.
  await command.getByRole('button', { name: 'Clear workspace data' }).click();
  await confirmResetButton.click();
  await expect(command.getByRole('button', { name: 'Clear workspace data' })).toBeVisible();

  // Verify the folder was cleared.
  await closeCommandCenter(page);
  await openSidebar(page);
  await expect(sidebar.locator('.ax-folder-row').filter({ hasText: 'Backup Folder' })).toHaveCount(
    0,
  );

  // 3. Import the exported JSON backup via ImportPreviewDialog.
  await openCommandCenter(page);
  await page
    .locator('#anexo-overlay-host input[type="file"][accept="application/json"]')
    .setInputFiles(backupPath!);

  const importDialog = page
    .locator('#anexo-overlay-host')
    .getByRole('dialog', { name: 'Import Anexo backup' });
  await expect(importDialog).toBeVisible();
  await expect(importDialog).toContainText('+1 new');
  await importDialog.getByRole('button', { name: 'Merge backup' }).click();
  await expect(importDialog).toBeHidden();

  // Verify the folder is restored.
  await closeCommandCenter(page);
  await openSidebar(page);
  await expect(
    sidebar.locator('.ax-folder-row').filter({ hasText: 'Backup Folder' }),
  ).toBeVisible();

  await page.close();
});
