import { create } from 'zustand';

interface UiState {
  commandCenterOpen: boolean;
  powerOpen: boolean;
  openCommandCenter: () => void;
  closeCommandCenter: () => void;
  togglePower: () => void;
  closePower: () => void;
}

export const useUiStore = create<UiState>((set) => ({
  commandCenterOpen: false,
  powerOpen: false,
  openCommandCenter: () => set({ commandCenterOpen: true, powerOpen: false }),
  closeCommandCenter: () => set({ commandCenterOpen: false }),
  togglePower: () => set((state) => ({ powerOpen: !state.powerOpen })),
  closePower: () => set({ powerOpen: false }),
}));
