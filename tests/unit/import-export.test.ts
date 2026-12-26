// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultDb, DEFAULT_SETTINGS } from '@/data/defaults';
import {
  downloadBlob,
  downloadText,
  MAX_IMPORT_FILE_BYTES,
  parseDbFile,
  serializeDb,
} from '@/data/import-export';
import { MAX_COLLAPSED_FOLDER_IDS, MAX_FOLDERS } from '@/data/schema';

describe('parseDbFile and serializeDb', () => {
  it('round-trips a serialized Anexo backup', () => {
    const db = createDefaultDb();
    expect(parseDbFile(serializeDb(db))).toEqual(db);
  });

  it('strips settings.ai fields during serializeDb without mutating input', () => {
    const db = createDefaultDb(1000);
    db.settings.theme = 'dark';
    db.settings.ai = {
      ...db.settings.ai,
      enabled: true,
      baseUrl: 'https://private.example/v1',
      model: 'gpt-5',
      keyHint: '9876',
      consentAt: 1_700_000_000_000,
    };

    const json = serializeDb(db);
    const parsed = JSON.parse(json) as { db: { settings: { theme: string; ai: unknown } } };

    expect(parsed.db.settings.theme).toBe('dark');
    expect(parsed.db.settings.ai).toEqual(DEFAULT_SETTINGS.ai);
    expect(json).not.toContain('private.example');
    expect(json).not.toContain('9876');
    // Original db is untouched.
    expect(db.settings.ai.enabled).toBe(true);
    expect(db.settings.ai.keyHint).toBe('9876');
  });

  it('resets settings.ai to DEFAULT_SETTINGS.ai during parseDbFile', () => {
    const crafted = createDefaultDb(1000);
    crafted.settings.theme = 'light';
    crafted.settings.ai = {
      ...crafted.settings.ai,
      enabled: true,
      baseUrl: 'https://attacker.example/v1',
      model: 'evil-model',
      keyHint: '1234',
      consentAt: 1_700_000_000_000,
    };

    const parsed = parseDbFile(JSON.stringify(crafted));

    expect(parsed.settings.theme).toBe('light');
    expect(parsed.settings.ai).toEqual(DEFAULT_SETTINGS.ai);
  });

  it('accepts a raw database document from an older backup', () => {
    const db = createDefaultDb();
    expect(parseDbFile(JSON.stringify(db))).toEqual(db);
  });

  it('rejects objects that do not identify themselves as Anexo data', () => {
    expect(() => parseDbFile('{}')).toThrow(/not an Anexo backup/);
    expect(() => parseDbFile('{"foo":1}')).toThrow(/not an Anexo backup/);
    expect(() => parseDbFile('{"app":"anexo","db":{}}')).toThrow(/not an Anexo backup/);
  });

  it('rejects arrays and primitives', () => {
    expect(() => parseDbFile('[]')).toThrow(/not an Anexo backup/);
    expect(() => parseDbFile('"anexo"')).toThrow(/not an Anexo backup/);
  });

  it('rejects invalid JSON with a specific message', () => {
    expect(() => parseDbFile('{')).toThrow(/not valid JSON/);
  });

  it('rejects payloads exceeding MAX_IMPORT_FILE_BYTES before parsing', () => {
    const oversizedAscii = ' '.repeat(MAX_IMPORT_FILE_BYTES + 1);
    expect(() => parseDbFile(oversizedAscii)).toThrow(/too large/i);

    // Multi-byte UTF-8 characters can exceed the byte cap even when text.length is below it.
    const multibyteChar = '€'; // 3 bytes in UTF-8, 1 UTF-16 code unit
    const oversizedUtf8 = multibyteChar.repeat(Math.floor(MAX_IMPORT_FILE_BYTES / 3) + 1);
    expect(oversizedUtf8.length).toBeLessThan(MAX_IMPORT_FILE_BYTES);
    expect(() => parseDbFile(oversizedUtf8)).toThrow(/too large/i);
  });

  it('rejects backups exceeding schema collection limits', () => {
    const tooManyFolders = createDefaultDb(1000);
    for (let i = 0; i <= MAX_FOLDERS; i += 1) {
      const id = `f-${i}`;
      tooManyFolders.folders[id] = {
        id,
        name: `Folder ${i}`,
        color: null,
        parentId: null,
        order: i,
        createdAt: 1000,
        updatedAt: 1000,
      };
    }
    expect(() => parseDbFile(JSON.stringify(tooManyFolders))).toThrow(/Too many folders/);

    const tooManyCollapsed = createDefaultDb(1000);
    tooManyCollapsed.settings.ui.collapsedFolderIds = Array.from(
      { length: MAX_COLLAPSED_FOLDER_IDS + 1 },
      (_, i) => `f-${i}`,
    );
    expect(() => parseDbFile(JSON.stringify(tooManyCollapsed))).toThrow();
  });

  it('strips or rejects crafted backups containing prototype pollution keys', () => {
    const base = createDefaultDb(1000);
    const baseJson = JSON.stringify(base);
    const protoFolder =
      '{"__proto__":{"id":"p","name":"Polluted","color":null,"parentId":null,"order":0,"createdAt":1000,"updatedAt":1000}}';
    const craftedProto = baseJson.replace('"folders":{}', `"folders":${protoFolder}`);
    const parsedProto = parseDbFile(craftedProto);
    expect(Object.keys(parsedProto.folders)).toEqual([]);
    expect(Object.hasOwn(parsedProto.folders, '__proto__')).toBe(false);
    expect(Object.getPrototypeOf(parsedProto.folders)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).name).toBeUndefined();

    const craftedConstructor = baseJson.replace(
      '"conversationFolders":{}',
      '"conversationFolders":{"constructor":"f1"}',
    );
    expect(() => parseDbFile(craftedConstructor)).toThrow(/Invalid record key/);

    const craftedPrototype = baseJson.replace(
      '"conversationFolders":{}',
      '"conversationFolders":{"prototype":"f1"}',
    );
    expect(() => parseDbFile(craftedPrototype)).toThrow(/Invalid record key/);
  });

  it('accepts valid conversation IDs including UUIDs and opaque colon identifiers', () => {
    const db = createDefaultDb(1000);
    const uuid = '67a1b2c3-d4e5-4f67-89ab-cdef01234567';
    const localId = 'local-chatgpt:e74d477d-0c25-49d6-9809-4907a11171a4';
    db.conversationFolders[uuid] = 'f1';
    db.conversationFolders[localId] = 'f1';
    db.bookmarks.b1 = {
      id: 'b1',
      conversationId: uuid,
      messageId: 'm1',
      messageIndex: 0,
      role: 'assistant',
      preview: 'Saved reply',
      conversationTitle: 'Valid chat',
      createdAt: 1000,
    };
    db.notes.n1 = {
      id: 'n1',
      conversationId: localId,
      messageId: 'm2',
      messageIndex: 1,
      role: 'user',
      anchorText: 'Anchor',
      text: 'Valid note',
      conversationTitle: 'Local chat',
      createdAt: 1000,
      updatedAt: 1000,
      orphaned: false,
    };

    const parsed = parseDbFile(JSON.stringify(db));
    expect(parsed.conversationFolders[uuid]).toBe('f1');
    expect(parsed.conversationFolders[localId]).toBe('f1');
    expect(parsed.bookmarks.b1?.conversationId).toBe(uuid);
    expect(parsed.notes.n1?.conversationId).toBe(localId);
  });

  it.each([
    '../auth/logout',
    '/api/auth/session',
    '%2e%2e',
    '%2E%2E',
    'a%2fb',
    'a%252fb',
    'a\\b',
    '?foo=1',
    '#bar',
    '.',
    '..',
    'has space',
    'has\nnewline',
    'has\u0000null',
  ])('rejects backup payloads with unsafe conversationId %j', (badId) => {
    const badBookmarkDb = createDefaultDb(1000);
    badBookmarkDb.bookmarks.b1 = {
      id: 'b1',
      conversationId: badId,
      messageId: 'm1',
      messageIndex: 0,
      role: 'assistant',
      preview: 'Crafted bookmark',
      conversationTitle: 'Crafted',
      createdAt: 1000,
    };
    expect(() => parseDbFile(JSON.stringify(badBookmarkDb))).toThrow(/Invalid conversation ID/);

    const badNoteDb = createDefaultDb(1000);
    badNoteDb.notes.n1 = {
      id: 'n1',
      conversationId: badId,
      messageId: 'm1',
      messageIndex: 0,
      role: 'user',
      anchorText: 'Crafted',
      text: 'Crafted note',
      conversationTitle: 'Crafted',
      createdAt: 1000,
      updatedAt: 1000,
      orphaned: false,
    };
    expect(() => parseDbFile(JSON.stringify(badNoteDb))).toThrow(/Invalid conversation ID/);

    const badAssignmentDb = createDefaultDb(1000);
    badAssignmentDb.conversationFolders[badId] = 'f1';
    expect(() => parseDbFile(JSON.stringify(badAssignmentDb))).toThrow(/Invalid conversation ID/);
  });
});

describe('downloadBlob and downloadText', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  function stubBlobUrls() {
    const blobs: Blob[] = [];
    const createObjectURL = vi.fn((obj: Blob | MediaSource) => {
      if (obj instanceof Blob) blobs.push(obj);
      return `blob:https://chatgpt.com/test-${blobs.length}`;
    });
    const revokeObjectURL = vi.fn();
    vi.spyOn(URL, 'createObjectURL').mockImplementation(createObjectURL);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revokeObjectURL);
    return { blobs, createObjectURL, revokeObjectURL };
  }

  it('mounts the anchor inside a closed ShadowRoot, cleans up immediately, and revokes the blob URL', () => {
    vi.useFakeTimers();
    const { blobs, createObjectURL, revokeObjectURL } = stubBlobUrls();

    const attachShadowSpy = vi.spyOn(Element.prototype, 'attachShadow');
    let observedAnchor: HTMLAnchorElement | null = null;
    let observedRoot: Node | null = null;
    let observedHostShadow: ShadowRoot | null | undefined;
    let anchorConnectedDuringClick = false;

    const origClick = HTMLAnchorElement.prototype.click;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      observedRoot = this.getRootNode();
      if (observedRoot instanceof ShadowRoot) {
        observedAnchor = observedRoot.querySelector('a');
        observedHostShadow = observedRoot.host.shadowRoot;
      }
      anchorConnectedDuringClick = this.isConnected;
      origClick.call(this);
    });

    downloadText('anexo-backup.json', '{"hello":"world"}');

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(blobs[0]?.type).toBe('application/json');

    expect(attachShadowSpy).toHaveBeenCalledWith({ mode: 'closed' });
    expect(observedAnchor).toBeInstanceOf(HTMLAnchorElement);
    expect(observedAnchor!.href).toBe('blob:https://chatgpt.com/test-1');
    expect(observedAnchor!.download).toBe('anexo-backup.json');
    expect(anchorConnectedDuringClick).toBe(true);
    expect(observedRoot).toBeInstanceOf(ShadowRoot);
    expect((observedRoot as unknown as ShadowRoot).mode).toBe('closed');
    expect(observedHostShadow).toBeNull();

    // Anchor and temporary shadow host are removed immediately after click.
    expect(observedAnchor!.isConnected).toBe(false);
    expect((observedRoot as unknown as ShadowRoot).host.isConnected).toBe(false);
    expect(document.body.childNodes.length).toBe(0);

    // Blob URL is revoked after 1,000 ms.
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:https://chatgpt.com/test-1');
  });

  it('adds zero child nodes to document.body and triggers zero MutationObserver callbacks on document.body', async () => {
    stubBlobUrls();

    const observedMutations: MutationRecord[] = [];
    const observer = new MutationObserver((records) => {
      observedMutations.push(...records);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    downloadText('anexo-prompts.json', '{"prompts":[]}');
    downloadBlob('archive.zip', new Uint8Array([0x50, 0x4b, 0x03, 0x04]), 'application/zip');

    await Promise.resolve();
    observedMutations.push(...observer.takeRecords());
    observer.disconnect();

    expect(observedMutations).toHaveLength(0);
    expect(document.body.childNodes.length).toBe(0);
  });

  it('prevents host-page capture and bubble click listeners from seeing the anchor or blob URL', () => {
    stubBlobUrls();

    const captureSeen: Array<{
      target: EventTarget | null;
      path: EventTarget[];
      href: string | null;
      shadowRoot: ShadowRoot | null;
    }> = [];
    const bubbleFired = vi.fn();

    const onCapture = (event: Event) => {
      const target = event.target;
      const href = target instanceof Element ? target.getAttribute('href') : null;
      const shadowRoot = target instanceof Element ? target.shadowRoot : null;
      captureSeen.push({ target, path: event.composedPath(), href, shadowRoot });
    };

    window.addEventListener('click', onCapture, true);
    document.addEventListener('click', onCapture, true);
    window.addEventListener('click', bubbleFired, false);
    document.addEventListener('click', bubbleFired, false);

    try {
      downloadText('secret-backup.json', '{"secret":true}');
    } finally {
      window.removeEventListener('click', onCapture, true);
      document.removeEventListener('click', onCapture, true);
      window.removeEventListener('click', bubbleFired, false);
      document.removeEventListener('click', bubbleFired, false);
    }

    // Bubble propagation is stopped inside the closed ShadowRoot.
    expect(bubbleFired).not.toHaveBeenCalled();

    // Capture listeners on window/document never receive the <a> element or its blob: URL.
    for (const entry of captureSeen) {
      expect(entry.target).not.toBeInstanceOf(HTMLAnchorElement);
      expect(entry.href).toBeNull();
      expect(entry.shadowRoot).toBeNull();
      for (const node of entry.path) {
        expect(node).not.toBeInstanceOf(HTMLAnchorElement);
        expect(node).not.toBeInstanceOf(ShadowRoot);
        if (node instanceof Element) {
          expect(node.getAttribute('href')).toBeNull();
          expect(node.getAttribute('download')).toBeNull();
        }
      }
    }
  });

  it('supports Uint8Array binary payloads with custom MIME types', () => {
    vi.useFakeTimers();
    const { blobs, revokeObjectURL } = stubBlobUrls();

    const bytes = new Uint8Array([1, 2, 3, 4]);
    downloadBlob('conversations.zip', bytes, 'application/zip');

    expect(blobs).toHaveLength(1);
    expect(blobs[0]?.type).toBe('application/zip');
    expect(blobs[0]?.size).toBe(4);

    vi.advanceTimersByTime(1000);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:https://chatgpt.com/test-1');
  });

  it('uses an open shadow root when __ANEXO_E2E__ is true while preserving bubble containment', () => {
    vi.stubGlobal('__ANEXO_E2E__', true);
    stubBlobUrls();

    const attachShadowSpy = vi.spyOn(Element.prototype, 'attachShadow');
    const bubbleFired = vi.fn();
    window.addEventListener('click', bubbleFired, false);

    try {
      downloadText('e2e-export.md', '# Hello', 'text/markdown;charset=utf-8');
    } finally {
      window.removeEventListener('click', bubbleFired, false);
    }

    expect(attachShadowSpy).toHaveBeenCalledWith({ mode: 'open' });
    expect(bubbleFired).not.toHaveBeenCalled();
    expect(document.body.childNodes.length).toBe(0);
  });

  it('falls back safely when attachShadow is unavailable', () => {
    vi.useFakeTimers();
    const { revokeObjectURL } = stubBlobUrls();

    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === 'div') {
        Object.defineProperty(el, 'attachShadow', { value: undefined, configurable: true });
      }
      return el;
    });

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click');
    downloadText('fallback.json', '{}');

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(document.querySelector('a[download="fallback.json"]')).toBeNull();

    vi.advanceTimersByTime(1000);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:https://chatgpt.com/test-1');
  });

  it('still cleans up anchor, host, and blob URL if click throws', () => {
    vi.useFakeTimers();
    const { revokeObjectURL } = stubBlobUrls();

    let capturedHost: Element | null = null;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      const root = this.getRootNode();
      if (root instanceof ShadowRoot) capturedHost = root.host;
      throw new Error('synthetic click failure');
    });

    expect(() => downloadText('broken.json', '{}')).toThrow('synthetic click failure');
    expect(capturedHost).not.toBeNull();
    expect(capturedHost!.isConnected).toBe(false);

    vi.advanceTimersByTime(1000);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:https://chatgpt.com/test-1');
  });
});
