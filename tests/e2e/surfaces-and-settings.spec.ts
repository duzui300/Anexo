import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DEFAULT_CHATGPT_URL, expect, test } from './fixtures';

test('renders the three surfaces without console errors', async ({ openChatGptPage }) => {
  const page = await openChatGptPage();
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));

  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#anexo-rail-host .ax-rail')).toBeVisible();
  await expect(page.locator('#anexo-overlay-host')).toHaveCount(1);
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toContainText('Anexo');

  await page.screenshot({ path: resolve(process.cwd(), 'test-results/anexo-surfaces.png') });

  expect(errors.filter((text) => !/favicon|ERR_FAILED/i.test(text))).toEqual([]);
  await page.close();
});

test('persists a settings toggle through the Command Center', async ({
  openChatGptPage,
  openCommandCenter,
}) => {
  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  await openCommandCenter(page);
  const sidebarRow = page
    .locator('#anexo-overlay-host .ax-setting-row')
    .filter({ hasText: 'Conversation organizer' })
    .first();
  const toggle = sidebarRow.getByRole('switch');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('#anexo-sidebar-host')).toBeHidden();

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('#anexo-overlay-host')).toHaveCount(1);
  await expect(page.locator('#anexo-sidebar-host')).toBeHidden();

  await openCommandCenter(page);
  const restored = page
    .locator('#anexo-overlay-host .ax-setting-row')
    .filter({ hasText: 'Conversation organizer' })
    .first()
    .getByRole('switch');
  await expect(restored).toHaveAttribute('aria-checked', 'false');
  await restored.click();

  const launcher = page.locator('#anexo-sidebar-host .ax-sidebar-launcher');
  await expect(launcher).toBeVisible();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.locator('#anexo-overlay-host .ax-command')).toBeHidden();
  await launcher.click();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible();

  await page.close();
});

test('opens the organizer from the leaf launcher and closes it on an outside click', async ({
  openChatGptPage,
}) => {
  const page = await openChatGptPage({ openSidebar: false });
  const launcher = page.locator('#anexo-sidebar-host .ax-sidebar-launcher');
  const panel = page.locator('#anexo-sidebar-host .ax-sidebar');

  await expect(launcher).toBeVisible({ timeout: 20_000 });
  await expect(panel).toBeHidden();
  await expect(launcher).toHaveAttribute('aria-expanded', 'false');

  await launcher.click();
  await expect(panel).toBeVisible();
  await expect(launcher).toHaveAttribute('aria-expanded', 'true');
  await expect(panel.locator('.ax-sidebar__search')).toBeVisible();

  await page.locator('.main__header').click();
  await expect(panel).toBeHidden();

  await launcher.click();
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();

  await page.close();
});

test('does not fetch the conversation index while the organizer is closed', async ({
  extensionContext,
}) => {
  const page = await extensionContext.newPage();
  const requests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/backend-api/conversations') requests.push(request.url());
  });

  await page.goto(DEFAULT_CHATGPT_URL, {
    waitUntil: 'domcontentloaded',
  });
  const launcher = page.locator('#anexo-sidebar-host .ax-sidebar-launcher');
  await expect(launcher).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1_000);
  expect(requests).toHaveLength(0);

  await launcher.click();
  await expect(page.locator('#anexo-sidebar-host .ax-conv-row__link')).toHaveCount(2, {
    timeout: 20_000,
  });
  expect(requests.length).toBeGreaterThan(0);

  await page.close();
});

test('settings toggles remove their tools from the surface', async ({
  openChatGptPage,
  openCommandCenter,
  closeCommandCenter,
  openSidebar,
}) => {
  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#anexo-rail-host .ax-whisker-tab')).toHaveCount(5);

  await openCommandCenter(page);
  const settingToggle = (label: string) =>
    page
      .locator('#anexo-overlay-host .ax-setting-row')
      .filter({
        has: page.locator('.ax-setting-label', { hasText: new RegExp(`^${label}$`) }),
      })
      .first()
      .getByRole('switch');

  await settingToggle('Minimap').click();
  await expect(page.locator('#anexo-rail-host .ax-whisker-tab')).toHaveCount(4);
  await expect(page.locator('#anexo-rail-host .ax-whisker-tab[title="Minimap"]')).toHaveCount(0);

  await settingToggle('Bookmarks').click();
  await expect(page.locator('#anexo-rail-host .ax-whisker-tab')).toHaveCount(3);
  await settingToggle('Notes').click();
  await expect(page.locator('#anexo-rail-host .ax-whisker-tab')).toHaveCount(2);

  await settingToggle('Export').click();
  await closeCommandCenter(page);
  await openSidebar(page);

  const firstRow = page.locator('#anexo-sidebar-host .ax-conv-row').first();
  await firstRow.hover();
  await firstRow.locator('.ax-conv-row__menu-btn').click();
  const menu = page.locator('#anexo-sidebar-host .ax-conv-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('button', { name: /Export Markdown/ })).toHaveCount(0);
  await firstRow.locator('.ax-conv-row__menu-btn').click();

  await openCommandCenter(page);
  await settingToggle('Export').click();
  await settingToggle('Notes').click();
  await settingToggle('Bookmarks').click();
  await settingToggle('Minimap').click();
  await expect(page.locator('#anexo-rail-host .ax-whisker-tab')).toHaveCount(5);
  await closeCommandCenter(page);
  await openSidebar(page);

  await firstRow.hover();
  await firstRow.locator('.ax-conv-row__menu-btn').click();
  await expect(menu.getByRole('button', { name: /Export Markdown/ })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.close();
});

test('shows inline timestamps and honors the timestamps toggle', async ({
  openChatGptPage,
  openCommandCenter,
}) => {
  const page = await openChatGptPage();
  await expect(page.locator('[data-ax-turn-time]')).toHaveCount(2, { timeout: 20_000 });
  await expect(page.locator('[data-ax-turn-time] time').first()).toHaveAttribute('datetime');

  await openCommandCenter(page);
  const row = page
    .locator('#anexo-overlay-host .ax-setting-row')
    .filter({ hasText: 'Message timestamps' })
    .first();
  const toggle = row.getByRole('switch');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('[data-ax-turn-time]')).toHaveCount(0);

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[data-ax-turn-time]')).toHaveCount(2);

  await page.keyboard.press('Escape');
  await page.close();
});

test('opens quick switch from the keyboard and runs a command', async ({ openChatGptPage }) => {
  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  await page.keyboard.press('Control+Shift+K');
  const palette = page.locator('#anexo-overlay-host .ax-palette');
  await expect(palette).toBeVisible();
  const input = palette.locator('input');
  await expect(input).toBeFocused();

  await input.fill('control center');
  const first = palette.getByRole('option').first();
  await expect(first).toContainText('Control Center');
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');

  await expect(page.locator('#anexo-overlay-host .ax-command')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#anexo-overlay-host .ax-command')).toBeHidden();

  await page.close();
});

test('quick switch finds a chat outside the loaded page', async ({ openChatGptPage }) => {
  const page = await openChatGptPage();
  await page.keyboard.press('Control+Shift+K');

  const palette = page.locator('#anexo-overlay-host .ax-palette');
  await expect(palette).toBeVisible();
  await palette.locator('input').fill('quantum');
  await expect(
    palette.getByRole('option').filter({ hasText: 'Hidden note-taking chat' }),
  ).toBeVisible();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/\/c\/conv-anexo-search-only/);
  await page.close();
});

test('quick switch opens a folder in the organizer', async ({ openChatGptPage }) => {
  const page = await openChatGptPage();
  await page.keyboard.press('Escape');
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeHidden();

  await page.keyboard.press('Control+Shift+K');
  const palette = page.locator('#anexo-overlay-host .ax-palette');
  await expect(palette).toBeVisible();
  await palette.locator('input').fill('all chats');
  await expect(palette.getByRole('option').filter({ hasText: 'All chats' })).toBeVisible();
  await page.keyboard.press('Enter');

  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible();
  await expect(page.locator('#anexo-sidebar-host .ax-conv-section__head')).toContainText(
    'All chats',
  );
  await page.close();
});

test('runs the ChatGPT adapter diagnostics check', async ({
  openChatGptPage,
  openCommandCenter,
}) => {
  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  await openCommandCenter(page);
  await page.locator('#anexo-overlay-host .ax-nav-item').last().click();
  const adapterCard = page.locator('#anexo-overlay-host .ax-card').last();
  await expect(adapterCard).toContainText('ChatGPT');
  await adapterCard.getByRole('button').click();
  await expect(adapterCard).toContainText('ok', { timeout: 10_000 });

  await page.close();
});

test('renders popup, welcome and options without an account', async ({
  extensionContext,
  extensionId,
}) => {
  const popup = await extensionContext.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`, { waitUntil: 'load' });
  await expect(popup.getByRole('heading', { name: 'Anexo' })).toBeVisible();
  await expect(popup.getByText('Open ChatGPT')).toBeVisible();
  await expect(popup.getByText('No account · Local data', { exact: true })).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Command Center' })).toBeVisible();
  await expect(popup.getByRole('switch', { name: 'Minimap' })).toHaveCount(0);
  await popup.close();

  const welcome = await extensionContext.newPage();
  await welcome.goto(`chrome-extension://${extensionId}/welcome.html`, { waitUntil: 'load' });
  await expect(welcome.getByText('Language', { exact: true }).first()).toBeVisible();
  await expect(welcome.getByText('简体中文', { exact: true })).toBeVisible();
  await welcome.close();

  const options = await extensionContext.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`, { waitUntil: 'load' });
  await expect(options.getByRole('heading', { name: 'Anexo settings' })).toBeVisible();
  await expect(options.getByPlaceholder(/Paste an API key/i)).toBeEnabled();
  await expect(options.getByRole('button', { name: 'Test connection' })).toBeEnabled();
  await options.close();
});

test('switches theme and locale in the Command Center and persists across reload', async ({
  openChatGptPage,
  openCommandCenter,
}) => {
  const page = await openChatGptPage();
  const sidebarHost = page.locator('#anexo-sidebar-host');
  const railHost = page.locator('#anexo-rail-host');
  const overlayHost = page.locator('#anexo-overlay-host');

  // Default URL has ?theme=dark, so system theme resolves to dark initially.
  await expect(sidebarHost).toHaveAttribute('data-ax-theme', 'dark');

  await openCommandCenter(page);
  const command = page.locator('#anexo-overlay-host .ax-command');
  const themeGroup = command.getByRole('group', { name: 'Theme' });
  await themeGroup.getByRole('button', { name: 'Light' }).click();

  await expect(sidebarHost).toHaveAttribute('data-ax-theme', 'light');
  await expect(railHost).toHaveAttribute('data-ax-theme', 'light');
  await expect(overlayHost).toHaveAttribute('data-ax-theme', 'light');

  // Switch locale to Simplified Chinese.
  const languageSelect = command.getByRole('combobox', { name: 'Language' });
  await languageSelect.selectOption('zh-CN');

  await expect(command.locator('.ax-command__title')).toHaveText('控制中心');
  await expect(page.locator('#anexo-sidebar-host .ax-root')).toHaveAttribute('lang', 'zh-CN');

  // Reload and confirm both light theme and zh-CN locale persist.
  await page.keyboard.press('Escape');
  await expect(command).toBeHidden();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(sidebarHost).toHaveAttribute('data-ax-theme', 'light', { timeout: 20_000 });
  await expect(page.locator('#anexo-sidebar-host .ax-root')).toHaveAttribute('lang', 'zh-CN');

  await page.locator('#anexo-sidebar-host .ax-sidebar-launcher').click();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toContainText('全部会话');

  // Switch back to Dark + English and verify updates.
  await page
    .locator('#anexo-sidebar-host .ax-sidebar')
    .getByRole('button', { name: '打开控制中心' })
    .click();
  await expect(command).toBeVisible();
  await command.getByRole('group', { name: '主题' }).getByRole('button', { name: '深色' }).click();
  await expect(sidebarHost).toHaveAttribute('data-ax-theme', 'dark');

  await command.getByRole('combobox', { name: '语言' }).selectOption('en');
  await expect(command.locator('.ax-command__title')).toHaveText('Control Center');
  await expect(page.locator('#anexo-sidebar-host .ax-root')).toHaveAttribute('lang', 'en');

  await page.close();
});

test('fills multiline template variables from Prompt Library and preserves newlines in composer', async ({
  openChatGptPage,
  openCommandCenter,
}) => {
  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  await openCommandCenter(page);
  const command = page.locator('#anexo-overlay-host .ax-command');
  // Switch to Light theme to also verify light-mode modal layout
  await command
    .getByRole('group', { name: 'Theme' })
    .getByRole('button', { name: 'Light' })
    .click();
  await command.locator('.ax-nav-item', { hasText: 'Library' }).click();

  const codeReviewRow = command.locator('.ax-prompt-row', { hasText: 'Code Review' }).first();
  const installBtn = codeReviewRow.getByRole('button', { name: 'Install' });
  if (await installBtn.isVisible()) {
    await installBtn.click();
  }

  const reviewDiffRow = command.locator('.ax-prompt-row', { hasText: 'Review diff' }).first();
  await expect(reviewDiffRow).toBeVisible();
  await reviewDiffRow.getByRole('button', { name: 'Insert' }).click();

  const modal = page.locator('#anexo-overlay-host .ax-prompt-variables');
  await expect(modal).toBeVisible();
  await expect(modal.locator('.ax-prompt-variables__title')).toHaveText('Review diff');

  const languageInput = modal.getByLabel('language');
  const codeTextarea = modal.getByLabel('code');
  await expect(languageInput).toHaveValue('TypeScript');

  const snippet = 'async function fetchWithRetry(url: string) {\n  return fetch(url);\n}';
  await codeTextarea.fill(snippet);
  await expect(modal.locator('.ax-prompt-var-form__preview')).toContainText(
    'Review the following TypeScript change',
  );
  await expect(modal.locator('.ax-prompt-var-form__preview')).toContainText(snippet);

  await page.screenshot({ path: resolve(process.cwd(), 'test-results/prompt-variable-modal.png') });

  // Escape closes only the variable modal without closing Command Center
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
  await expect(command).toBeVisible();

  // Re-open, fill, and submit via Insert button
  await reviewDiffRow.getByRole('button', { name: 'Insert' }).click();
  await expect(modal).toBeVisible();
  await modal.getByLabel('code').fill(snippet);
  await modal.getByRole('button', { name: 'Insert' }).click();
  await expect(modal).toBeHidden();
  await expect(command).toBeHidden();
  await expect(page.locator('#prompt-textarea')).toBeFocused();

  const composerText = await page.locator('#prompt-textarea').innerText();
  expect(composerText).toContain('Review the following TypeScript change');
  expect(composerText).toContain('async function fetchWithRetry(url: string) {');
  expect(composerText).toContain('return fetch(url);');

  // Restore dark theme so subsequent tests start cleanly
  await openCommandCenter(page);
  await command.locator('.ax-nav-item', { hasText: 'General' }).click();
  await command
    .getByRole('group', { name: 'Theme' })
    .getByRole('button', { name: 'System' })
    .click();
  await page.keyboard.press('Escape');
  await page.close();
});

test('traps Tab focus and arbitrates Escape across stacked dialogs over Command Center, OptimizerDialog, and SessionBoard', async ({
  configureByok,
  openChatGptPage,
  openCommandCenter,
  openSidebar,
}) => {
  await configureByok({ model: 'mock-optimizer' });
  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  const activeDialogClass = () =>
    page.evaluate(() => {
      let active: Element | null = document.activeElement;
      while (
        active &&
        'shadowRoot' in active &&
        (active as HTMLElement).shadowRoot?.activeElement
      ) {
        active = (active as HTMLElement).shadowRoot!.activeElement;
      }
      const dialog = active?.closest('[role="dialog"]');
      return dialog?.className ?? null;
    });

  // 1. PromptVariableDialog stacked over CommandCenter: Tab stays inside modal; Escape closes only modal.
  await openCommandCenter(page);
  const command = page.locator('#anexo-overlay-host .ax-command');
  await command.locator('.ax-nav-item', { hasText: 'Library' }).click();

  const codeReviewRow = command.locator('.ax-prompt-row', { hasText: 'Code Review' }).first();
  const installBtn = codeReviewRow.getByRole('button', { name: 'Install' });
  if (await installBtn.isVisible()) {
    await installBtn.click();
  }
  await command
    .locator('.ax-prompt-row', { hasText: 'Review diff' })
    .first()
    .getByRole('button', { name: 'Insert' })
    .click();

  const varDialog = page.locator('#anexo-overlay-host .ax-prompt-variables');
  await expect(varDialog).toBeVisible();
  await expect.poll(activeDialogClass).toContain('ax-prompt-variables');

  await page.keyboard.press('Shift+Tab');
  await expect.poll(activeDialogClass).toContain('ax-prompt-variables');
  await page.keyboard.press('Tab');
  await expect.poll(activeDialogClass).toContain('ax-prompt-variables');

  await page.keyboard.press('Escape');
  await expect(varDialog).toBeHidden();
  await expect(command).toBeVisible();

  // 2. CommandPalette stacked over CommandCenter: Escape closes only CommandPalette first.
  await page.keyboard.press('Control+Shift+K');
  const palette = page.locator('#anexo-overlay-host .ax-palette');
  await expect(palette).toBeVisible();
  await expect.poll(activeDialogClass).toContain('ax-palette');
  await page.keyboard.press('Tab');
  await expect.poll(activeDialogClass).toContain('ax-palette');

  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  await expect(command).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(command).toBeHidden();

  // 3. CommandCenter stacked over OptimizerDialog: Tab wraps in top dialog; Escape peels one layer at a time.
  const composer = page.locator('#prompt-textarea');
  await composer.click();
  await page.keyboard.type('draft prompt for stacked dialog check');
  const optimizeChip = page.locator('#anexo-overlay-host .ax-optimize-chip');
  await expect(optimizeChip).toBeVisible({ timeout: 20_000 });
  await optimizeChip.click();

  const optimizer = page.locator('#anexo-overlay-host .ax-optimizer');
  await expect(optimizer).toBeVisible();
  await expect.poll(activeDialogClass).toContain('ax-optimizer');

  await page.keyboard.press('Control+Shift+K');
  await expect(palette).toBeVisible();
  await palette.locator('input').fill('control center');
  await expect(palette.getByRole('option').first()).toContainText('Control Center');
  await page.keyboard.press('Enter');

  await expect(command).toBeVisible();
  await expect(optimizer).toBeVisible();
  await expect.poll(activeDialogClass).toContain('ax-command');
  await page.keyboard.press('Shift+Tab');
  await expect.poll(activeDialogClass).toContain('ax-command');

  await page.keyboard.press('Escape');
  await expect(command).toBeHidden();
  await expect(optimizer).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(optimizer).toBeHidden();

  // 4. CommandPalette stacked over SessionBoard with SessionAiDrawer open.
  await openSidebar(page);
  await page
    .locator('#anexo-sidebar-host')
    .getByRole('button', { name: 'Open session board' })
    .click();
  const board = page.locator('#anexo-overlay-host .ax-board');
  await expect(board).toBeVisible();
  await board.locator('.ax-board-ai-toggle').click();
  const drawer = board.locator('.ax-board-ai');
  await expect(drawer).toBeVisible();

  await page.keyboard.press('Shift+Tab');
  await expect.poll(activeDialogClass).toContain('ax-board');

  await page.keyboard.press('Control+Shift+K');
  await expect(palette).toBeVisible();
  await expect.poll(activeDialogClass).toContain('ax-palette');

  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  await expect(board).toBeVisible();
  await expect(drawer).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(board).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(board).toBeHidden();

  await page.close();
});

test('OptionsPage exports JSON, imports with ImportPreviewDialog focus trap, restores backups, resets workspace, and checks optional host permissions', async ({
  extensionContext,
  extensionId,
  dispatchDbCommand,
}) => {
  // Seed a local folder so export, reset, merge, and backup restore have observable state.
  const now = Date.now();
  await dispatchDbCommand({
    kind: 'folder/create',
    folder: {
      id: 'folder-options-e2e',
      name: 'Options Backup Folder',
      color: '#8b9d77',
      parentId: null,
      order: 0,
      createdAt: now,
      updatedAt: now,
    },
  });

  const options = await extensionContext.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`, { waitUntil: 'load' });
  await expect(options.getByRole('heading', { name: 'Anexo settings' })).toBeVisible();

  const dataSection = options.locator('#ax-options-data');
  await expect(dataSection).toBeVisible();

  // 1. JSON export from OptionsPage.
  const [download] = await Promise.all([
    options.waitForEvent('download'),
    dataSection.getByRole('button', { name: 'Export data' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  const exportPath = await download.path();
  expect(exportPath).toBeTruthy();
  const exported = JSON.parse(await readFile(exportPath!, 'utf8')) as {
    app?: string;
    db?: { folders?: Record<string, { name?: string }> };
  };
  expect(exported.app).toBe('anexo');
  expect(
    Object.values(exported.db?.folders ?? {}).some((f) => f.name === 'Options Backup Folder'),
  ).toBe(true);

  // 2. Two-step workspace reset (Cancel then Confirm) creates a pre-reset backup.
  await dataSection.getByRole('button', { name: 'Clear workspace data' }).click();
  await expect(dataSection.getByRole('button', { name: 'Confirm', exact: true })).toBeVisible();
  await dataSection.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dataSection.getByRole('button', { name: 'Clear workspace data' })).toBeVisible();

  await dataSection.getByRole('button', { name: 'Clear workspace data' }).click();
  await dataSection.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(dataSection.getByRole('button', { name: 'Clear workspace data' })).toBeVisible();

  // Verify folder was cleared from DB.
  const readFolderNames = () =>
    options.evaluate(async () => {
      const chromeApi = (
        globalThis as unknown as {
          chrome: {
            storage: {
              local: {
                get: (
                  key: string,
                ) => Promise<Record<string, { folders?: Record<string, { name?: string }> }>>;
              };
            };
          };
        }
      ).chrome;
      const stored = await chromeApi.storage.local.get('anexo:db');
      const db = stored['anexo:db'];
      return Object.values(db?.folders ?? {}).map((f) => f.name ?? '');
    });
  await expect.poll(readFolderNames).not.toContain('Options Backup Folder');

  // 3. ImportPreviewDialog Tab focus trap + Escape dismissal, then re-open and merge.
  const fileInput = dataSection.locator('input[type="file"][accept="application/json"]');
  await fileInput.setInputFiles(exportPath!);
  const importDialog = options.getByRole('dialog', { name: 'Import Anexo backup' });
  await expect(importDialog).toBeVisible();
  await expect(importDialog).toContainText('+1 new');

  const activeInsideImportDialog = () =>
    options.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
  await expect.poll(activeInsideImportDialog).toBe(true);
  await options.keyboard.press('Shift+Tab');
  await expect.poll(activeInsideImportDialog).toBe(true);
  await options.keyboard.press('Tab');
  await expect.poll(activeInsideImportDialog).toBe(true);

  await options.keyboard.press('Escape');
  await expect(importDialog).toBeHidden();

  await fileInput.setInputFiles(exportPath!);
  await expect(importDialog).toBeVisible();
  await importDialog.getByRole('button', { name: 'Merge backup' }).click();
  await expect(importDialog).toBeHidden();
  await expect.poll(readFolderNames).toContain('Options Backup Folder');

  // 4. Backup restore via OptionsPage automatic backup list.
  const restoreButton = dataSection.getByRole('button', { name: 'Restore', exact: true }).first();
  await expect(restoreButton).toBeVisible({ timeout: 10_000 });
  await restoreButton.click();
  await dataSection.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(
    dataSection.getByRole('button', { name: 'Restore', exact: true }).first(),
  ).toBeVisible();

  // 5. Optional host permissions section and chrome.permissions state verification.
  const permissionsSection = options.locator('.ax-options__permissions');
  await expect(permissionsSection).toBeVisible();
  const initialPermissions = await options.evaluate(async () => {
    const chromeApi = (
      globalThis as unknown as {
        chrome: {
          permissions: {
            getAll: () => Promise<{ origins?: string[]; permissions?: string[] }>;
          };
          runtime: {
            getManifest: () => { host_permissions?: string[] };
          };
        };
      }
    ).chrome;
    const all = await chromeApi.permissions.getAll();
    const required = new Set(chromeApi.runtime.getManifest().host_permissions ?? []);
    const optionalOrigins = (all.origins ?? []).filter((origin) => !required.has(origin));
    return { allOrigins: all.origins ?? [], optionalOrigins };
  });

  if (initialPermissions.optionalOrigins.length > 0) {
    await permissionsSection.getByRole('button', { name: 'Revoke all' }).click();
    await expect(
      permissionsSection.getByText('No optional AI host permissions are currently granted.'),
    ).toBeVisible();
    await expect
      .poll(() =>
        options.evaluate(async () => {
          const chromeApi = (
            globalThis as unknown as {
              chrome: {
                permissions: { getAll: () => Promise<{ origins?: string[] }> };
                runtime: { getManifest: () => { host_permissions?: string[] } };
              };
            }
          ).chrome;
          const all = await chromeApi.permissions.getAll();
          const required = new Set(chromeApi.runtime.getManifest().host_permissions ?? []);
          return (all.origins ?? []).filter((origin) => !required.has(origin));
        }),
      )
      .toEqual([]);
  } else {
    await expect(
      permissionsSection.getByText('No optional AI host permissions are currently granted.'),
    ).toBeVisible();
    await expect(permissionsSection.getByRole('button', { name: 'Revoke all' })).toHaveCount(0);
  }

  await options.close();
});
