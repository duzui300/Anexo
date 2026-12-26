import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { WelcomePage } from '@/features/welcome/WelcomePage';
import { applyPageTheme } from '@/ui/page-theme';
import './style.css';

applyPageTheme();

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <WelcomePage />
    </StrictMode>,
  );
}
