import { describe, expect, it } from 'vitest';
import { createDefaultDb } from '@/data/defaults';
import type { FeatureSettings } from '@/data/schema';
import {
  isBoardAvailable,
  isBulkAvailable,
  isNotesInteractive,
  isOrganizerAvailable,
  isRailTabAvailable,
  type RailTab,
} from '@/domain/feature-capabilities';

function features(overrides: Partial<FeatureSettings> = {}): FeatureSettings {
  return { ...createDefaultDb(0).settings.features, ...overrides };
}

describe('feature-capabilities', () => {
  it('derives organizer and board availability from features.sidebar', () => {
    expect(isOrganizerAvailable(features({ sidebar: true }))).toBe(true);
    expect(isBoardAvailable(features({ sidebar: true }))).toBe(true);
    expect(isOrganizerAvailable(features({ sidebar: false }))).toBe(false);
    expect(isBoardAvailable(features({ sidebar: false }))).toBe(false);
  });

  it('derives bulk availability from both sidebar and bulk toggles', () => {
    expect(isBulkAvailable(features({ sidebar: true, bulk: true }))).toBe(true);
    expect(isBulkAvailable(features({ sidebar: false, bulk: true }))).toBe(false);
    expect(isBulkAvailable(features({ sidebar: true, bulk: false }))).toBe(false);
    expect(isBulkAvailable(features({ sidebar: false, bulk: false }))).toBe(false);
  });

  it('derives interactive notes availability from both rightRail and notes', () => {
    expect(isNotesInteractive(features({ rightRail: true, notes: true }))).toBe(true);
    expect(isNotesInteractive(features({ rightRail: false, notes: true }))).toBe(false);
    expect(isNotesInteractive(features({ rightRail: true, notes: false }))).toBe(false);
    expect(isNotesInteractive(features({ rightRail: false, notes: false }))).toBe(false);
  });

  it('disables every rail tab when rightRail is off regardless of child toggles', () => {
    const tabs: RailTab[] = ['minimap', 'bookmarks', 'notes', 'sideChat', 'followups'];
    const offRail = features({
      rightRail: false,
      minimap: true,
      bookmarks: true,
      notes: true,
      followUps: 'ai',
    });

    for (const tab of tabs) {
      expect(isRailTabAvailable(offRail, tab)).toBe(false);
    }
  });

  it('checks individual rail tab feature toggles when rightRail is on', () => {
    expect(isRailTabAvailable(features({ rightRail: true, minimap: true }), 'minimap')).toBe(true);
    expect(isRailTabAvailable(features({ rightRail: true, minimap: false }), 'minimap')).toBe(
      false,
    );

    expect(isRailTabAvailable(features({ rightRail: true, bookmarks: true }), 'bookmarks')).toBe(
      true,
    );
    expect(isRailTabAvailable(features({ rightRail: true, bookmarks: false }), 'bookmarks')).toBe(
      false,
    );

    expect(isRailTabAvailable(features({ rightRail: true, notes: true }), 'notes')).toBe(true);
    expect(isRailTabAvailable(features({ rightRail: true, notes: false }), 'notes')).toBe(false);

    expect(isRailTabAvailable(features({ rightRail: true }), 'sideChat')).toBe(true);

    expect(
      isRailTabAvailable(features({ rightRail: true, followUps: 'heuristic' }), 'followups'),
    ).toBe(true);
    expect(isRailTabAvailable(features({ rightRail: true, followUps: 'ai' }), 'followups')).toBe(
      true,
    );
    expect(isRailTabAvailable(features({ rightRail: true, followUps: 'off' }), 'followups')).toBe(
      false,
    );
  });
});
