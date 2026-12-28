import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InlineRenameInput } from '@/ui/primitives/InlineRenameInput';

afterEach(() => {
  cleanup();
});

describe('InlineRenameInput', () => {
  it('commits edited text on Enter followed by blur', () => {
    const onCommit = vi.fn();
    const onCancel = vi.fn();

    render(
      <InlineRenameInput
        value="Initial title"
        ariaLabel="Rename chat"
        className="ax-conv-rename"
        onCommit={onCommit}
        onCancel={onCancel}
      />,
    );

    const input = screen.getByRole('textbox', { name: 'Rename chat' });
    expect(input).toHaveClass('ax-input', 'ax-conv-rename');
    expect(input).toHaveValue('Initial title');

    fireEvent.change(input, { target: { value: 'Updated title' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('Updated title');
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('cancels on Escape without calling onCommit', () => {
    const onCommit = vi.fn();
    const onCancel = vi.fn();

    render(
      <InlineRenameInput
        value="Original"
        ariaLabel="Rename"
        onCommit={onCommit}
        onCancel={onCancel}
      />,
    );

    const input = screen.getByRole('textbox', { name: 'Rename' });
    expect(input).toHaveClass('ax-input');
    fireEvent.change(input, { target: { value: 'Discarded' } });
    fireEvent.keyDown(input, { key: 'Escape' });

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('forwards maxLength and stops click propagation when requested', () => {
    const parentClick = vi.fn();

    render(
      <div onClick={parentClick}>
        <InlineRenameInput
          value="Folder"
          ariaLabel="Rename"
          className="ax-folder-rename"
          maxLength={120}
          stopClickPropagation
          onCommit={vi.fn()}
          onCancel={vi.fn()}
        />
      </div>,
    );

    const input = screen.getByRole('textbox', { name: 'Rename' });
    expect(input).toHaveAttribute('maxlength', '120');
    fireEvent.click(input);
    expect(parentClick).not.toHaveBeenCalled();
  });

  it('allows click propagation by default', () => {
    const parentClick = vi.fn();

    render(
      <div onClick={parentClick}>
        <InlineRenameInput
          value="Chat"
          ariaLabel="Rename chat"
          onCommit={vi.fn()}
          onCancel={vi.fn()}
        />
      </div>,
    );

    fireEvent.click(screen.getByRole('textbox', { name: 'Rename chat' }));
    expect(parentClick).toHaveBeenCalledTimes(1);
  });

  it('stops keydown propagation while allowing Space to insert text normally', async () => {
    const user = userEvent.setup();
    const parentKeyDown = vi.fn();
    const onCommit = vi.fn();
    const onCancel = vi.fn();

    render(
      <div onKeyDown={parentKeyDown}>
        <InlineRenameInput
          value="Folder"
          ariaLabel="Rename"
          onCommit={onCommit}
          onCancel={onCancel}
        />
      </div>,
    );

    const input = screen.getByRole('textbox', { name: 'Rename' });
    await user.type(input, ' Name');
    expect(input).toHaveValue('Folder Name');
    expect(parentKeyDown).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');
    expect(parentKeyDown).not.toHaveBeenCalled();
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('Folder Name');
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('stops Escape keydown propagation while canceling rename', () => {
    const parentKeyDown = vi.fn();
    const onCommit = vi.fn();
    const onCancel = vi.fn();

    render(
      <div onKeyDown={parentKeyDown}>
        <InlineRenameInput
          value="Folder"
          ariaLabel="Rename"
          onCommit={onCommit}
          onCancel={onCancel}
        />
      </div>,
    );

    const input = screen.getByRole('textbox', { name: 'Rename' });
    fireEvent.keyDown(input, { key: 'Escape' });

    expect(parentKeyDown).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();
  });
});
