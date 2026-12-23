import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUiStore } from '@/stores/ui-store';

vi.mock('@/features/command-center/CommandCenter', () => ({
  CommandCenter: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="command-center">
      <button type="button" onClick={onClose}>
        Close CommandCenter
      </button>
    </div>
  ),
}));

vi.mock('@/app/overlay/SessionBoard', () => ({
  SessionBoard: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="session-board">
      <button type="button" onClick={onClose}>
        Close SessionBoard
      </button>
    </div>
  ),
}));

vi.mock('@/app/overlay/CommandPalette', () => ({
  CommandPalette: () => <div data-testid="command-palette" />,
  CommandPaletteShortcut: () => <div data-testid="command-palette-shortcut" />,
}));

vi.mock('@/app/turn-timestamps', () => ({
  TurnTimestamps: () => <div data-testid="turn-timestamps" />,
}));

vi.mock('@/app/overlay/SelectionActions', () => ({
  SelectionActions: () => <div data-testid="selection-actions" />,
}));

vi.mock('@/app/overlay/ComposerTools', () => ({
  ComposerTools: () => <div data-testid="composer-tools" />,
}));

vi.mock('@/app/overlay/OptimizerDialog', () => ({
  OptimizerDialog: () => <div data-testid="optimizer-dialog" />,
}));

vi.mock('@/app/overlay/PromptPalette', () => ({
  PromptPalette: () => <div data-testid="prompt-palette" />,
}));

vi.mock('@/app/overlay/PromptVariableDialog', () => ({
  PromptVariableDialog: () => <div data-testid="prompt-variable-dialog" />,
}));

import { OverlayApp } from '@/app/overlay/App';

function resetUiStore() {
  useUiStore.setState({
    commandCenterOpen: false,
    commandCenterSection: 'general',
    boardOpen: false,
    paletteOpen: false,
  });
}

describe('OverlayApp', () => {
  beforeEach(() => {
    resetUiStore();
  });

  afterEach(() => {
    cleanup();
    resetUiStore();
  });

  it('renders always-mounted overlays and hides conditional surfaces by default', () => {
    render(<OverlayApp />);

    expect(screen.getByTestId('command-palette-shortcut')).toBeInTheDocument();
    expect(screen.getByTestId('turn-timestamps')).toBeInTheDocument();
    expect(screen.getByTestId('selection-actions')).toBeInTheDocument();
    expect(screen.getByTestId('composer-tools')).toBeInTheDocument();
    expect(screen.getByTestId('optimizer-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('prompt-palette')).toBeInTheDocument();
    expect(screen.getByTestId('prompt-variable-dialog')).toBeInTheDocument();

    expect(screen.queryByTestId('command-center')).not.toBeInTheDocument();
    expect(screen.queryByTestId('session-board')).not.toBeInTheDocument();
    expect(screen.queryByTestId('command-palette')).not.toBeInTheDocument();
  });

  it('mounts CommandCenter when commandCenterOpen is true and closes via onClose', () => {
    render(<OverlayApp />);

    act(() => {
      useUiStore.getState().openCommandCenter('library');
    });

    expect(screen.getByTestId('command-center')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close CommandCenter' }));

    expect(useUiStore.getState().commandCenterOpen).toBe(false);
    expect(screen.queryByTestId('command-center')).not.toBeInTheDocument();
  });

  it('mounts SessionBoard when boardOpen is true and closes via onClose', () => {
    render(<OverlayApp />);

    act(() => {
      useUiStore.getState().openBoard();
    });

    expect(screen.getByTestId('session-board')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close SessionBoard' }));

    expect(useUiStore.getState().boardOpen).toBe(false);
    expect(screen.queryByTestId('session-board')).not.toBeInTheDocument();
  });

  it('mounts and unmounts CommandPalette when paletteOpen toggles', () => {
    render(<OverlayApp />);

    act(() => {
      useUiStore.getState().openPalette();
    });
    expect(screen.getByTestId('command-palette')).toBeInTheDocument();

    act(() => {
      useUiStore.getState().closePalette();
    });
    expect(screen.queryByTestId('command-palette')).not.toBeInTheDocument();
  });
});
