import { create } from 'zustand';
import type { MessageRole, Prompt } from '@/data/schema';
import type { ConversationSummary } from '@/types/chatgpt';

export type CommandCenterSection = 'general' | 'library' | 'about';

export interface NoteTarget {
  conversationId: string;
  conversationTitle: string | null;
  messageId: string | null;
  messageIndex: number;
  role: MessageRole;
  anchorText: string | null;
  previewText?: string | null;
  anchorOccurrence?: number;
  anchorPrefix?: string;
  anchorSuffix?: string;
}

export interface PromptDraft {
  label: string;
  content: string;
}

export type JumpFeedbackSource = 'minimap' | 'bookmarks' | 'notes' | 'handoff';

export interface JumpFeedback {
  message: string;
  conversationId: string | null;
  source: JumpFeedbackSource;
  nonce: number;
}

interface UiState {
  commandCenterOpen: boolean;
  commandCenterSection: CommandCenterSection;
  commandCenterSuppressFocusRestore: boolean;
  boardOpen: boolean;
  optimizerOpen: boolean;
  optimizerInput: string;
  promptPaletteOpen: boolean;
  paletteOpen: boolean;
  organizerRequest: { folderId: string; nonce: number } | null;
  noteTarget: NoteTarget | null;
  detailsConversation: ConversationSummary | null;
  promptDraft: PromptDraft | null;
  pendingPrompt: Prompt | null;
  jumpFeedback: JumpFeedback | null;
  openCommandCenter: (section?: CommandCenterSection) => void;
  closeCommandCenter: (options?: { restoreFocus?: boolean }) => void;
  openBoard: () => void;
  closeBoard: () => void;
  openOptimizer: (input: string) => void;
  closeOptimizer: () => void;
  openPromptPalette: () => void;
  closePromptPalette: () => void;
  openPalette: () => void;
  closePalette: () => void;
  requestOrganizer: (folderId?: string) => void;
  openNoteTarget: (target: NoteTarget) => void;
  closeNoteTarget: () => void;
  openConversationDetails: (conversation: ConversationSummary) => void;
  closeConversationDetails: () => void;
  openPromptDraft: (draft: PromptDraft) => void;
  closePromptDraft: () => void;
  openPromptVariables: (prompt: Prompt) => void;
  closePromptVariables: () => void;
  setJumpFeedback: (feedback: Omit<JumpFeedback, 'nonce'>) => void;
  clearJumpFeedback: () => void;
}

let organizerRequestNonce = 0;
let jumpFeedbackNonce = 0;

export const useUiStore = create<UiState>((set) => ({
  commandCenterOpen: false,
  commandCenterSection: 'general',
  commandCenterSuppressFocusRestore: false,
  boardOpen: false,
  optimizerOpen: false,
  optimizerInput: '',
  promptPaletteOpen: false,
  paletteOpen: false,
  organizerRequest: null,
  noteTarget: null,
  detailsConversation: null,
  promptDraft: null,
  pendingPrompt: null,
  jumpFeedback: null,
  openCommandCenter: (section = 'general') =>
    set({
      commandCenterOpen: true,
      commandCenterSection: section,
      commandCenterSuppressFocusRestore: false,
      boardOpen: false,
    }),
  closeCommandCenter: (options) =>
    set({
      commandCenterOpen: false,
      commandCenterSection: 'general',
      commandCenterSuppressFocusRestore: options?.restoreFocus === false,
    }),
  openBoard: () => set({ boardOpen: true, commandCenterOpen: false }),
  closeBoard: () => set({ boardOpen: false }),
  openOptimizer: (input) => set({ optimizerOpen: true, optimizerInput: input }),
  closeOptimizer: () => set({ optimizerOpen: false }),
  openPromptPalette: () => set({ promptPaletteOpen: true }),
  closePromptPalette: () => set({ promptPaletteOpen: false }),
  openPalette: () => set({ paletteOpen: true }),
  closePalette: () => set({ paletteOpen: false }),
  requestOrganizer: (folderId = 'all') =>
    set({ organizerRequest: { folderId, nonce: (organizerRequestNonce += 1) } }),
  openNoteTarget: (target) => set({ noteTarget: target }),
  closeNoteTarget: () => set({ noteTarget: null }),
  openConversationDetails: (conversation) => set({ detailsConversation: conversation }),
  closeConversationDetails: () => set({ detailsConversation: null }),
  openPromptDraft: (draft) =>
    set({
      promptDraft: draft,
      commandCenterOpen: true,
      commandCenterSection: 'library',
      commandCenterSuppressFocusRestore: false,
    }),
  closePromptDraft: () => set({ promptDraft: null }),
  openPromptVariables: (prompt) => set({ pendingPrompt: prompt }),
  closePromptVariables: () => set({ pendingPrompt: null }),
  setJumpFeedback: (feedback) =>
    set({ jumpFeedback: { ...feedback, nonce: (jumpFeedbackNonce += 1) } }),
  clearJumpFeedback: () => set({ jumpFeedback: null }),
}));
