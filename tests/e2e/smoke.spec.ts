import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const EXTENSION_PATH = resolve(process.cwd(), '.output/chrome-mv3');

const conversations = [
  {
    id: 'conv-anexo-1',
    title: 'Designing a local-first bookmark system',
    create_time: '2026-10-01T09:12:00.000Z',
    update_time: '2026-10-23T18:40:00.000Z',
    is_archived: false,
    is_starred: true,
    gizmo_id: null,
  },
  {
    id: 'conv-anexo-2',
    title: 'Chrome MV3 service worker notes',
    create_time: '2026-09-22T11:00:00.000Z',
    update_time: '2026-10-20T08:10:00.000Z',
    is_archived: false,
    is_starred: false,
    gizmo_id: null,
  },
];

let context: BrowserContext;
let fixtureHtml = '';

async function installRoutes(target: BrowserContext): Promise<void> {
  fixtureHtml = await readFile(resolve(process.cwd(), 'tests/fixtures/chatgpt/page.html'), 'utf8');

  await target.route('https://chatgpt.com/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/backend-api/conversations') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: conversations, total: conversations.length }),
      });
      return;
    }
    if (url.pathname.startsWith('/backend-api/')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: fixtureHtml,
    });
  });
}

async function newChatGptPage(): Promise<Page> {
  const page = await context.newPage();
  await page.goto('https://chatgpt.com/c/conv-anexo-1?theme=dark&clean=1', {
    waitUntil: 'domcontentloaded',
  });
  return page;
}

async function openCommandCenter(page: Page): Promise<void> {
  await page.locator('#anexo-overlay-host .ax-power').click();
  await page
    .locator('#anexo-overlay-host .ax-power-popover')
    .getByRole('button', { name: /command center/i })
    .click();
  await expect(page.locator('#anexo-overlay-host .ax-command')).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  const userDataDir = resolve(process.cwd(), 'test-results', `anexo-profile-${Date.now()}`);
  context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      '--disable-features=DisableLoadExtensionCommandLineSwitch',
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });

  await installRoutes(context);

  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20_000 });
  expect(worker.url()).toMatch(/^chrome-extension:\/\//);
});

test.afterAll(async () => {
  await context.close();
});

test('renders the three surfaces without console errors', async () => {
  const page = await newChatGptPage();
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));

  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#anexo-rail-host .ax-rail')).toBeVisible();
  await expect(page.locator('#anexo-overlay-host .ax-power')).toBeVisible();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toContainText('Anexo');

  await page.screenshot({ path: resolve(process.cwd(), 'test-results/anexo-surfaces.png') });

  expect(errors.filter((text) => !/favicon|ERR_FAILED/i.test(text))).toEqual([]);
  await page.close();
});

test('persists a settings toggle through the Command Center', async () => {
  const page = await newChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  await openCommandCenter(page);
  const sidebarRow = page.locator('#anexo-overlay-host .ax-setting-row').filter({
    hasText: 'Sidebar',
  }).first();
  const toggle = sidebarRow.getByRole('switch');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('#anexo-sidebar-host')).toBeHidden();

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('#anexo-overlay-host .ax-power')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#anexo-sidebar-host')).toBeHidden();

  await openCommandCenter(page);
  const restored = page
    .locator('#anexo-overlay-host .ax-setting-row')
    .filter({ hasText: 'Sidebar' })
    .first()
    .getByRole('switch');
  await expect(restored).toHaveAttribute('aria-checked', 'false');
  await restored.click();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible();

  await page.close();
});

test('collapses the sidebar and persists the state', async () => {
  const page = await newChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host .ax-sidebar');
  await expect(sidebar).toBeVisible({ timeout: 20_000 });
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false');

  await page.locator('#anexo-sidebar-host .ax-sidebar__collapse').click();
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar__search')).toHaveCount(0);

  await page.reload({ waitUntil: 'domcontentloaded' });
  const restored = page.locator('#anexo-sidebar-host .ax-sidebar');
  await expect(restored).toHaveAttribute('data-collapsed', 'true', { timeout: 20_000 });
  await page.locator('#anexo-sidebar-host .ax-sidebar__collapse').click();
  await expect(restored).toHaveAttribute('data-collapsed', 'false');
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar__search')).toBeVisible();

  await page.close();
});

test('lists conversations and assigns them to a folder', async () => {
  const page = await newChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2, { timeout: 20_000 });

  await sidebar.locator('.ax-sidebar__new').click();
  await sidebar.locator('.ax-folder-form input').fill('QA Folder');
  await sidebar.locator('.ax-folder-form button[type="submit"]').click();
  const folderRow = sidebar.locator('.ax-folder-row').filter({ hasText: 'QA Folder' });
  await expect(folderRow).toBeVisible();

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

test('opens the right rail and reports capabilities', async () => {
  const page = await newChatGptPage();
  await expect(page.locator('#anexo-rail-host .ax-rail')).toBeVisible({ timeout: 20_000 });

  await page.locator('#anexo-rail-host .ax-whisker-tab').nth(1).click();
  await expect(page.locator('#anexo-rail-host .ax-rail__panel')).toBeVisible();
  await expect(page.locator('#anexo-rail-host .ax-rail__title')).toContainText('Bookmarks');

  await page.close();
});

test('runs the ChatGPT adapter diagnostics check', async () => {
  const page = await newChatGptPage();
  await expect(page.locator('#anexo-sidebar-host .ax-sidebar')).toBeVisible({ timeout: 20_000 });

  await openCommandCenter(page);
  await page.locator('#anexo-overlay-host .ax-nav-item').last().click();
  const adapterCard = page.locator('#anexo-overlay-host .ax-card').last();
  await expect(adapterCard).toContainText('ChatGPT');
  await adapterCard.getByRole('button').click();
  await expect(adapterCard).toContainText('ok', { timeout: 10_000 });

  await page.close();
});

test('renders popup, welcome and options without an account', async () => {
  const [worker] = context.serviceWorkers();
  expect(worker).toBeDefined();
  const extensionId = new URL(worker!.url()).host;

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`, { waitUntil: 'load' });
  await expect(popup.getByRole('heading', { name: 'Anexo' })).toBeVisible();
  await expect(popup.getByText('Open ChatGPT')).toBeVisible();
  await expect(popup.getByText('No account · Local data', { exact: true })).toBeVisible();
  await popup.close();

  const welcome = await context.newPage();
  await welcome.goto(`chrome-extension://${extensionId}/welcome.html`, { waitUntil: 'load' });
  await expect(welcome.getByText('Language', { exact: true }).first()).toBeVisible();
  await expect(welcome.getByText('简体中文', { exact: true })).toBeVisible();
  await welcome.close();

  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`, { waitUntil: 'load' });
  await expect(options.getByRole('heading', { name: 'Anexo settings' })).toBeVisible();
  await expect(options.getByPlaceholder('Key entry arrives in Phase 2')).toBeDisabled();
  await options.close();
});
