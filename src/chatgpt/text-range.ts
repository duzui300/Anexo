const IGNORED_ANCESTOR_SELECTOR =
  'script, style, noscript, [data-anexo-bookmark-badge], [data-ax-turn-time]';

const BLOCK_ELEMENT_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'DD',
  'DETAILS',
  'DIALOG',
  'DIV',
  'DL',
  'DT',
  'FIELDSET',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'FORM',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HGROUP',
  'HR',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'SUMMARY',
  'TABLE',
  'TBODY',
  'TD',
  'TFOOT',
  'TH',
  'THEAD',
  'TR',
  'UL',
]);

const MIN_FALLBACK_SNIPPET_LENGTH = 16;

interface CharPosition {
  node: Text;
  offset: number;
}

interface DomHaystack {
  text: string;
  map: CharPosition[];
}

interface BracketFrame {
  isImage: boolean;
  tokenIndex: number;
  hasContent: boolean;
}

/**
 * Linear-time scanner that unwraps `![alt](url)` and `[label](url)` without
 * regex backtracking. Preserves literal text for unmatched brackets or missing
 * closing parentheses, and handles nested brackets/images cleanly.
 */
function unwrapMarkdownLinksAndImages(text: string): string {
  const len = text.length;
  const out: string[] = [];
  const stack: BracketFrame[] = [];
  let i = 0;

  while (i < len) {
    const plainStart = i;
    while (i < len) {
      const ch = text[i];
      if (ch === '[' || ch === ']' || (ch === '!' && text[i + 1] === '[')) {
        break;
      }
      i += 1;
    }
    if (i > plainStart) {
      out.push(text.slice(plainStart, i));
      if (stack.length > 0) {
        stack[stack.length - 1]!.hasContent = true;
      }
    }
    if (i >= len) break;

    if (text[i] === '!' && text[i + 1] === '[') {
      stack.push({ isImage: true, tokenIndex: out.length, hasContent: false });
      out.push('![');
      i += 2;
      continue;
    }

    if (text[i] === '[') {
      stack.push({ isImage: false, tokenIndex: out.length, hasContent: false });
      out.push('[');
      i += 1;
      continue;
    }

    // text[i] === ']'
    if (stack.length === 0) {
      out.push(']');
      i += 1;
      continue;
    }

    const frame = stack.pop()!;
    if (text[i + 1] === '(' && (frame.isImage || frame.hasContent)) {
      const closeParen = text.indexOf(')', i + 2);
      if (closeParen === -1) {
        // No closing ')' remains anywhere in the input; emit the rest verbatim.
        out.push(text.slice(i));
        break;
      }
      out[frame.tokenIndex] = '';
      if (stack.length > 0 && frame.hasContent) {
        stack[stack.length - 1]!.hasContent = true;
      }
      i = closeParen + 1;
      continue;
    }

    out.push(']');
    if (stack.length > 0) {
      stack[stack.length - 1]!.hasContent = true;
    }
    i += 1;
  }

  return out.join('');
}

/**
 * Linear-time scanner that unwraps inline code spans (`` `code` ``, ```` ``code`` ````)
 * without backtracking on repeated backticks.
 */
function unwrapInlineCodeSpans(text: string): string {
  const len = text.length;
  const out: string[] = [];
  let i = 0;

  while (i < len) {
    const openStart = text.indexOf('`', i);
    if (openStart === -1) {
      out.push(text.slice(i));
      break;
    }
    if (openStart > i) {
      out.push(text.slice(i, openStart));
    }

    let openEnd = openStart;
    while (openEnd < len && text[openEnd] === '`') {
      openEnd += 1;
    }
    if (openEnd >= len) {
      out.push(text.slice(openStart));
      break;
    }

    const closeStart = text.indexOf('`', openEnd);
    if (closeStart === -1) {
      out.push(text.slice(openStart));
      break;
    }

    let closeEnd = closeStart;
    while (closeEnd < len && text[closeEnd] === '`') {
      closeEnd += 1;
    }

    out.push(text.slice(openEnd, closeStart));
    i = closeEnd;
  }

  return out.join('');
}

/** Trim trailing spaces and tabs on every line in linear time. */
function trimTrailingLineSpaces(text: string): string {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    let end = line.length;
    while (end > 0) {
      const code = line.charCodeAt(end - 1);
      if (code === 32 || code === 9) {
        end -= 1;
      } else {
        break;
      }
    }
    if (end !== line.length) {
      lines[i] = line.slice(0, end);
    }
  }
  return lines.join('\n');
}

/**
 * Strip common inline and block Markdown markers into plain text without
 * injecting synthetic spaces between inline tokens or punctuation.
 * Preserves newline boundaries so paragraph-level fallback remains possible.
 */
export function stripMarkdownToPlainText(text: string): string {
  let result = text
    .replace(/\r\n?/g, '\n')
    // Remove fenced code block opener/closer lines (```lang / ```).
    .replace(/^[ \t]*```[^\n]*$/gm, '')
    .replace(/```[^\n]*/g, '')
    // Convert <br> / <br/> to line breaks before unwrapping Markdown.
    .replace(/<br\s*\/?>/gi, '\n');

  // Unwrap images and links in a single linear-time pass.
  result = unwrapMarkdownLinksAndImages(result)
    // Strip heading prefixes and blockquote markers at line start.
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*>[ \t]?/gm, '');

  // Unwrap inline code spans in linear time without adding spaces.
  result = unwrapInlineCodeSpans(result)
    // Unwrap strikethrough and bold/italic markers without mangling snake_case.
    .replace(/~~([\s\S]+?)~~/g, '$1')
    .replace(/\*\*([\s\S]+?)\*\*/g, '$1')
    .replace(/(^|[^\w])__([^_\n]+?)__(?=[^\w]|$)/g, '$1$2')
    .replace(/(^|[^\w*])\*([^*\n]+?)\*(?=[^\w*]|$)/g, '$1$2')
    .replace(/(^|[^\w_])_([^_\n]+?)_(?=[^\w_]|$)/g, '$1$2');

  // Trim trailing spaces per line and collapse excessive blank lines.
  return trimTrailingLineSpaces(result)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Collapse whitespace to single spaces, trim, and lowercase for matching. */
export function normalizeSearchText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

function isIgnoredElement(element: Element): boolean {
  const tag = element.tagName;
  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return true;
  return Boolean(element.closest(IGNORED_ANCESTOR_SELECTOR));
}

function isIgnoredTextNode(node: Text): boolean {
  const parent = node.parentElement;
  if (!parent) return false;
  return isIgnoredElement(parent);
}

function closestBlockAncestor(node: Text, boundaryRoot: Node): Element | null {
  let current: Element | null = node.parentElement;
  while (current && current !== boundaryRoot) {
    if (BLOCK_ELEMENT_TAGS.has(current.tagName)) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

function buildDomHaystack(doc: Document, searchRoot: Node): DomHaystack {
  const walker = doc.createTreeWalker(searchRoot, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);

  let text = '';
  const map: CharPosition[] = [];
  let pendingBoundary = false;
  let lastBlock: Element | null = null;
  let hasContent = false;

  let current = walker.nextNode();
  while (current) {
    if (current.nodeType === Node.ELEMENT_NODE) {
      const element = current as Element;
      if (!isIgnoredElement(element)) {
        const tag = element.tagName;
        if (hasContent && (tag === 'BR' || BLOCK_ELEMENT_TAGS.has(tag))) {
          pendingBoundary = true;
        }
      }
      current = walker.nextNode();
      continue;
    }

    const textNode = current as Text;
    const value = textNode.nodeValue;
    if (!value || isIgnoredTextNode(textNode)) {
      current = walker.nextNode();
      continue;
    }

    const block = closestBlockAncestor(textNode, searchRoot);
    if (hasContent && block !== lastBlock) {
      pendingBoundary = true;
    }

    let emittedAnyCharFromNode = false;
    for (let offset = 0; offset < value.length; offset += 1) {
      const char = value[offset]!;
      if (/\s/.test(char)) {
        if (text.length > 0 && !text.endsWith(' ')) {
          text += ' ';
          map.push({ node: textNode, offset });
          pendingBoundary = false;
        }
      } else {
        if (pendingBoundary && text.length > 0 && !text.endsWith(' ')) {
          text += ' ';
          map.push({ node: textNode, offset });
        }
        pendingBoundary = false;
        text += char.toLowerCase();
        map.push({ node: textNode, offset });
        emittedAnyCharFromNode = true;
      }
    }

    if (emittedAnyCharFromNode) {
      hasContent = true;
      lastBlock = block;
    }

    current = walker.nextNode();
  }

  return { text, map };
}

function buildCandidateNeedles(anchorText: string): string[] {
  const candidates: string[] = [];
  const pushUnique = (value: string) => {
    if (value && !candidates.includes(value)) {
      candidates.push(value);
    }
  };

  // 1. Exact normalized text preserves verbatim selections with literal symbols.
  const rawNormalized = normalizeSearchText(anchorText);
  pushUnique(rawNormalized);

  // 2. Markdown-stripped full text handles legacy notes and rail-created anchors.
  const stripped = stripMarkdownToPlainText(anchorText);
  const strippedNormalized = normalizeSearchText(stripped);
  pushUnique(strippedNormalized);

  // 3. Fallback to first non-empty plain-text paragraphs (>= 16 chars) when
  // full-turn anchorText spans non-contiguous DOM chrome (e.g. code-block header).
  const paragraphs = stripped
    .split(/\n+/)
    .map((line) => normalizeSearchText(line))
    .filter((line) => line.length >= MIN_FALLBACK_SNIPPET_LENGTH);

  for (const paragraph of paragraphs) {
    pushUnique(paragraph);
  }

  // 4. Leading snippets (>= 16 chars) from the first long paragraph or full stripped text.
  const snippetSource = paragraphs[0] ?? strippedNormalized;
  if (snippetSource.length >= MIN_FALLBACK_SNIPPET_LENGTH) {
    for (const length of [120, 64, 48, 32, MIN_FALLBACK_SNIPPET_LENGTH]) {
      if (snippetSource.length > length) {
        let snippet = snippetSource.slice(0, length);
        const lastSpace = snippet.lastIndexOf(' ');
        if (
          lastSpace >= MIN_FALLBACK_SNIPPET_LENGTH &&
          snippetSource[length] &&
          snippetSource[length] !== ' '
        ) {
          snippet = snippet.slice(0, lastSpace);
        }
        snippet = snippet.trim();
        if (snippet.length >= MIN_FALLBACK_SNIPPET_LENGTH) {
          pushUnique(snippet);
        }
      }
    }
  }

  return candidates;
}

/**
 * Locate `anchorText` inside `searchRoot` using a block-aware `TreeWalker`
 * without mutating any DOM text nodes. Adjacent inline text nodes are
 * concatenated with no synthetic spaces; a single normalized space is inserted
 * only across block-level element boundaries or `<br>` elements.
 */
export function findTextRange(doc: Document, searchRoot: Node, anchorText: string): Range | null {
  const candidates = buildCandidateNeedles(anchorText);
  if (candidates.length === 0) return null;

  const haystack = buildDomHaystack(doc, searchRoot);
  if (!haystack.text) return null;

  for (const needle of candidates) {
    const start = haystack.text.indexOf(needle);
    if (start < 0) continue;

    const first = haystack.map[start];
    const last = haystack.map[start + needle.length - 1];
    if (!first || !last) continue;

    const range = doc.createRange();
    range.setStart(first.node, first.offset);
    range.setEnd(last.node, Math.min(last.offset + 1, (last.node.nodeValue ?? '').length));
    return range;
  }

  return null;
}
