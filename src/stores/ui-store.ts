import { create } from 'zustand';

interface UiState {
  commandCenterOpen: boolean;
  powerOpen: boolean;
  optimizerOpen: boolean;
  optimizerInput: string;
  openCommandCenter: () => void;
  closeCommandCenter: () => void;
  togglePower: () => void;
  closePower: () => void;
  openOptimizer: (input: string) => void;
  closeOptimizer: () => void;
}

export const useUiStore = create<UiState>((set) => ({
  commandCenterOpen: false,
  powerOpen: false,
  optimizerOpen: false,
  optimizerInput: '',
  openCommandCenter: () => set({ commandCenterOpen: true, powerOpen: false }),
  closeCommandCenter: () => set({ commandCenterOpen: false }),
  togglePower: () => set((state) => ({ powerOpen: !state.powerOpen })),
  closePower: () => set({ powerOpen: false }),
  openOptimizer: (input) =>
    set({ optimizerOpen: true, optimizerInput: input, powerOpen: false }),
  closeOptimizer: () => set({ optimizerOpen: false }),
}));
