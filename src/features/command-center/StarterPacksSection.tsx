import { Package } from 'lucide-react';
import type { InstalledPack } from '@/data/schema';
import { PROMPT_PACKS, type PromptPack } from '@/domain/prompt-packs';
import { t } from '@/i18n';

export interface StarterPacksSectionProps {
  installedBySlug: ReadonlyMap<string, InstalledPack>;
  busyPackSlug: string | null;
  onInstallPack: (pack: PromptPack) => void;
  onRemovePack: (pack: PromptPack) => void;
}

export function StarterPacksSection({
  installedBySlug,
  busyPackSlug,
  onInstallPack,
  onRemovePack,
}: StarterPacksSectionProps) {
  return (
    <div className="ax-card">
      <h3 className="ax-inline">
        <Package size={15} />
        {t('prompts.packsTitle')}
      </h3>
      <p className="ax-prompt-library__hint">{t('prompts.packsDesc')}</p>
      <div className="ax-prompt-list">
        {PROMPT_PACKS.map((pack) => {
          const installed = installedBySlug.has(pack.slug);
          const busy = busyPackSlug === pack.slug;
          return (
            <div key={pack.slug} className="ax-prompt-row">
              <div className="ax-prompt-row__main">
                <strong>{pack.name}</strong>
                <span>
                  {pack.description} · {t('prompts.packCount', { count: pack.prompts.length })}
                  {installed ? ` · ${t('prompts.packInstalled')}` : ''}
                </span>
              </div>
              <div className="ax-inline ax-prompt-row__actions">
                {installed ? (
                  <button
                    type="button"
                    className="ax-btn"
                    disabled={busy}
                    onClick={() => onRemovePack(pack)}
                  >
                    {t('prompts.packRemove')}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="ax-btn ax-btn--primary"
                    disabled={busy}
                    onClick={() => onInstallPack(pack)}
                  >
                    {t('prompts.packInstall')}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
