import { strToU8, zipSync } from 'fflate';
import type { ConversationDetail } from '@/types/chatgpt';
import {
  EXPORTED_HTML_CSP,
  EXPORT_BASE_CSS,
  PRINT_BASE_CSS,
  type ConversationHtmlOptions,
  conversationFileName,
  conversationToHtml,
  conversationToMarkdown,
  escapeHtml,
  printHtmlDocument,
  renderConversationMessagesHtml,
  timestampLabel,
} from './export-conversation';

export interface BulkExportResult {
  bytes: Uint8Array;
  conversations: number;
  files: number;
}

export interface BulkZipOptions {
  /** When true, includes a combined `print-all.html` file in the ZIP archive. */
  includePrintableHtml?: boolean;
}

function uniqueEntryName(entries: Record<string, Uint8Array>, fileName: string): string {
  if (!Object.hasOwn(entries, fileName)) return fileName;
  const dot = fileName.lastIndexOf('.');
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const ext = dot > 0 ? fileName.slice(dot) : '';
  let suffix = 2;
  while (Object.hasOwn(entries, `${stem}-${suffix}${ext}`)) suffix += 1;
  return `${stem}-${suffix}${ext}`;
}

/**
 * Builds a single self-contained, print-ready HTML document combining all provided
 * conversations with a table of contents and CSS page breaks between conversations.
 */
export function buildBulkPrintableHtml(
  details: readonly ConversationDetail[],
  generatedAt = new Date(),
  options: ConversationHtmlOptions = {},
): string {
  const expandToolSteps = options.expandToolSteps ?? true;
  const generatedLabel = escapeHtml(generatedAt.toISOString());

  const tocItems = details
    .map((detail, index) => {
      const title = escapeHtml(detail.title || 'Untitled');
      const id = escapeHtml(detail.id);
      return `<li><a href="#conversation-${index + 1}">${title}</a> <span class="toc-id">(${id})</span></li>`;
    })
    .join('\n');

  const tocSection =
    details.length > 0
      ? `<nav class="toc" aria-label="Table of contents">\n<h2>Table of contents</h2>\n<ol>\n${tocItems}\n</ol>\n</nav>`
      : `<p class="empty-state">No conversations to export.</p>`;

  const sections = details
    .map((detail, index) => {
      const title = escapeHtml(detail.title || 'Untitled');
      const created = timestampLabel(detail.createTime);
      const createdLine = created
        ? `\n<p class="conversation-meta">Created: ${escapeHtml(created)}</p>`
        : '';
      const blocks = renderConversationMessagesHtml(detail, { expandToolSteps });
      return `<article id="conversation-${index + 1}" class="conversation-section">
<header class="conversation-header">
<h1>${title}</h1>
<p class="conversation-meta">Conversation: ${escapeHtml(detail.id)}</p>${createdLine}
</header>
${blocks}
</article>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${EXPORTED_HTML_CSP}">
<title>Anexo Bulk Export (${details.length})</title>
<style>${EXPORT_BASE_CSS}
  .export-meta, .conversation-meta, .toc-id { color: #64748b; font-size: 13px; }
  .toc { margin: 20px 0 32px; padding: 16px 20px; border: 1px solid #e2e8f0; border-radius: 8px; }
  .toc > h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .05em; color: #64748b; }
  .toc ol { margin: 8px 0 0; padding-left: 20px; }
  .toc li { margin: 4px 0; }
  .conversation-section { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0;
                          page-break-before: always; break-before: page; }
  .conversation-header { break-inside: avoid; page-break-inside: avoid; }${PRINT_BASE_CSS}
  @media print {
    .toc { border-color: #cbd5e1; }
    .conversation-section { margin-top: 0; padding-top: 0; border-top: 0;
                            page-break-before: always; break-before: page; }
  }
</style>
</head>
<body>
<header class="export-header">
<h1>Anexo Conversation Export</h1>
<p class="export-meta">Generated: ${generatedLabel} · Conversations: ${details.length}</p>
</header>
${tocSection}
${sections}
<footer>Exported by Anexo (open source). Not affiliated with OpenAI.</footer>
</body>
</html>
`;
}

/** Prints multiple conversations as a single combined PDF via the browser's print dialog. */
export function printBulkConversationsAsPdf(
  details: readonly ConversationDetail[],
  generatedAt = new Date(),
): Promise<boolean> {
  if (details.length === 0) {
    return Promise.resolve(false);
  }
  return printHtmlDocument(buildBulkPrintableHtml(details, generatedAt, { expandToolSteps: true }));
}

/** Builds a ZIP with Markdown and HTML files for each conversation. */
export function buildConversationZip(
  details: readonly ConversationDetail[],
  generatedAt = new Date(),
  options: BulkZipOptions = {},
): BulkExportResult {
  const entries: Record<string, Uint8Array> = {};

  for (const detail of details) {
    const markdownName = uniqueEntryName(entries, conversationFileName(detail, 'md'));
    const htmlName = uniqueEntryName(entries, conversationFileName(detail, 'html'));
    entries[markdownName] = strToU8(conversationToMarkdown(detail));
    entries[htmlName] = strToU8(conversationToHtml(detail));
  }

  if (options.includePrintableHtml) {
    entries['print-all.html'] = strToU8(
      buildBulkPrintableHtml(details, generatedAt, { expandToolSteps: true }),
    );
  }

  entries['README.txt'] = strToU8(
    [
      `Anexo conversation export`,
      `Generated: ${generatedAt.toISOString()}`,
      `Conversations: ${details.length}`,
      '',
      'Each conversation includes a Markdown transcript and a self-contained HTML file.',
      'Anexo is an independent, MIT-licensed project and is not affiliated with OpenAI.',
      '',
    ].join('\n'),
  );

  return {
    bytes: zipSync(entries, { level: 6 }),
    conversations: details.length,
    files: Object.keys(entries).length,
  };
}
