import { browser } from 'wxt/browser';
import { permissionPattern } from '@/ai/config';
import type { AiSettings } from '@/data/schema';
import { log } from '@/platform/logger';

export const REQUIRED_HOST_ORIGINS = [
  'https://chatgpt.com/*',
  'https://chat.openai.com/*',
] as const;

type AiOriginConfig = Pick<AiSettings, 'enabled' | 'baseUrl' | 'preset'>;

export function getRequiredHostOrigins(): Set<string> {
  const required = new Set<string>(REQUIRED_HOST_ORIGINS);
  try {
    const manifest = browser.runtime?.getManifest?.();
    if (Array.isArray(manifest?.host_permissions)) {
      for (const origin of manifest.host_permissions) {
        if (typeof origin === 'string' && origin.trim()) {
          required.add(origin);
        }
      }
    }
  } catch {
    // Manifest metadata may be unavailable in non-extension or test environments.
  }
  return required;
}

export function getActiveOptionalHostOrigin(ai: AiOriginConfig | null | undefined): string | null {
  if (!ai?.enabled || !ai.baseUrl.trim()) return null;
  try {
    return permissionPattern(ai.baseUrl);
  } catch {
    return null;
  }
}

export function getExpectedOptionalHostOrigins(ai: AiOriginConfig | null | undefined): string[] {
  const active = getActiveOptionalHostOrigin(ai);
  if (!active) return [];
  const required = getRequiredHostOrigins();
  return required.has(active) ? [] : [active];
}

export async function listGrantedOptionalHostPermissions(): Promise<string[]> {
  if (!browser.permissions?.getAll) return [];
  try {
    const granted = await browser.permissions.getAll();
    const origins = Array.isArray(granted?.origins) ? granted.origins : [];
    const required = getRequiredHostOrigins();
    return Array.from(
      new Set(origins.filter((origin) => typeof origin === 'string' && !required.has(origin))),
    ).sort();
  } catch (error) {
    log.warn('Failed to list granted optional host permissions', error);
    return [];
  }
}

export async function revokeOptionalHostPermissions(origins: string[]): Promise<string[]> {
  if (!browser.permissions?.remove) return [];
  const required = getRequiredHostOrigins();
  const removable = Array.from(
    new Set(
      origins.filter(
        (origin) => typeof origin === 'string' && origin.trim().length > 0 && !required.has(origin),
      ),
    ),
  ).sort();
  if (removable.length === 0) return [];

  try {
    const removed = await browser.permissions.remove({ origins: removable });
    return removed === false ? [] : removable;
  } catch (error) {
    log.warn('Failed to revoke optional host permissions', { origins: removable }, error);
    return [];
  }
}

export async function reconcileOptionalHostPermissions(
  ai?: AiOriginConfig | null,
): Promise<string[]> {
  const granted = await listGrantedOptionalHostPermissions();
  if (granted.length === 0) return [];
  const expected = new Set(getExpectedOptionalHostOrigins(ai));
  const stale = granted.filter((origin) => !expected.has(origin));
  if (stale.length === 0) return [];
  return revokeOptionalHostPermissions(stale);
}

export async function revokeAllOptionalHostPermissions(): Promise<string[]> {
  return reconcileOptionalHostPermissions(null);
}
