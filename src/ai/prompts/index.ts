import { AiError } from '../errors';
import type { ChatMessage, AiSemanticRequest } from '../types';
import { buildFollowupMessages } from './followups';
import { buildOptimizerMessages } from './optimizer';
import { buildSessionAgentMessages } from './session-agent';
import { buildSideChatMessages } from './side-chat';

export interface BuiltPrompt {
  messages: ChatMessage[];
  maxTokens: number;
}

export function assertValidOutboundMessages(messages: ChatMessage[]): ChatMessage[] {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new AiError('invalid_request', 'Invalid prompt messages.');
  }

  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message || typeof message !== 'object') {
      throw new AiError('invalid_request', 'Invalid prompt messages.');
    }
    if (typeof message.content !== 'string') {
      throw new AiError('invalid_request', 'Invalid prompt messages.');
    }
    if (message.role !== 'system' && message.role !== 'user' && message.role !== 'assistant') {
      throw new AiError('invalid_request', 'Invalid prompt messages.');
    }
    if (message.role === 'system' && index !== 0) {
      throw new AiError('invalid_request', 'Invalid prompt messages.');
    }
  }

  return messages;
}

export function buildPrompt(request: AiSemanticRequest): BuiltPrompt {
  if (request.kind === 'optimizer') {
    return {
      messages: assertValidOutboundMessages(buildOptimizerMessages(request.input, request.context)),
      maxTokens: 1500,
    };
  }

  if (request.kind === 'sideChat') {
    return {
      messages: assertValidOutboundMessages(buildSideChatMessages(request)),
      maxTokens: 2048,
    };
  }

  if (request.kind === 'sessionAgent') {
    return {
      messages: assertValidOutboundMessages(buildSessionAgentMessages(request)),
      maxTokens: 4096,
    };
  }

  return {
    messages: assertValidOutboundMessages(buildFollowupMessages(request.context)),
    maxTokens: 1500,
  };
}

export { extractEnhanced } from './optimizer';
export { parseFollowups } from './followups';
