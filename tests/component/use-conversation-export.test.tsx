import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useConversationExport } from '@/app/sidebar/use-conversation-export';
import type * as ExportConversation from '@/domain/export-conversation';

const mocks = vi.hoisted(() => ({
  getConversation: vi.fn(),
  downloadText: vi.fn(),
  printConversationAsPdf: vi.fn(),
}));

vi.mock('@/chatgpt/conversations', () => ({
  getConversation: (...args: unknown[]) => mocks.getConversation(...args),
}));

vi.mock('@/data/import-export', () => ({
  downloadText: (...args: unknown[]) => mocks.downloadText(...args),
}));

vi.mock('@/domain/export-conversation', async (importOriginal) => {
  const actual = await importOriginal<typeof ExportConversation>();
  return {
    ...actual,
    printConversationAsPdf: (...args: unknown[]) => mocks.printConversationAsPdf(...args),
  };
});

const detail = {
  id: 'c1',
  title: 'Chat c1',
  createTime: null,
  updateTime: null,
  messages: [{ id: 'm1', role: 'user' as const, text: 'Hello', createTime: null }],
};

beforeEach(() => {
  mocks.getConversation.mockReset();
  mocks.downloadText.mockReset();
  mocks.printConversationAsPdf.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useConversationExport', () => {
  it('exports Markdown and HTML via downloadText and invokes onExportStart', async () => {
    mocks.getConversation.mockResolvedValue(detail);
    const onExportStart = vi.fn();
    const { result } = renderHook(() => useConversationExport({ onExportStart }));

    await act(async () => {
      await result.current.exportConversation('c1', 'md');
    });
    expect(onExportStart).toHaveBeenCalledTimes(1);
    expect(mocks.downloadText).toHaveBeenCalledWith(
      expect.stringMatching(/\.md$/),
      expect.stringContaining('Hello'),
      'text/markdown;charset=utf-8',
    );
    expect(result.current.exportingId).toBeNull();
    expect(result.current.exportNotice).toBeNull();

    await act(async () => {
      await result.current.exportConversation('c1', 'html');
    });
    expect(mocks.downloadText).toHaveBeenLastCalledWith(
      expect.stringMatching(/\.html$/),
      expect.stringContaining('Hello'),
      'text/html;charset=utf-8',
    );
  });

  it('exports PDF and shows a temporary error notice when export fails', async () => {
    vi.useFakeTimers();
    mocks.getConversation.mockResolvedValue(detail);
    mocks.printConversationAsPdf.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    const { result } = renderHook(() => useConversationExport());

    await act(async () => {
      await result.current.exportConversation('c1', 'pdf');
    });
    expect(mocks.printConversationAsPdf).toHaveBeenCalledWith(detail);
    expect(result.current.exportNotice).toBeNull();

    await act(async () => {
      await result.current.exportConversation('c1', 'pdf');
    });
    expect(result.current.exportNotice).toBe('Could not export this conversation.');

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(result.current.exportNotice).toBeNull();
  });

  it('ignores concurrent exports while one is already in progress', async () => {
    let resolveFetch!: (value: typeof detail) => void;
    mocks.getConversation.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const { result } = renderHook(() => useConversationExport());

    let firstPromise!: Promise<void>;
    act(() => {
      firstPromise = result.current.exportConversation('c1', 'md');
    });
    expect(result.current.exportingId).toBe('c1');

    await act(async () => {
      await result.current.exportConversation('c2', 'md');
    });
    expect(mocks.getConversation).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFetch(detail);
      await firstPromise;
    });
    expect(result.current.exportingId).toBeNull();
  });
});
