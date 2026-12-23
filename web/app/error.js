'use client';

import { useLang } from '../lib/i18n';

// Catches runtime errors while rendering a route (e.g. Firestore unreachable).
// Must be a Client Component. Does NOT catch dev-only build/cache errors.
export default function Error({ error, reset }) {
  const { t } = useLang();
  return (
    <div className="state-box">
      <h1>{t('errorTitle')}</h1>
      <p className="subtitle">{t('errorText')}</p>
      <div className="state-actions">
        <button className="pill active" onClick={() => reset()}>
          {t('retry')}
        </button>
        <a className="pill" href="/">
          {t('backHome')}
        </a>
      </div>
    </div>
  );
}
