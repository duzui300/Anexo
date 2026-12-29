import { useRef } from 'react';
import { dispatchDbCommand } from '@/data/repository';
import type { AnexoDb } from '@/data/schema';
import { DataManagementSection } from '@/features/data/DataManagementSection';
import { ImportPreviewDialog } from '@/features/data/ImportPreviewDialog';
import { useDataTransfer } from '@/features/data/useDataTransfer';
import { t } from '@/i18n';
import { getExtensionVersion } from '@/platform/version';
import { AnexoMark } from '@/ui/AnexoMark';
import { useExtensionPageBootstrap } from '@/ui/use-extension-page-bootstrap';
import { AiSettingsSection } from './AiSettingsSection';
import { useAiSettingsForm } from './useAiSettingsForm';

export function OptionsPage() {
  const hydrateAiRef = useRef<(value: AnexoDb, isLive: () => boolean) => Promise<void>>(
    async () => {},
  );

  const { db, setDb, error, setError } = useExtensionPageBootstrap({
    onSnapshot: (value, isLive) => hydrateAiRef.current(value, isLive),
  });

  const ai = useAiSettingsForm({ db, setDb, setError });
  hydrateAiRef.current = ai.hydrateFromSnapshot;

  const syncDbState = async (next: AnexoDb) => {
    setDb(next);
    await ai.syncFromDb(next);
  };

  const transfer = useDataTransfer({
    db,
    onError: setError,
    onDbReplaced: syncDbState,
    onResetData: async () => {
      const next = await dispatchDbCommand({ kind: 'db/reset' });
      setDb(next);
      await ai.resetAfterFullReset(next);
    },
    onResetWorkspace: async () => {
      const next = await dispatchDbCommand({ kind: 'db/resetWorkspace' });
      await syncDbState(next);
    },
  });

  const version = getExtensionVersion();

  return (
    <main className="ax-options">
      <header className="ax-options__header">
        <div className="ax-options__brand">
          <AnexoMark size={40} />
          <div>
            <h1>{t('options.title')}</h1>
            <p>{t('options.subtitle')}</p>
          </div>
        </div>
        <span className="ax-badge">{t('welcome.localFirst')}</span>
      </header>

      {error ? <div className="ax-error">{error}</div> : null}

      <div className="ax-options__layout">
        <aside className="ax-options__index" aria-label={t('options.onThisPage')}>
          <div className="ax-options__index-card">
            <div className="ax-options__index-title">{t('options.onThisPage')}</div>
            <nav className="ax-options__index-nav">
              <a className="ax-options__index-link" href="#ax-options-ai">
                {t('options.aiTitle')}
              </a>
              <a className="ax-options__index-link" href="#ax-options-data">
                {t('options.dataTitle')}
              </a>
              <a className="ax-options__index-link" href="#ax-options-about">
                {t('options.aboutTitle')}
              </a>
            </nav>
            <div className="ax-options__index-meta">
              <span>
                {t('options.version')} {version}
              </span>
              <span className="ax-badge">{t('options.byok')}</span>
              <span>{t('settings.privacyBody')}</span>
            </div>
          </div>
        </aside>

        <div className="ax-options__cards">
          <AiSettingsSection ai={ai} savedAi={db?.settings.ai} />

          <section id="ax-options-data" className="ax-card ax-options__card">
            <h2>{t('options.dataTitle')}</h2>
            <p>{t('options.dataDesc')}</p>
            <DataManagementSection
              transfer={transfer}
              exportDisabled={!db}
              workspaceResetLabel={t('settings.resetWorkspace')}
              workspaceResetConfirmText={t('settings.resetWorkspaceConfirm')}
              resetLabel={t('settings.resetData')}
              resetConfirmText={t('options.resetConfirm')}
              resetConfirmRole="alert"
              resetConfirmClassName="ax-options__hint"
              resetConfirmStyle={{ marginTop: 8 }}
              actionsClassName="ax-inline ax-options__actions"
              actionsStyle={{ flexWrap: 'wrap' }}
            />
          </section>

          <section id="ax-options-about" className="ax-card ax-options__card">
            <h2>{t('options.aboutTitle')}</h2>
            <p>{t('options.aboutDesc')}</p>
            <dl className="ax-kv">
              <dt>{t('options.version')}</dt>
              <dd>{version}</dd>
              <dt>License</dt>
              <dd>MIT</dd>
              <dt>{t('settings.privacyTitle')}</dt>
              <dd>{t('settings.privacyBody')}</dd>
            </dl>
          </section>
        </div>
      </div>

      {transfer.pendingImport && db ? (
        <ImportPreviewDialog
          currentDb={db}
          incomingDb={transfer.pendingImport.db}
          fileName={transfer.pendingImport.fileName}
          error={transfer.importError}
          onClearError={transfer.clearImportError}
          onConfirm={transfer.onConfirmImport}
          onCancel={transfer.cancelImport}
        />
      ) : null}
    </main>
  );
}
