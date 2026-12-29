// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EXPORTED_HTML_CSP,
  PRINT_BASE_CSS,
  PRINT_LOAD_TIMEOUT_MS,
  conversationFileName,
  conversationToHtml,
  conversationToMarkdown,
  printConversationAsPdf,
  printHtmlDocument,
  timestampLabel,
} from '@/domain/export-conversation';
import { renderMarkdownToSanitizedHtml } from '@/domain/markdown-html';
import type { ConversationDetail } from '@/types/chatgpt';

const detail: ConversationDetail = {
  id: 'conv-1234abcd',
  title: 'Local-first <notes>',
  createTime: Date.UTC(2026, 9, 1, 12, 0, 0),
  updateTime: Date.UTC(2026, 9, 2, 12, 0, 0),
  messages: [
    { id: 'm1', role: 'user', text: 'How should bookmarks work?', createTime: null },
    {
      id: 'm2',
      role: 'assistant',
      text: 'Anchor to stable IDs.\n\nUse the API mapping.',
      createTime: null,
    },
    { id: 'm3', role: 'system', text: 'ignored', createTime: null },
  ],
};

describe('conversation export', () => {
  it('writes a readable Markdown transcript', () => {
    const markdown = conversationToMarkdown(detail);
    expect(markdown).toContain('# Local-first <notes>');
    expect(markdown).toContain('### 🧑 User');
    expect(markdown).toContain('How should bookmarks work?');
    expect(markdown).toContain('### 🤖 Assistant');
    expect(markdown).toContain('Anchor to stable IDs.');
    expect(markdown).not.toContain('ignored');
  });

  it('sanitizes untrusted HTML, scripts, event handlers, and unsafe link schemes in HTML export', () => {
    const html = conversationToHtml({
      ...detail,
      messages: [
        {
          id: 'm1',
          role: 'user',
          text: [
            '<script>alert("x")</script>',
            '<img src="https://evil.example/pixel.png" onerror="alert(1)">',
            '<p class="hijack" style="color:red" data-x="1" onclick="alert(1)">Safe text</p>',
            '[Evil JS](javascript:alert(1))',
            'Inline `<script>literal</script>` code.',
          ].join('\n\n'),
          createTime: null,
        },
      ],
    });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('class="hijack"');
    expect(html).not.toContain('data-x=');
    expect(html).toContain('Safe text');
    expect(html).toContain('<code>&lt;script&gt;literal&lt;/script&gt;</code>');
    expect(html).toContain('Local-first &lt;notes&gt;');
  });

  it('renders rich GFM Markdown inside .message-body with preserved code indentation', () => {
    const markdown = [
      '## Implementation Plan',
      '',
      'Use **strict** sanitization and `DOMPurify` with [Docs](https://example.com/docs "Docs").',
      '',
      '```ts',
      'function greet(name: string) {',
      '  return `Hello, ${name}!`;',
      '}',
      '```',
      '',
      '> Keep exports offline.',
      '',
      '- Item one',
      '- Item two',
      '',
      '---',
      '',
      '| Feature | Status |',
      '| :--- | :--- |',
      '| GFM | Ready |',
    ].join('\n');

    const html = conversationToHtml({
      ...detail,
      messages: [{ id: 'm1', role: 'assistant', text: markdown, createTime: null }],
    });

    const doc = new DOMParser().parseFromString(html, 'text/html');
    const body = doc.querySelector('.message.assistant .message-body');
    expect(body).not.toBeNull();
    expect(body?.querySelector('h2')?.textContent).toBe('Implementation Plan');
    expect(body?.querySelector('strong')?.textContent).toBe('strict');
    expect(body?.querySelector('pre code')?.textContent).toContain('  return `Hello, ${name}!`;');
    expect(body?.querySelector('blockquote p')?.textContent).toBe('Keep exports offline.');
    expect(body?.querySelectorAll('ul li')).toHaveLength(2);
    expect(body?.querySelector('hr')).not.toBeNull();
    expect(body?.querySelector('table thead th')?.textContent).toBe('Feature');
    expect(body?.querySelector('table tbody td')?.textContent).toBe('GFM');

    const link = body?.querySelector('a');
    expect(link?.getAttribute('href')).toBe('https://example.com/docs');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('includes formatted creation timestamp when createTime is set and omits it when null', () => {
    const htmlWithTime = conversationToHtml(detail);
    expect(htmlWithTime).toContain(`Created: ${timestampLabel(detail.createTime)}`);

    const htmlWithoutTime = conversationToHtml({ ...detail, createTime: null });
    expect(htmlWithoutTime).not.toContain('Created:');
  });

  it('builds a filesystem-safe file name', () => {
    expect(conversationFileName(detail, 'md')).toBe('chatgpt-local-first-notes-conv-123.md');
    expect(conversationFileName({ ...detail, id: '../evil/id' }, 'md')).toBe(
      'chatgpt-local-first-notes-evilid.md',
    );
  });

  it('escapes single quotes in titles', () => {
    const html = conversationToHtml({
      ...detail,
      title: "O'Reilly's <guide>",
      messages: [{ id: 'm1', role: 'user', text: "It's a 'quoted' test", createTime: null }],
    });
    expect(html).toContain('O&#39;Reilly&#39;s &lt;guide&gt;');
    expect(html).toContain("It's a 'quoted' test");
  });

  it('scopes role label h2 CSS and includes Markdown screen and print pagination rules', () => {
    const html = conversationToHtml(detail);
    expect(html).toContain('.message > h2 {');
    expect(html).toContain('.message-body pre {');
    expect(html).toContain('.message-body table {');
    expect(html).toContain('.message-body blockquote {');
    expect(html).toContain('.message-body li input[type="checkbox"]');
    expect(html).toContain('@page');
    expect(html).toContain('@media print');
    expect(html).toContain('white-space: pre-wrap');
    expect(html).toContain('display: table-header-group');
    expect(html).toContain('break-inside: avoid');
    expect(html).toContain('break-after: avoid');
    expect(html).toContain('overflow-wrap: anywhere');
    expect(html).toContain('details.tool-steps::details-content');

    // Tall pre, blockquote, and tool-steps blocks should paginate cleanly across printed pages.
    expect(PRINT_BASE_CSS).toMatch(
      /\.message-body pre\s*\{[^}]*break-inside:\s*auto;\s*page-break-inside:\s*auto;/,
    );
    expect(PRINT_BASE_CSS).toMatch(
      /\.message-body blockquote\s*\{[^}]*break-inside:\s*auto;\s*page-break-inside:\s*auto;/,
    );
    expect(PRINT_BASE_CSS).toMatch(
      /\.tool-steps\s*\{[^}]*break-inside:\s*auto;\s*page-break-inside:\s*auto;/,
    );
    // Headings, footers, and table rows stay unbroken.
    expect(PRINT_BASE_CSS).toMatch(
      /h1,\s*h2,\s*h3,\s*footer\s*\{[^}]*break-inside:\s*avoid;\s*page-break-inside:\s*avoid;/,
    );
    expect(PRINT_BASE_CSS).toMatch(
      /\.message-body tr\s*\{[^}]*break-inside:\s*avoid;\s*page-break-inside:\s*avoid;/,
    );
  });

  it('preserves read-only GFM task-list checkboxes and strips non-checkbox or unsafe input tags', () => {
    const markdown = [
      '- [x] Completed task',
      '- [ ] Pending task',
      '',
      '- [x] Loose checked item',
      '',
      '- [ ] Loose unchecked item',
      '',
      '<input type="text" value="secret">',
      '<input type="password" value="pw">',
      '<input type="submit" value="Send">',
      '<input type="checkbox" disabled>',
      '<ul><li><input type="checkbox">Interactive checkbox</li></ul>',
      '<ul><li><input type="checkbox" disabled onclick="alert(1)" name="x" value="y" href="https://evil.example" title="spoof">Sanitized checkbox</li></ul>',
      '<p><a href="https://example.com" disabled type="button">Clean link</a></p>',
    ].join('\n');

    const sanitized = renderMarkdownToSanitizedHtml(markdown);
    const html = conversationToHtml({
      ...detail,
      messages: [{ id: 'm1', role: 'assistant', text: markdown, createTime: null }],
    });

    for (const rendered of [sanitized, html]) {
      const doc = new DOMParser().parseFromString(rendered, 'text/html');
      const inputs = Array.from(doc.querySelectorAll('input'));
      expect(inputs).toHaveLength(5);

      for (const input of inputs) {
        expect(input.getAttribute('type')).toBe('checkbox');
        expect(input.hasAttribute('disabled')).toBe(true);
        expect(input.closest('li')).not.toBeNull();
        expect(input.hasAttribute('onclick')).toBe(false);
        expect(input.hasAttribute('name')).toBe(false);
        expect(input.hasAttribute('value')).toBe(false);
        expect(input.hasAttribute('href')).toBe(false);
        expect(input.hasAttribute('title')).toBe(false);
      }

      expect(inputs.filter((input) => input.hasAttribute('checked'))).toHaveLength(2);
      expect(inputs.filter((input) => !input.hasAttribute('checked'))).toHaveLength(3);

      const link = doc.querySelector('a');
      expect(link?.getAttribute('href')).toBe('https://example.com');
      expect(link?.hasAttribute('disabled')).toBe(false);
      expect(link?.hasAttribute('type')).toBe(false);
    }
  });

  it('includes grouped tool steps under parent assistant turns in Markdown and escaped HTML exports', () => {
    const toolDetail: ConversationDetail = {
      ...detail,
      messages: [
        { id: 'u1', role: 'user', text: 'Check competitor pricing', createTime: null },
        {
          id: 'call1',
          role: 'assistant',
          recipient: 'web.search',
          text: 'search("Q4 pricing <script>alert(1)</script>")',
          createTime: null,
        },
        {
          id: 'out1',
          role: 'tool',
          toolName: 'python',
          text: 'margin = 71.8% & <img src=x onerror=alert(1)>',
          createTime: null,
        },
        {
          id: 'a1',
          role: 'assistant',
          recipient: 'all',
          text: 'Pro tier gross margin is 71.8%.',
          createTime: null,
        },
      ],
    };

    const markdown = conversationToMarkdown(toolDetail);
    expect(markdown).toContain('### 🤖 Assistant');
    expect(markdown).toContain('<summary>Tool activity (2 steps)</summary>');
    expect(markdown).toContain('- **Web search**:');
    expect(markdown).toContain('- **Python**:');
    expect(markdown).toContain('Pro tier gross margin is 71.8%.');

    const html = conversationToHtml(toolDetail);
    expect(html).toContain('<details class="tool-steps">');
    expect(html).not.toContain('<details class="tool-steps" open>');
    expect(html).toContain('<summary>Tool activity (2 steps)</summary>');
    expect(html).toContain('<strong>Web search</strong>');
    expect(html).toContain('<strong>Python</strong>');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');

    const printableHtml = conversationToHtml(toolDetail, { expandToolSteps: true });
    expect(printableHtml).toContain('<details class="tool-steps" open>');
  });

  it('includes a restrictive Content-Security-Policy meta tag in HTML export', () => {
    const html = conversationToHtml(detail);
    expect(html).toContain(
      `<meta http-equiv="Content-Security-Policy" content="${EXPORTED_HTML_CSP}">`,
    );
    expect(EXPORTED_HTML_CSP).toContain("default-src 'none'");
    expect(EXPORTED_HTML_CSP).toContain("style-src 'unsafe-inline'");
    expect(EXPORTED_HTML_CSP).toContain("base-uri 'none'");
    expect(EXPORTED_HTML_CSP).toContain("form-action 'none'");
    expect(EXPORTED_HTML_CSP).not.toContain('frame-ancestors');
  });
});

describe('PDF print helpers', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  function interceptShadowPrintIframe(
    onIframe: (iframe: HTMLIFrameElement, host: Element) => void,
  ) {
    let capturedShadow: ShadowRoot | null = null;
    const origAttachShadow = Element.prototype.attachShadow;
    const attachShadowSpy = vi
      .spyOn(Element.prototype, 'attachShadow')
      .mockImplementation(function (this: Element, init: ShadowRootInit) {
        const shadow = origAttachShadow.call(this, init);
        capturedShadow = shadow;
        return shadow;
      });

    const originalAppend = document.body.appendChild.bind(document.body);
    vi.spyOn(document.body, 'appendChild').mockImplementation((node) => {
      const result = originalAppend(node);
      if (node instanceof Element && capturedShadow) {
        const iframe = capturedShadow.querySelector('iframe');
        if (iframe instanceof HTMLIFrameElement) {
          onIframe(iframe, node);
        }
      }
      return result;
    });

    return {
      attachShadowSpy,
      getShadow: () => capturedShadow,
    };
  }

  it('mounts the sandboxed print iframe inside a closed ShadowRoot and cleans up host and iframe', async () => {
    const printMock = vi.fn();
    const focusMock = vi.fn();
    let capturedIframe: HTMLIFrameElement | null = null;
    let capturedHost: Element | null = null;
    let lightDomIframesDuringPrint = -1;

    const { attachShadowSpy, getShadow } = interceptShadowPrintIframe((iframe, host) => {
      capturedIframe = iframe;
      capturedHost = host;
      lightDomIframesDuringPrint = document.querySelectorAll('iframe').length;
      Object.defineProperty(iframe, 'contentWindow', {
        configurable: true,
        value: {
          focus: focusMock,
          print: printMock,
          addEventListener: (event: string, listener: () => void) => {
            if (event === 'afterprint') {
              queueMicrotask(listener);
            }
          },
        },
      });
      iframe.dispatchEvent(new Event('load'));
    });

    const ok = await printConversationAsPdf(detail);

    expect(ok).toBe(true);
    expect(attachShadowSpy).toHaveBeenCalledWith({ mode: 'closed' });
    expect(getShadow()?.mode).toBe('closed');
    expect(capturedHost).toBeInstanceOf(HTMLDivElement);
    const hostEl = capturedHost as unknown as HTMLDivElement;
    expect(hostEl.shadowRoot).toBeNull();
    expect(hostEl.getAttribute('aria-hidden')).toBe('true');
    expect(hostEl.style.display).not.toBe('none');
    expect(lightDomIframesDuringPrint).toBe(0);

    expect(capturedIframe).not.toBeNull();
    expect(capturedIframe!.getAttribute('sandbox')).toBe('allow-modals allow-same-origin');
    expect(capturedIframe!.getAttribute('sandbox')).not.toContain('allow-scripts');
    expect(capturedIframe!.getAttribute('aria-hidden')).toBe('true');
    expect(capturedIframe!.srcdoc).toContain('@media print');
    expect(capturedIframe!.srcdoc).toContain(
      `<meta http-equiv="Content-Security-Policy" content="${EXPORTED_HTML_CSP}">`,
    );
    expect(capturedIframe!.srcdoc).toContain('Local-first &lt;notes&gt;');
    expect(focusMock).toHaveBeenCalledTimes(1);
    expect(printMock).toHaveBeenCalledTimes(1);
    expect(capturedHost!.isConnected).toBe(false);
    expect(capturedIframe!.isConnected).toBe(false);
    expect(document.body.childNodes).toHaveLength(0);
  });

  it('passes expanded tool-step blocks to the print iframe in printConversationAsPdf', async () => {
    const printMock = vi.fn();
    let capturedSrcdoc = '';

    interceptShadowPrintIframe((iframe) => {
      capturedSrcdoc = iframe.srcdoc;
      Object.defineProperty(iframe, 'contentWindow', {
        configurable: true,
        value: {
          print: printMock,
          addEventListener: (event: string, listener: () => void) => {
            if (event === 'afterprint') queueMicrotask(listener);
          },
        },
      });
      iframe.dispatchEvent(new Event('load'));
    });

    const ok = await printConversationAsPdf({
      ...detail,
      messages: [
        { id: 'u1', role: 'user', text: 'Run check', createTime: null },
        {
          id: 'call1',
          role: 'assistant',
          recipient: 'web.search',
          text: 'search("pricing")',
          createTime: null,
        },
        {
          id: 'a1',
          role: 'assistant',
          recipient: 'all',
          text: '- [x] Verified\n- [ ] Follow up',
          createTime: null,
        },
      ],
    });

    expect(ok).toBe(true);
    expect(printMock).toHaveBeenCalledTimes(1);
    expect(capturedSrcdoc).toContain('<details class="tool-steps" open>');
    expect(capturedSrcdoc).toContain('type="checkbox"');
    expect(capturedSrcdoc).toContain('disabled=""');
    expect(capturedSrcdoc).toContain('checked=""');
  });

  it('uses an open ShadowRoot when __ANEXO_E2E__ is true', async () => {
    vi.stubGlobal('__ANEXO_E2E__', true);
    const printMock = vi.fn();
    let capturedHost: Element | null = null;

    const { attachShadowSpy, getShadow } = interceptShadowPrintIframe((iframe, host) => {
      capturedHost = host;
      Object.defineProperty(iframe, 'contentWindow', {
        configurable: true,
        value: {
          print: printMock,
          addEventListener: (event: string, listener: () => void) => {
            if (event === 'afterprint') queueMicrotask(listener);
          },
        },
      });
      iframe.dispatchEvent(new Event('load'));
    });

    const ok = await printHtmlDocument('<!doctype html><html><body>Hi</body></html>');

    expect(ok).toBe(true);
    expect(attachShadowSpy).toHaveBeenCalledWith({ mode: 'open' });
    expect(getShadow()?.mode).toBe('open');
    expect(capturedHost!.shadowRoot).toBe(getShadow());
    expect(capturedHost!.isConnected).toBe(false);
    expect(document.body.childNodes).toHaveLength(0);
  });

  it('fails gracefully without leaving orphaned host or iframe when print is unavailable', async () => {
    let capturedHost: Element | null = null;

    interceptShadowPrintIframe((iframe, host) => {
      capturedHost = host;
      Object.defineProperty(iframe, 'contentWindow', {
        configurable: true,
        value: {},
      });
      iframe.dispatchEvent(new Event('load'));
    });

    const ok = await printHtmlDocument('<!doctype html><html><body>Hi</body></html>');

    expect(ok).toBe(false);
    expect(capturedHost!.isConnected).toBe(false);
    expect(document.body.childNodes).toHaveLength(0);
  });

  it('fails gracefully and removes host and iframe when contentWindow.print throws', async () => {
    let capturedHost: Element | null = null;

    interceptShadowPrintIframe((iframe, host) => {
      capturedHost = host;
      Object.defineProperty(iframe, 'contentWindow', {
        configurable: true,
        value: {
          print: () => {
            throw new Error('print blocked');
          },
        },
      });
      iframe.dispatchEvent(new Event('load'));
    });

    const ok = await printHtmlDocument('<!doctype html><html><body>Hi</body></html>');

    expect(ok).toBe(false);
    expect(capturedHost!.isConnected).toBe(false);
    expect(document.body.childNodes).toHaveLength(0);
  });

  it('times out and cleans up host and iframe if load never fires', async () => {
    vi.useFakeTimers();
    let capturedHost: Element | null = null;
    let capturedIframe: HTMLIFrameElement | null = null;

    interceptShadowPrintIframe((iframe, host) => {
      capturedHost = host;
      capturedIframe = iframe;
      // Intentionally do not dispatch load or error.
    });

    const promise = printHtmlDocument('<!doctype html><html><body>Stalled</body></html>');
    expect(capturedHost!.isConnected).toBe(true);
    expect(capturedIframe!.isConnected).toBe(true);

    vi.advanceTimersByTime(PRINT_LOAD_TIMEOUT_MS);
    const ok = await promise;

    expect(ok).toBe(false);
    expect(capturedHost!.isConnected).toBe(false);
    expect(capturedIframe!.isConnected).toBe(false);
    expect(document.body.childNodes).toHaveLength(0);
  });

  it('falls back to document.body when attachShadow is unavailable', async () => {
    const printMock = vi.fn();
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === 'div') {
        Object.defineProperty(el, 'attachShadow', { value: undefined, configurable: true });
      }
      return el;
    });

    const originalAppend = document.body.appendChild.bind(document.body);
    vi.spyOn(document.body, 'appendChild').mockImplementation((node) => {
      const result = originalAppend(node);
      if (node instanceof HTMLIFrameElement) {
        Object.defineProperty(node, 'contentWindow', {
          configurable: true,
          value: {
            print: printMock,
            addEventListener: (event: string, listener: () => void) => {
              if (event === 'afterprint') queueMicrotask(listener);
            },
          },
        });
        node.dispatchEvent(new Event('load'));
      }
      return result;
    });

    const ok = await printHtmlDocument('<!doctype html><html><body>Fallback</body></html>');

    expect(ok).toBe(true);
    expect(printMock).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
    expect(document.body.childNodes).toHaveLength(0);
  });
});
