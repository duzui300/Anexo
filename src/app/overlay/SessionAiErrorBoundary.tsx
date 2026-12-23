import { Component, type ReactNode } from 'react';
import { RotateCcw, Sparkles, X } from 'lucide-react';
import { t } from '@/i18n';

export interface SessionAiErrorBoundaryProps {
  onClose: () => void;
  children: ReactNode;
}

export class SessionAiErrorBoundary extends Component<
  SessionAiErrorBoundaryProps,
  { hasError: boolean }
> {
  override state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <aside className="ax-board-ai" aria-label={t('boardAi.title')}>
          <div className="ax-board-ai__header">
            <div className="ax-board-ai__title">
              <Sparkles size={15} />
              <span>{t('boardAi.title')}</span>
            </div>
            <button
              type="button"
              className="ax-icon-btn"
              title={t('common.close')}
              aria-label={t('common.close')}
              onClick={this.props.onClose}
            >
              <X size={15} />
            </button>
          </div>
          <div className="ax-board-ai__disabled">
            <div className="ax-error">{t('boardAi.applyFailed')}</div>
            <button
              type="button"
              className="ax-btn"
              onClick={() => this.setState({ hasError: false })}
            >
              <RotateCcw size={13} />
              {t('sidechat.retry')}
            </button>
          </div>
        </aside>
      );
    }
    return this.props.children;
  }
}
