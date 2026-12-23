import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { OptionsPage } from '@/features/options/OptionsPage';
import { applyPageTheme } from '@/ui/page-theme';
import './style.css';

applyPageTheme();

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <OptionsPage />
    </StrictMode>,
  );
}
