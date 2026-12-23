// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EXPORTED_HTML_CSP,
  conversationFileName,
  conversationToHtml,
  conversationToMarkdown,
  printConversationAsPdf,
  printHtmlDocument,
} from '@/domain/export-conversation';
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

  it('escapes untrusted text in the HTML export', () => {
    const html = conversationToHtml({
      ...detail,
      messages: [{ id: 'm1', role: 'user', text: '<script>alert("x")</script>', createTime: null }],
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('Local-first &lt;notes&gt;');
  });

  it('renders single newlines as <br> without escaping the tag', () => {
    const html = conversationToHtml({
      ...detail,
      messages: [{ id: 'm1', role: 'user', text: 'line 1\nline 2 & <b>raw</b>', createTime: null }],
    });
    expect(html).toContain('<p>line 1<br>line 2 &amp; &lt;b&gt;raw&lt;/b&gt;</p>');
    expect(html).not.toContain('&lt;br&gt;');
  });

  it('builds a filesystem-safe file name', () => {
    expect(conversationFileName(detail, 'md')).toBe('chatgpt-local-first-notes-conv-123.md');
    expect(conversationFileName({ ...detail, id: '../evil/id' }, 'md')).toBe(
      'chatgpt-local-first-notes-evilid.md',
    );
  });

  it('escapes single quotes in titles and messages', () => {
    const html = conversationToHtml({
      ...detail,
      title: "O'Reilly's <guide>",
      messages: [{ id: 'm1', role: 'user', text: "It's a 'quoted' test", createTime: null }],
    });
    expect(html).toContain('O&#39;Reilly&#39;s &lt;guide&gt;');
    expect(html).toContain('It&#39;s a &#39;quoted&#39; test');
  });

  it('includes @page and @media print pagination rules in HTML export', () => {
    const html = conversationToHtml(detail);
    expect(html).toContain('@page');
    expect(html).toContain('@media print');
    expect(html).toContain('break-inside: avoid');
    expect(html).toContain('break-after: avoid');
    expect(html).toContain('overflow-wrap: anywhere');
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
    expect(html).toContain('<summary>Tool activity (2 steps)</summary>');
    expect(html).toContain('<strong>Web search</strong>');
    expect(html).toContain('<strong>Python</strong>');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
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
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('prints via a hidden sandboxed iframe with srcdoc and cleans up afterwards', async () => {
    const printMock = vi.fn();
    const focusMock = vi.fn();
    const originalAppend = document.body.appendChild.bind(document.body);
    let capturedIframe: HTMLIFrameElement | null = null;

    vi.spyOn(document.body, 'appendChild').mockImplementation((node) => {
      const result = originalAppend(node);
      if (node instanceof HTMLIFrameElement) {
        capturedIframe = node;
        Object.defineProperty(node, 'contentWindow', {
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
        node.dispatchEvent(new Event('load'));
      }
      return result;
    });

    const ok = await printConversationAsPdf(detail);

    expect(ok).toBe(true);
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
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
  });

  it('fails gracefully without leaving orphaned iframes when print is unavailable', async () => {
    const originalAppend = document.body.appendChild.bind(document.body);

    vi.spyOn(document.body, 'appendChild').mockImplementation((node) => {
      const result = originalAppend(node);
      if (node instanceof HTMLIFrameElement) {
        Object.defineProperty(node, 'contentWindow', {
          configurable: true,
          value: {},
        });
        node.dispatchEvent(new Event('load'));
      }
      return result;
    });

    const ok = await printHtmlDocument('<!doctype html><html><body>Hi</body></html>');

    expect(ok).toBe(false);
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
  });

  it('fails gracefully and removes iframe when contentWindow.print throws', async () => {
    const originalAppend = document.body.appendChild.bind(document.body);

    vi.spyOn(document.body, 'appendChild').mockImplementation((node) => {
      const result = originalAppend(node);
      if (node instanceof HTMLIFrameElement) {
        Object.defineProperty(node, 'contentWindow', {
          configurable: true,
          value: {
            print: () => {
              throw new Error('print blocked');
            },
          },
        });
        node.dispatchEvent(new Event('load'));
      }
      return result;
    });

    const ok = await printHtmlDocument('<!doctype html><html><body>Hi</body></html>');

    expect(ok).toBe(false);
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
  });
});
