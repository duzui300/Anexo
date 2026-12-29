import type { ConversationDetail } from '@/types/chatgpt';
import { escapeHtml, renderMarkdownToSanitizedHtml } from './markdown-html';
import { groupConversationTurns, type ToolStep } from './tool-steps';

export { escapeHtml };

function toolActivityHeading(count: number): string {
  return count === 1 ? 'Tool activity (1 step)' : `Tool activity (${count} steps)`;
}

function renderToolStepsMarkdown(steps: ToolStep[]): string[] {
  if (steps.length === 0) return [];
  const lines = ['<details>', `<summary>${toolActivityHeading(steps.length)}</summary>`, ''];
  for (const step of steps) {
    lines.push(`- **${step.label}**: ${step.summary}`);
  }
  lines.push('', '</details>', '');
  return lines;
}

export interface ConversationHtmlOptions {
  /** When true, expands `<details class="tool-steps">` with the `open` attribute. */
  expandToolSteps?: boolean;
}

function renderToolStepsHtml(steps: ToolStep[], expandToolSteps = false): string {
  if (steps.length === 0) return '';
  const items = steps
    .map(
      (step) => `<li><strong>${escapeHtml(step.label)}</strong>: ${escapeHtml(step.summary)}</li>`,
    )
    .join('\n');
  const openAttr = expandToolSteps ? ' open' : '';
  return `<details class="tool-steps"${openAttr}>\n<summary>${escapeHtml(toolActivityHeading(steps.length))}</summary>\n<ul>\n${items}\n</ul>\n</details>\n`;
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

export function timestampLabel(value: number | null): string {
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

  for (const turn of groupConversationTurns(detail.messages)) {
    lines.push('', '---', '');
    const label = turn.role === 'user' ? '### 🧑 User' : '### 🤖 Assistant';
    lines.push(label, '');
    if (turn.toolSteps.length > 0) {
      lines.push(...renderToolStepsMarkdown(turn.toolSteps));
    }
    lines.push(turn.message.text);
  }

  lines.push('');
  return lines.join('\n');
}

export function renderConversationMessagesHtml(
  detail: ConversationDetail,
  options: ConversationHtmlOptions = {},
): string {
  const expandToolSteps = Boolean(options.expandToolSteps);
  return groupConversationTurns(detail.messages)
    .map((turn) => {
      const role = turn.role === 'user' ? 'User' : 'Assistant';
      const toolBlock = renderToolStepsHtml(turn.toolSteps, expandToolSteps);
      const body = renderMarkdownToSanitizedHtml(turn.message.text).trim();
      return `<section class="message ${turn.role}">\n<h2>${role}</h2>\n${toolBlock}<div class="message-body">\n${body}\n</div>\n</section>`;
    })
    .join('\n');
}

export const EXPORTED_HTML_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

export const EXPORT_BASE_CSS = `
  :root { color-scheme: light; }
  body { font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
         max-width: 760px; margin: 0 auto; padding: 24px 16px 64px; color: #0f172a;
         background: #fff; line-height: 1.6; }
  h1 { font-size: 22px; }
  .conversation-meta { color: #64748b; font-size: 13px; }
  .message > h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .05em; color: #64748b; }
  .message.user { border-left: 3px solid #10a37f; padding-left: 12px; }
  .message.assistant { border-left: 3px solid #0d9488; padding-left: 12px; }
  .message-body h1, .message-body h2, .message-body h3, .message-body h4, .message-body h5, .message-body h6 {
    margin: 14px 0 6px; line-height: 1.3; font-weight: 600; color: #0f172a;
    text-transform: none; letter-spacing: normal;
  }
  .message-body h1 { font-size: 19px; }
  .message-body h2 { font-size: 17px; }
  .message-body h3 { font-size: 15px; }
  .message-body h4, .message-body h5, .message-body h6 { font-size: 14px; }
  .message-body pre {
    margin: 10px 0; padding: 12px 14px; background: #f8fafc; border: 1px solid #e2e8f0;
    border-radius: 6px; overflow-x: auto; font-size: 13px; line-height: 1.5;
  }
  .message-body code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: .9em; background: #f1f5f9; padding: 1px 4px; border-radius: 4px;
  }
  .message-body pre code { background: none; padding: 0; border-radius: 0; font-size: inherit; }
  .message-body blockquote {
    margin: 10px 0; padding: 4px 12px; border-left: 3px solid #cbd5e1;
    color: #334155; background: #f8fafc;
  }
  .message-body ul, .message-body ol { margin: 8px 0; padding-left: 22px; }
  .message-body li { margin: 4px 0; overflow-wrap: anywhere; }
  .message-body li:has(> input[type="checkbox"]),
  .message-body li:has(> p > input[type="checkbox"]) {
    list-style: none; margin-left: -18px;
  }
  .message-body li input[type="checkbox"] {
    margin: 0 6px 0 0; vertical-align: middle; accent-color: #0d9488;
  }
  .message-body table { border-collapse: collapse; width: 100%; margin: 12px 0; font-size: 14px; }
  .message-body th, .message-body td {
    border: 1px solid #cbd5e1; padding: 6px 10px; text-align: left; vertical-align: top;
  }
  .message-body th { background: #f8fafc; font-weight: 600; }
  .message-body hr { border: 0; border-top: 1px solid #e2e8f0; margin: 16px 0; }
  .message-body a { color: #0f766e; text-decoration: underline; overflow-wrap: anywhere; }
  .tool-steps { margin: 8px 0 12px; padding: 8px 12px; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc; font-size: 13px; }
  .tool-steps summary { cursor: pointer; font-weight: 600; color: #475569; }
  .tool-steps ul { margin: 8px 0 0; padding-left: 18px; }
  .tool-steps li { margin: 4px 0; overflow-wrap: anywhere; }
  p { margin: 8px 0; overflow-wrap: anywhere; }
  footer { margin-top: 32px; color: #94a3b8; font-size: 12px; }`;

export const PRINT_BASE_CSS = `
  @page { margin: 16mm; }
  @media print {
    body { max-width: none; margin: 0; padding: 0; color: #000; background: #fff; }
    h1, h2, h3, footer { break-inside: avoid; page-break-inside: avoid; }
    h1, h2, h3 { break-after: avoid; page-break-after: avoid; }
    .message.user { border-left-color: #111; }
    .message.assistant { border-left-color: #666; }
    .message-body pre {
      white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; overflow: visible;
      border-color: #94a3b8; background: #f8fafc; break-inside: auto; page-break-inside: auto;
    }
    .message-body code { background: none; }
    .message-body blockquote {
      border-left-color: #444; color: #111; background: none;
      break-inside: auto; page-break-inside: auto;
    }
    .tool-steps {
      break-inside: auto; page-break-inside: auto; border-color: #94a3b8; background: #f8fafc;
    }
    .tool-steps summary { break-after: avoid; page-break-after: avoid; }
    details.tool-steps::details-content { content-visibility: visible; display: block; }
    .message-body table { break-inside: auto; }
    .message-body thead { display: table-header-group; }
    .message-body tr { break-inside: avoid; page-break-inside: avoid; }
    .message-body th, .message-body td { border-color: #666; }
    .message-body th { background: none; }
    p { orphans: 3; widows: 3; overflow-wrap: anywhere; }
    a { color: inherit; text-decoration: none; }
  }`;

export function conversationToHtml(
  detail: ConversationDetail,
  options: ConversationHtmlOptions = {},
): string {
  const title = escapeHtml(detail.title || 'Untitled');
  const created = timestampLabel(detail.createTime);
  const createdLine = created
    ? `\n<p class="conversation-meta">Created: ${escapeHtml(created)}</p>`
    : '';
  const blocks = renderConversationMessagesHtml(detail, options);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${EXPORTED_HTML_CSP}">
<title>${title} — ChatGPT export</title>
<style>${EXPORT_BASE_CSS}${PRINT_BASE_CSS}
</style>
</head>
<body>
<h1>${title}</h1>
<p class="conversation-meta">Conversation: ${escapeHtml(detail.id)}</p>${createdLine}
${blocks}
<footer>Exported by Anexo (open source). Not affiliated with OpenAI.</footer>
</body>
</html>
`;
}

export const PRINT_LOAD_TIMEOUT_MS = 10_000;

function shadowRootMode(): ShadowRootMode {
  return typeof __ANEXO_E2E__ !== 'undefined' && __ANEXO_E2E__ === true ? 'open' : 'closed';
}

function createPrintContainer(): { mount: ParentNode; host: HTMLDivElement | null } | null {
  const container = document.body;
  if (!container) return null;

  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.position = 'fixed';
  host.style.right = '0';
  host.style.bottom = '0';
  host.style.width = '0';
  host.style.height = '0';
  host.style.overflow = 'hidden';
  host.style.visibility = 'hidden';
  host.style.pointerEvents = 'none';

  if (typeof host.attachShadow === 'function') {
    const shadow = host.attachShadow({ mode: shadowRootMode() });
    return { mount: shadow, host };
  }

  return { mount: container, host: null };
}

/**
 * Renders an HTML document inside a hidden, sandboxed iframe (`srcdoc`) isolated
 * within a closed ShadowRoot, triggers `contentWindow.print()`, and removes both
 * the iframe and its shadow host afterwards.
 */
export function printHtmlDocument(html: string): Promise<boolean> {
  if (typeof document === 'undefined' || !document.body) {
    return Promise.resolve(false);
  }

  const target = createPrintContainer();
  if (!target) {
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
    let loadTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

    const clearLoadTimer = () => {
      if (loadTimer !== null) {
        globalThis.clearTimeout(loadTimer);
        loadTimer = null;
      }
    };

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearLoadTimer();
      if (fallbackTimer !== null) {
        globalThis.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      iframe.remove();
      target.host?.remove();
      resolve(ok);
    };

    iframe.addEventListener(
      'load',
      () => {
        clearLoadTimer();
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

    loadTimer = globalThis.setTimeout(() => finish(false), PRINT_LOAD_TIMEOUT_MS);

    iframe.srcdoc = html;
    target.mount.appendChild(iframe);
    if (target.host) {
      document.body.appendChild(target.host);
    }
  });
}

/** Prints a single conversation as a PDF via the browser's native print dialog. */
export function printConversationAsPdf(detail: ConversationDetail): Promise<boolean> {
  return printHtmlDocument(conversationToHtml(detail, { expandToolSteps: true }));
}
