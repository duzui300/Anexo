import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Markdown } from '@/ui/Markdown';

afterEach(() => {
  cleanup();
});

describe('Markdown', () => {
  it('renders standard GFM syntax intact without inner class attributes', () => {
    const markdown = [
      '# Heading 1',
      '',
      '## Heading 2',
      '',
      'Paragraph with **bold**, *italic*, ~~strike~~, `inline()`, H<sub>2</sub>O, and x<sup>2</sup>.',
      '',
      '> Quoted text',
      '',
      '---',
      '',
      '- Bullet one',
      '- Bullet two',
      '',
      '3. Third item',
      '4. Fourth item',
      '',
      '```ts',
      'const value = 42;',
      '```',
      '',
      '| Name | Score |',
      '| :--- | ---: |',
      '| Ada  | 100 |',
    ].join('\n');

    const { container } = render(<Markdown text={markdown} />);
    const root = container.querySelector('.ax-markdown');
    expect(root).not.toBeNull();

    expect(root?.querySelector('h1')?.textContent).toBe('Heading 1');
    expect(root?.querySelector('h2')?.textContent).toBe('Heading 2');
    expect(root?.querySelector('strong')?.textContent).toBe('bold');
    expect(root?.querySelector('em')?.textContent).toBe('italic');
    expect(root?.querySelector('del')?.textContent).toBe('strike');
    expect(root?.querySelector('sub')?.textContent).toBe('2');
    expect(root?.querySelector('sup')?.textContent).toBe('2');
    expect(root?.querySelector('blockquote p')?.textContent).toBe('Quoted text');
    expect(root?.querySelector('hr')).not.toBeNull();
    expect(root?.querySelectorAll('ul li')).toHaveLength(2);

    const ol = root?.querySelector('ol');
    expect(ol?.getAttribute('start')).toBe('3');
    expect(ol?.querySelectorAll('li')).toHaveLength(2);

    const codeBlock = root?.querySelector('pre code');
    expect(codeBlock?.textContent).toContain('const value = 42;');
    expect(codeBlock?.hasAttribute('class')).toBe(false);

    const table = root?.querySelector('table');
    expect(table?.querySelector('thead th')?.textContent).toBe('Name');
    expect(table?.querySelector('tbody td')?.textContent).toBe('Ada');
    const alignedHeaders = table?.querySelectorAll('th[align]');
    expect(alignedHeaders?.length).toBe(2);
  });

  it('preserves safe http and https links with target="_blank" and rel="noopener noreferrer"', () => {
    const markdown = [
      '[HTTPS link](https://example.com/docs "Docs")',
      '[HTTP link](http://example.com/plain)',
      '<a href="HTTPS://EXAMPLE.COM/upper" title="Upper">Upper</a>',
    ].join('\n\n');

    const { container } = render(<Markdown text={markdown} />);
    const links = Array.from(container.querySelectorAll('.ax-markdown a'));
    expect(links).toHaveLength(3);

    expect(links[0]?.getAttribute('href')).toBe('https://example.com/docs');
    expect(links[0]?.getAttribute('title')).toBe('Docs');
    expect(links[0]?.getAttribute('target')).toBe('_blank');
    expect(links[0]?.getAttribute('rel')).toBe('noopener noreferrer');

    expect(links[1]?.getAttribute('href')).toBe('http://example.com/plain');
    expect(links[1]?.getAttribute('target')).toBe('_blank');
    expect(links[1]?.getAttribute('rel')).toBe('noopener noreferrer');

    expect(links[2]?.getAttribute('href')).toBe('HTTPS://EXAMPLE.COM/upper');
    expect(links[2]?.getAttribute('title')).toBe('Upper');
    expect(links[2]?.getAttribute('target')).toBe('_blank');
    expect(links[2]?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('strips class, data-*, aria-*, download, style, and event handler attributes', () => {
    const payload = [
      '<p class="ax-backdrop ax-command" style="position:fixed;inset:0" data-action="hijack" aria-label="fake" onclick="alert(1)">Styled</p>',
      '<a href="https://example.com/file.zip" class="ax-btn ax-btn--primary" download="evil.exe" data-track="1" aria-hidden="true" style="color:red">Download</a>',
    ].join('\n');

    const { container } = render(<Markdown text={payload} />);
    const root = container.querySelector('.ax-markdown');
    expect(root).not.toBeNull();

    const p = root?.querySelector('p');
    expect(p?.textContent).toBe('Styled');
    expect(p?.hasAttribute('class')).toBe(false);
    expect(p?.hasAttribute('style')).toBe(false);
    expect(p?.hasAttribute('data-action')).toBe(false);
    expect(p?.hasAttribute('aria-label')).toBe(false);
    expect(p?.hasAttribute('onclick')).toBe(false);

    const link = root?.querySelector('a');
    expect(link?.getAttribute('href')).toBe('https://example.com/file.zip');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link?.hasAttribute('class')).toBe(false);
    expect(link?.hasAttribute('download')).toBe(false);
    expect(link?.hasAttribute('data-track')).toBe(false);
    expect(link?.hasAttribute('aria-hidden')).toBe(false);
    expect(link?.hasAttribute('style')).toBe(false);
  });

  it('strips interactive, media, style, and script tags', () => {
    const payload = [
      '<dialog open>Modal</dialog>',
      '<textarea>Input</textarea>',
      '<select><option>One</option></select>',
      '<fieldset><legend>Group</legend></fieldset>',
      '<form action="https://evil.example"><input type="text" value="x" /><button>Submit</button></form>',
      '<img src="https://evil.example/pixel.png" onerror="alert(1)" />',
      '<script>window.__xss = true;</script>',
      '<style>.ax-markdown { display: none; }</style>',
      '<iframe src="https://evil.example"></iframe>',
      '<svg><circle r="10" /></svg>',
    ].join('\n');

    const { container } = render(<Markdown text={payload} />);
    const root = container.querySelector('.ax-markdown');
    expect(root).not.toBeNull();

    const forbiddenTags = [
      'dialog',
      'textarea',
      'select',
      'option',
      'fieldset',
      'legend',
      'form',
      'input',
      'button',
      'img',
      'script',
      'style',
      'iframe',
      'svg',
    ];
    for (const tag of forbiddenTags) {
      expect(root?.querySelector(tag)).toBeNull();
    }
  });

  it.each([
    ['javascript:', '<a href="javascript:alert(1)">JS Link</a>'],
    ['data:', '<a href="data:text/html,<script>alert(1)</script>">Data Link</a>'],
    ['mailto:', '<a href="mailto:user@example.com">Mail Link</a>'],
    ['file:', '<a href="file:///etc/passwd">File Link</a>'],
    ['chrome-extension:', '<a href="chrome-extension://abcdef/popup.html">Ext Link</a>'],
    ['protocol-relative //', '<a href="//evil.example/path">ProtoRel Link</a>'],
    ['relative path', '<a href="/internal/path">Rel Link</a>'],
    ['markdown javascript:', '[JS MD](javascript:alert(1))'],
    ['markdown protocol-relative', '[ProtoRel MD](//evil.example/path)'],
  ])('strips disallowed %s href scheme and omits target and rel', (_label, input) => {
    const { container } = render(<Markdown text={input} />);
    const link = container.querySelector('.ax-markdown a');
    expect(link).not.toBeNull();
    expect(link?.hasAttribute('href')).toBe(false);
    expect(link?.hasAttribute('target')).toBe(false);
    expect(link?.hasAttribute('rel')).toBe(false);
  });
});
