import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { fetchDbSnapshot, watchDb } from '@/data/repository';
import type { AnexoDb } from '@/data/schema';
import { setLocale } from '@/i18n';
import { watchPageTheme } from '@/ui/page-theme';

export interface UseExtensionPageBootstrapOptions {
  /** Called once when the initial DB snapshot resolves while mounted. */
  onSnapshot?: (db: AnexoDb, isLive: () => boolean) => void | Promise<void>;
  /** Called on every live `watchDb` update while mounted. */
  onDbChange?: (db: AnexoDb) => void;
  /** Optional error callback; if omitted, errors are stored in hook state. */
  onError?: (message: string) => void;
}

export interface UseExtensionPageBootstrapResult {
  db: AnexoDb | null;
  setDb: Dispatch<SetStateAction<AnexoDb | null>>;
  error: string | null;
  setError: Dispatch<SetStateAction<string | null>>;
}

export function useExtensionPageBootstrap(
  options: UseExtensionPageBootstrapOptions = {},
): UseExtensionPageBootstrapResult {
  const [db, setDb] = useState<AnexoDb | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onSnapshotRef = useRef(options.onSnapshot);
  onSnapshotRef.current = options.onSnapshot;
  const onDbChangeRef = useRef(options.onDbChange);
  onDbChangeRef.current = options.onDbChange;
  const onErrorRef = useRef(options.onError);
  onErrorRef.current = options.onError;

  useEffect(() => {
    let live = true;
    let stopTheme = () => {};

    const applyDb = (next: AnexoDb) => {
      setLocale(next.settings.locale);
      setDb(next);
      stopTheme();
      stopTheme = watchPageTheme(next.settings.theme);
    };

    const unsubscribe = watchDb((next) => {
      if (!live) return;
      applyDb(next);
      onDbChangeRef.current?.(next);
    });

    void fetchDbSnapshot()
      .then((value) => {
        if (!live) return;
        applyDb(value);
        return onSnapshotRef.current?.(value, () => live);
      })
      .catch((loadError: unknown) => {
        if (!live) return;
        const message = loadError instanceof Error ? loadError.message : String(loadError);
        if (onErrorRef.current) {
          onErrorRef.current(message);
        } else {
          setError(message);
        }
      });

    return () => {
      live = false;
      unsubscribe();
      stopTheme();
    };
  }, []);

  return { db, setDb, error, setError };
}
