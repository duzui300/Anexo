import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { HostPermissionsSection } from '@/entrypoints/options/HostPermissionsSection';

describe('HostPermissionsSection', () => {
  it('renders empty state and hides Revoke all when no optional origins are granted', () => {
    render(
      <HostPermissionsSection
        origins={[]}
        activeOrigin={null}
        revokingOrigin={null}
        revokingAll={false}
        onRevokeOrigin={vi.fn()}
        onRevokeAll={vi.fn()}
      />,
    );

    expect(screen.getByText('Granted host permissions')).toBeInTheDocument();
    expect(
      screen.getByText('No optional AI host permissions are currently granted.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Revoke all' })).not.toBeInTheDocument();
  });

  it('displays granted origins with Active badge on the active origin and wires Revoke actions', async () => {
    const user = userEvent.setup();
    const onRevokeOrigin = vi.fn();
    const onRevokeAll = vi.fn();

    render(
      <HostPermissionsSection
        origins={['https://api.anthropic.com/*', 'https://api.openai.com/*']}
        activeOrigin="https://api.openai.com/*"
        revokingOrigin={null}
        revokingAll={false}
        onRevokeOrigin={onRevokeOrigin}
        onRevokeAll={onRevokeAll}
      />,
    );

    expect(screen.getByText('https://api.openai.com/*')).toBeInTheDocument();
    expect(screen.getByText('https://api.anthropic.com/*')).toBeInTheDocument();
    expect(screen.getAllByText('Active')).toHaveLength(1);

    const revokeButtons = screen.getAllByRole('button', { name: 'Revoke' });
    expect(revokeButtons).toHaveLength(2);

    await user.click(revokeButtons[0]!);
    expect(onRevokeOrigin).toHaveBeenCalledWith('https://api.anthropic.com/*');

    await user.click(screen.getByRole('button', { name: 'Revoke all' }));
    expect(onRevokeAll).toHaveBeenCalledTimes(1);
  });

  it('disables buttons while a revocation is in progress', () => {
    render(
      <HostPermissionsSection
        origins={['https://api.openai.com/*']}
        activeOrigin="https://api.openai.com/*"
        revokingOrigin="https://api.openai.com/*"
        revokingAll={false}
        onRevokeOrigin={vi.fn()}
        onRevokeAll={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Revoke all' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Revoking…' })).toBeDisabled();
  });
});
