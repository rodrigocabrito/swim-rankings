'use client';

import { useState } from 'react';
import Link from 'next/link';
import ClubLogo from './ClubLogo';
import { useLang } from '../lib/i18n';

// Client-side searchable club grid. Receives the full list from the server
// component and filters it live as you type (by name or code).
export default function ClubList({ clubs }) {
  const [q, setQ] = useState('');
  const { t } = useLang();
  const query = q.trim().toLowerCase();
  const filtered = query
    ? clubs.filter(
        (c) => c.name.toLowerCase().includes(query) || c.code.toLowerCase().includes(query)
      )
    : clubs;

  return (
    <>
      <input
        className="search"
        type="search"
        placeholder={t('searchPlaceholder')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label={t('searchAria')}
        autoComplete="off"
      />

      {filtered.length === 0 ? (
        <p className="empty">{t('noClubFound', q)}</p>
      ) : (
        <div className="club-grid">
          {filtered.map((c) => (
            <Link key={c.code} className="club-card" href={`/clube/${c.code}`} prefetch={false}>
              <ClubLogo code={c.code} name={c.name} size={44} />
              <div className="club-card-text">
                <div className="code">{c.code}</div>
                <div className="name">{c.name}</div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
