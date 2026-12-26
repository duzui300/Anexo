import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatGptApiError } from '../../src/chatgpt/client';
import {
  checkBackend,
  deleteConversation,
  getConversation,
  listConversationPage,
  listProjects,
  normalizeConversationDetail,
  normalizeConversationSummary,
  patchConversation,
  searchConversationPage,
  toTimestamp,
} from '../../src/chatgpt/conversations';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('toTimestamp', () => {
  it('normalizes seconds, milliseconds and ISO strings', () => {
    expect(toTimestamp(1_700_000_000)).toBe(1_700_000_000_000);
    expect(toTimestamp(1_700_000_000_000)).toBe(1_700_000_000_000);
    expect(toTimestamp('2026-10-01T00:00:00.000Z')).toBe(Date.parse('2026-10-01T00:00:00.000Z'));
    expect(toTimestamp('nope')).toBeNull();
    expect(toTimestamp(undefined)).toBeNull();
  });
});

describe('normalizeConversationSummary', () => {
  it('normalizes a typical list item', () => {
    expect(
      normalizeConversationSummary({
        id: 'conv-1',
        title: 'Hello',
        create_time: 1_700_000_000,
        update_time: '2026-10-01T00:00:00.000Z',
        is_archived: false,
        is_starred: true,
        gizmo_id: 'g-1',
      }),
    ).toEqual({
      id: 'conv-1',
      title: 'Hello',
      createTime: 1_700_000_000_000,
      updateTime: Date.parse('2026-10-01T00:00:00.000Z'),
      isArchived: false,
      isStarred: true,
      gizmoId: 'g-1',
    });
  });

  it('rejects items without an id', () => {
    expect(normalizeConversationSummary({ title: 'x' })).toBeNull();
  });

  it('accepts conversation_id as a fallback', () => {
    expect(normalizeConversationSummary({ conversation_id: 'conv-2' })?.id).toBe('conv-2');
  });
});

describe('normalizeConversationDetail', () => {
  it('walks the active branch from current_node', () => {
    const detail = normalizeConversationDetail({
      id: 'conv-1',
      title: 'Branch',
      current_node: 'a3',
      mapping: {
        a1: {
          id: 'a1',
          parent: null,
          children: ['a2'],
          message: {
            id: 'm1',
            author: { role: 'user' },
            create_time: 1,
            content: { parts: ['first'] },
          },
        },
        a2: {
          id: 'a2',
          parent: 'a1',
          children: ['a3'],
          message: {
            id: 'm2',
            author: { role: 'assistant' },
            create_time: 2,
            content: { parts: ['second'] },
          },
        },
        a3: {
          id: 'a3',
          parent: 'a2',
          children: [],
          message: {
            id: 'm3',
            author: { role: 'user' },
            create_time: 3,
            content: { parts: ['third'] },
          },
        },
      },
    });

    expect(detail?.messages.map((message) => message.text)).toEqual(['first', 'second', 'third']);
    expect(detail?.messages.map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('falls back to walking roots when current_node is missing', () => {
    const detail = normalizeConversationDetail({
      id: 'conv-2',
      mapping: {
        r: {
          id: 'r',
          parent: null,
          children: ['c'],
          message: { id: 'm1', author: { role: 'user' }, content: { parts: ['root'] } },
        },
        c: {
          id: 'c',
          parent: 'r',
          children: [],
          message: { id: 'm2', author: { role: 'assistant' }, content: { parts: ['child'] } },
        },
      },
    });
    expect(detail?.messages.map((message) => message.text)).toEqual(['root', 'child']);
  });

  it('skips empty messages and unknown roles', () => {
    const detail = normalizeConversationDetail({
      id: 'conv-3',
      current_node: 'a2',
      mapping: {
        a1: {
          id: 'a1',
          parent: null,
          message: { id: 'm1', author: { role: 'tool' }, content: { parts: [''] } },
        },
        a2: {
          id: 'a2',
          parent: 'a1',
          message: { id: 'm2', author: { role: 'critic' }, content: { parts: ['kept'] } },
        },
      },
    });
    expect(detail?.messages).toHaveLength(1);
    expect(detail?.messages[0]?.role).toBe('unknown');
  });

  it('walks the active branch when mapping nodes do not repeat their id', () => {
    const detail = normalizeConversationDetail({
      id: 'conv-4',
      current_node: 'a3',
      mapping: {
        a1: {
          parent: null,
          children: ['a2'],
          message: { id: 'm1', author: { role: 'user' }, content: { parts: ['one'] } },
        },
        a2: {
          parent: 'a1',
          children: ['a3'],
          message: { id: 'm2', author: { role: 'assistant' }, content: { parts: ['two'] } },
        },
        a3: {
          parent: 'a2',
          children: [],
          message: { id: 'm3', author: { role: 'user' }, content: { parts: ['three'] } },
        },
      },
    });
    expect(detail?.messages.map((message) => message.text)).toEqual(['one', 'two', 'three']);
  });

  it('walks every root branch when mapping nodes do not repeat their id', () => {
    const detail = normalizeConversationDetail({
      id: 'conv-5',
      mapping: {
        r: {
          parent: null,
          children: ['c'],
          message: { id: 'm1', author: { role: 'user' }, content: { parts: ['root'] } },
        },
        c: {
          parent: 'r',
          children: [],
          message: { id: 'm2', author: { role: 'assistant' }, content: { parts: ['child'] } },
        },
      },
    });
    expect(detail?.messages.map((message) => message.text)).toEqual(['root', 'child']);
  });

  it('retains tool messages with structured non-string parts and preserves tool metadata', () => {
    const detail = normalizeConversationDetail({
      id: 'conv-tools',
      title: 'Research',
      current_node: 'n4',
      mapping: {
        n1: {
          parent: null,
          children: ['n2'],
          message: {
            id: 'u1',
            author: { role: 'user' },
            content: { content_type: 'text', parts: ['Compare Q4 pricing tiers'] },
          },
        },
        n2: {
          parent: 'n1',
          children: ['n3'],
          message: {
            id: 'a-call',
            author: { role: 'assistant' },
            recipient: 'web.search',
            content: { content_type: 'code', text: 'search("Q4 competitor pricing")' },
          },
        },
        n3: {
          parent: 'n2',
          children: ['n4'],
          message: {
            id: 't1',
            author: { role: 'tool', name: 'web.search' },
            content: {
              content_type: 'tether_browsing_display',
              parts: [{ title: 'Q4 Benchmarks', url: 'https://example.com/q4' }],
            },
          },
        },
        n4: {
          parent: 'n3',
          children: [],
          message: {
            id: 'a1',
            author: { role: 'assistant' },
            recipient: 'all',
            content: { content_type: 'text', parts: ['Here is the tier comparison.'] },
          },
        },
      },
    });

    expect(detail?.messages).toHaveLength(4);
    expect(detail?.messages[1]).toMatchObject({
      id: 'a-call',
      role: 'assistant',
      recipient: 'web.search',
      contentType: 'code',
      text: 'search("Q4 competitor pricing")',
    });
    expect(detail?.messages[2]).toMatchObject({
      id: 't1',
      role: 'tool',
      toolName: 'web.search',
      contentType: 'tether_browsing_display',
      text: 'Q4 Benchmarks (https://example.com/q4)',
    });
    expect(detail?.messages[3]).toMatchObject({
      id: 'a1',
      role: 'assistant',
      recipient: 'all',
      text: 'Here is the tier comparison.',
    });
  });

  it('summarizes structured parts with content_type identically with or without asset_pointer', () => {
    const detail = normalizeConversationDetail({
      id: 'conv-assets',
      title: 'Assets',
      current_node: 'n3',
      mapping: {
        n1: {
          parent: null,
          children: ['n2'],
          message: {
            id: 'm1',
            author: { role: 'assistant' },
            content: {
              content_type: 'multimodal_text',
              parts: [{ content_type: 'image_asset_pointer', asset_pointer: 'file-service://abc' }],
            },
          },
        },
        n2: {
          parent: 'n1',
          children: ['n3'],
          message: {
            id: 'm2',
            author: { role: 'assistant' },
            content: {
              content_type: 'multimodal_text',
              parts: [{ content_type: 'image_asset_pointer' }],
            },
          },
        },
        n3: {
          parent: 'n2',
          children: [],
          message: {
            id: 'm3',
            author: { role: 'assistant' },
            content: {
              content_type: 'multimodal_text',
              parts: [{ asset_pointer: 'file-service://raw-only' }],
            },
          },
        },
      },
    });

    expect(detail?.messages.map((message) => message.text)).toEqual([
      '[image_asset_pointer]',
      '[image_asset_pointer]',
      '{"asset_pointer":"file-service://raw-only"}',
    ]);
  });
});

describe('backend calls', () => {
  it('lists conversations with the expected query', async () => {
    vi.stubGlobal('location', { origin: 'https://chatgpt.com' });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/auth/session') {
        return jsonResponse({
          accessToken: 'session-token',
          expires: new Date(Date.now() + 3_600_000).toISOString(),
        });
      }
      return jsonResponse({ items: [{ id: 'c1', title: 'T' }] });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { items } = await listConversationPage({ limit: 5, offset: 10 });
    expect(items[0]?.id).toBe('c1');

    const conversationCall = fetchMock.mock.calls.find(([input]) =>
      String(input).includes('/backend-api/conversations'),
    );
    const requested = new URL(String(conversationCall?.[0]));
    expect(requested.pathname).toBe('/backend-api/conversations');
    expect(requested.searchParams.get('limit')).toBe('5');
    expect(requested.searchParams.get('offset')).toBe('10');
    expect(requested.searchParams.get('order')).toBe('updated');

    const headers = new Headers(conversationCall?.[1]?.headers);
    expect(headers.get('Authorization')).toBe('Bearer session-token');
  });

  it('deletes through the id endpoint and tolerates an already-deleted chat', async () => {
    vi.stubGlobal('location', { origin: 'https://chatgpt.com' });
    const calls: { path: string; method: string | undefined }[] = [];
    let status = 204;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/auth/session') {
        return jsonResponse({
          accessToken: 'session-token',
          expires: new Date(Date.now() + 3_600_000).toISOString(),
        });
      }
      calls.push({ path: url.pathname, method: init?.method });
      return new Response(null, { status });
    });
    vi.stubGlobal('fetch', fetchMock);

    await deleteConversation('conv-1');
    expect(calls).toEqual([{ path: '/backend-api/conversation/id/conv-1', method: 'DELETE' }]);

    status = 404;
    await expect(deleteConversation('conv-1')).resolves.toBeUndefined();
  });

  it('maps an unauthorized response to ChatGptApiError', async () => {
    vi.stubGlobal('location', { origin: 'https://chatgpt.com' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ detail: 'unauthorized' }, 401)),
    );
    await expect(checkBackend()).rejects.toBeInstanceOf(ChatGptApiError);
  });

  it('parses the ChatGPT plan', async () => {
    vi.stubGlobal('location', { origin: 'https://chatgpt.com' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          accounts: {
            default: { account: { plan_type: 'plus' } },
          },
        }),
      ),
    );
    await expect(checkBackend()).resolves.toEqual({ ok: true, plan: 'plus' });
  });

  it('lists and normalizes native ChatGPT projects from gizmos sidebar', async () => {
    vi.stubGlobal('location', { origin: 'https://chatgpt.com' });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/auth/session') {
        return jsonResponse({
          accessToken: 'session-token',
          expires: new Date(Date.now() + 3_600_000).toISOString(),
        });
      }
      return jsonResponse({
        items: [
          { id: 'g-1', name: 'Q4 Launch' },
          { gizmo: { id: 'g-2' }, display: { name: 'Docs Audit' } },
          { id: 'g-missing-name' },
        ],
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const projects = await listProjects();
    expect(projects).toEqual([
      { id: 'g-1', name: 'Q4 Launch' },
      { id: 'g-2', name: 'Docs Audit' },
    ]);

    const sidebarCall = fetchMock.mock.calls.find(([input]) =>
      String(input).includes('/backend-api/gizmos/snorlax/sidebar'),
    );
    expect(sidebarCall).toBeTruthy();
  });

  it('forwards AbortSignal in getConversation, deleteConversation, and patchConversation and rejects with AbortError', async () => {
    vi.stubGlobal('location', { origin: 'https://chatgpt.com' });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/auth/session') {
        return jsonResponse({
          accessToken: 'session-token',
          expires: new Date(Date.now() + 3_600_000).toISOString(),
        });
      }
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    // Pre-aborted signals reject immediately with AbortError and never call fetch
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(getConversation('conv-1', { signal: preAborted.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    await expect(deleteConversation('conv-1', { signal: preAborted.signal })).rejects.toMatchObject(
      { name: 'AbortError' },
    );
    await expect(
      patchConversation('conv-1', { isStarred: true }, { signal: preAborted.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).not.toHaveBeenCalled();

    // In-flight aborts propagate AbortError (and deleteConversation does not swallow it)
    const getCtrl = new AbortController();
    const getPromise = getConversation('conv-1', { signal: getCtrl.signal });
    await vi.waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes('/backend-api/conversation/conv-1'),
        ),
      ).toBe(true);
    });
    getCtrl.abort();
    await expect(getPromise).rejects.toMatchObject({ name: 'AbortError' });

    const delCtrl = new AbortController();
    const delPromise = deleteConversation('conv-2', { signal: delCtrl.signal });
    await vi.waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes('/backend-api/conversation/id/conv-2'),
        ),
      ).toBe(true);
    });
    delCtrl.abort();
    await expect(delPromise).rejects.toMatchObject({ name: 'AbortError' });

    const patchCtrl = new AbortController();
    const patchPromise = patchConversation(
      'conv-3',
      { isArchived: true },
      { signal: patchCtrl.signal },
    );
    await vi.waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes('/backend-api/conversation/conv-3'),
        ),
      ).toBe(true);
    });
    patchCtrl.abort();
    await expect(patchPromise).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('forwards AbortSignal in listConversationPage, searchConversationPage, and listProjects and rejects with AbortError', async () => {
    vi.stubGlobal('location', { origin: 'https://chatgpt.com' });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/auth/session') {
        return jsonResponse({
          accessToken: 'session-token',
          expires: new Date(Date.now() + 3_600_000).toISOString(),
        });
      }
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    // Pre-aborted signals reject immediately with AbortError and never call fetch
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      listConversationPage({ offset: 0, limit: 20 }, { signal: preAborted.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    await expect(
      searchConversationPage('hello', null, { signal: preAborted.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    await expect(listProjects({ signal: preAborted.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(fetchMock).not.toHaveBeenCalled();

    // In-flight aborts propagate AbortError for listConversationPage
    const listCtrl = new AbortController();
    const listPromise = listConversationPage({ offset: 0, limit: 20 }, { signal: listCtrl.signal });
    await vi.waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes('/backend-api/conversations?'),
        ),
      ).toBe(true);
    });
    listCtrl.abort();
    await expect(listPromise).rejects.toMatchObject({ name: 'AbortError' });

    // In-flight aborts propagate AbortError for searchConversationPage
    const searchCtrl = new AbortController();
    const searchPromise = searchConversationPage('hello', 'cur-1', { signal: searchCtrl.signal });
    await vi.waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes('/backend-api/conversations/search?'),
        ),
      ).toBe(true);
    });
    searchCtrl.abort();
    await expect(searchPromise).rejects.toMatchObject({ name: 'AbortError' });

    // In-flight aborts propagate AbortError for listProjects
    const projectsCtrl = new AbortController();
    const projectsPromise = listProjects({ signal: projectsCtrl.signal });
    await vi.waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes('/backend-api/gizmos/snorlax/sidebar?'),
        ),
      ).toBe(true);
    });
    projectsCtrl.abort();
    await expect(projectsPromise).rejects.toMatchObject({ name: 'AbortError' });
  });
});
