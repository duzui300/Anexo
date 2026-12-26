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

test('exports single and bulk conversations as PDF via hidden print iframe', async ({
  extensionContext,
  extensionId,
  openChatGptPage,
}) => {
  const page = await openChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2, { timeout: 20_000 });

  // Stub iframe.contentWindow.print inside the extension content script's isolated world
  // via CDP so printHtmlDocument invokes our spy and never triggers a native OS print dialog.
  const cdp = await extensionContext.newCDPSession(page);
  let extensionContextId: number | null = null;
  cdp.on('Runtime.executionContextCreated', ({ context }) => {
    if (extensionContextId === null && context.origin === `chrome-extension://${extensionId}`) {
      extensionContextId = context.id;
    }
  });
  await cdp.send('Runtime.enable');
  await expect.poll(() => extensionContextId).not.toBeNull();

  await cdp.send('Runtime.evaluate', {
    contextId: extensionContextId!,
    expression: `(() => {
      const records = [];
      globalThis.__anexoPrintCalls = records;
      const handleIframeLoad = (iframe, inShadowRoot) => {
        const win = iframe.contentWindow;
        if (!win) return;
        const entry = {
          html: iframe.srcdoc,
          printed: false,
          inShadowRoot,
          lightDomIframeCount: document.querySelectorAll('iframe[aria-hidden="true"]').length,
        };
        records.push(entry);
        Object.defineProperty(win, 'print', {
          configurable: true,
          value: () => {
            entry.printed = true;
            win.dispatchEvent(new Event('afterprint'));
          },
        });
      };

      const observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          for (const node of mutation.addedNodes) {
            if (!(node instanceof HTMLElement)) continue;
            if (node.shadowRoot) {
              node.shadowRoot.addEventListener(
                'load',
                (event) => {
                  const target = event.target;
                  if (
                    target instanceof HTMLIFrameElement &&
                    target.getAttribute('aria-hidden') === 'true'
                  ) {
                    handleIframeLoad(target, true);
                  }
                },
                true,
              );
            }
          }
        }
      });
      observer.observe(document.body, { childList: true });
      globalThis.__anexoPrintObserver = observer;
    })()`,
  });

  const readPrintCalls = async (): Promise<
    Array<{ html: string; printed: boolean; inShadowRoot: boolean; lightDomIframeCount: number }>
  > => {
    const result = await cdp.send('Runtime.evaluate', {
      contextId: extensionContextId!,
      expression: 'globalThis.__anexoPrintCalls ?? []',
      returnByValue: true,
    });
    return (
      (result.result.value as Array<{
        html: string;
        printed: boolean;
        inShadowRoot: boolean;
        lightDomIframeCount: number;
      }>) ?? []
    );
  };

  // 1. Single conversation Export PDF from the row menu.
  const firstRow = sidebar
    .locator('.ax-conv-row')
    .filter({ hasText: 'Designing a local-first bookmark system' });
  await firstRow.hover();
  await firstRow.locator('.ax-conv-row__menu-btn').click();
  await sidebar.locator('.ax-conv-menu button').filter({ hasText: 'Export PDF' }).click();

  await expect.poll(async () => (await readPrintCalls()).length).toBe(1);
  const [singleCall] = await readPrintCalls();
  expect(singleCall?.printed).toBe(true);
  expect(singleCall?.inShadowRoot).toBe(true);
  expect(singleCall?.lightDomIframeCount).toBe(0);
  expect(singleCall?.html).toContain('Designing a local-first bookmark system');
  expect(singleCall?.html).toContain('How should I design bookmarks that survive DOM changes?');
  expect(singleCall?.html).toContain('<div class="message-body">');
  await expect(page.locator('iframe[aria-hidden="true"]')).toHaveCount(0);
  await expect(page.locator('body > div[aria-hidden="true"]')).toHaveCount(0);

  // 2. Bulk Export PDF for both selected conversations.
  await sidebar.locator('button[title="Select"]').click();
  await sidebar.locator('.ax-conv-check input').nth(0).check();
  await sidebar.locator('.ax-conv-check input').nth(1).check();
  await sidebar.locator('.ax-bulk-bar').getByRole('button', { name: 'Export PDF' }).click();

  await expect.poll(async () => (await readPrintCalls()).length).toBe(2);
  const callsAfterBulk = await readPrintCalls();
  const bulkCall = callsAfterBulk[1];
  expect(bulkCall?.printed).toBe(true);
  expect(bulkCall?.inShadowRoot).toBe(true);
  expect(bulkCall?.lightDomIframeCount).toBe(0);
  expect(bulkCall?.html).toContain('Designing a local-first bookmark system');
  expect(bulkCall?.html).toContain('Chrome MV3 service worker notes');
  expect(bulkCall?.html).toContain('<div class="message-body">');
  await expect(page.locator('iframe[aria-hidden="true"]')).toHaveCount(0);
  await expect(page.locator('body > div[aria-hidden="true"]')).toHaveCount(0);

  await cdp.detach();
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

test('stops an in-flight bulk action cleanly via AbortSignal', async ({
  openChatGptPage,
  chatGptMock,
}) => {
  const gate: { release: (() => void) | null } = { release: null };
  const firstPatchStarted = new Promise<void>((resolve) => {
    chatGptMock.setPatchInterceptor(async (id) => {
      if (id === 'conv-anexo-1') {
        resolve();
        await new Promise<void>((unblock) => {
          gate.release = unblock;
        });
      }
      return null;
    });
  });

  const page = await openChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2, { timeout: 20_000 });

  await sidebar.locator('button[title="Select"]').click();
  await sidebar.locator('.ax-conv-check input').nth(0).check();
  await sidebar.locator('.ax-conv-check input').nth(1).check();

  const bulk = sidebar.locator('.ax-bulk-bar');
  await bulk.getByRole('button', { name: 'Archive', exact: true }).click();
  await firstPatchStarted;

  const notice = bulk.locator('.ax-bulk-bar__notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Processing 0 / 2');

  const stopButton = notice.getByRole('button', { name: 'Stop', exact: true });
  await expect(stopButton).toBeVisible();
  await stopButton.click();

  // Release the held first request; the runner must not proceed to conv-anexo-2.
  gate.release?.();

  await expect(notice).toContainText('Stopped at 0 / 2.');
  expect(chatGptMock.patchAttempts.some((entry) => entry.id === 'conv-anexo-2')).toBe(false);

  chatGptMock.setPatchInterceptor(null);
  await page.close();
});

test('pauses bulk operation on HTTP 429 and resumes cleanly to completion', async ({
  openChatGptPage,
  chatGptMock,
}) => {
  let rateLimitOnce = true;
  chatGptMock.setPatchInterceptor((id) => {
    if (id === 'conv-anexo-2' && rateLimitOnce) {
      rateLimitOnce = false;
      return { status: 429, body: { detail: 'Too Many Requests' } };
    }
    return null;
  });

  const page = await openChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2, { timeout: 20_000 });

  await sidebar.locator('button[title="Select"]').click();
  await sidebar.locator('.ax-conv-check input').nth(0).check();
  await sidebar.locator('.ax-conv-check input').nth(1).check();

  const bulk = sidebar.locator('.ax-bulk-bar');
  await bulk.getByRole('button', { name: 'Archive', exact: true }).click();

  const notice = bulk.locator('.ax-bulk-bar__notice');
  await expect(notice).toBeVisible();
  const resumeButton = notice.getByRole('button', { name: 'Resume', exact: true });
  await expect(resumeButton).toBeVisible();
  await expect(notice).toContainText('1 / 2');

  await resumeButton.click();

  await expect(notice).toHaveCount(0);
  await expect(bulk).toContainText('0 selected');
  expect(chatGptMock.patchedConversations.map((entry) => entry.id)).toEqual([
    'conv-anexo-1',
    'conv-anexo-2',
  ]);

  chatGptMock.setPatchInterceptor(null);
  await page.close();
});

test('retains failed conversation IDs on partial bulk failure and retries them', async ({
  openChatGptPage,
  chatGptMock,
}) => {
  let failSecondOnce = true;
  chatGptMock.setPatchInterceptor((id) => {
    if (id === 'conv-anexo-2' && failSecondOnce) {
      failSecondOnce = false;
      return { status: 500, body: { detail: 'Transient server error' } };
    }
    return null;
  });

  const page = await openChatGptPage();
  const sidebar = page.locator('#anexo-sidebar-host');
  await expect(sidebar.locator('.ax-conv-row__link')).toHaveCount(2, { timeout: 20_000 });

  await sidebar.locator('button[title="Select"]').click();
  const checkboxes = sidebar.locator('.ax-conv-check input');
  await checkboxes.nth(0).check();
  await checkboxes.nth(1).check();

  const bulk = sidebar.locator('.ax-bulk-bar');
  await bulk.getByRole('button', { name: 'Star', exact: true }).click();

  const notice = bulk.locator('.ax-bulk-bar__notice');
  await expect(notice).toContainText('1 conversations failed.');
  await expect(bulk).toContainText('1 selected');
  await expect(checkboxes.nth(0)).not.toBeChecked();
  await expect(checkboxes.nth(1)).toBeChecked();

  const retryButton = notice.getByRole('button', { name: 'Retry failed (1)' });
  await expect(retryButton).toBeVisible();
  await retryButton.click();

  await expect(notice).toHaveCount(0);
  await expect(bulk).toContainText('0 selected');
  expect(chatGptMock.patchedConversations.map((entry) => entry.id)).toEqual([
    'conv-anexo-1',
    'conv-anexo-2',
  ]);

  chatGptMock.setPatchInterceptor(null);
  await page.close();
});
