import type { Folder } from '@/data/schema';

export interface FolderNode {
  folder: Folder;
  children: FolderNode[];
  depth: number;
}

export interface FlatFolder {
  folder: Folder;
  depth: number;
  hasChildren: boolean;
}

function sortFolders(a: Folder, b: Folder): number {
  return a.order - b.order || a.name.localeCompare(b.name);
}

export function buildFolderTree(folders: Record<string, Folder>): FolderNode[] {
  const byParent = new Map<string | null, Folder[]>();
  const ids = new Set(Object.keys(folders));

  for (const folder of Object.values(folders)) {
    const parentId =
      folder.parentId && folder.parentId !== folder.id && ids.has(folder.parentId)
        ? folder.parentId
        : null;
    const siblings = byParent.get(parentId);
    if (siblings) siblings.push(folder);
    else byParent.set(parentId, [folder]);
  }

  const seen = new Set<string>();
  const walk = (parentId: string | null, depth: number): FolderNode[] => {
    const nodes: FolderNode[] = [];
    for (const folder of (byParent.get(parentId) ?? []).slice().sort(sortFolders)) {
      if (seen.has(folder.id)) continue;
      seen.add(folder.id);
      nodes.push({ folder, depth, children: walk(folder.id, depth + 1) });
    }
    return nodes;
  };

  const tree = walk(null, 0);

  // Orphans and cycles that were never reachable from a root still need to
  // appear so the user can fix them instead of losing data.
  for (const folder of Object.values(folders).sort(sortFolders)) {
    if (seen.has(folder.id)) continue;
    seen.add(folder.id);
    tree.push({ folder, depth: 0, children: [] });
  }

  return tree;
}

export function flattenFolderTree(
  nodes: readonly FolderNode[],
  collapsed: ReadonlySet<string>,
): FlatFolder[] {
  const result: FlatFolder[] = [];
  const walk = (list: readonly FolderNode[]) => {
    for (const node of list) {
      result.push({
        folder: node.folder,
        depth: node.depth,
        hasChildren: node.children.length > 0,
      });
      if (!collapsed.has(node.folder.id)) walk(node.children);
    }
  };
  walk(nodes);
  return result;
}

export function folderDescendantIds(
  folders: Record<string, Folder>,
  rootId: string,
): Set<string> {
  const result = new Set<string>([rootId]);
  const queue = [rootId];
  while (queue.length > 0) {
    const current = queue.pop()!;
    for (const folder of Object.values(folders)) {
      if (folder.parentId === current && !result.has(folder.id)) {
        result.add(folder.id);
        queue.push(folder.id);
      }
    }
  }
  return result;
}

/**
 * Descendant-inclusive conversation counts per folder. Assignments to a
 * missing folder are ignored, and parent cycles stop after each folder is
 * counted once.
 */
export function countAssignedConversations(
  folders: Record<string, Folder>,
  assignments: Record<string, string>,
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const folderId of Object.values(assignments)) {
    let current: string | null = folderId;
    const seen = new Set<string>();
    while (current && folders[current] && !seen.has(current)) {
      seen.add(current);
      result[current] = (result[current] ?? 0) + 1;
      current = folders[current]!.parentId;
    }
  }
  return result;
}

export function nextFolderOrder(
  folders: Record<string, Folder>,
  parentId: string | null,
): number {
  let max = 0;
  for (const folder of Object.values(folders)) {
    if (folder.parentId !== parentId) continue;
    max = Math.max(max, folder.order);
  }
  return max + 100;
}

/**
 * Order value for dropping a folder before or after a sibling. Uses midpoints so an
 * insert does not require rewriting the other orders. Returns null when the gap no
 * longer has a representable midpoint.
 */
export function siblingOrder(
  folders: Record<string, Folder>,
  targetId: string,
  position: 'before' | 'after',
): number | null {
  const target = folders[targetId];
  if (!target) return null;

  const siblings = Object.values(folders)
    .filter((folder) => folder.parentId === target.parentId)
    .sort(sortFolders);
  const index = siblings.findIndex((folder) => folder.id === targetId);

  if (position === 'before') {
    const previous = siblings[index - 1];
    if (previous) {
      const midpoint = (previous.order + target.order) / 2;
      return Number.isFinite(midpoint) && midpoint > previous.order && midpoint < target.order
        ? midpoint
        : null;
    }
    const order = target.order - 100;
    return Number.isFinite(order) && order < target.order ? order : null;
  }

  const next = siblings[index + 1];
  if (next) {
    const midpoint = (target.order + next.order) / 2;
    return Number.isFinite(midpoint) && midpoint > target.order && midpoint < next.order
      ? midpoint
      : null;
  }
  const order = target.order + 100;
  return Number.isFinite(order) && order > target.order ? order : null;
}

export interface SiblingDropPlan {
  order: number;
  siblingUpdates: { id: string; order: number }[];
}

/**
 * Computes the order for a dropped folder and rebalances all siblings when the
 * midpoint gap is exhausted, keeping orders spaced by 100 again.
 */
export function planSiblingDrop(
  folders: Record<string, Folder>,
  targetId: string,
  position: 'before' | 'after',
  movingId?: string,
): SiblingDropPlan | null {
  const target = folders[targetId];
  if (!target) return null;

  const siblings = Object.values(folders)
    .filter((folder) => folder.parentId === target.parentId && folder.id !== movingId)
    .sort(sortFolders);
  const targetIndex = siblings.findIndex((folder) => folder.id === targetId);
  if (targetIndex === -1) return null;

  const insertIndex = position === 'before' ? targetIndex : targetIndex + 1;
  const previous = siblings[insertIndex - 1];
  const next = siblings[insertIndex];

  if (previous && next) {
    const midpoint = (previous.order + next.order) / 2;
    if (Number.isFinite(midpoint) && midpoint > previous.order && midpoint < next.order) {
      return { order: midpoint, siblingUpdates: [] };
    }
  } else if (!previous && !next) {
    const order = position === 'before' ? target.order - 100 : target.order + 100;
    const valid =
      Number.isFinite(order) &&
      (position === 'before' ? order < target.order : order > target.order);
    if (valid) return { order, siblingUpdates: [] };
  } else if (!previous) {
    const order = target.order - 100;
    if (Number.isFinite(order) && order < target.order) {
      return { order, siblingUpdates: [] };
    }
  } else {
    const order = target.order + 100;
    if (Number.isFinite(order) && order > target.order) {
      return { order, siblingUpdates: [] };
    }
  }

  const siblingUpdates: SiblingDropPlan['siblingUpdates'] = [];
  let order = 100;
  let movedOrder = 0;
  for (let index = 0; index < siblings.length; index += 1) {
    if (index === insertIndex) {
      movedOrder = order;
      order += 100;
    }
    siblingUpdates.push({ id: siblings[index]!.id, order });
    order += 100;
  }
  if (insertIndex >= siblings.length) movedOrder = order;
  return { order: movedOrder, siblingUpdates };
}

export function folderLabel(folders: Record<string, Folder>, id: string): string {
  return folders[id]?.name ?? 'Unfiled';
}
