import { getAssistantContent, getMessageNodes, getMessageRole } from './selectors';

export interface PageContextMessage {
  role: 'user' | 'assistant';
  content: string;
}

function nodeText(node: Element, role: string): string {
  if (role === 'assistant') {
    const content = getAssistantContent(node);
    return (content?.textContent ?? '').trim();
  }

  const clone = node.cloneNode(true) as HTMLElement;
  for (const element of clone.querySelectorAll('button, [role="button"], svg, time')) {
    element.remove();
  }
  return (clone.innerText ?? clone.textContent ?? '').trim();
}

export function getConversationContext(maxChars = 24_000): PageContextMessage[] {
  const messages: PageContextMessage[] = [];

  for (const node of getMessageNodes()) {
    const role = getMessageRole(node);
    if (role !== 'user' && role !== 'assistant') continue;
    const content = nodeText(node, role).slice(0, 8_000);
    if (!content) continue;
    messages.push({ role, content });
  }

  const clipped: PageContextMessage[] = [];
  let used = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (used + message.content.length > maxChars) break;
    clipped.unshift(message);
    used += message.content.length;
  }
  return clipped;
}

export function contextToText(messages: PageContextMessage[]): string {
  return messages
    .map((message) => `${message.role === 'user' ? 'User' : 'Assistant'}: ${message.content}`)
    .join('\n\n');
}

export function getSelectedText(): string {
  return (window.getSelection()?.toString() ?? '').trim();
}

export function getLastAssistantText(): string {
  const messages = getConversationContext();
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === 'assistant') return message.content;
  }
  return '';
}
