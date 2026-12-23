import { resolve } from 'node:path';
import { expect, test } from './fixtures';

test('lists conversations and assigns them to a folder', async ({
  openChatGptPage,
  chatGptMock,
}) => {
  const page = await openChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2, { timeout: 20_000 });
  expect(chatGptMock.getConversationAuth()).toBe('Bearer test-session-token');

  await sidebar.locator('.ax-sidebar__new').click();
  await sidebar.locator('.ax-folder-form input').fill('QA Folder');
  await expect(sidebar.locator('.ax-folder-form .ax-folder-swatch')).toHaveCount(12);
  await sidebar.locator('.ax-folder-form').getByRole('button', { name: 'Clay' }).click();
  await expect(
    sidebar.locator('.ax-folder-form').getByRole('button', { name: 'Clay' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await sidebar.locator('.ax-folder-form button[type="submit"]').click();
  const folderRow = sidebar.locator('.ax-folder-row').filter({ hasText: 'QA Folder' });
  await expect(folderRow).toBeVisible();
  await expect(folderRow.locator('.ax-folder-dot')).toHaveCSS(
    'background-color',
    'rgb(176, 137, 104)',
  );

  await sidebar.locator('.ax-folder-row').filter({ hasText: 'All chats' }).click();
  const firstRow = sidebar.locator('.ax-conv-row').first();
  await firstRow.hover();
  await firstRow.locator('.ax-conv-row__menu-btn').click();
  await sidebar.locator('.ax-conv-menu__folders button').filter({ hasText: 'QA Folder' }).click();

  await folderRow.click();
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(1);
  await expect(sidebar.locator('.ax-conv-row__link').first()).toContainText(
    'Designing a local-first bookmark system',
  );

  await sidebar.locator('.ax-sidebar__search').fill('zzzz');
  await expect(sidebar.getByText('No conversations match your filters.')).toBeVisible();

  await page.close();
});

test('renames, recolors, and deletes a folder', async ({ openChatGptPage }) => {
  const page = await openChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2, { timeout: 20_000 });

  await sidebar.locator('.ax-sidebar__new').click();
  await sidebar.locator('.ax-folder-form input').fill('Editable Folder');
  await sidebar.locator('.ax-folder-form button[type="submit"]').click();

  const initialRow = sidebar.locator('.ax-folder-row').filter({ hasText: 'Editable Folder' });
  await expect(initialRow).toBeVisible();
  await expect(initialRow.locator('.ax-folder-dot')).toHaveCSS(
    'background-color',
    'rgb(107, 79, 58)',
  );

  // Recolor by clicking the folder dot (cycles to the next palette color #8b9d77).
  await initialRow.locator('.ax-folder-dot').click();
  await expect(initialRow.locator('.ax-folder-dot')).toHaveCSS(
    'background-color',
    'rgb(139, 157, 119)',
  );

  // Rename the folder inline.
  await initialRow.hover();
  await initialRow.getByRole('button', { name: 'Rename' }).click();
  const renameInput = sidebar.locator('.ax-folder-rename');
  await expect(renameInput).toBeVisible();
  await renameInput.fill('Renamed Folder');
  await renameInput.press('Enter');

  const renamedRow = sidebar.locator('.ax-folder-row').filter({ hasText: 'Renamed Folder' });
  await expect(renamedRow).toBeVisible();
  await expect(
    sidebar.locator('.ax-folder-row').filter({ hasText: 'Editable Folder' }),
  ).toHaveCount(0);

  // Delete the folder with confirmation.
  await renamedRow.hover();
  await renamedRow.getByRole('button', { name: 'Delete folder' }).click();
  const confirmBox = sidebar.locator('.ax-folder-confirm');
  await expect(confirmBox).toBeVisible();
  await confirmBox.getByRole('button', { name: 'Delete', exact: true }).click();

  await expect(sidebar.locator('.ax-folder-row').filter({ hasText: 'Renamed Folder' })).toHaveCount(
    0,
  );
  await page.close();
});

test('searches chats that are outside the loaded page', async ({ openChatGptPage }) => {
  const page = await openChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2, { timeout: 20_000 });

  const search = sidebar.locator('.ax-sidebar__search');
  await search.fill('quantum');
  await expect(
    sidebar.locator('.ax-conv-row__link').filter({ hasText: 'Hidden note-taking chat' }),
  ).toBeVisible();

  // A local title match still appears while the server result is deduplicated by id.
  await search.fill('Chrome MV3');
  await expect(
    sidebar.locator('.ax-conv-row__link').filter({ hasText: 'Chrome MV3 service worker notes' }),
  ).toBeVisible();

  await search.fill('');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2);

  await page.close();
});

test('drags a folder to nest it and to reorder siblings', async ({ openChatGptPage }) => {
  const page = await openChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2, { timeout: 20_000 });

  for (const name of ['Drag A', 'Drag B', 'Drag C']) {
    await sidebar.locator('.ax-sidebar__new').click();
    await sidebar.locator('.ax-folder-form input').fill(name);
    await sidebar.locator('.ax-folder-form button[type="submit"]').click();
    await expect(sidebar.locator('.ax-folder-row').filter({ hasText: name })).toBeVisible();
  }

  const rowA = sidebar.locator('.ax-folder-row').filter({ hasText: 'Drag A' });
  const rowB = sidebar.locator('.ax-folder-row').filter({ hasText: 'Drag B' });
  const rowC = sidebar.locator('.ax-folder-row').filter({ hasText: 'Drag C' });

  await rowA.dragTo(rowB);
  await expect.poll(async () => rowA.evaluate((element) => element.style.paddingLeft)).toBe('18px');

  await rowC.dragTo(rowB, { targetPosition: { x: 20, y: 2 } });
  const cBox = await rowC.boundingBox();
  const bBox = await rowB.boundingBox();
  expect(cBox).toBeTruthy();
  expect(bBox).toBeTruthy();
  expect(cBox!.y).toBeLessThan(bBox!.y);

  await page.close();
});

test('opens the session board, filters folders, files a chat, and searches all history', async ({
  openChatGptPage,
}) => {
  const page = await openChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2, { timeout: 20_000 });

  await sidebar.locator('.ax-sidebar__new').click();
  await sidebar.locator('.ax-folder-form input').fill('Board Folder');
  await sidebar.locator('.ax-folder-form button[type="submit"]').click();
  await expect(sidebar.locator('.ax-folder-row').filter({ hasText: 'Board Folder' })).toBeVisible();
  await sidebar.locator('.ax-folder-row').filter({ hasText: 'All chats' }).click();

  await sidebar.getByRole('button', { name: 'Open session board' }).click();
  const board = page.locator('#anexo-overlay-host .ax-board');
  await expect(board).toBeVisible();
  await expect(board.getByRole('heading', { name: 'Sessions' })).toBeVisible();
  await expect(board.locator('.ax-board-card')).toHaveCount(2);
  await page.screenshot({
    path: resolve(process.cwd(), 'test-results/session-board.png'),
  });

  // A card's folder chip opens a move menu, so one chat moves without select mode.
  const chromeCard = board
    .locator('.ax-board-card')
    .filter({ hasText: 'Chrome MV3 service worker notes' });
  await chromeCard.locator('.ax-board-card__folder').click();
  const moveMenu = board.locator('.ax-board-move-menu');
  await expect(moveMenu).toBeVisible();
  await page.screenshot({
    path: resolve(process.cwd(), 'test-results/session-move-menu.png'),
  });
  await moveMenu.locator('input').fill('Board');
  await moveMenu.getByRole('button', { name: /Board Folder/ }).click();
  await expect(moveMenu).toBeHidden();
  await expect(chromeCard.locator('.ax-board-card__folder')).toContainText('Board Folder');

  // Escape closes the menu without closing the board.
  await chromeCard.locator('.ax-board-card__folder').click();
  await expect(moveMenu).toBeVisible();
  await expect(moveMenu.locator('input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(moveMenu).toBeHidden();
  await expect(board).toBeVisible();
  await expect(chromeCard.locator('.ax-board-card__folder')).toBeFocused();

  await board.locator('.ax-board-rail__row').filter({ hasText: 'Board Folder' }).click();
  await expect(board.locator('.ax-board-card')).toHaveCount(1);
  await expect(board.locator('.ax-board-card')).toContainText('Chrome MV3 service worker notes');
  await board.locator('.ax-board-rail__row').filter({ hasText: 'All chats' }).click();
  await expect(board.locator('.ax-board-card')).toHaveCount(2);

  await board.getByRole('button', { name: 'Select', exact: true }).click();
  const bookmarkCard = board
    .locator('.ax-board-card')
    .filter({ hasText: 'Designing a local-first bookmark system' });
  // In select mode a card click toggles selection instead of opening the chat.
  await bookmarkCard.locator('.ax-board-card__title').click();
  await expect(board.locator('.ax-board-bulk')).toContainText('1 selected');

  const moveButton = board.getByRole('button', { name: 'Move', exact: true });
  await expect(moveButton).toBeDisabled();
  await board.locator('.ax-board-bulk select').selectOption({ label: 'Board Folder' });
  await expect(moveButton).toBeEnabled();
  await moveButton.click();

  await board.locator('.ax-board-rail__row').filter({ hasText: 'Board Folder' }).click();
  await expect(board.locator('.ax-board-card')).toHaveCount(2);
  await board.locator('.ax-board-rail__row').filter({ hasText: 'All chats' }).click();

  await board.locator('.ax-board__search input').fill('quantum');
  await expect(
    board.locator('.ax-board-card').filter({ hasText: 'Hidden note-taking chat' }),
  ).toBeVisible();

  await board.locator('.ax-board__search input').fill('');
  await expect(board.locator('.ax-board-card')).toHaveCount(2);
  await board
    .locator('.ax-board-card')
    .filter({ hasText: 'Designing a local-first bookmark system' })
    .dragTo(board.locator('.ax-board-rail__row').filter({ hasText: 'Board Folder' }));
  await expect(board.getByText('Chats moved: 1.')).toBeVisible();

  await board
    .locator('.ax-board-card')
    .filter({ hasText: 'Chrome MV3 service worker notes' })
    .dragTo(board.locator('.ax-board-rail__row').filter({ hasText: 'Unfiled' }));
  await board.locator('.ax-board-rail__row').filter({ hasText: 'Board Folder' }).click();
  await expect(board.locator('.ax-board-card')).toHaveCount(1);
  await expect(board.locator('.ax-board-card')).toContainText(
    'Designing a local-first bookmark system',
  );
  await board.locator('.ax-board-rail__row').filter({ hasText: 'Unfiled' }).click();
  await expect(board.locator('.ax-board-card')).toHaveCount(1);
  await expect(board.locator('.ax-board-card')).toContainText('Chrome MV3 service worker notes');

  // Changing the scope clears a selection that would otherwise act on hidden cards.
  await board.locator('.ax-board-rail__row').filter({ hasText: 'All chats' }).click();
  await board.getByRole('button', { name: 'Select', exact: true }).click();
  await board
    .locator('.ax-board-card')
    .filter({ hasText: 'Chrome MV3 service worker notes' })
    .locator('.ax-board-card__title')
    .click();
  await expect(board.locator('.ax-board-bulk')).toBeVisible();
  await board.locator('.ax-board-rail__row').filter({ hasText: 'Starred' }).click();
  await expect(board.locator('.ax-board-bulk')).toBeHidden();

  await page.keyboard.press('Escape');
  await expect(board).toBeHidden();
  await expect(sidebar.locator('.ax-sidebar')).toBeHidden();
  await page.close();
});

test('opens the session board from quick switch', async ({ openChatGptPage }) => {
  const page = await openChatGptPage();
  await page.keyboard.press('Control+Shift+K');

  const palette = page.locator('#anexo-overlay-host .ax-palette');
  await expect(palette).toBeVisible();
  await palette.getByRole('option').filter({ hasText: 'Open session board' }).click();

  const board = page.locator('#anexo-overlay-host .ax-board');
  await expect(board).toBeVisible();
  await expect(board.getByRole('heading', { name: 'Sessions' })).toBeVisible();
  await expect(board.locator('.ax-board__search input')).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(board).toBeHidden();
  await page.close();
});

test('filters native ChatGPT Projects in the sidebar and session board', async ({
  openChatGptPage,
}) => {
  const page = await openChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2, { timeout: 20_000 });

  // Sidebar project filter strip and project badges on matching conversations.
  const projectsStrip = sidebar.locator('.ax-projects-strip');
  await expect(projectsStrip).toBeVisible();
  const allChip = projectsStrip.locator('.ax-project-chip').filter({ hasText: /^All$/ });
  const researchChip = projectsStrip.locator('.ax-project-chip').filter({
    hasText: 'Research Hub',
  });
  const releaseChip = projectsStrip.locator('.ax-project-chip').filter({
    hasText: 'Release Ops',
  });
  await expect(allChip).toHaveAttribute('aria-pressed', 'true');
  await expect(researchChip).toBeVisible();
  await expect(releaseChip).toBeVisible();

  const bookmarkRow = sidebar
    .locator('.ax-conv-row')
    .filter({ hasText: 'Designing a local-first bookmark system' });
  const mv3Row = sidebar
    .locator('.ax-conv-row')
    .filter({ hasText: 'Chrome MV3 service worker notes' });
  await expect(bookmarkRow.locator('.ax-project-badge')).toHaveText('Research Hub');
  await expect(mv3Row.locator('.ax-project-badge')).toHaveCount(0);

  await researchChip.click();
  await expect(researchChip).toHaveAttribute('aria-pressed', 'true');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(1);
  await expect(sidebar.locator('.ax-conv-row__link').first()).toContainText(
    'Designing a local-first bookmark system',
  );

  await releaseChip.click();
  await expect(releaseChip).toHaveAttribute('aria-pressed', 'true');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(0);
  await expect(sidebar.getByText('No conversations yet.')).toBeVisible();

  await allChip.click();
  await expect(allChip).toHaveAttribute('aria-pressed', 'true');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2);

  // Session Board rail projects section, card badge, and project filtering.
  await sidebar.getByRole('button', { name: 'Open session board' }).click();
  const board = page.locator('#anexo-overlay-host .ax-board');
  await expect(board).toBeVisible();
  await expect(board.locator('.ax-board-card')).toHaveCount(2);

  const boardProjects = board.locator('.ax-board-rail__projects');
  await expect(boardProjects).toBeVisible();
  const boardResearchRow = boardProjects.locator('.ax-board-rail__project', {
    hasText: 'Research Hub',
  });
  const boardReleaseRow = boardProjects.locator('.ax-board-rail__project', {
    hasText: 'Release Ops',
  });
  await expect(boardResearchRow.locator('.ax-row-badge')).toHaveText('1');
  await expect(boardReleaseRow.locator('.ax-row-badge')).toHaveCount(0);

  const boardBookmarkCard = board
    .locator('.ax-board-card')
    .filter({ hasText: 'Designing a local-first bookmark system' });
  await expect(boardBookmarkCard.locator('.ax-board-card__project')).toHaveText('Research Hub');

  await boardResearchRow.click();
  await expect(boardResearchRow).toHaveAttribute('data-active', 'true');
  await expect(board.locator('.ax-board-card')).toHaveCount(1);
  await expect(board.locator('.ax-board-card')).toContainText(
    'Designing a local-first bookmark system',
  );

  await boardReleaseRow.click();
  await expect(boardReleaseRow).toHaveAttribute('data-active', 'true');
  await expect(board.locator('.ax-board-card')).toHaveCount(0);
  await expect(board.getByText('No chats match this view.')).toBeVisible();

  await board.locator('.ax-board-rail__row').filter({ hasText: 'All chats' }).click();
  await expect(board.locator('.ax-board-card')).toHaveCount(2);

  await page.keyboard.press('Escape');
  await expect(board).toBeHidden();
  await page.close();
});
