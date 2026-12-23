import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionAiErrorBoundary } from '@/app/overlay/SessionAiErrorBoundary';

function ThrowingChild({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error('render boom');
  }
  return <div>Healthy drawer content</div>;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SessionAiErrorBoundary', () => {
  it('renders children normally when no error is thrown', () => {
    render(
      <SessionAiErrorBoundary onClose={vi.fn()}>
        <ThrowingChild shouldThrow={false} />
      </SessionAiErrorBoundary>,
    );

    expect(screen.getByText('Healthy drawer content')).toBeInTheDocument();
  });

  it('catches render errors, invokes onClose, and recovers on retry', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onClose = vi.fn();
    let shouldThrow = true;

    function ControlledChild() {
      return <ThrowingChild shouldThrow={shouldThrow} />;
    }

    render(
      <SessionAiErrorBoundary onClose={onClose}>
        <ControlledChild />
      </SessionAiErrorBoundary>,
    );

    expect(screen.getByText('Could not apply changes.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    shouldThrow = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(screen.getByText('Healthy drawer content')).toBeInTheDocument();
  });
});
