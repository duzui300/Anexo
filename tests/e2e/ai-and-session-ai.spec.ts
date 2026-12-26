import { resolve } from 'node:path';
import { expect, fetchLastOpenAiRequest, test } from './fixtures';

test('configures BYOK and streams the optimizer and side chat', async ({
  extensionContext,
  extensionId,
  openChatGptPage,
}) => {
  test.slow();
  const apiKey = `test-key-byok-${Date.now()}`;

  const options = await extensionContext.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`, { waitUntil: 'load' });
  await expect(options.getByRole('heading', { name: 'Anexo settings' })).toBeVisible();

  await options.getByPlaceholder('https://api.openai.com/v1').fill('http://127.0.0.1:11435/v1');
  await options.getByLabel('Model', { exact: true }).fill('mock-optimizer');
  await options.locator('select').nth(1).selectOption('max');
  await options.locator('input[type="password"]').fill(apiKey);

  await options.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(options.locator('.ax-badge').filter({ hasText: 'Saved' })).toBeVisible();

  await options.getByRole('button', { name: 'Test connection' }).click();
  await expect(options.getByText(/Connected in \d+ ms/)).toBeVisible({ timeout: 20_000 });

  // The raw key must never be written to chrome.storage.local (the DB file).
  const stored = await options.evaluate(async () => {
    const chromeApi = (
      globalThis as unknown as {
        chrome: { storage: { local: { get: (keys: null) => Promise<Record<string, unknown>> } } };
      }
    ).chrome;
    return JSON.stringify(await chromeApi.storage.local.get(null));
  });
  expect(stored).not.toContain(apiKey);
  await options.close();

  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  const chip = page.locator('#anexo-overlay-host .ax-optimize-chip');
  await expect(chip).toHaveCount(0);

  const composer = page.locator('#prompt-textarea');
  await composer.click();
  await page.keyboard.type('write about cats');

  await expect(chip).toBeVisible({ timeout: 20_000 });

  const pageLeak = await page.evaluate(
    (secret) =>
      document.documentElement.innerHTML.includes(secret) ||
      JSON.stringify(localStorage).includes(secret),
    apiKey,
  );
  expect(pageLeak).toBe(false);

  await chip.click();
  const dialog = page.locator('#anexo-overlay-host .ax-optimizer');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.ax-optimizer__output')).toContainText(
    'Rewrite this as a clear, detailed prompt',
    { timeout: 20_000 },
  );

  const lastRequest = await fetchLastOpenAiRequest({ token: apiKey });
  expect(lastRequest).toMatchObject({
    model: 'mock-optimizer',
    stream: true,
    reasoning_effort: 'max',
    firstRole: 'system',
    messageCount: 2,
    hasAuth: true,
  });
  expect(lastRequest.max_tokens).toBe(1500);

  await dialog.getByRole('button', { name: 'Use prompt' }).click();
  await expect(dialog).toBeHidden();
  await expect(composer).toContainText('Rewrite this as a clear, detailed prompt');

  await page.locator('#anexo-rail-host .ax-whisker-tab').nth(3).click();
  const sideInput = page.locator('#anexo-rail-host .ax-sidechat__input');
  await expect(sideInput).toBeVisible();
  await sideInput.fill('What is this chat about?');
  await sideInput.press('Enter');

  await expect(page.locator('#anexo-rail-host .ax-sidechat__msg--user').last()).toContainText(
    'What is this chat about?',
  );
  await expect(page.locator('#anexo-rail-host .ax-sidechat__msg--assistant').last()).toContainText(
    'Rewrite this as a clear',
    { timeout: 20_000 },
  );

  await page.close();
});

test('optimizes a new prompt with AI in the library', async ({
  configureByok,
  openChatGptPage,
  openCommandCenter,
}) => {
  await configureByok({ model: 'mock-optimizer' });

  const page = await openChatGptPage();
  await openCommandCenter(page);
  await page.locator('#anexo-overlay-host .ax-nav-item').filter({ hasText: 'Library' }).click();

  const card = page.locator('#anexo-overlay-host .ax-prompt-library .ax-card');
  const content = card.getByPlaceholder(/Write the prompt/);
  await card.getByPlaceholder('e.g. Code review').fill('AI optimized prompt');
  await content.fill('write about cats');

  const optimize = card.getByRole('button', { name: 'AI optimize' });
  await expect(optimize).toBeEnabled();
  await optimize.click();
  await expect(content).toHaveValue(/Rewrite this as a clear, detailed prompt/, {
    timeout: 20_000,
  });
  await expect(
    page
      .locator('#anexo-overlay-host .ax-prompt-library')
      .getByText('AI optimized the draft. Review it before saving.'),
  ).toBeVisible();

  await card.getByRole('button', { name: 'Add prompt' }).click();
  await expect(
    page.locator('#anexo-overlay-host .ax-prompt-row').filter({ hasText: 'AI optimized prompt' }),
  ).toBeVisible();

  await page.close();
});

test('suggests follow-ups with the configured provider', async ({
  configureByok,
  dispatchDbCommand,
  openChatGptPage,
}) => {
  const { apiKey } = await configureByok({ model: 'mock-followups' });
  await dispatchDbCommand({ kind: 'settings/patch', patch: { features: { followUps: 'ai' } } });

  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  await page.locator('#anexo-rail-host .ax-whisker-tab').nth(4).click();
  const panel = page.locator('#anexo-rail-host .ax-followups');
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Suggest follow-ups' }).click();
  await expect(panel.locator('.ax-followups__item')).toHaveCount(3, { timeout: 20_000 });
  await expect(panel.locator('.ax-followups__item').first()).toHaveText('Tell me more');

  await panel.locator('.ax-followups__item').nth(1).click();
  await expect(page.locator('#prompt-textarea')).toContainText('Show me an example');

  const lastRequest = await fetchLastOpenAiRequest({ token: apiKey });
  expect(lastRequest).toMatchObject({
    model: 'mock-followups',
    firstRole: 'system',
    messageCount: 2,
    hasAuth: true,
  });
  expect(lastRequest.max_tokens).toBe(1500);

  await page.close();
});

test('surfaces provider authentication and rate-limit errors', async ({
  configureByok,
  setProviderModel,
  openChatGptPage,
}) => {
  await configureByok({ model: 'mock-401' });

  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });
  await page.locator('#prompt-textarea').click();
  await page.keyboard.type('rewrite this prompt');

  const chip = page.locator('#anexo-overlay-host .ax-optimize-chip');
  await expect(chip).toBeVisible({ timeout: 20_000 });
  await chip.click();

  const dialog = page.locator('#anexo-overlay-host .ax-optimizer');
  await expect(dialog.locator('.ax-optimizer__error')).toContainText('Invalid API key', {
    timeout: 10_000,
  });
  await dialog.locator('.ax-optimizer__header .ax-icon-btn').click();

  await setProviderModel('mock-429');
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(dialog.locator('.ax-optimizer__error')).toContainText('Rate limit reached', {
    timeout: 10_000,
  });
  await dialog.locator('.ax-optimizer__header .ax-icon-btn').click();

  await page.close();
});

test('stops an in-flight side chat stream', async ({ configureByok, openChatGptPage }) => {
  await configureByok({ model: 'mock-abort' });

  const page = await openChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  const railTab = page.locator('#anexo-rail-host .ax-whisker-tab').nth(3);
  const sideInput = page.locator('#anexo-rail-host .ax-sidechat__input');
  await railTab.click();
  if (!(await sideInput.isVisible().catch(() => false))) await railTab.click();
  await expect(sideInput).toBeVisible();

  await sideInput.fill('Start a stream that never ends');
  await sideInput.press('Enter');

  const streamed = page.locator('#anexo-rail-host .ax-sidechat__msg--assistant').last();
  await expect(streamed).toContainText('This stream will never finish.', { timeout: 10_000 });

  const stop = page.locator('#anexo-rail-host .ax-sidechat__send svg.lucide-square');
  await expect(stop).toBeVisible();
  await stop.click();

  await expect(stop).toHaveCount(0);
  await expect(page.locator('#anexo-rail-host .ax-sidechat__msg--assistant').last()).toContainText(
    'This stream will never finish.',
  );

  await page.close();
});

test('opens SessionAiDrawer, applies a local plan, and undoes local changes', async ({
  configureByok,
  openChatGptPage,
}) => {
  const { apiKey } = await configureByok({ model: 'mock-session-agent' });

  const page = await openChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2, { timeout: 20_000 });

  await sidebar.getByRole('button', { name: 'Open session board' }).click();
  const board = page.locator('#anexo-overlay-host .ax-board');
  await expect(board).toBeVisible();

  // Open the AI Organizer drawer.
  await board.locator('.ax-board-ai-toggle').click();
  const drawer = board.locator('.ax-board-ai');
  await expect(drawer).toBeVisible();

  // Submit an organization instruction.
  const input = drawer.locator('.ax-board-ai__input');
  await input.fill('Organize my bookmark chat into a folder');
  await input.press('Enter');

  // Verify streamed plan renders with two checked local actions.
  const plan = drawer.locator('.ax-board-ai__plan');
  await expect(plan).toBeVisible({ timeout: 20_000 });
  await expect(plan.locator('.ax-board-ai__plan-item')).toHaveCount(2);
  await expect(plan).toContainText('Create folder "AI Organized"');
  await expect(plan).toContainText('Move 1 chat(s) -> AI Organized');

  const lastRequest = await fetchLastOpenAiRequest({ token: apiKey });
  expect(lastRequest).toMatchObject({
    model: 'mock-session-agent',
    stream: true,
    hasAuth: true,
  });

  await page.screenshot({
    path: resolve(process.cwd(), 'test-results/session-ai-drawer.png'),
  });

  // Apply the selected local actions and verify the folder + assignment in the board.
  await plan.getByRole('button', { name: 'Apply selected (2)' }).click();
  await expect(plan.locator('.ax-board-ai__status')).toContainText('2 local changes applied');

  const aiFolderRow = board.locator('.ax-board-rail__row').filter({ hasText: 'AI Organized' });
  await expect(aiFolderRow).toBeVisible();
  await aiFolderRow.click();
  await expect(board.locator('.ax-board-card')).toHaveCount(1);
  await expect(board.locator('.ax-board-card')).toContainText(
    'Designing a local-first bookmark system',
  );

  // Undo local changes and verify the folder is removed.
  await plan.getByRole('button', { name: 'Undo local changes' }).click();
  await expect(plan.locator('.ax-board-ai__status')).toContainText('Local folder changes undone.');
  await expect(
    board.locator('.ax-board-rail__row').filter({ hasText: 'AI Organized' }),
  ).toHaveCount(0);

  await page.close();
});

test('SessionAiDrawer requests inspect consent, fetches only checked chats, and streams follow-up plan', async ({
  configureByok,
  openChatGptPage,
  chatGptMock,
}) => {
  const { apiKey } = await configureByok({ model: 'mock-session-agent-inspect' });

  const page = await openChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2, { timeout: 20_000 });

  await sidebar.getByRole('button', { name: 'Open session board' }).click();
  const board = page.locator('#anexo-overlay-host .ax-board');
  await expect(board).toBeVisible();

  await board.locator('.ax-board-ai-toggle').click();
  const drawer = board.locator('.ax-board-ai');
  await expect(drawer).toBeVisible();

  const input = drawer.locator('.ax-board-ai__input');
  await input.fill('Inspect my chats before filing them');
  await input.press('Enter');

  // Inspect consent card should list both chats checked by default.
  const inspectCard = drawer.locator('.ax-board-ai__inspect-card');
  await expect(inspectCard).toBeVisible({ timeout: 20_000 });
  await expect(inspectCard).toContainText('Inspect chats (2)');
  await expect(inspectCard).toContainText('Need excerpts to classify accurately.');
  await expect(inspectCard).toContainText(
    'Up to 4 short message excerpts per selected chat will be sent to your configured external AI provider.',
  );

  const inspectBoxes = inspectCard.getByRole('checkbox');
  await expect(inspectBoxes).toHaveCount(2);
  await expect(inspectBoxes.nth(0)).toBeChecked();
  await expect(inspectBoxes.nth(1)).toBeChecked();

  // Uncheck the second conversation so only conv-anexo-1 is inspected.
  await inspectBoxes.nth(1).uncheck();
  await expect(inspectCard.getByRole('button', { name: 'Inspect selected (1)' })).toBeEnabled();

  chatGptMock.fetchedConversationIds.length = 0;
  await inspectCard.getByRole('button', { name: 'Inspect selected (1)' }).click();

  // Follow-up plan should arrive after fetching only conv-anexo-1.
  const followUpPlan = drawer.locator('.ax-board-ai__plan').last();
  await expect(followUpPlan).toBeVisible({ timeout: 20_000 });
  await expect(followUpPlan).toContainText('Create folder "Inspected Research"');
  await expect(followUpPlan).toContainText('Move 1 chat(s) -> Inspected Research');

  expect(chatGptMock.fetchedConversationIds).toContain('conv-anexo-1');
  expect(chatGptMock.fetchedConversationIds).not.toContain('conv-anexo-2');

  const lastRequest = await fetchLastOpenAiRequest({ token: apiKey });
  expect(lastRequest).toMatchObject({
    model: 'mock-session-agent-inspect',
    hasInspectedExcerpts: true,
  });

  await page.close();
});

test('SessionAiDrawer defaults remote actions unchecked, excludes unknown IDs, and applies opted-in remote/destructive actions', async ({
  configureByok,
  openChatGptPage,
  chatGptMock,
}) => {
  await configureByok({ model: 'mock-session-agent-mixed' });

  const page = await openChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2, { timeout: 20_000 });

  await sidebar.getByRole('button', { name: 'Open session board' }).click();
  const board = page.locator('#anexo-overlay-host .ax-board');
  await expect(board).toBeVisible();

  await board.locator('.ax-board-ai-toggle').click();
  const drawer = board.locator('.ax-board-ai');
  await expect(drawer).toBeVisible();

  const input = drawer.locator('.ax-board-ai__input');
  await input.fill('Organize, rename, archive, and clean up');
  await input.press('Enter');

  const plan = drawer.locator('.ax-board-ai__plan');
  await expect(plan).toBeVisible({ timeout: 20_000 });
  await expect(plan).toContainText('2 unknown chat IDs excluded');

  // Local actions (0, 1) checked by default; remote/destructive actions (2, 3, 4) unchecked.
  const checkboxes = plan.getByRole('checkbox');
  await expect(checkboxes).toHaveCount(5);
  await expect(checkboxes.nth(0)).toBeChecked();
  await expect(checkboxes.nth(1)).toBeChecked();
  await expect(checkboxes.nth(2)).not.toBeChecked();
  await expect(checkboxes.nth(3)).not.toBeChecked();
  await expect(checkboxes.nth(4)).not.toBeChecked();
  await expect(plan.getByRole('button', { name: 'Apply selected (2)' })).toBeVisible();

  // Opt in to rename, archive, and delete.
  await checkboxes.nth(2).check();
  await checkboxes.nth(3).check();
  await checkboxes.nth(4).check();
  await expect(plan.getByRole('button', { name: 'Apply selected (5)' })).toBeVisible();

  // First click requires permanent-delete confirmation; second click executes all 5 actions.
  await plan.getByRole('button', { name: 'Apply selected (5)' }).click();
  const confirmDelete = plan.getByRole('button', { name: 'Confirm permanent delete' });
  await expect(confirmDelete).toBeVisible();
  await confirmDelete.click();

  await expect(plan.locator('.ax-board-ai__status')).toContainText('2 local changes applied', {
    timeout: 20_000,
  });
  await expect(plan.locator('.ax-board-ai__status')).toContainText('3 ChatGPT updates applied');

  // Verify local folder was created.
  await expect(
    board.locator('.ax-board-rail__row').filter({ hasText: 'Mixed Plan Folder' }),
  ).toBeVisible();

  // Verify remote mutations only targeted valid in-snapshot conversation IDs.
  expect(chatGptMock.patchedConversations).toEqual(
    expect.arrayContaining([
      { id: 'conv-anexo-1', body: { title: 'Bookmark Architecture Notes' } },
      { id: 'conv-anexo-1', body: { is_archived: true } },
    ]),
  );
  expect(chatGptMock.patchedConversations.some((entry) => entry.id === 'ghost-conv-1')).toBe(false);
  expect(chatGptMock.deletedConversationIds.has('conv-anexo-2')).toBe(true);
  expect(chatGptMock.deletedConversationIds.has('ghost-conv-2')).toBe(false);

  await page.close();
});
