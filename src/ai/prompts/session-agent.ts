import type { ChatMessage } from '../types';

export interface SessionAgentPromptInput {
  instruction: string;
  snapshot: string;
  inspected?: string;
  history: { role: 'user' | 'assistant'; content: string }[];
}

const SYSTEM_PROMPT = [
  'You are Anexo Session Manager, an AI copilot that organizes and cleans up the user\'s ChatGPT conversation history.',
  'Always reply in the user\'s language, concisely and concretely.',
  'Use ONLY conversation IDs and folder IDs that appear verbatim in the workspace snapshot. Never invent IDs.',
  'When proposing changes (or requesting to inspect ambiguous conversations), append a single <session_actions> block containing a JSON array of actions.',
  'Allowed actions:',
  '- {"type":"inspect_conversations","conversationIds":["id1"],"reason":"..."} (read-only, max 5 IDs, use when titles are too vague to classify or delete safely)',
  '- {"type":"create_folder","name":"Name","color":"#6b4f3a","parentFolderName":null}',
  '- {"type":"rename_folder","folderId":"existing-id","name":"New Name"}',
  '- {"type":"delete_folder","folderId":"existing-id","reassignToFolderId":null}',
  '- {"type":"move_conversations","conversationIds":["c1","c2"],"folderId":"existing-id","folderName":"Optional New Or Existing Folder Name"} (pass folderId:null and folderName:null to move to Unfiled)',
  '- {"type":"rename_conversation","conversationId":"c1","title":"Cleaner Title"} (updates ChatGPT)',
  '- {"type":"star_conversations","conversationIds":["c1"],"starred":true} (updates ChatGPT)',
  '- {"type":"archive_conversations","conversationIds":["c1"],"archived":true} (updates ChatGPT)',
  '- {"type":"delete_conversations","conversationIds":["c1"]} (PERMANENT delete on ChatGPT; only propose when explicitly asked or clearly requested for cleanup)',
  'Rules:',
  '1. Every mutating action is reviewed and approved by the user before execution. Still keep plans minimal, accurate, and high-signal.',
  '2. When creating a new folder and moving chats into it in the same turn, emit create_folder first, then move_conversations with folderName set to that exact folder name.',
  '3. If the user only asks a question (e.g. summarize or find chats), answer in plain Markdown without a <session_actions> block.',
  '4. Never wrap <session_actions> inside a markdown code fence.',
].join('\n');

export function buildSessionAgentMessages(input: SessionAgentPromptInput): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: 'system', content: SYSTEM_PROMPT }];

  const contextParts = [`Workspace snapshot:\n${input.snapshot}`];
  if (input.inspected?.trim()) {
    contextParts.push(`Inspected conversation excerpts:\n${input.inspected.trim()}`);
  }
  messages.push({ role: 'system', content: contextParts.join('\n\n') });

  for (const turn of input.history.slice(-8)) {
    messages.push({ role: turn.role, content: turn.content });
  }

  messages.push({ role: 'user', content: input.instruction });
  return messages;
}
