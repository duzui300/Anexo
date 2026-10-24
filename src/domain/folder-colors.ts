export const FOLDER_COLORS = [
  '#14b8a6',
  '#0ea5e9',
  '#6366f1',
  '#8b5cf6',
  '#ec4899',
  '#f59e0b',
  '#ef4444',
  '#84cc16',
] as const;

export function nextFolderColor(current: string): string {
  const index = FOLDER_COLORS.indexOf(current as (typeof FOLDER_COLORS)[number]);
  return FOLDER_COLORS[(index + 1) % FOLDER_COLORS.length]!;
}
