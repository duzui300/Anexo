import { t } from '@/i18n';

export interface HostPermissionsSectionProps {
  origins: string[];
  activeOrigin: string | null;
  revokingOrigin: string | null;
  revokingAll: boolean;
  onRevokeOrigin: (origin: string) => void;
  onRevokeAll: () => void;
}

export function HostPermissionsSection({
  origins,
  activeOrigin,
  revokingOrigin,
  revokingAll,
  onRevokeOrigin,
  onRevokeAll,
}: HostPermissionsSectionProps) {
  const busy = revokingAll || revokingOrigin !== null;

  return (
    <div className="ax-options__permissions-wrap">
      <hr className="ax-options__divider" />
      <div className="ax-options__permissions" aria-label={t('options.permissionsTitle')}>
        <div className="ax-options__permissions-head">
          <div>
            <h3>{t('options.permissionsTitle')}</h3>
            <p>{t('options.permissionsDesc')}</p>
          </div>
          {origins.length > 0 ? (
            <button
              type="button"
              className="ax-btn ax-options__permissions-revoke-all"
              disabled={busy}
              onClick={onRevokeAll}
            >
              {revokingAll ? t('options.permissionsRevoking') : t('options.permissionsRevokeAll')}
            </button>
          ) : null}
        </div>

        {origins.length === 0 ? (
          <p className="ax-options__permissions-empty">{t('options.permissionsEmpty')}</p>
        ) : (
          <ul className="ax-options__permissions-list">
            {origins.map((origin) => {
              const isActive = activeOrigin === origin;
              const isRevoking = revokingAll || revokingOrigin === origin;
              return (
                <li key={origin} className="ax-options__permissions-row">
                  <div className="ax-options__permissions-meta">
                    {isActive ? (
                      <span className="ax-badge ax-options__permissions-active">
                        {t('options.permissionsActive')}
                      </span>
                    ) : null}
                    <code className="ax-options__permissions-origin">{origin}</code>
                  </div>
                  <button
                    type="button"
                    className="ax-btn ax-btn--danger ax-options__permissions-revoke"
                    disabled={busy}
                    onClick={() => onRevokeOrigin(origin)}
                  >
                    {isRevoking ? t('options.permissionsRevoking') : t('options.permissionsRevoke')}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
