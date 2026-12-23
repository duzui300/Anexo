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

/**
 * Strip common inline and block Markdown markers into plain text without
 * injecting synthetic spaces between inline tokens or punctuation.
 * Preserves newline boundaries so paragraph-level fallback remains possible.
 */
export function stripMarkdownToPlainText(text: string): string {
  return (
    text
      .replace(/\r\n?/g, '\n')
      // Remove fenced code block opener/closer lines (```lang / ```).
      .replace(/^[ \t]*```[^\n]*$/gm, '')
      .replace(/```[^\n]*/g, '')
      // Convert <br> / <br/> to line breaks before unwrapping Markdown.
      .replace(/<br\s*\/?>/gi, '\n')
      // Unwrap images before links so ![alt](url) becomes alt.
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      // Strip heading prefixes and blockquote markers at line start.
      .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
      .replace(/^[ \t]*>[ \t]?/gm, '')
      // Unwrap inline code spans without adding spaces.
      .replace(/`+([^`]+)`+/g, '$1')
      // Unwrap strikethrough and bold/italic markers without mangling snake_case.
      .replace(/~~([\s\S]+?)~~/g, '$1')
      .replace(/\*\*([\s\S]+?)\*\*/g, '$1')
      .replace(/(^|[^\w])__([^_\n]+?)__(?=[^\w]|$)/g, '$1$2')
      .replace(/(^|[^\w*])\*([^*\n]+?)\*(?=[^\w*]|$)/g, '$1$2')
      .replace(/(^|[^\w_])_([^_\n]+?)_(?=[^\w_]|$)/g, '$1$2')
      // Trim trailing spaces per line and collapse excessive blank lines.
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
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
