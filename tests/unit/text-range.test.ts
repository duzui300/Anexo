// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { findTextRange, normalizeSearchText, stripMarkdownToPlainText } from '@/chatgpt/text-range';

describe('stripMarkdownToPlainText', () => {
  it('strips inline and block Markdown markers without inserting synthetic inline spaces', () => {
    const input = [
      '## **Release Checklist**',
      'Use `foo()` and **bold** or __under__ with *italic*, _em_, and ~~old~~.',
      'See [deployment guide](https://example.com/deploy) and ![diagram](https://example.com/a.png).',
      '```ts',
      'const my_var_name = apply_note_highlights(doc);',
      '```',
    ].join('\n');

    const plain = stripMarkdownToPlainText(input);
    expect(plain).toBe(
      [
        'Release Checklist',
        'Use foo() and bold or under with italic, em, and old.',
        'See deployment guide and diagram.',
        '',
        'const my_var_name = apply_note_highlights(doc);',
      ].join('\n'),
    );
    expect(normalizeSearchText(plain)).toBe(
      'release checklist use foo() and bold or under with italic, em, and old. see deployment guide and diagram. const my_var_name = apply_note_highlights(doc);',
    );
  });

  it('preserves snake_case identifiers and punctuation adjacent to inline code', () => {
    expect(stripMarkdownToPlainText('Use `foo()`.')).toBe('Use foo().');
    expect(stripMarkdownToPlainText('Call `apply_note_highlights(doc)` now.')).toBe(
      'Call apply_note_highlights(doc) now.',
    );
    expect(stripMarkdownToPlainText('Keep my_snake_case_var intact.')).toBe(
      'Keep my_snake_case_var intact.',
    );
  });

  it('handles empty alt images, empty link labels, nested brackets, and unmatched delimiters cleanly', () => {
    expect(stripMarkdownToPlainText('Before ![](https://example.com/a.png) after')).toBe(
      'Before  after',
    );
    expect(stripMarkdownToPlainText('Empty link [](https://example.com) stays literal')).toBe(
      'Empty link [](https://example.com) stays literal',
    );
    expect(
      stripMarkdownToPlainText(
        'Badge [![build status](https://example.com/b.svg)](https://ci.dev)',
      ),
    ).toBe('Badge build status');
    expect(
      stripMarkdownToPlainText('Nested [label [with] brackets](https://example.com/docs).'),
    ).toBe('Nested label [with] brackets.');
    expect(stripMarkdownToPlainText('Unmatched [outer [inner](https://example.com)')).toBe(
      'Unmatched [outer inner',
    );
    expect(stripMarkdownToPlainText('Unclosed ![alt](https://example.com/no-paren')).toBe(
      'Unclosed ![alt](https://example.com/no-paren',
    );
    expect(stripMarkdownToPlainText('Unclosed [label without bracket')).toBe(
      'Unclosed [label without bracket',
    );
    expect(stripMarkdownToPlainText('Stray ] bracket and !bang stay intact')).toBe(
      'Stray ] bracket and !bang stay intact',
    );
    expect(stripMarkdownToPlainText('Multi ``inline_code`` and `unclosed')).toBe(
      'Multi inline_code and `unclosed',
    );
    expect(stripMarkdownToPlainText('Line one   \t  \nLine two\t \n\n\n\nLine three  ')).toBe(
      'Line one\nLine two\n\nLine three',
    );
  });

  it('completes in linear time on 50 KB pathological ReDoS inputs', () => {
    const cases: Array<{ name: string; input: string; expected: string }> = [
      {
        name: 'repeated ![',
        input: '!['.repeat(25_000),
        expected: '!['.repeat(25_000),
      },
      {
        name: 'repeated [a',
        input: '[a'.repeat(25_000),
        expected: '[a'.repeat(25_000),
      },
      {
        name: 'repeated [a]( without closing paren',
        input: '[a]('.repeat(12_500),
        expected: '[a]('.repeat(12_500),
      },
      {
        name: 'repeated backticks',
        input: '`'.repeat(50_000),
        expected: '',
      },
      {
        name: 'repeated inline backticks across lines',
        input: '``a\n'.repeat(12_500),
        expected: 'a\n'.repeat(12_500).trim(),
      },
      {
        name: 'repeated unclosed double backticks',
        input: `${'`` '.repeat(16_000)}tail`,
        expected: `${' '.repeat(8_000)}tail`.trim(),
      },
      {
        name: 'repeated trailing spaces',
        input: `prefix${' '.repeat(50_000)}`,
        expected: 'prefix',
      },
    ];

    for (const testCase of cases) {
      const start = performance.now();
      const output = stripMarkdownToPlainText(testCase.input);
      const elapsedMs = performance.now() - start;

      expect(output, testCase.name).toBe(testCase.expected);
      expect(elapsedMs, `${testCase.name} took ${elapsedMs.toFixed(1)}ms`).toBeLessThan(200);
    }
  });
});

describe('findTextRange', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('matches adjacent inline tags and punctuation without injecting synthetic spaces', () => {
    document.body.innerHTML = `<div id="root"><p>Use <code>foo()</code>.</p></div>`;
    const root = document.getElementById('root')!;

    const range = findTextRange(document, root, 'Use foo().');
    expect(range).not.toBeNull();
    expect(range?.toString()).toBe('Use foo().');
  });

  it('matches adjacent syntax-highlighted token spans inside pre > code with no spaces between spans', () => {
    document.body.innerHTML = `
      <div id="root">
        <pre><code><span class="fn">applyNoteHighlights</span><span class="punc">(</span><span class="arg">doc</span><span class="punc">)</span></code></pre>
      </div>
    `;
    const root = document.getElementById('root')!;

    const range = findTextRange(document, root, 'applyNoteHighlights(doc)');
    expect(range).not.toBeNull();
    expect(range?.toString()).toBe('applyNoteHighlights(doc)');
  });

  it('preserves whitespace-only text nodes between inline elements', () => {
    document.body.innerHTML = `
      <div id="root"><p>Here is a <strong>highlighted</strong> <code>passage</code> inside.</p></div>
    `;
    const root = document.getElementById('root')!;

    const range = findTextRange(document, root, 'highlighted passage');
    expect(range).not.toBeNull();
    expect(range?.toString()).toBe('highlighted passage');
  });

  it('inserts a single normalized space across block boundaries and <br> elements', () => {
    document.body.innerHTML = `
      <div id="root">
        <p>First paragraph</p><p>Second<br>line here</p>
      </div>
    `;
    const root = document.getElementById('root')!;

    const multiParagraph = findTextRange(document, root, 'First paragraph Second line here');
    expect(multiParagraph).not.toBeNull();
    expect(multiParagraph?.toString().replace(/\s+/g, '')).toBe('FirstparagraphSecondlinehere');
  });

  it('excludes SCRIPT, STYLE, NOSCRIPT, bookmark badges, and turn timestamps', () => {
    document.body.innerHTML = `
      <div id="root">
        <script>const ignoredScriptText = true;</script>
        <style>.ignored-style { color: red; }</style>
        <noscript>Ignored noscript fallback</noscript>
        <p>Visible passage text</p>
        <div data-anexo-bookmark-badge=""><span>Bookmarked badge text</span></div>
        <span data-ax-turn-time="">10:42 PM</span>
      </div>
    `;
    const root = document.getElementById('root')!;

    expect(findTextRange(document, root, 'ignoredScriptText')).toBeNull();
    expect(findTextRange(document, root, 'ignored-style')).toBeNull();
    expect(findTextRange(document, root, 'Ignored noscript fallback')).toBeNull();
    expect(findTextRange(document, root, 'Bookmarked badge text')).toBeNull();
    expect(findTextRange(document, root, '10:42 PM')).toBeNull();

    const visible = findTextRange(document, root, 'Visible passage text');
    expect(visible?.toString()).toBe('Visible passage text');
  });

  it('matches legacy raw Markdown anchors against rendered DOM', () => {
    document.body.innerHTML = `
      <div id="root">
        <h2>Release Checklist</h2>
        <p>Run <code>npm test</code> and review the <a href="https://example.com">deployment guide</a> before <strong>shipping</strong>.</p>
      </div>
    `;
    const root = document.getElementById('root')!;

    const legacyAnchor =
      '## **Release Checklist**\nRun `npm test` and review the [deployment guide](https://example.com) before **shipping**.';
    const range = findTextRange(document, root, legacyAnchor);
    expect(range).not.toBeNull();
    expect(range?.toString()).toContain('Release Checklist');
    expect(range?.toString()).toContain('shipping.');
  });

  it('falls back to first non-empty plain-text paragraph or leading snippet when DOM chrome interrupts full-turn anchor', () => {
    document.body.innerHTML = `
      <div id="root">
        <p>Here is the retry helper implementation:</p>
        <pre>
          <div class="code-header"><span>typescript</span><button>Copy code</button></div>
          <code><span>export</span> <span>function</span> <span>retry</span><span>()</span> {}</code>
        </pre>
      </div>
    `;
    const root = document.getElementById('root')!;

    const fullTurnAnchor = [
      'Here is the retry helper implementation:',
      '```ts',
      'export function retry() {}',
      '```',
    ].join('\n');

    const range = findTextRange(document, root, fullTurnAnchor);
    expect(range).not.toBeNull();
    expect(range?.toString()).toBe('Here is the retry helper implementation:');
  });

  it('falls back to a >= 16 char leading snippet when the end of a paragraph is interrupted by DOM chrome', () => {
    document.body.innerHTML = `
      <div id="root">
        <p>Always validate webhook signatures before processing events<button>citation</button> in production.</p>
      </div>
    `;
    const root = document.getElementById('root')!;

    const range = findTextRange(
      document,
      root,
      'Always validate webhook signatures before processing events in production.',
    );
    expect(range).not.toBeNull();
    expect(range?.toString()).toBe('Always validate webhook signatures before');
    expect((range?.toString().length ?? 0) >= 16).toBe(true);
  });
});
