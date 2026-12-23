import { unzipSync } from 'fflate';
import { readFile } from 'node:fs/promises';
import { expect, test } from './fixtures';

test('exports a conversation as Markdown', async ({ openChatGptPage }) => {
  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  const firstRow = page.locator('#anexo-sidebar-host .ax-conv-row').first();
  await firstRow.hover();
  await firstRow.locator('.ax-conv-row__menu-btn').click();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page
      .locator('#anexo-sidebar-host .ax-conv-menu button')
      .filter({ hasText: 'Export Markdown' })
      .click(),
  ]);

  const downloadPath = await download.path();
  expect(downloadPath).toBeTruthy();
  const text = await readFile(downloadPath!, 'utf8');
  expect(text).toContain('# Designing a local-first bookmark system');
  expect(text).toContain('How should I design bookmarks that survive DOM changes?');
  expect(download.suggestedFilename()).toMatch(/\.md$/);

  await page.close();
});

test('selects multiple conversations for bulk actions', async ({ openChatGptPage }) => {
  const page = await openChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2, { timeout: 20_000 });

  await sidebar.locator('button[title="Select"]').click();
  await expect(sidebar.locator('.ax-conv-check input')).toHaveCount(2);
  await sidebar.locator('.ax-conv-check input').first().check();
  await expect(sidebar.locator('.ax-bulk-bar')).toContainText('1 selected');

  await sidebar.locator('.ax-bulk-bar').getByRole('button', { name: 'Star', exact: true }).click();
  await expect(sidebar.locator('.ax-bulk-bar')).toContainText('0 selected');

  await sidebar.locator('.ax-conv-check input').nth(0).check();
  await sidebar.locator('.ax-conv-check input').nth(1).check();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    sidebar.locator('.ax-bulk-bar').getByRole('button', { name: 'Export ZIP' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.zip$/);
  const downloadPath = await download.path();
  expect(downloadPath).toBeTruthy();
  const files = unzipSync(new Uint8Array(await readFile(downloadPath!)));
  expect(Object.keys(files).filter((name) => name.endsWith('.md'))).toHaveLength(2);
  expect(Object.keys(files).filter((name) => name.endsWith('.html'))).toHaveLength(3);
  expect(Object.keys(files)).toContain('print-all.html');
  expect(Object.keys(files)).toContain('README.txt');

  await page.close();
});

test('deletes conversations on ChatGPT as well as locally', async ({
  openChatGptPage,
  chatGptMock,
}) => {
  const page = await openChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2, { timeout: 20_000 });

  const firstRow = sidebar
    .locator('.ax-conv-row')
    .filter({ hasText: 'Designing a local-first bookmark system' });
  await firstRow.hover();
  await firstRow.locator('.ax-conv-row__menu-btn').click();
  const menu = sidebar.locator('.ax-conv-menu');
  await menu.getByRole('button', { name: 'Delete chat' }).click();
  await menu
    .locator('.ax-conv-menu__confirm')
    .getByRole('button', { name: 'Delete', exact: true })
    .click();

  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(1);
  await expect.poll(() => chatGptMock.deletedConversationIds.has('conv-anexo-1')).toBe(true);

  await sidebar.locator('button[title="Select"]').click();
  await sidebar.locator('.ax-conv-check input').check();
  const bulk = sidebar.locator('.ax-bulk-bar');
  await bulk.getByRole('button', { name: 'Delete', exact: true }).click();
  await bulk.getByRole('button', { name: 'Confirm', exact: true }).click();

  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(0);
  await expect.poll(() => chatGptMock.deletedConversationIds.has('conv-anexo-2')).toBe(true);
  await expect(sidebar.getByText('No conversations yet.')).toBeVisible();

  await page.close();
});
