import { DEFAULT_SETTINGS } from './defaults';
import { normalizeDb } from './migrations';
import type { AnexoDb } from './schema';

export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;

export function formatImportSizeLimitError(): string {
  const maxMb = Math.round(MAX_IMPORT_FILE_BYTES / (1024 * 1024));
  return `The selected backup file is too large (maximum ${maxMb} MB)`;
}

export function serializeDb(db: AnexoDb): string {
  const sanitized = structuredClone(db);
  sanitized.settings.ai = structuredClone(DEFAULT_SETTINGS.ai);
  return JSON.stringify(
    {
      app: 'anexo',
      exportedAt: new Date().toISOString(),
      schemaVersion: sanitized.schemaVersion,
      db: sanitized,
    },
    null,
    2,
  );
}

export function parseDbFile(text: string): AnexoDb {
  if (
    text.length > MAX_IMPORT_FILE_BYTES ||
    new TextEncoder().encode(text).byteLength > MAX_IMPORT_FILE_BYTES
  ) {
    throw new Error(formatImportSizeLimitError());
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('The selected file is not valid JSON');
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('The selected file is not an Anexo backup');
  }

  const record = parsed as Record<string, unknown>;
  const wrapped = record.app === 'anexo';
  const candidate = wrapped ? record.db : parsed;
  const candidateRecord =
    candidate !== null && typeof candidate === 'object' && !Array.isArray(candidate)
      ? (candidate as Record<string, unknown>)
      : null;
  const looksLikeDb =
    candidateRecord !== null &&
    typeof candidateRecord.schemaVersion === 'number' &&
    ['folders', 'conversationFolders', 'bookmarks', 'notes', 'prompts', 'settings', 'flags'].some(
      (key) => key in candidateRecord,
    );

  if (!looksLikeDb) throw new Error('The selected file is not an Anexo backup');

  const db = normalizeDb(candidate, { sanitizeLegacyConversationIds: false });
  if (!db) throw new Error('The selected file contains no Anexo data');
  db.settings.ai = structuredClone(DEFAULT_SETTINGS.ai);
  return db;
}

export function exportFileName(prefix = 'anexo-backup'): string {
  const date = new Date().toISOString().slice(0, 10);
  return `${prefix}-${date}.json`;
}

function shadowRootMode(): ShadowRootMode {
  return typeof __ANEXO_E2E__ !== 'undefined' && __ANEXO_E2E__ === true ? 'open' : 'closed';
}

function createDownloadContainer(): { mount: ParentNode; host: HTMLDivElement | null } | null {
  const container = document.documentElement ?? document.body;
  if (!container) return null;

  const host = document.createElement('div');
  host.style.display = 'none';
  host.setAttribute('aria-hidden', 'true');

  if (typeof host.attachShadow === 'function') {
    const shadow = host.attachShadow({ mode: shadowRootMode() });
    container.append(host);
    return { mount: shadow, host };
  }

  return { mount: container, host: null };
}

export function downloadBlob(filename: string, data: string | Uint8Array, mime: string): void {
  const blob = new Blob([data as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const target = createDownloadContainer();
  if (!target) {
    URL.revokeObjectURL(url);
    return;
  }

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  anchor.addEventListener('click', (event) => {
    event.stopPropagation();
  });

  target.mount.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    target.host?.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function downloadText(filename: string, text: string, mime = 'application/json'): void {
  downloadBlob(filename, text, mime);
}
