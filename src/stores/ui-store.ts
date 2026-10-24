import { create } from 'zustand';
import type { MessageRole } from '@/data/schema';

export type CommandCenterSection = 'general' | 'library' | 'about';

export interface NoteTarget {
  conversationId: string;
  conversationTitle: string | null;
  messageId: string | null;
  messageIndex: number;
  role: MessageRole;
  anchorText: string | null;
}

interface UiState {
  commandCenterOpen: boolean;
  commandCenterSection: CommandCenterSection;
  powerOpen: boolean;
  optimizerOpen: boolean;
  optimizerInput: string;
  promptPaletteOpen: boolean;
  noteTarget: NoteTarget | null;
  openCommandCenter: (section?: CommandCenterSection) => void;
  closeCommandCenter: () => void;
  togglePower: () => void;
  closePower: () => void;
  openOptimizer: (input: string) => void;
  closeOptimizer: () => void;
  openPromptPalette: () => void;
  closePromptPalette: () => void;
  openNoteTarget: (target: NoteTarget) => void;
  closeNoteTarget: () => void;
}

export const useUiStore = create<UiState>((set) => ({
  commandCenterOpen: false,
  commandCenterSection: 'general',
  powerOpen: false,
  optimizerOpen: false,
  optimizerInput: '',
  promptPaletteOpen: false,
  noteTarget: null,
  openCommandCenter: (section = 'general') =>
    set({ commandCenterOpen: true, commandCenterSection: section, powerOpen: false }),
  closeCommandCenter: () =>
    set({ commandCenterOpen: false, commandCenterSection: 'general' }),
  togglePower: () => set((state) => ({ powerOpen: !state.powerOpen })),
  closePower: () => set({ powerOpen: false }),
  openOptimizer: (input) =>
    set({ optimizerOpen: true, optimizerInput: input, powerOpen: false }),
  closeOptimizer: () => set({ optimizerOpen: false }),
  openPromptPalette: () => set({ promptPaletteOpen: true, powerOpen: false }),
  closePromptPalette: () => set({ promptPaletteOpen: false }),
  openNoteTarget: (target) => set({ noteTarget: target }),
  closeNoteTarget: () => set({ noteTarget: null }),
}));
