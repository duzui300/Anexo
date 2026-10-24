import { useEffect } from 'react';
import { ArrowRight } from 'lucide-react';
import { CommandCenter } from '@/features/command-center/CommandCenter';
import { t } from '@/i18n';
import { updateSettings } from '@/stores/actions';
import { useFeatures, useSettings } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import { Toggle } from '@/ui/primitives/Toggle';
import { AnexoMark } from '@/ui/AnexoMark';
import { ComposerTools } from './ComposerTools';
import { OptimizerDialog } from './OptimizerDialog';
import { PromptPalette } from './PromptPalette';

export function OverlayApp() {
  const features = useFeatures();
  const settings = useSettings();
  const powerOpen = useUiStore((state) => state.powerOpen);
  const commandCenterOpen = useUiStore((state) => state.commandCenterOpen);
  const togglePower = useUiStore((state) => state.togglePower);
  const closePower = useUiStore((state) => state.closePower);
  const openCommandCenter = useUiStore((state) => state.openCommandCenter);
  const closeCommandCenter = useUiStore((state) => state.closeCommandCenter);

  useEffect(() => {
    if (!powerOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const inside = event
        .composedPath()
        .some(
          (node) =>
            node instanceof Element &&
            (node.classList.contains('ax-power-popover') || node.classList.contains('ax-power')),
        );
      if (!inside) closePower();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [powerOpen, closePower]);

  return (
    <>
      {powerOpen ? (
        <div className="ax-power-popover" role="dialog" aria-label={t('overlay.power')}>
          <div className="ax-power-popover__brand">
            <AnexoMark size={22} />
            {t('app.name')}
          </div>
          <div className="ax-power-popover__row">
            <span>{t('overlay.aiStatus')}</span>
            <span className="ax-badge" title={settings.ai.model || undefined}>
              {settings.ai.enabled
                ? settings.ai.model || t('overlay.aiConfigured')
                : t('overlay.aiNotConfigured')}
            </span>
          </div>
          <div className="ax-divider" />
          <div className="ax-power-popover__row">
            <span>{t('settings.sidebar')}</span>
            <Toggle
              label={t('settings.sidebar')}
              checked={features.sidebar}
              onChange={(value) =>
                void updateSettings({ features: { sidebar: value } }).catch(() => {})
              }
            />
          </div>
          <div className="ax-power-popover__row">
            <span>{t('settings.rightRail')}</span>
            <Toggle
              label={t('settings.rightRail')}
              checked={features.rightRail}
              onChange={(value) =>
                void updateSettings({ features: { rightRail: value } }).catch(() => {})
              }
            />
          </div>
          <div className="ax-power-popover__row">
            <span>{t('settings.timestamps')}</span>
            <Toggle
              label={t('settings.timestamps')}
              checked={features.timestamps}
              onChange={(value) =>
                void updateSettings({ features: { timestamps: value } }).catch(() => {})
              }
            />
          </div>
          <div className="ax-divider" />
          <button
            type="button"
            className="ax-btn ax-btn--primary"
            style={{ width: '100%' }}
            onClick={() => openCommandCenter()}
          >
            {t('overlay.openSettings')}
            <ArrowRight size={14} />
          </button>
          <div className="ax-power-popover__row">
            <small>{t('overlay.settingsShortcut')}</small>
          </div>
        </div>
      ) : null}

      <button
        type="button"
        className="ax-power"
        aria-label={t('overlay.power')}
        title={t('overlay.power')}
        onClick={togglePower}
      >
        <AnexoMark size={22} />
      </button>

      <ComposerTools />
      {commandCenterOpen ? <CommandCenter onClose={closeCommandCenter} /> : null}
      <OptimizerDialog />
      <PromptPalette />
    </>
  );
}
