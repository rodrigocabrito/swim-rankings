'use client';

import { useLang } from '../lib/i18n';

// Shown for unknown routes (404).
export default function NotFound() {
  const { t } = useLang();
  return (
    <div className="state-box">
      <h1>{t('notFoundTitle')}</h1>
      <p className="subtitle">{t('notFoundText')}</p>
      <div className="state-actions">
        <a className="pill active" href="/">
          {t('backHome')}
        </a>
      </div>
    </div>
  );
}
