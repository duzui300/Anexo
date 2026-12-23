import { expect, test } from './fixtures';

test('opens the right rail and reports capabilities', async ({ openChatGptPage }) => {
  const page = await openChatGptPage();
  await expect(page.locator('#anexo-rail-host .ax-rail')).toBeVisible({ timeout: 20_000 });

  const rootHeight = await page.evaluate(() => {
    const host = document.querySelector('#anexo-rail-host')?.getBoundingClientRect().height ?? 0;
    const root =
      document
        .querySelector('#anexo-rail-host')
        ?.shadowRoot?.querySelector<HTMLElement>('.ax-root')
        ?.getBoundingClientRect().height ?? 0;
    return { host, root };
  });
  expect(rootHeight.root).toBeCloseTo(rootHeight.host, 0);

  await page.locator('#anexo-rail-host .ax-whisker-tab').nth(1).click();
  await expect(page.locator('#anexo-rail-host .ax-rail__panel')).toBeVisible();
  await expect(page.locator('#anexo-rail-host .ax-rail__title')).toContainText('Bookmarks');

  const rail = await page.evaluate(() => {
    const hostEl = document.querySelector('#anexo-rail-host');
    const host = hostEl?.getBoundingClientRect();
    const root = hostEl?.shadowRoot
      ?.querySelector<HTMLElement>('.ax-root')
      ?.getBoundingClientRect();
    const panel = hostEl?.shadowRoot
      ?.querySelector<HTMLElement>('.ax-rail__panel')
      ?.getBoundingClientRect();
    return {
      hostHeight: host?.height ?? 0,
      hostTop: host?.top ?? 0,
      hostBottom: host?.bottom ?? 0,
      rootHeight: root?.height ?? 0,
      panelHeight: panel?.height ?? 0,
      panelBottom: panel?.bottom ?? 0,
      maxHost: window.innerHeight * 0.72 + 1,
    };
  });
  expect(rail.rootHeight).toBeCloseTo(rail.hostHeight, 0);
  expect(rail.panelHeight).toBeGreaterThan(180);
  expect(rail.panelHeight).toBeLessThanOrEqual(rail.hostHeight + 1);
  expect(rail.panelBottom).toBeCloseTo(rail.hostBottom, 0);
  expect(rail.hostHeight).toBeLessThanOrEqual(rail.maxHost);
  expect(rail.hostTop).toBeGreaterThanOrEqual(0);

  await page.close();
});

test('closes the right rail when clicking elsewhere', async ({ openChatGptPage }) => {
  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  const panel = page.locator('#anexo-rail-host .ax-rail__panel');
  if (!(await panel.isVisible().catch(() => false))) {
    await page.locator('#anexo-rail-host .ax-whisker-tab').nth(1).click();
  }
  await expect(panel).toBeVisible();

  await page.locator('.main__header').click();
  await expect(panel).toHaveCount(0, { timeout: 5_000 });

  await page.close();
});

test('offers note and prompt actions for a text selection', async ({ openChatGptPage }) => {
  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  const paragraph = page.locator('[data-message-id="msg-assistant-1"] .markdown p').first();
  await paragraph.selectText();
  const toolbar = page.locator('#anexo-overlay-host .ax-selection-actions');
  await expect(toolbar).toBeVisible();

  await toolbar.getByRole('button', { name: 'Note' }).click();
  const notes = page.locator('#anexo-rail-host .ax-notes');
  await expect(notes).toBeVisible();
  await expect(notes.locator('.ax-note-editor')).toContainText('Store a conversation ID');
  await notes.getByRole('button', { name: 'Cancel' }).click();

  await paragraph.selectText();
  await expect(toolbar).toBeVisible();
  await toolbar.getByRole('button', { name: 'Save prompt' }).click();

  const library = page.locator('#anexo-overlay-host .ax-prompt-library');
  await expect(library).toBeVisible();
  await expect(library.getByPlaceholder(/Write the prompt/)).toHaveValue(/Store a conversation ID/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#anexo-overlay-host .ax-command')).toBeHidden();

  await page.close();
});

test('builds the minimap and creates bookmarks and notes', async ({ openChatGptPage }) => {
  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  const minimapTab = page.locator('#anexo-rail-host .ax-whisker-tab').nth(0);
  const minimap = page.locator('#anexo-rail-host .ax-minimap');
  await minimapTab.click();
  await page.waitForTimeout(1_000);
  if (!(await minimap.isVisible().catch(() => false))) await minimapTab.click();
  await expect(minimap).toBeVisible();
  // The default depth is "prompts", so only the user message is listed first.
  await expect(page.locator('#anexo-rail-host .ax-outline-row')).toHaveCount(1, {
    timeout: 15_000,
  });
  await minimap.getByRole('button', { name: 'All', exact: true }).click();
  await expect(page.locator('#anexo-rail-host .ax-outline-row')).toHaveCount(2);

  const first = page.locator('#anexo-rail-host .ax-minimap .ax-outline-row').first();
  await first.locator('.ax-outline-row__main').click();
  await expect(page.locator('[data-user-message-bubble="true"]').first()).toHaveCSS(
    'outline-color',
    'rgb(139, 157, 119)',
  );

  const second = page.locator('#anexo-rail-host .ax-minimap .ax-outline-row').nth(1);
  await second.locator('.ax-outline-row__main').click();
  await expect(page.locator('[data-chatgpt-selection-message-id="msg-assistant-1"]')).toHaveCSS(
    'outline-color',
    'rgb(139, 157, 119)',
  );

  await first.getByRole('button', { name: 'Bookmark message' }).click();

  await page.locator('#anexo-rail-host .ax-whisker-tab').nth(1).click();
  await expect(page.locator('#anexo-rail-host .ax-bookmarks .ax-outline-row')).toHaveCount(1);

  await page.locator('#anexo-rail-host .ax-whisker-tab').nth(0).click();
  await expect(minimap).toBeVisible();
  await page
    .locator('#anexo-rail-host .ax-minimap .ax-outline-row')
    .first()
    .getByRole('button', { name: 'Add note' })
    .click();

  const notes = page.locator('#anexo-rail-host .ax-notes');
  await expect(notes).toBeVisible();
  await notes.locator('.ax-note-editor__input').fill('A note anchored to the user message.');
  await notes.getByRole('button', { name: 'Add note' }).click();
  await expect(notes.locator('.ax-note-row')).toHaveCount(1);

  await page.close();
});

test('edits and deletes a note in the right rail', async ({ openChatGptPage }) => {
  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  await page.locator('#anexo-rail-host .ax-whisker-tab').nth(2).click();
  const notes = page.locator('#anexo-rail-host .ax-notes');
  await expect(notes).toBeVisible();

  await notes.locator('.ax-note-editor__input').fill('Initial note text.');
  await notes.getByRole('button', { name: 'Add note' }).click();

  const noteRow = notes.locator('.ax-note-row').first();
  await expect(noteRow).toContainText('Initial note text.');

  // Edit the note.
  await noteRow.getByRole('button', { name: 'Edit note' }).click();
  const editInput = noteRow.locator('.ax-note-editor__input');
  await expect(editInput).toHaveValue('Initial note text.');
  await editInput.fill('Updated note text.');
  await noteRow.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(noteRow).toContainText('Updated note text.');

  // Delete the note.
  await noteRow.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(notes.locator('.ax-note-row')).toHaveCount(0);

  await page.close();
});

test('jumps to and deletes a bookmark in the right rail', async ({ openChatGptPage }) => {
  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  // Create a bookmark from the minimap.
  const minimapTab = page.locator('#anexo-rail-host .ax-whisker-tab').nth(0);
  await minimapTab.click();
  const minimap = page.locator('#anexo-rail-host .ax-minimap');
  await expect(minimap).toBeVisible();
  await expect(minimap.locator('.ax-outline-row')).toHaveCount(1, { timeout: 15_000 });
  await minimap
    .locator('.ax-outline-row')
    .first()
    .getByRole('button', { name: 'Bookmark message' })
    .click();

  // Switch to Bookmarks, jump to the bookmarked message, and verify highlight.
  await page.locator('#anexo-rail-host .ax-whisker-tab').nth(1).click();
  const bookmarks = page.locator('#anexo-rail-host .ax-bookmarks');
  const bookmarkRow = bookmarks.locator('.ax-outline-row').first();
  await expect(bookmarkRow).toBeVisible();

  await bookmarkRow.locator('.ax-outline-row__main').click();
  await expect(page.locator('[data-user-message-bubble="true"]').first()).toHaveCSS(
    'outline-color',
    'rgb(139, 157, 119)',
  );

  // Delete the bookmark.
  await bookmarkRow.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(bookmarks.locator('.ax-outline-row')).toHaveCount(0);

  await page.close();
});

test('creates and toggles bookmarks from BookmarksPanel and SelectionActions when minimap is disabled', async ({
  openChatGptPage,
  openCommandCenter,
}) => {
  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  // Disable Minimap in Command Center while keeping Bookmarks enabled.
  await openCommandCenter(page);
  const minimapSwitch = page
    .locator('#anexo-overlay-host')
    .getByRole('switch', { name: 'Minimap', exact: true });
  if ((await minimapSwitch.getAttribute('aria-checked')) === 'true') {
    await minimapSwitch.click();
  }
  await expect(minimapSwitch).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
  await expect(page.locator('#anexo-overlay-host .ax-command')).toBeHidden();

  // Open Bookmarks tab (now the first whisker tab since Minimap is hidden).
  await page.locator('#anexo-rail-host .ax-whisker-tab[aria-label="Bookmarks"]').click();
  const bookmarks = page.locator('#anexo-rail-host .ax-bookmarks');
  await expect(bookmarks).toBeVisible();

  // Empty state must not instruct the user to use the disabled minimap.
  await expect(bookmarks.locator('.ax-empty')).not.toContainText(/minimap/i);

  // Turn picker defaults to the latest assistant turn and allows bookmarking directly.
  const turnSelect = bookmarks.getByRole('combobox', { name: 'Message to bookmark' });
  await expect(turnSelect).toBeVisible();
  await expect(turnSelect.locator('option')).toHaveCount(2);
  await bookmarks.getByRole('button', { name: 'Bookmark message' }).click();
  await expect(bookmarks.locator('.ax-outline-row')).toHaveCount(1);
  await expect(bookmarks.getByRole('button', { name: 'Remove bookmark' })).toBeVisible();

  // Highlight text in the already-bookmarked assistant message: toolbar shows Remove bookmark (no duplicate).
  const assistantParagraph = page
    .locator('[data-message-id="msg-assistant-1"] .markdown p')
    .first();
  await assistantParagraph.selectText();
  const toolbar = page.locator('#anexo-overlay-host .ax-selection-actions');
  await expect(toolbar).toBeVisible();
  await expect(toolbar.getByRole('button', { name: 'Remove bookmark' })).toBeVisible();
  await toolbar.getByRole('button', { name: 'Remove bookmark' }).click();
  await expect(toolbar).toBeHidden();
  await expect(bookmarks.locator('.ax-outline-row')).toHaveCount(0);

  // Highlight text again to add a bookmark directly from SelectionActions.
  await assistantParagraph.selectText();
  await expect(toolbar).toBeVisible();
  await toolbar.getByRole('button', { name: 'Bookmark', exact: true }).click();
  await expect(toolbar).toBeHidden();
  await expect(bookmarks.locator('.ax-outline-row')).toHaveCount(1);

  await page.close();
});

test('adds a prompt and inserts it from the palette', async ({
  openChatGptPage,
  openCommandCenter,
}) => {
  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  await openCommandCenter(page);
  await page.locator('#anexo-overlay-host .ax-nav-item').filter({ hasText: 'Library' }).click();

  const library = page.locator('#anexo-overlay-host .ax-prompt-library');
  await expect(library).toBeVisible();
  await library.getByPlaceholder('e.g. Code review').fill('Review prompt');
  await library
    .getByPlaceholder(/Write the prompt/)
    .fill('Review this code for bugs and edge cases.');
  await library.getByRole('button', { name: 'Add prompt' }).click();
  await expect(
    library.locator('.ax-prompt-row').filter({ hasText: 'Review prompt' }),
  ).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.locator('#anexo-overlay-host .ax-command')).toBeHidden();

  await expect(page.locator('#anexo-overlay-host .ax-prompt-chip')).toHaveCount(0);

  await page.locator('#prompt-textarea').fill('//');
  const palette = page.locator('#anexo-overlay-host .ax-prompt-palette');
  await expect(palette).toBeVisible();
  await palette.locator('.ax-prompt-palette__item').filter({ hasText: 'Review prompt' }).click();
  await expect(page.locator('#prompt-textarea')).toContainText(
    'Review this code for bugs and edge cases.',
  );

  await page.close();
});
