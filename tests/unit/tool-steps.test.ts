import { describe, expect, it } from 'vitest';
import {
  formatToolLabel,
  groupConversationTurns,
  isToolStepMessage,
  toolStepPreview,
} from '@/domain/tool-steps';
import type { ConversationMessage } from '@/types/chatgpt';

describe('tool-steps domain helper', () => {
  it('groups consecutive tool invocations and outputs onto the parent assistant turn', () => {
    const messages: ConversationMessage[] = [
      { id: 'u1', role: 'user', text: 'Compare Q4 pricing tiers', createTime: 1 },
      {
        id: 'call-1',
        role: 'assistant',
        recipient: 'web.search',
        contentType: 'code',
        text: 'search("Q4 competitor pricing")',
        createTime: 2,
      },
      {
        id: 'out-1',
        role: 'tool',
        toolName: 'web.search',
        contentType: 'tether_browsing_display',
        text: 'Found 3 competitor pricing sheets',
        createTime: 3,
      },
      {
        id: 'call-2',
        role: 'assistant',
        recipient: 'python',
        contentType: 'code',
        text: 'margin = (42 - 11.84) / 42',
        createTime: 4,
      },
      {
        id: 'a1',
        role: 'assistant',
        recipient: 'all',
        text: 'Here is the tier comparison and updated margin model.',
        createTime: 5,
      },
      { id: 'u2', role: 'user', text: 'Summarize the key risks.', createTime: 6 },
      {
        id: 'out-2',
        role: 'tool',
        toolName: 'file_search',
        text: 'launch-memo.md',
        createTime: 7,
      },
      {
        id: 'a2',
        role: 'assistant',
        text: 'Three launch risks stand out.',
        createTime: 8,
      },
    ];

    const turns = groupConversationTurns(messages);
    expect(turns).toHaveLength(4);
    expect(
      turns.map((turn) => ({ id: turn.message.id, role: turn.role, index: turn.index })),
    ).toEqual([
      { id: 'u1', role: 'user', index: 0 },
      { id: 'a1', role: 'assistant', index: 1 },
      { id: 'u2', role: 'user', index: 2 },
      { id: 'a2', role: 'assistant', index: 3 },
    ]);

    expect(turns[0]!.toolSteps).toEqual([]);
    expect(turns[1]!.toolSteps).toHaveLength(3);
    expect(turns[1]!.toolSteps.map((step) => ({ label: step.label, kind: step.kind }))).toEqual([
      { label: 'Web search', kind: 'call' },
      { label: 'Web search', kind: 'output' },
      { label: 'Python', kind: 'call' },
    ]);
    expect(turns[3]!.toolSteps).toHaveLength(1);
    expect(turns[3]!.toolSteps[0]?.label).toBe('File search');
  });

  it('attaches trailing tool outputs to the enclosing assistant turn without shifting user turns', () => {
    const messages: ConversationMessage[] = [
      { id: 'u1', role: 'user', text: 'Run analysis', createTime: 1 },
      { id: 'a1', role: 'assistant', text: 'Running analysis now.', createTime: 2 },
      { id: 't1', role: 'tool', toolName: 'python', text: 'Result: 71.8%', createTime: 3 },
      { id: 'u2', role: 'user', text: 'Thanks', createTime: 4 },
    ];

    const turns = groupConversationTurns(messages);
    expect(turns).toHaveLength(3);
    expect(turns[1]!.message.id).toBe('a1');
    expect(turns[1]!.toolSteps).toHaveLength(1);
    expect(turns[1]!.toolSteps[0]?.summary).toBe('Result: 71.8%');
    expect(turns[2]!.message.id).toBe('u2');
    expect(turns[2]!.index).toBe(2);
  });

  it('ignores system and unknown messages and identifies tool messages accurately', () => {
    const sys: ConversationMessage = { id: 's1', role: 'system', text: 'sys', createTime: null };
    const finalAssistant: ConversationMessage = {
      id: 'a1',
      role: 'assistant',
      recipient: 'all',
      text: 'Answer',
      createTime: null,
    };
    const toolCall: ConversationMessage = {
      id: 'a2',
      role: 'assistant',
      recipient: 'python',
      text: '1 + 1',
      createTime: null,
    };

    expect(isToolStepMessage(sys)).toBe(false);
    expect(isToolStepMessage(finalAssistant)).toBe(false);
    expect(isToolStepMessage(toolCall)).toBe(true);
    expect(groupConversationTurns([sys, finalAssistant])).toHaveLength(1);
  });

  it('formats common tool names and truncates long previews cleanly', () => {
    expect(formatToolLabel('web.search')).toBe('Web search');
    expect(formatToolLabel('code_interpreter')).toBe('Python');
    expect(formatToolLabel('dalle.text2im')).toBe('Image');
    expect(formatToolLabel('custom_sql_runner')).toBe('Custom sql runner');
    expect(formatToolLabel(null)).toBe('Tool');

    const longText = '```python\n' + 'x'.repeat(200) + '\n```';
    const preview = toolStepPreview(longText, 30);
    expect(preview.length).toBeLessThanOrEqual(30);
    expect(preview.endsWith('…')).toBe(true);
  });
});
