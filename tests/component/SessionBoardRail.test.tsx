import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionBoardRail, type SessionBoardRailProps } from '@/app/overlay/SessionBoardRail';
import type { FolderPathRow } from '@/domain/session-board';
import { setLocale } from '@/i18n';
import { makeFolder } from '../helpers/test-harness';

function makeFolderRow(
  id: string,
  name: string,
  parentPath = '',
  depth = 0,
  color = 'sage',
): FolderPathRow {
  const fullPath = parentPath ? `${parentPath} / ${name}` : name;
  return {
    folder: makeFolder({ id, name, color }),
    depth,
    parentPath,
    fullPath,
  };
}

function renderRail(overrides: Partial<SessionBoardRailProps> = {}) {
  const props: SessionBoardRailProps = {
    scope: 'all',
    total: 12,
    starredCount: 3,
    unfiledCount: 5,
    folderRows: [
      makeFolderRow('f-work', 'Work', '', 0, 'river'),
      makeFolderRow('f-design', 'Design', 'Work', 1, 'moss'),
    ],
    folderCounts: { 'f-work': 4, 'f-design': 0 },
    projects: [],
    projectCounts: {},
    dropTarget: null,
    onSelectScope: vi.fn(),
    onDragOverTarget: vi.fn(),
    onDragLeaveTarget: vi.fn(),
    onDropOnTarget: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<SessionBoardRail {...props} />) };
}

describe('SessionBoardRail', () => {
  beforeEach(() => {
    setLocale('en');
  });

  afterEach(() => {
    cleanup();
  });

  it('selects all, starred, and unfiled scopes and displays positive count badges only', () => {
    const { props } = renderRail({ scope: 'starred', total: 12, starredCount: 3, unfiledCount: 5 });

    const allBtn = screen.getByRole('button', { name: /All chats/ });
    const starredBtn = screen.getByRole('button', { name: /Starred/ });
    const unfiledBtn = screen.getByRole('button', { name: /Unfiled/ });

    expect(allBtn).toHaveAttribute('data-active', 'false');
    expect(starredBtn).toHaveAttribute('data-active', 'true');
    expect(unfiledBtn).toHaveAttribute('data-active', 'false');

    expect(allBtn).toHaveTextContent('12');
    expect(starredBtn).toHaveTextContent('3');
    expect(unfiledBtn).toHaveTextContent('5');

    fireEvent.click(allBtn);
    fireEvent.click(starredBtn);
    fireEvent.click(unfiledBtn);

    expect(props.onSelectScope).toHaveBeenNthCalledWith(1, 'all');
    expect(props.onSelectScope).toHaveBeenNthCalledWith(2, 'starred');
    expect(props.onSelectScope).toHaveBeenNthCalledWith(3, 'unfiled');
  });

  it('hides badges when counts are zero or total is null', () => {
    const { container } = renderRail({
      total: null,
      starredCount: 0,
      unfiledCount: 0,
      folderCounts: {},
    });

    expect(container.querySelectorAll('.ax-row-badge')).toHaveLength(0);
  });

  it('filters folders by fullPath, shows empty filter state, and renders empty folders hint', () => {
    renderRail();

    const filterInput = screen.getByRole('textbox', { name: 'Filter folders' });
    expect(screen.getByTitle('Work')).toBeInTheDocument();
    expect(screen.getByTitle('Work / Design')).toBeInTheDocument();

    fireEvent.change(filterInput, { target: { value: '  design ' } });
    expect(screen.queryByTitle('Work')).not.toBeInTheDocument();
    expect(screen.getByTitle('Work / Design')).toBeInTheDocument();

    fireEvent.change(filterInput, { target: { value: 'nonexistent' } });
    expect(screen.getByText('No folders match.')).toBeInTheDocument();

    cleanup();
    renderRail({ folderRows: [] });
    expect(screen.queryByRole('textbox', { name: 'Filter folders' })).not.toBeInTheDocument();
    expect(screen.getByText(/No folders yet/)).toBeInTheDocument();
    expect(
      screen.getByText(/Create a folder to organize your ChatGPT history\./),
    ).toBeInTheDocument();
  });

  it('handles folder row clicks, active state, and drag-and-drop on unfiled and folders', () => {
    const { props } = renderRail({
      scope: { folderId: 'f-work' },
      dropTarget: 'f-design',
    });

    const workBtn = screen.getByTitle('Work');
    const designBtn = screen.getByTitle('Work / Design');
    const unfiledBtn = screen.getByRole('button', { name: /Unfiled/ });

    expect(workBtn).toHaveAttribute('data-active', 'true');
    expect(workBtn).toHaveTextContent('4');
    expect(designBtn).toHaveAttribute('data-drop-active', 'true');
    expect(unfiledBtn).toHaveAttribute('data-drop-active', 'false');

    fireEvent.click(designBtn);
    expect(props.onSelectScope).toHaveBeenCalledWith({ folderId: 'f-design' });

    // Drag & drop on unfiled
    fireEvent.dragOver(unfiledBtn);
    fireEvent.dragLeave(unfiledBtn);
    fireEvent.drop(unfiledBtn);

    expect(props.onDragOverTarget).toHaveBeenCalledWith(expect.any(Object), 'unfiled');
    expect(props.onDragLeaveTarget).toHaveBeenCalledWith(expect.any(Object), 'unfiled');
    expect(props.onDropOnTarget).toHaveBeenCalledWith(expect.any(Object), null);

    // Drag & drop on folder row
    fireEvent.dragOver(workBtn);
    fireEvent.dragLeave(workBtn);
    fireEvent.drop(workBtn);

    expect(props.onDragOverTarget).toHaveBeenCalledWith(expect.any(Object), 'f-work');
    expect(props.onDragLeaveTarget).toHaveBeenCalledWith(expect.any(Object), 'f-work');
    expect(props.onDropOnTarget).toHaveBeenCalledWith(expect.any(Object), 'f-work');
  });

  it('renders read-only projects section when projects exist and selects project scope', () => {
    const { props } = renderRail({
      scope: { projectId: 'proj-1' },
      projects: [
        { id: 'proj-1', name: 'Anexo Launch' },
        { id: 'proj-2', name: 'Research' },
      ],
      projectCounts: { 'proj-1': 7, 'proj-2': 0 },
    });

    expect(screen.getByLabelText('Read-only ChatGPT projects')).toBeInTheDocument();

    const proj1 = screen.getByTitle('Anexo Launch');
    const proj2 = screen.getByTitle('Research');
    expect(proj1).toHaveAttribute('data-active', 'true');
    expect(proj1).toHaveTextContent('7');
    expect(proj2).toHaveAttribute('data-active', 'false');
    expect(proj2).not.toHaveTextContent('0');

    fireEvent.click(proj2);
    expect(props.onSelectScope).toHaveBeenCalledWith({ projectId: 'proj-2' });
  });
});
