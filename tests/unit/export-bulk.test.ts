// @vitest-environment jsdom
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildBulkPrintableHtml,
  buildConversationZip,
  printBulkConversationsAsPdf,
} from '@/domain/export-bulk';
import { EXPORTED_HTML_CSP, timestampLabel } from '@/domain/export-conversation';
import type { ConversationDetail } from '@/types/chatgpt';

const first: ConversationDetail = {
  id: 'conv-1',
  title: 'Alpha',
  createTime: null,
  updateTime: null,
  messages: [{ id: 'm1', role: 'user', text: 'First question', createTime: null }],
};

const second: ConversationDetail = {
  id: 'conv-2',
  title: 'Beta',
  createTime: null,
  updateTime: null,
  messages: [{ id: 'm2', role: 'assistant', text: 'Second answer', createTime: null }],
};

describe('buildConversationZip', () => {
  it('includes Markdown, HTML, and a manifest for each conversation', () => {
    const result = buildConversationZip([first, second], new Date('2026-10-24T00:00:00Z'));
    expect(result.conversations).toBe(2);
    expect(result.files).toBe(5);

    const files = unzipSync(result.bytes);
    const names = Object.keys(files);
    expect(names.filter((name) => name.endsWith('.md'))).toHaveLength(2);
    expect(names.filter((name) => name.endsWith('.html'))).toHaveLength(2);
    expect(names).toContain('README.txt');

    const markdownName = names.find((name) => name.startsWith('chatgpt-alpha-'));
    expect(markdownName).toBeDefined();
    expect(strFromU8(files[markdownName!]!)).toContain('First question');
    expect(strFromU8(files['README.txt']!)).toContain('Conversations: 2');
  });

  it('produces a valid empty archive with a manifest', () => {
    const result = buildConversationZip([], new Date('2026-10-24T00:00:00Z'));
    expect(result.conversations).toBe(0);
    const files = unzipSync(result.bytes);
    expect(Object.keys(files)).toEqual(['README.txt']);
  });

  it('disambiguates conversations that produce the same file name', () => {
    const firstCopy = { ...first, id: 'conv-123456789', title: 'Same title' };
    const secondCopy = { ...second, id: 'conv-123456780', title: 'Same title' };
    const result = buildConversationZip([firstCopy, secondCopy]);
    expect(result.files).toBe(5);

    const names = Object.keys(unzipSync(result.bytes));
    expect(new Set(names).size).toBe(5);
  });

  it('optionally includes print-all.html when includePrintableHtml is enabled', () => {
    const result = buildConversationZip([first, second], new Date('2026-10-24T00:00:00Z'), {
      includePrintableHtml: true,
    });
    expect(result.files).toBe(6);

    const files = unzipSync(result.bytes);
    expect(files['print-all.html']).toBeDefined();
    const printable = strFromU8(files['print-all.html']!);
    expect(printable).toContain('Table of contents');
    expect(printable).toContain('First question');
    expect(printable).toContain('Second answer');
  });

  it('includes the restrictive Content-Security-Policy meta tag in all exported HTML files', () => {
    const result = buildConversationZip([first, second], new Date('2026-10-24T00:00:00Z'), {
      includePrintableHtml: true,
    });
    const files = unzipSync(result.bytes);
    const htmlFiles = Object.entries(files).filter(([name]) => name.endsWith('.html'));
    expect(htmlFiles).toHaveLength(3);

    const expectedMeta = `<meta http-equiv="Content-Security-Policy" content="${EXPORTED_HTML_CSP}">`;
    for (const [, bytes] of htmlFiles) {
      expect(strFromU8(bytes)).toContain(expectedMeta);
    }
  });
});

describe('buildBulkPrintableHtml and printBulkConversationsAsPdf', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('combines conversations with TOC, page breaks, @media print rules, and HTML escaping', () => {
    const untrusted: ConversationDetail = {
      id: "conv-'<x>",
      title: "Bob's <script>alert(1)</script> Notes",
      createTime: null,
      updateTime: null,
      messages: [
        { id: 'm1', role: 'user', text: 'Check <img onerror="x"> & \'quotes\'', createTime: null },
        { id: 'm2', role: 'system', text: 'secret system prompt', createTime: null },
      ],
    };

    const html = buildBulkPrintableHtml([first, untrusted], new Date('2026-10-24T00:00:00Z'));

    expect(html).toContain('Table of contents');
    expect(html).toContain('href="#conversation-1"');
    expect(html).toContain('href="#conversation-2"');
    expect(html).toContain('id="conversation-1"');
    expect(html).toContain('id="conversation-2"');
    expect(html).toContain('page-break-before: always');
    expect(html).toContain('break-before: page');
    expect(html).toContain('@media print');
    expect(html).toContain('@page');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img ');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('secret system prompt');
    expect(html).toContain('Bob&#39;s &lt;script&gt;alert(1)&lt;/script&gt; Notes');
    expect(html).toContain("Check  &amp; 'quotes'");
    expect(html).toContain('conv-&#39;&lt;x&gt;');
  });

  it('renders GFM Markdown and creation timestamps in bulk printable HTML and ZIP HTML files', () => {
    const timestamped: ConversationDetail = {
      id: 'conv-md',
      title: 'Markdown Thread',
      createTime: Date.UTC(2026, 9, 10, 15, 30, 0),
      updateTime: null,
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          text: '## Summary\n\n```js\n  const ok = true;\n```\n\n| Col | Val |\n| --- | --- |\n| A | 1 |',
          createTime: null,
        },
      ],
    };

    const html = buildBulkPrintableHtml([timestamped, first], new Date('2026-10-24T00:00:00Z'));
    expect(html).toContain('.toc > h2 {');
    expect(html).toContain(`Created: ${timestampLabel(timestamped.createTime)}`);
    expect(html).toContain('<div class="message-body">');
    expect(html).toContain('<h2>Summary</h2>');
    expect(html).toContain('<pre><code>  const ok = true;\n</code></pre>');
    expect(html).toContain('<table>');

    // Only the conversation with createTime should emit a Created: line.
    const createdMatches = html.match(/Created:/g) ?? [];
    expect(createdMatches).toHaveLength(1);

    const zip = buildConversationZip([timestamped], new Date('2026-10-24T00:00:00Z'), {
      includePrintableHtml: true,
    });
    const files = unzipSync(zip.bytes);
    const singleHtmlName = Object.keys(files).find(
      (name) => name.endsWith('.html') && name !== 'print-all.html',
    );
    expect(singleHtmlName).toBeDefined();
    const singleHtml = strFromU8(files[singleHtmlName!]!);
    expect(singleHtml).toContain('<pre><code>  const ok = true;\n</code></pre>');
    expect(singleHtml).toContain(`Created: ${timestampLabel(timestamped.createTime)}`);
  });

  it('includes the restrictive Content-Security-Policy meta tag in bulk printable HTML', () => {
    const html = buildBulkPrintableHtml([first], new Date('2026-10-24T00:00:00Z'));
    expect(html).toContain(
      `<meta http-equiv="Content-Security-Policy" content="${EXPORTED_HTML_CSP}">`,
    );
  });

  it('includes .tool-steps CSS rules and escaped tool-step markup in bulk printable HTML', () => {
    const withTools: ConversationDetail = {
      id: 'conv-tools',
      title: 'Tool Run',
      createTime: null,
      updateTime: null,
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

    const html = buildBulkPrintableHtml([withTools], new Date('2026-10-24T00:00:00Z'));

    expect(html).toContain('.tool-steps {');
    expect(html).toContain('.tool-steps summary {');
    expect(html).toContain('.tool-steps ul {');
    expect(html).toContain('.tool-steps li {');
    expect(html).toContain('<details class="tool-steps" open>');
    expect(html).toContain('<summary>Tool activity (2 steps)</summary>');
    expect(html).toContain('<strong>Web search</strong>');
    expect(html).toContain('<strong>Python</strong>');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');

    const collapsedHtml = buildBulkPrintableHtml([withTools], new Date('2026-10-24T00:00:00Z'), {
      expandToolSteps: false,
    });
    expect(collapsedHtml).toContain('<details class="tool-steps">');
    expect(collapsedHtml).not.toContain('<details class="tool-steps" open>');

    const zip = buildConversationZip([withTools], new Date('2026-10-24T00:00:00Z'), {
      includePrintableHtml: true,
    });
    const files = unzipSync(zip.bytes);
    const printableHtml = strFromU8(files['print-all.html']!);
    expect(printableHtml).toContain('<details class="tool-steps" open>');

    const singleHtmlName = Object.keys(files).find(
      (name) => name.endsWith('.html') && name !== 'print-all.html',
    );
    expect(singleHtmlName).toBeDefined();
    const singleHtml = strFromU8(files[singleHtmlName!]!);
    expect(singleHtml).toContain('<details class="tool-steps">');
    expect(singleHtml).not.toContain('<details class="tool-steps" open>');
  });

  it('preserves task-list checkboxes, strips non-checkbox inputs, and uses paginated print CSS in bulk HTML', () => {
    const checklistConv: ConversationDetail = {
      id: 'conv-checklist',
      title: 'Checklist Thread',
      createTime: null,
      updateTime: null,
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          text: '- [x] Done item\n- [ ] Open item\n\n<input type="text" value="nope">',
          createTime: null,
        },
      ],
    };

    const html = buildBulkPrintableHtml([checklistConv], new Date('2026-10-24T00:00:00Z'));
    expect(html).toContain('break-inside: auto; page-break-inside: auto;');
    expect(html).toContain('details.tool-steps::details-content');

    const doc = new DOMParser().parseFromString(html, 'text/html');
    const inputs = Array.from(doc.querySelectorAll('input'));
    expect(inputs).toHaveLength(2);
    expect(inputs[0]?.getAttribute('type')).toBe('checkbox');
    expect(inputs[0]?.hasAttribute('disabled')).toBe(true);
    expect(inputs[0]?.hasAttribute('checked')).toBe(true);
    expect(inputs[1]?.getAttribute('type')).toBe('checkbox');
    expect(inputs[1]?.hasAttribute('disabled')).toBe(true);
    expect(inputs[1]?.hasAttribute('checked')).toBe(false);
  });

  it('renders a clean empty state when given an empty conversation list', () => {
    const html = buildBulkPrintableHtml([], new Date('2026-10-24T00:00:00Z'));
    expect(html).toContain('Conversations: 0');
    expect(html).toContain('No conversations to export.');
    expect(html).not.toContain('id="conversation-1"');
  });

  it('returns false without creating an iframe when printing an empty list', async () => {
    const ok = await printBulkConversationsAsPdf([]);
    expect(ok).toBe(false);
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
  });

  it('prints combined bulk HTML via hidden sandboxed iframe in a closed ShadowRoot and cleans up', async () => {
    const printMock = vi.fn();
    let capturedShadow: ShadowRoot | null = null;
    const origAttachShadow = Element.prototype.attachShadow;
    vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (
      this: Element,
      init: ShadowRootInit,
    ) {
      const shadow = origAttachShadow.call(this, init);
      capturedShadow = shadow;
      return shadow;
    });

    const originalAppend = document.body.appendChild.bind(document.body);
    let capturedSrcdoc = '';

    vi.spyOn(document.body, 'appendChild').mockImplementation((node) => {
      const result = originalAppend(node);
      if (node instanceof Element && capturedShadow) {
        const iframe = capturedShadow.querySelector('iframe');
        if (iframe instanceof HTMLIFrameElement) {
          capturedSrcdoc = iframe.srcdoc;
          Object.defineProperty(iframe, 'contentWindow', {
            configurable: true,
            value: {
              print: printMock,
            },
          });
          iframe.dispatchEvent(new Event('load'));
        }
      }
      return result;
    });

    const withToolStep: ConversationDetail = {
      ...second,
      messages: [
        {
          id: 'call1',
          role: 'assistant',
          recipient: 'web.search',
          text: 'search("anexo")',
          createTime: null,
        },
        { id: 'm2', role: 'assistant', text: 'Second answer', createTime: null },
      ],
    };

    const ok = await printBulkConversationsAsPdf(
      [first, withToolStep],
      new Date('2026-10-24T00:00:00Z'),
    );

    expect(ok).toBe(true);
    const shadow = capturedShadow as ShadowRoot | null;
    expect(shadow?.mode).toBe('closed');
    expect(printMock).toHaveBeenCalledTimes(1);
    expect(capturedSrcdoc).toContain('Alpha');
    expect(capturedSrcdoc).toContain('Beta');
    expect(capturedSrcdoc).toContain('<details class="tool-steps" open>');
    expect(capturedSrcdoc).toContain('page-break-before: always');
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
    expect(document.body.childNodes).toHaveLength(0);
  });
});
