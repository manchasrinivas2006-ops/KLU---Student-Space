import { useEffect, useState } from 'react';
import { getPublicHealth } from './api.mjs';
import './public.css';

export function PublicWorkspace() {
  const [health, setHealth] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    getPublicHealth({ signal: controller.signal }).then(
      () => { if (!controller.signal.aborted) setHealth('The public service is online.'); },
      () => { if (!controller.signal.aborted) setHealth('The public service is temporarily unreachable. Calculators and guides are still available.'); },
    );
    return () => controller.abort();
  }, []);

  return <div className="public-site">
    <main className="public-main">
      <div className="public-content prose-page">
        <header className="public-page-heading"><h1>ERP sign-in is local only</h1>
          <p>Use the local KLU ST app for ERP sign-in, CAPTCHA and access to your academic records.</p>
        </header>
        <div className="hero-actions">
          <a className="public-button primary" href="/tools">Explore free tools</a>
          <a className="public-button secondary" href="/guides">Read student guides</a>
        </div>
        <p role="status">{health}</p>
      </div>
    </main>
  </div>;
}
