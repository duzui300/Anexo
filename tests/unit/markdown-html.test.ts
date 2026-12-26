// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { escapeHtml, renderMarkdownToSanitizedHtml } from '@/domain/markdown-html';

describe('markdown-html in a windowless Node environment', () => {
  it('escapes HTML entities safely', () => {
    expect(escapeHtml(`<script>"a" & 'b'</script>`)).toBe(
      '&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/script&gt;',
    );
  });

  it('falls back to escaped paragraphs when window is unavailable', () => {
    const html = renderMarkdownToSanitizedHtml(
      'Line 1\nLine 2 & <script>alert(1)</script>\n\nSecond paragraph',
    );
    expect(html).toBe(
      '<p>Line 1<br>Line 2 &amp; &lt;script&gt;alert(1)&lt;/script&gt;</p>\n<p>Second paragraph</p>',
    );
    expect(html).not.toContain('<script>');
  });
});
