import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarApp } from '@/app/sidebar/App';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import { resetUiStore } from '../helpers/test-harness';

vi.mock('@/app/sidebar/SidebarBody', () => ({
  SidebarBody: ({ open }: { open: boolean }) => (
    <div data-testid="sidebar-body" data-open={String(open)} />
  ),
}));

vi.mock('wxt/browser', async () => {
  const { createBrowserMock } = await import('../helpers/test-harness');
  return { browser: createBrowserMock() };
});

beforeEach(() => {
  resetUiStore();
  const db = createDefaultDb(1000);
  useDbStore.setState({ db, hydrated: true, error: null });
});

afterEach(() => {
  cleanup();
});

describe('SidebarApp feature capability gating', () => {
  it('ignores organizerRequest while sidebar is disabled and stays closed when re-enabled', () => {
    const host = document.createElement('div');
    const disabledDb = createDefaultDb(1000);
    disabledDb.settings.features.sidebar = false;
    useDbStore.setState({ db: disabledDb, hydrated: true, error: null });

    const { rerender } = render(<SidebarApp host={host} />);
    expect(host.style.display).toBe('none');
    expect(screen.queryByRole('complementary')).toBeNull();

    act(() => {
      useUiStore.getState().requestOrganizer('all');
    });

    const enabledDb = createDefaultDb(2000);
    enabledDb.settings.features.sidebar = true;
    act(() => {
      useDbStore.setState({ db: enabledDb, hydrated: true, error: null });
    });
    rerender(<SidebarApp host={host} />);

    expect(host.style.display).toBe('');
    const drawer = screen.getByRole('complementary', { hidden: true });
    expect(drawer).toHaveAttribute('data-open', 'false');

    // A fresh request after re-enabling opens the organizer normally
    act(() => {
      useUiStore.getState().requestOrganizer('all');
    });
    expect(screen.getByRole('complementary')).toHaveAttribute('data-open', 'true');
  });
});
