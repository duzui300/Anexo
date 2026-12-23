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
  await options.getByPlaceholder('gpt-5', { exact: true }).fill('mock-optimizer');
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
