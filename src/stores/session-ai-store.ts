import { create } from 'zustand';
import type { SessionAction } from '@/ai/session-agent';

export const MAX_SESSION_AI_TURNS = 30;

export interface SessionAiTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  actions?: SessionAction[];
  truncated?: boolean;
  appliedSummary?: string | null;
  appliedError?: string | null;
}

interface SessionAiState {
  messages: SessionAiTurn[];
  checkedByTurn: Record<string, Record<number, boolean>>;
  appendTurn: (turn: SessionAiTurn, checked?: Record<number, boolean>) => void;
  updateTurn: (id: string, patch: Partial<SessionAiTurn>) => void;
  setChecked: (turnId: string, checked: Record<number, boolean>) => void;
  clear: () => void;
}

export const useSessionAiStore = create<SessionAiState>((set) => ({
  messages: [],
  checkedByTurn: {},
  appendTurn: (turn, checked) =>
    set((state) => {
      const messages = [...state.messages, turn].slice(-MAX_SESSION_AI_TURNS);
      const checkedByTurn = checked
        ? { ...state.checkedByTurn, [turn.id]: checked }
        : state.checkedByTurn;
      return { messages, checkedByTurn };
    }),
  updateTurn: (id, patch) =>
    set((state) => ({
      messages: state.messages.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    })),
  setChecked: (turnId, checked) =>
    set((state) => ({
      checkedByTurn: { ...state.checkedByTurn, [turnId]: checked },
    })),
  clear: () => set({ messages: [], checkedByTurn: {} }),
}));
