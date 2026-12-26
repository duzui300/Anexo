import { test as base, chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const EXTENSION_PATH = resolve(process.cwd(), '.output/chrome-mv3');
export const MOCK_OPENAI_BASE_URL = 'http://127.0.0.1:11435/v1';
export const DEFAULT_CHATGPT_URL = 'https://chatgpt.com/c/conv-anexo-1?theme=dark&clean=1';

export const PROJECTS = [
  {
    id: 'g-p-anexo-alpha',
    name: 'Research Hub',
  },
  {
    id: 'g-p-anexo-beta',
    name: 'Release Ops',
  },
] as const;

export const CONVERSATIONS = [
  {
    id: 'conv-anexo-1',
    title: 'Designing a local-first bookmark system',
    create_time: '2026-10-01T09:12:00.000Z',
    update_time: '2026-10-23T18:40:00.000Z',
    is_archived: false,
    is_starred: true,
    gizmo_id: 'g-p-anexo-alpha',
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
] as const;

let cachedFixtureHtmlPromise: Promise<string> | null = null;

function loadFixtureHtml(): Promise<string> {
  if (!cachedFixtureHtmlPromise) {
    cachedFixtureHtmlPromise = readFile(
      resolve(process.cwd(), 'tests/fixtures/chatgpt/page.html'),
      'utf8',
    );
  }
  return cachedFixtureHtmlPromise;
}

export interface ChatGptRouteOverride {
  status: number;
  body?: unknown;
}

export type ChatGptPatchInterceptor = (
  id: string,
  body: Record<string, unknown>,
) => Promise<ChatGptRouteOverride | null> | ChatGptRouteOverride | null;

export type ChatGptDeleteInterceptor = (
  id: string,
) => Promise<ChatGptRouteOverride | null> | ChatGptRouteOverride | null;

export interface ChatGptMockState {
  getConversationAuth: () => string | null;
  deletedConversationIds: Set<string>;
  fetchedConversationIds: string[];
  patchedConversations: Array<{ id: string; body: Record<string, unknown> }>;
  patchAttempts: Array<{ id: string; body: Record<string, unknown> }>;
  setIncludeManyTurns: (enabled: boolean) => void;
  setPatchInterceptor: (interceptor: ChatGptPatchInterceptor | null) => void;
  setDeleteInterceptor: (interceptor: ChatGptDeleteInterceptor | null) => void;
}

export interface ConfigureByokOptions {
  model: string;
  apiKey?: string;
  reasoningEffort?: string;
  baseUrl?: string;
  verifyConnection?: boolean;
}

export interface AnexoFixtures {
  extensionContext: BrowserContext;
  extensionId: string;
  chatGptMock: ChatGptMockState;
  openSidebar: (page: Page) => Promise<void>;
  openChatGptPage: (options?: { openSidebar?: boolean; url?: string }) => Promise<Page>;
  openCommandCenter: (page: Page) => Promise<void>;
  closeCommandCenter: (page: Page) => Promise<void>;
  configureByok: (options: ConfigureByokOptions) => Promise<{ apiKey: string }>;
  setProviderModel: (model: string) => Promise<void>;
  dispatchDbCommand: (command: Record<string, unknown>) => Promise<void>;
}

function buildManyTurnsConv1Detail(): Record<string, unknown> {
  const nodes: Array<{ id: string; messageId: string; role: 'user' | 'assistant'; text: string }> =
    [
      {
        id: 'n0',
        messageId: 'msg-user-1',
        role: 'user',
        text: 'How should I design bookmarks that survive DOM changes?',
      },
      {
        id: 'n1',
        messageId: 'msg-assistant-1',
        role: 'assistant',
        text: 'Anchor to stable identifiers.\n\nStore a conversation ID plus a stable message ID.',
      },
      {
        id: 'n2',
        messageId: 'msg-user-2',
        role: 'user',
        text: 'What about note highlights?',
      },
      {
        id: 'n3',
        messageId: 'msg-assistant-2',
        role: 'assistant',
        text: 'Use the CSS Custom Highlight API.',
      },
    ];

  for (let i = 0; i < 24; i += 1) {
    const role = i % 2 === 0 ? 'user' : 'assistant';
    const messageId = `generated-${role}-${i}`;
    const text =
      role === 'user'
        ? `Follow-up question ${i / 2 + 1}: how does this behave when the conversation is long?`
        : `Long-conversation note ${(i + 1) / 2}: Virtualization replaces nodes, so anchors must resolve by stable IDs.`;
    nodes.push({ id: `g${i}`, messageId, role, text });
  }

  const mapping: Record<string, unknown> = {};
  for (let idx = 0; idx < nodes.length; idx += 1) {
    const node = nodes[idx]!;
    const prev = idx > 0 ? nodes[idx - 1]!.id : null;
    const next = idx + 1 < nodes.length ? [nodes[idx + 1]!.id] : [];
    mapping[node.id] = {
      id: node.id,
      parent: prev,
      children: next,
      message: {
        id: node.messageId,
        author: { role: node.role },
        create_time: new Date(Date.parse('2026-10-01T09:12:00.000Z') + idx * 60_000).toISOString(),
        content: { parts: [node.text] },
      },
    };
  }

  return {
    id: 'conv-anexo-1',
    title: 'Designing a local-first bookmark system',
    create_time: '2026-10-01T09:12:00.000Z',
    update_time: '2026-10-23T18:40:00.000Z',
    current_node: nodes[nodes.length - 1]!.id,
    mapping,
  };
}

async function installChatGptRoutes(target: BrowserContext): Promise<ChatGptMockState> {
  const fixtureHtml = await loadFixtureHtml();
  let conversationAuth: string | null = null;
  const deletedConversationIds = new Set<string>();
  const fetchedConversationIds: string[] = [];
  const patchedConversations: Array<{ id: string; body: Record<string, unknown> }> = [];
  const patchAttempts: Array<{ id: string; body: Record<string, unknown> }> = [];
  const conversationOverrides = new Map<string, Record<string, unknown>>();
  let includeManyTurns = false;
  let patchInterceptor: ChatGptPatchInterceptor | null = null;
  let deleteInterceptor: ChatGptDeleteInterceptor | null = null;

  await target.route('https://chatgpt.com/**', async (route) => {
    const url = new URL(route.request().url());

    if (url.pathname === '/api/auth/session') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          accessToken: 'test-session-token',
          expires: new Date(Date.now() + 3_600_000).toISOString(),
        }),
      });
      return;
    }

    if (url.pathname === '/backend-api/conversations') {
      conversationAuth = route.request().headers()['authorization'] ?? null;
      const items = CONVERSATIONS.filter((item) => !deletedConversationIds.has(item.id)).map(
        (item) => ({
          ...item,
          ...(conversationOverrides.get(item.id) ?? {}),
        }),
      );
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items, total: items.length }),
      });
      return;
    }

    if (url.pathname === '/backend-api/conversations/search') {
      const query = (url.searchParams.get('query') ?? '').toLowerCase();
      // The title deliberately does not contain the query. ChatGPT's search
      // endpoint can match message content, so both Anexo surfaces must keep
      // server results without re-filtering them by title.
      const hidden = {
        id: 'conv-anexo-search-only',
        title: 'Hidden note-taking chat',
        create_time: '2026-08-01T09:00:00.000Z',
        update_time: '2026-08-02T10:30:00.000Z',
        is_archived: false,
        is_starred: false,
        gizmo_id: null,
      };
      const items = query === 'quantum' ? [hidden] : [];
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items, total: items.length }),
      });
      return;
    }

    if (
      route.request().method() === 'DELETE' &&
      url.pathname.startsWith('/backend-api/conversation/id/')
    ) {
      const id = decodeURIComponent(url.pathname.split('/').pop() ?? '');
      if (deleteInterceptor) {
        const override = await deleteInterceptor(id);
        if (override) {
          await route
            .fulfill({
              status: override.status,
              contentType: 'application/json',
              body: JSON.stringify(override.body ?? {}),
            })
            .catch(() => {});
          return;
        }
      }
      deletedConversationIds.add(id);
      await route
        .fulfill({ status: 200, contentType: 'application/json', body: '{}' })
        .catch(() => {});
      return;
    }

    if (route.request().method() === 'DELETE' && url.pathname.startsWith('/backend-api/')) {
      await route.fulfill({
        status: 405,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'Method Not Allowed' }),
      });
      return;
    }

    if (
      route.request().method() === 'PATCH' &&
      url.pathname.startsWith('/backend-api/conversation/')
    ) {
      const id = decodeURIComponent(url.pathname.slice('/backend-api/conversation/'.length));
      let body: Record<string, unknown> = {};
      try {
        const raw = route.request().postData();
        if (raw) body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        body = {};
      }
      patchAttempts.push({ id, body });
      if (patchInterceptor) {
        const override = await patchInterceptor(id, body);
        if (override) {
          await route
            .fulfill({
              status: override.status,
              contentType: 'application/json',
              body: JSON.stringify(override.body ?? {}),
            })
            .catch(() => {});
          return;
        }
      }
      patchedConversations.push({ id, body });
      conversationOverrides.set(id, {
        ...(conversationOverrides.get(id) ?? {}),
        ...body,
      });
      await route
        .fulfill({ status: 200, contentType: 'application/json', body: '{}' })
        .catch(() => {});
      return;
    }

    if (url.pathname === '/backend-api/gizmos/snorlax/sidebar') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: PROJECTS }),
      });
      return;
    }

    if (url.pathname === '/backend-api/conversation/conv-anexo-1') {
      fetchedConversationIds.push('conv-anexo-1');
      if (includeManyTurns) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(buildManyTurnsConv1Detail()),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'conv-anexo-1',
          title: 'Designing a local-first bookmark system',
          create_time: '2026-10-01T09:12:00.000Z',
          update_time: '2026-10-23T18:40:00.000Z',
          current_node: 'a2',
          mapping: {
            a1: {
              id: 'a1',
              parent: null,
              children: ['a1_call'],
              message: {
                id: 'msg-user-1',
                author: { role: 'user' },
                create_time: '2026-10-01T09:12:00.000Z',
                content: { parts: ['How should I design bookmarks that survive DOM changes?'] },
              },
            },
            a1_call: {
              id: 'a1_call',
              parent: 'a1',
              children: ['a1_tool'],
              message: {
                id: 'msg-tool-call-1',
                author: { role: 'assistant' },
                recipient: 'web.search',
                create_time: '2026-10-01T09:12:20.000Z',
                content: {
                  content_type: 'text',
                  parts: ['local-first bookmark architecture stable message IDs'],
                },
              },
            },
            a1_tool: {
              id: 'a1_tool',
              parent: 'a1_call',
              children: ['a2'],
              message: {
                id: 'msg-tool-out-1',
                author: { role: 'tool', name: 'web.search' },
                create_time: '2026-10-01T09:12:40.000Z',
                content: {
                  content_type: 'text',
                  parts: ['Found 3 references on stable message IDs and DOM anchoring.'],
                },
              },
            },
            a2: {
              id: 'a2',
              parent: 'a1_tool',
              children: [],
              message: {
                id: 'msg-assistant-1',
                author: { role: 'assistant' },
                recipient: 'all',
                create_time: '2026-10-01T09:13:00.000Z',
                content: {
                  parts: [
                    'Anchor to stable identifiers.\n\nStore a conversation ID plus a stable message ID.',
                  ],
                },
              },
            },
          },
        }),
      });
      return;
    }

    if (url.pathname === '/backend-api/conversation/conv-anexo-2') {
      fetchedConversationIds.push('conv-anexo-2');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'conv-anexo-2',
          title: 'Chrome MV3 service worker notes',
          current_node: 'b1',
          mapping: {
            b1: {
              id: 'b1',
              parent: null,
              children: [],
              message: {
                id: 'msg-user-2',
                author: { role: 'user' },
                content: { parts: ['How do I keep a service worker alive?'] },
              },
            },
          },
        }),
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
      body: includeManyTurns
        ? fixtureHtml.replace('class="thread"', 'class="thread thread-scroll-container"')
        : fixtureHtml,
    });
  });

  return {
    getConversationAuth: () => conversationAuth,
    deletedConversationIds,
    fetchedConversationIds,
    patchedConversations,
    patchAttempts,
    setIncludeManyTurns: (enabled: boolean) => {
      includeManyTurns = enabled;
    },
    setPatchInterceptor: (interceptor: ChatGptPatchInterceptor | null) => {
      patchInterceptor = interceptor;
    },
    setDeleteInterceptor: (interceptor: ChatGptDeleteInterceptor | null) => {
      deleteInterceptor = interceptor;
    },
  };
}

export async function fetchLastOpenAiRequest(params?: {
  token?: string;
  model?: string;
}): Promise<Record<string, unknown>> {
  const url = new URL(`${MOCK_OPENAI_BASE_URL}/_last`);
  if (params?.token) url.searchParams.set('token', params.token);
  if (params?.model) url.searchParams.set('model', params.model);
  const response = await fetch(url);
  return (await response.json()) as Record<string, unknown>;
}

interface InternalFixtures extends AnexoFixtures {
  _extensionSession: {
    context: BrowserContext;
    extensionId: string;
    chatGptMock: ChatGptMockState;
  };
}

export const test = base.extend<InternalFixtures>({
  _extensionSession: async ({ browserName: _browserName }, provide) => {
    const userDataDir = await mkdtemp(join(tmpdir(), 'anexo-e2e-'));
    const context = await chromium.launchPersistentContext(userDataDir, {
      headless: false,
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
      viewport: { width: 1440, height: 900 },
      args: [
        `--disable-extensions-except=${EXTENSION_PATH}`,
        `--load-extension=${EXTENSION_PATH}`,
        '--disable-features=DisableLoadExtensionCommandLineSwitch',
        '--no-first-run',
        '--no-default-browser-check',
      ],
    });

    try {
      const chatGptMock = await installChatGptRoutes(context);
      let [worker] = context.serviceWorkers();
      if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20_000 });
      expect(worker.url()).toMatch(/^chrome-extension:\/\//);
      const extensionId = new URL(worker.url()).host;

      await provide({ context, extensionId, chatGptMock });
    } finally {
      await context.close();
      await rm(userDataDir, { recursive: true, force: true });
    }
  },

  extensionContext: async ({ _extensionSession }, provide) => {
    await provide(_extensionSession.context);
  },

  extensionId: async ({ _extensionSession }, provide) => {
    await provide(_extensionSession.extensionId);
  },

  chatGptMock: async ({ _extensionSession }, provide) => {
    await provide(_extensionSession.chatGptMock);
  },

  openSidebar: async ({ browserName: _browserName }, provide) => {
    await provide(async (page: Page) => {
      const panel = page.locator('#anexo-sidebar-host .ax-sidebar');
      if (!(await panel.isVisible().catch(() => false))) {
        await page.locator('#anexo-sidebar-host .ax-sidebar-launcher').click();
      }
      await expect(panel).toBeVisible({ timeout: 20_000 });
    });
  },

  openChatGptPage: async ({ extensionContext, openSidebar }, provide) => {
    await provide(async (options = {}) => {
      const page = await extensionContext.newPage();
      await page.goto(options.url ?? DEFAULT_CHATGPT_URL, {
        waitUntil: 'domcontentloaded',
      });
      if (options.openSidebar !== false) await openSidebar(page);
      return page;
    });
  },

  openCommandCenter: async ({ browserName: _browserName }, provide) => {
    await provide(async (page: Page) => {
      const railPanel = page.locator('#anexo-rail-host .ax-rail__panel');
      if (!(await railPanel.isVisible().catch(() => false))) {
        await page.locator('#anexo-rail-host .ax-whisker-tab').first().click();
      }
      const railButton = page
        .locator('#anexo-rail-host .ax-rail__footer')
        .getByRole('button', { name: 'Open Command Center' });
      if (await railButton.isVisible().catch(() => false)) {
        await railButton.click();
      } else {
        await page
          .locator('#anexo-sidebar-host .ax-sidebar')
          .getByRole('button', { name: 'Open Command Center' })
          .click();
      }
      await expect(page.locator('#anexo-overlay-host .ax-command')).toBeVisible();
    });
  },

  closeCommandCenter: async ({ browserName: _browserName }, provide) => {
    await provide(async (page: Page) => {
      await page
        .locator('#anexo-overlay-host .ax-command__header')
        .getByRole('button', { name: 'Close' })
        .click();
      await expect(page.locator('#anexo-overlay-host .ax-command')).toBeHidden();
    });
  },

  configureByok: async ({ extensionContext, extensionId }, provide) => {
    await provide(async (options: ConfigureByokOptions) => {
      const apiKey =
        options.apiKey ?? `test-key-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const page = await extensionContext.newPage();
      await page.goto(`chrome-extension://${extensionId}/options.html`, { waitUntil: 'load' });
      await expect(page.getByRole('heading', { name: 'Anexo settings' })).toBeVisible();

      await page
        .getByPlaceholder('https://api.openai.com/v1')
        .fill(options.baseUrl ?? MOCK_OPENAI_BASE_URL);
      await page.getByLabel('Model', { exact: true }).fill(options.model);
      if (options.reasoningEffort) {
        await page.locator('select').nth(1).selectOption(options.reasoningEffort);
      }
      await page.locator('input[type="password"]').fill(apiKey);

      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.locator('.ax-badge').filter({ hasText: 'Saved' })).toBeVisible();

      if (options.verifyConnection) {
        await page.getByRole('button', { name: 'Test connection' }).click();
        await expect(page.getByText(/Connected in \d+ ms/)).toBeVisible({ timeout: 20_000 });
      }

      await page.close();
      return { apiKey };
    });
  },

  setProviderModel: async ({ extensionContext, extensionId }, provide) => {
    await provide(async (model: string) => {
      const options = await extensionContext.newPage();
      await options.goto(`chrome-extension://${extensionId}/options.html`, { waitUntil: 'load' });
      await expect(options.getByRole('heading', { name: 'Anexo settings' })).toBeVisible();
      await options.getByLabel('Model', { exact: true }).fill(model);
      await options.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(options.locator('.ax-badge').filter({ hasText: 'Saved' })).toBeVisible();
      await options.close();
    });
  },

  dispatchDbCommand: async ({ extensionContext, extensionId }, provide) => {
    await provide(async (command: Record<string, unknown>) => {
      const page = await extensionContext.newPage();
      await page.goto(`chrome-extension://${extensionId}/options.html`, { waitUntil: 'load' });
      await page.evaluate(async (cmd) => {
        const chromeApi = (
          globalThis as unknown as {
            chrome: { runtime: { sendMessage: (message: unknown) => Promise<unknown> } };
          }
        ).chrome;
        await chromeApi.runtime.sendMessage({ type: 'db:command', command: cmd });
      }, command);
      await page.close();
    });
  },
});

export { expect };
