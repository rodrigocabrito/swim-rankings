'use client';

import ThemeToggle from './ThemeToggle';
import { useLang } from '../lib/i18n';

export function SiteHeader() {
  const { lang, setLang, t } = useLang();
  return (
    <header className="site-header">
      <div className="header-inner">
        <a href="/" className="brand">{t('brand')}</a>
        <div className="header-actions">
          <button
            className="lang-toggle"
            onClick={() => setLang(lang === 'pt' ? 'en' : 'pt')}
            aria-label={t('langAria')}
            title={t('langTitle')}
          >
            {t('langLabel')}
          </button>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  const { t } = useLang();
  return <footer className="site-footer">{t('footer')}</footer>;
}

export function HomeHero() {
  const { t } = useLang();
  return (
    <div className="home-hero">
      <img src="/favicon-homepage.png" alt={t('brand')} className="home-logo home-logo--light" />
      <img src="/favicon-homepage-dark.png" alt={t('brand')} className="home-logo home-logo--dark" />
      <h1>{t('brand')}</h1>
      <p className="subtitle">{t('heroSubtitle')}</p>
    </div>
  );
}

export function NoClubsData() {
  const { t } = useLang();
  return <p className="empty">{t('noClubsData')}</p>;
}
