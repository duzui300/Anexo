const STYLE_ID = 'anexo-page-styles';

const PAGE_CSS = `
nav[data-anexo-history='on'] a[href^='/c/'] {
  display: none !important;
}
nav[data-anexo-history='on'] div.contents:has(> div[aria-label]) {
  display: none !important;
}

/* The Anexo panel shares the native sidebar with ChatGPT's tool rows. On short
   viewports the nav can exceed the screen and ChatGPT clips it; make the whole
   nav scrollable so the mouse wheel reaches everything below the panel. */
nav:has(> #anexo-sidebar-host) {
  overflow-y: auto !important;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}
`;

/** Page-level CSS used to hide ChatGPT's native conversation rows. Shadow DOM is unaffected. */
export function ensurePageStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = PAGE_CSS;
  (document.head ?? document.documentElement).append(style);
}

export function removePageStyles(): void {
  document.getElementById(STYLE_ID)?.remove();
  for (const nav of document.querySelectorAll('[data-anexo-history]')) {
    nav.removeAttribute('data-anexo-history');
  }
}
