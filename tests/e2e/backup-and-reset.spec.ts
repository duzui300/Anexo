import { readFile } from 'node:fs/promises';
import { expect, test } from './fixtures';

test('exports JSON backup from Command Center, resets workspace and imports backup in Options, and syncs live to ChatGPT tab', async ({
  extensionContext,
  extensionId,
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

  // Verify Command Center only exposes safe read-only data controls (no destructive actions).
  await expect(command.getByRole('button', { name: 'Clear workspace data' })).toHaveCount(0);
  await expect(command.getByRole('button', { name: 'Import data' })).toHaveCount(0);
  await expect(command.getByRole('button', { name: 'Manage data in Options' })).toBeVisible();

  // 1. Export JSON database backup from Command Center.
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

  await closeCommandCenter(page);
  await openSidebar(page);

  // 2. Open Options page and perform two-step workspace reset.
  const optionsPage = await extensionContext.newPage();
  await optionsPage.goto(`chrome-extension://${extensionId}/options.html`, {
    waitUntil: 'domcontentloaded',
  });
  const dataSection = optionsPage.locator('#ax-options-data');
  await expect(dataSection.getByRole('button', { name: 'Clear workspace data' })).toBeVisible();

  await dataSection.getByRole('button', { name: 'Clear workspace data' }).click();
  const confirmResetButton = dataSection.getByRole('button', { name: 'Confirm', exact: true });
  const cancelResetButton = dataSection.getByRole('button', { name: 'Cancel', exact: true });
  await expect(confirmResetButton).toBeVisible();
  await cancelResetButton.click();
  await expect(dataSection.getByRole('button', { name: 'Clear workspace data' })).toBeVisible();

  await dataSection.getByRole('button', { name: 'Clear workspace data' }).click();
  await confirmResetButton.click();
  await expect(dataSection.getByRole('button', { name: 'Clear workspace data' })).toBeVisible();

  // Verify the open ChatGPT tab sidebar updates live via background tab broadcast.
  await expect(sidebar.locator('.ax-folder-row').filter({ hasText: 'Backup Folder' })).toHaveCount(
    0,
  );

  // 3. Import the exported JSON backup in Options via ImportPreviewDialog.
  await dataSection
    .locator('input[type="file"][accept="application/json"]')
    .setInputFiles(backupPath!);

  const importDialog = optionsPage.getByRole('dialog', { name: 'Import Anexo backup' });
  await expect(importDialog).toBeVisible();
  await expect(importDialog).toContainText('+1 new');
  await importDialog.getByRole('button', { name: 'Merge backup' }).click();
  await expect(importDialog).toBeHidden();

  // Verify the folder is restored live in the open ChatGPT tab.
  await expect(
    sidebar.locator('.ax-folder-row').filter({ hasText: 'Backup Folder' }),
  ).toBeVisible();

  await optionsPage.close();
  await page.close();
});
