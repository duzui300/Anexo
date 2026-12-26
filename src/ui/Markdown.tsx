import { useMemo } from 'react';
import { renderMarkdownToSanitizedHtml } from '@/domain/markdown-html';

export function Markdown({ text }: { text: string }) {
  const html = useMemo(() => renderMarkdownToSanitizedHtml(text), [text]);

  return <div className="ax-markdown" dangerouslySetInnerHTML={{ __html: html }} />;
}
