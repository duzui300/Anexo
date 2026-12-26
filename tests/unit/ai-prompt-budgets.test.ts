import { describe, expect, it } from 'vitest';
import { buildOptimizerMessages } from '@/ai/prompts/optimizer';
import { buildSideChatMessages } from '@/ai/prompts/side-chat';

function optimizerContextBlock(prompt: string): string {
  const match = /<context>\n([\s\S]*?)\n<\/context>/.exec(prompt);
  expect(match).not.toBeNull();
  return match![1]!;
}

describe('prompt context budgets', () => {
  it('keeps the newest optimizer context messages when the budget is tight', () => {
    const context = Array.from({ length: 6 }, (_, index) => ({
      role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
      content: `message-${index}-${'a'.repeat(900)}`,
    }));

    const messages = buildOptimizerMessages('continue', context);
    const prompt = messages[1]?.content ?? '';

    expect(prompt).toContain('message-5-');
    expect(optimizerContextBlock(prompt).length).toBeLessThanOrEqual(4_000);
  });

  it('clips an oversized newest optimizer context message instead of dropping all context', () => {
    const messages = buildOptimizerMessages('continue', [
      { role: 'assistant', content: `big-${'b'.repeat(5_000)}` },
    ]);
    const prompt = messages[1]?.content ?? '';

    expect(prompt).toContain('[Assistant]: big-');
    expect(optimizerContextBlock(prompt).length).toBeLessThanOrEqual(4_000);
  });

  it('keeps the newest side chat history turns when the history budget is tight', () => {
    const history = Array.from({ length: 8 }, (_, index) => ({
      role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
      content: `turn-${index}-${'c'.repeat(1_990)}`,
    }));

    const messages = buildSideChatMessages({
      question: 'What next?',
      selection: '',
      context: '',
      history,
    });

    expect(messages.some((message) => message.content.includes('turn-7-'))).toBe(true);
    expect(messages.some((message) => message.content.includes('turn-6-'))).toBe(true);
    expect(messages.some((message) => message.content.includes('turn-0-'))).toBe(false);
  });
});
