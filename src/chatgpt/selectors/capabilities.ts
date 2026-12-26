import { firstVisible } from './dom';
import { getAssistantContent, getComposer, getConversationId, getSidebarMount } from './layout';
import { getMessageId, getMessageNodes, hasMessageIdAttributes } from './messages';

const STOP_SELECTORS = [
  '[data-testid="stop-button"]',
  'form[data-chatgpt-composer] button[aria-label="Stop"]',
  '[data-testid*="stop"]',
];

function getStopButton(): HTMLElement | null {
  return firstVisible(STOP_SELECTORS);
}

export interface Capabilities {
  sidebar: boolean;
  composer: boolean;
  messageIds: boolean;
  timestamps: boolean;
  toolbar: boolean;
  streaming: boolean;
  historyApi: boolean;
  assistantContent: boolean;
}

export function probeCapabilities(): Capabilities {
  const messageNodes = getMessageNodes();
  const hasMessageIds =
    messageNodes.some((node) => getMessageId(node) !== null) || hasMessageIdAttributes();
  return {
    sidebar: getSidebarMount() !== null,
    composer: getComposer() !== null,
    messageIds: hasMessageIds,
    timestamps: hasMessageIds,
    toolbar:
      document.querySelector(
        '[data-testid*="copy-turn"], .turn-actions, [class*="turn-actions"]',
      ) !== null,
    streaming:
      document.querySelector('.result-streaming, [data-message-streaming], .cursor-blink') !==
        null || getStopButton() !== null,
    historyApi: getConversationId() !== null,
    assistantContent: messageNodes.some((node) => getAssistantContent(node) !== null),
  };
}
