import { useEffect, useRef, useState } from 'react';
import { ADSENSE_CONFIG, adsAllowedAtOrigin } from './adsense-config.mjs';

let adsScriptPromise;
const initializedSlots = new WeakSet();

function loadAdScript(clientId) {
  if (adsScriptPromise) return adsScriptPromise;
  const existing = document.getElementById('klust-adsense-script');
  if (existing) {
    adsScriptPromise = new Promise((resolve, reject) => {
      if (existing.dataset.loaded === 'true') resolve();
      else {
        existing.addEventListener('load', resolve, { once: true });
        existing.addEventListener('error', reject, { once: true });
      }
    });
    return adsScriptPromise;
  }
  const script = document.createElement('script');
  script.id = 'klust-adsense-script';
  script.async = true;
  script.crossOrigin = 'anonymous';
  script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(clientId)}`;
  adsScriptPromise = new Promise((resolve, reject) => {
    script.addEventListener('load', () => {
      script.dataset.loaded = 'true';
      resolve();
    }, { once: true });
    script.addEventListener('error', () => reject(new Error('Google AdSense script failed to load.')), { once: true });
  });
  document.head.append(script);
  return adsScriptPromise;
}

export function AdSlot({ consent, allowed }) {
  const containerRef = useRef(null);
  const [error, setError] = useState('');
  const available = ADSENSE_CONFIG.enabled && allowed && consent === 'ads'
    && adsAllowedAtOrigin(import.meta.env.VITE_PUBLIC_SITE_URL, window.location.origin);

  useEffect(() => {
    if (!available || !containerRef.current) return undefined;
    const container = containerRef.current;
    const slot = container.querySelector('ins.adsbygoogle');
    let active = true;
    let observer;
    const initialize = async () => {
      try {
        await loadAdScript(ADSENSE_CONFIG.clientId);
        if (!active || initializedSlots.has(slot)) return;
        window.adsbygoogle = window.adsbygoogle || [];
        window.adsbygoogle.push({});
        initializedSlots.add(slot);
      } catch (problem) {
        if (active) setError(problem.message);
      }
    };
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          initialize();
        }
      }, { rootMargin: '240px 0px' });
      observer.observe(container);
    } else initialize();
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [available]);

  if (!available) return null;
  return (
    <aside className="public-ad-slot" ref={containerRef} aria-label="Advertisement">
      <span className="public-ad-label">Advertisement</span>
      {error ? <p role="status">{error}</p> : <ins className="adsbygoogle"
        style={{ display: 'block', minHeight: 180 }}
        data-ad-client={ADSENSE_CONFIG.clientId}
        data-ad-slot={ADSENSE_CONFIG.slotId}
        data-ad-format="auto"
        data-full-width-responsive="true" />}
    </aside>
  );
}
