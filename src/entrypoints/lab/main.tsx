import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

function Lab() {
  return (
    <main className="ax-lab">
      <h1>Anexo UI Lab</h1>
      <p>Internal gallery for components and fixture states. Not linked from the product UI.</p>
      <section>
        <h2>Surfaces</h2>
        <ul>
          <li>Sidebar</li>
          <li>Right rail</li>
          <li>Overlay / Command Center</li>
        </ul>
      </section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Lab />
  </StrictMode>,
);
