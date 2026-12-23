'use client';

import { useEffect, useState } from 'react';
import { useLang } from '../lib/i18n';

// Toggles data-theme on <html> and remembers the choice in localStorage.
// The initial theme is set by an inline script in layout.js (no flash on load).
export default function ThemeToggle() {
  const [theme, setTheme] = useState(null);
  const { t } = useLang();

  useEffect(() => {
    setTheme(document.documentElement.getAttribute('data-theme') || 'light');
  }, []);

  function toggle() {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem('theme', next);
    } catch {}
    setTheme(next);
  }

  return (
    <button
      className="theme-toggle"
      onClick={toggle}
      aria-label={t('themeAria')}
      title={t('themeTitle')}
      suppressHydrationWarning
    >
      {theme === 'dark' ? '☀️' : theme === 'light' ? '🌙' : ''}
    </button>
  );
}
