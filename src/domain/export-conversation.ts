import type { ConversationDetail, ConversationMessage } from '@/types/chatgpt';

function messagesOf(detail: ConversationDetail): ConversationMessage[] {
  return detail.messages.filter(
    (message) => message.role === 'user' || message.role === 'assistant',
  );
}

function slug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9一-鿿]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'chat'
  );
}

function timestampLabel(value: number | null): string {
  if (!value) return '';
  try {
    return new Date(value).toLocaleString();
  } catch {
    return '';
  }
}

export function conversationFileName(detail: ConversationDetail, extension: string): string {
  const safeId = detail.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 8) || 'id';
  return `chatgpt-${slug(detail.title || 'untitled')}-${safeId}.${extension}`;
}

export function conversationToMarkdown(detail: ConversationDetail): string {
  const lines: string[] = [`# ${detail.title || 'Untitled'}`, '', `> Conversation: ${detail.id}`];
  if (detail.createTime) lines.push(`> Created: ${timestampLabel(detail.createTime)}`);

  for (const message of messagesOf(detail)) {
    lines.push('', '---', '');
    const label = message.role === 'user' ? '### 🧑 User' : '### 🤖 Assistant';
    lines.push(label, '', message.text);
  }

  lines.push('');
  return lines.join('\n');
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderConversationMessagesHtml(detail: ConversationDetail): string {
  return messagesOf(detail)
    .map((message) => {
      const role = message.role === 'user' ? 'User' : 'Assistant';
      const paragraphs = message.text
        .split(/\n{2,}/)
        .map((chunk) => `<p>${escapeHtml(chunk).replace(/\n/g, '<br>')}</p>`)
        .join('\n');
      return `<section class="message ${message.role}">\n<h2>${role}</h2>\n${paragraphs}\n</section>`;
    })
    .join('\n');
}

export const PRINT_BASE_CSS = `
  @page { margin: 16mm; }
  @media print {
    body { max-width: none; margin: 0; padding: 0; color: #000; background: #fff; }
    h1, h2, h3, footer { break-inside: avoid; page-break-inside: avoid; }
    h1, h2, h3 { break-after: avoid; page-break-after: avoid; }
    .message.user { border-left-color: #111; }
    .message.assistant { border-left-color: #666; }
    p { orphans: 3; widows: 3; overflow-wrap: anywhere; }
    a { color: inherit; text-decoration: none; }
  }`;

export function conversationToHtml(detail: ConversationDetail): string {
  const title = escapeHtml(detail.title || 'Untitled');
  const blocks = renderConversationMessagesHtml(detail);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — ChatGPT export</title>
<style>
  :root { color-scheme: light; }
  body { font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
         max-width: 760px; margin: 0 auto; padding: 24px 16px 64px; color: #0f172a;
         background: #fff; line-height: 1.6; }
  h1 { font-size: 22px; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .05em; color: #64748b; }
  .message.user { border-left: 3px solid #10a37f; padding-left: 12px; }
  .message.assistant { border-left: 3px solid #0d9488; padding-left: 12px; }
  p { margin: 8px 0; overflow-wrap: anywhere; }
  footer { margin-top: 32px; color: #94a3b8; font-size: 12px; }${PRINT_BASE_CSS}
</style>
</head>
<body>
<h1>${title}</h1>
<p>Conversation: ${escapeHtml(detail.id)}</p>
${blocks}
<footer>Exported by Anexo (open source). Not affiliated with OpenAI.</footer>
</body>
</html>
`;
}

/**
 * Renders an HTML document inside a hidden, sandboxed iframe (`srcdoc`), triggers
 * `contentWindow.print()`, and removes the iframe afterwards.
 */
export function printHtmlDocument(html: string): Promise<boolean> {
  if (typeof document === 'undefined' || !document.body) {
    return Promise.resolve(false);
  }

  return new Promise<boolean>((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.setAttribute('sandbox', 'allow-modals allow-same-origin');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';

    let settled = false;
    let fallbackTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (fallbackTimer !== null) {
        globalThis.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      iframe.remove();
      resolve(ok);
    };

    iframe.addEventListener(
      'load',
      () => {
        const win = iframe.contentWindow;
        if (!win || typeof win.print !== 'function') {
          finish(false);
          return;
        }

        win.addEventListener?.('afterprint', () => finish(true), { once: true });

        try {
          win.focus?.();
          win.print();
          fallbackTimer = globalThis.setTimeout(() => finish(true), 0);
        } catch {
          finish(false);
        }
      },
      { once: true },
    );

    iframe.addEventListener('error', () => finish(false), { once: true });

    iframe.srcdoc = html;
    document.body.appendChild(iframe);
  });
}

/** Prints a single conversation as a PDF via the browser's native print dialog. */
export function printConversationAsPdf(detail: ConversationDetail): Promise<boolean> {
  return printHtmlDocument(conversationToHtml(detail));
}
