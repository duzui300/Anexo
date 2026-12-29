import DOMPurify from 'dompurify';
import { Marked } from 'marked';

const markdownParser = new Marked({ gfm: true, breaks: false });

const HTTP_URL_RE = /^https?:\/\//i;

const ALLOWED_TAGS = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'br',
  'hr',
  'strong',
  'b',
  'em',
  'i',
  'del',
  's',
  'code',
  'pre',
  'blockquote',
  'ul',
  'ol',
  'li',
  'a',
  'sub',
  'sup',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'input',
];

const ALLOWED_ATTR = ['href', 'title', 'start', 'align', 'type', 'checked', 'disabled'];
const URI_SAFE_ATTR = ['start', 'align', 'type', 'checked', 'disabled'];

let purifyHookRegistered = false;

function ensurePurifyHook(): void {
  if (purifyHookRegistered || typeof DOMPurify.addHook !== 'function') return;
  purifyHookRegistered = true;
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'INPUT') {
      const inputType = node.getAttribute('type')?.toLowerCase();
      const isDisabled = node.hasAttribute('disabled');
      const isInsideLi =
        typeof node.closest === 'function'
          ? node.closest('li') !== null
          : node.parentElement?.tagName === 'LI';

      if (inputType !== 'checkbox' || !isDisabled || !isInsideLi) {
        node.remove();
        return;
      }

      const isChecked = node.hasAttribute('checked');
      for (const attr of Array.from(node.attributes)) {
        node.removeAttribute(attr.name);
      }
      node.setAttribute('type', 'checkbox');
      node.setAttribute('disabled', '');
      if (isChecked) {
        node.setAttribute('checked', '');
      }
      return;
    }

    node.removeAttribute('type');
    node.removeAttribute('checked');
    node.removeAttribute('disabled');

    if (node.tagName === 'A') {
      const href = node.getAttribute('href')?.trim();
      if (href && HTTP_URL_RE.test(href)) {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      } else {
        node.removeAttribute('href');
        node.removeAttribute('target');
        node.removeAttribute('rel');
      }
    }
  });
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fallbackPlainTextHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((chunk) => `<p>${escapeHtml(chunk).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

/**
 * Renders GitHub Flavored Markdown into strictly sanitized HTML using `marked`
 * and `DOMPurify`. Falls back to HTML-escaped paragraphs if run without a DOM
 * `window` (e.g. headless Node environments).
 */
export function renderMarkdownToSanitizedHtml(text: string): string {
  if (
    typeof window === 'undefined' ||
    !DOMPurify.isSupported ||
    typeof DOMPurify.sanitize !== 'function'
  ) {
    return fallbackPlainTextHtml(text);
  }

  ensurePurifyHook();
  const rendered = markdownParser.parse(text, { async: false }) as string;
  return DOMPurify.sanitize(rendered, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ADD_URI_SAFE_ATTR: URI_SAFE_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOWED_URI_REGEXP: HTTP_URL_RE,
  });
}
