import type { FeatureSettings, UiSettings } from '@/data/schema';

export type RailTab = UiSettings['railTab'];

export function isOrganizerAvailable(features: FeatureSettings): boolean {
  return features.sidebar;
}

export function isBoardAvailable(features: FeatureSettings): boolean {
  return features.sidebar;
}

export function isBulkAvailable(features: FeatureSettings): boolean {
  return features.sidebar && features.bulk;
}

export function isNotesInteractive(features: FeatureSettings): boolean {
  return features.rightRail && features.notes;
}

export function isRailTabAvailable(features: FeatureSettings, tab: RailTab): boolean {
  if (!features.rightRail) return false;
  if (tab === 'minimap') return features.minimap;
  if (tab === 'bookmarks') return features.bookmarks;
  if (tab === 'notes') return features.notes;
  if (tab === 'followups') return features.followUps !== 'off';
  return true;
}
