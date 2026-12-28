'use client';

import { Fragment, useEffect, useState } from 'react';
import { formatCity } from '../../../lib/cities';
import ClubLogo from '../../ClubLogo';
import { useLang } from '../../../lib/i18n';

const COURSES = [
  { key: 'LCM', label: 'Piscina Longa (50m)' },
  { key: 'SCM', label: 'Piscina Curta (25m)' },
];
const GENDERS = [
  { key: 'M', label: 'Masculino' },
  { key: 'F', label: 'Feminino' },
];
const STROKES = [
  { key: 'Liv', label: 'Livres' },
  { key: 'Cos', label: 'Costas' },
  { key: 'Bru', label: 'Bruços' },
  { key: 'Mar', label: 'Mariposa' },
  { key: 'Est', label: 'Estilos' },
];
const RELAY = { key: 'Rel', label: 'Estafetas' };
const SPLITS = { key: 'Lap', label: 'Passagens' };
const STROKE_TABS = [...STROKES, RELAY, SPLITS];

const medalCls = (rank) => (rank >= 1 && rank <= 3 ? ` medal-${rank}` : '');
function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

// Swims from the last 9 months get a "NEW" label next to the time.
const RECENT_MONTHS = 9;
function recentCutoff() {
  const d = new Date();
  d.setMonth(d.getMonth() - RECENT_MONTHS);
  return d.toISOString().slice(0, 10);
}
const isRecent = (iso, cutoff) => !!iso && iso >= cutoff;

function HofTable({ title, rows, highlight }) {
  const { t } = useLang();
  return (
    <div className={`event${highlight ? ' hof-overall' : ''}`}>
      <div className="event-title">
        {highlight && <span className="badge">🏆</span>}
        {title}
      </div>
      {rows && rows.length ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th></th>
                <th>{t('athlete')}</th>
                <th className="c">{t('year')}</th>
                <th className="c">{t('pts')}</th>
                <th className="c">{t('avg')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className={`rank${medalCls(r.rank)}`}>{r.rank}</td>
                  <td>{r.name}</td>
                  <td className="c">{r.birthYear ?? ''}</td>
                  <td className="time c">{r.points}</td>
                  <td className="cell-meta c">{r.avgRank ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="empty">{t('noData')}</p>
      )}
    </div>
  );
}

// All filtering happens here in the browser — instant, no navigation or server reads.
export default function ClubView({ code, clubName, rankings, hof }) {
  const { t, sheetName } = useLang();
  const [view, setView] = useState('rankings');
  const [course, setCourse] = useState('LCM');
  const [gender, setGender] = useState('M');
  const [stroke, setStroke] = useState('Liv');
  const [openRows, setOpenRows] = useState({}); // relay rows expanded to show legs
  const toggleRow = (k) => setOpenRows((o) => ({ ...o, [k]: !o[k] }));

  // Read deep-link filters from the URL once (so shared links still work).
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get('view') === 'hof') setView('hof');
    if (COURSES.some((c) => c.key === p.get('course'))) setCourse(p.get('course'));
    if (GENDERS.some((g) => g.key === p.get('gender'))) setGender(p.get('gender'));
    if (STROKE_TABS.some((s) => s.key === p.get('stroke'))) setStroke(p.get('stroke'));
  }, []);

  // Keep the URL bar in sync WITHOUT navigating (shareable + back-button friendly).
  useEffect(() => {
    const p = new URLSearchParams();
    if (view === 'hof') {
      p.set('view', 'hof');
      p.set('gender', gender);
    } else {
      p.set('course', course);
      p.set('gender', gender);
      p.set('stroke', stroke);
    }
    window.history.replaceState(null, '', `/clube/${code}?${p.toString()}`);
  }, [view, course, gender, stroke, code]);

  const hofData = hof?.[gender] || null;
  const events = (rankings?.[course]?.[gender] || []).filter((e) =>
    stroke === 'Rel'
      ? e.type === 'relay'
      : stroke === 'Lap'
      ? e.type === 'split'
      : e.type === 'individual' && e.stroke === stroke
  );
  const isRelay = stroke === 'Rel';
  const cutoff = recentCutoff();
  const showRudolph = course === 'LCM';

  // pill as <a> (href for share/no-JS) but onClick sets state instantly.
  const Pill = ({ active, onPick, href, children }) => (
    <a
      className={`pill ${active ? 'active' : ''}`}
      href={href}
      onClick={(e) => {
        e.preventDefault();
        onPick();
      }}
    >
      {children}
    </a>
  );

  return (
    <>
      <a className="back" href="/">{t('backAll')}</a>
      <div className="club-header">
        <ClubLogo code={code} name={clubName} size={56} />
        <div>
          <h1>{clubName}</h1>
          <p className="subtitle">{code}</p>
        </div>
      </div>

      <div className="filters">
        <div className="filter-group">
          <span className="filter-label">{t('view')}</span>
          <div className="pills">
            <Pill active={view === 'rankings'} onPick={() => setView('rankings')} href={`/clube/${code}`}>
              {t('rankings')}
            </Pill>
            <Pill active={view === 'hof'} onPick={() => setView('hof')} href={`/clube/${code}?view=hof&gender=${gender}`}>
              {t('hof')}
            </Pill>
          </div>
        </div>
        {view === 'rankings' && (
          <div className="filter-group">
            <span className="filter-label">{t('pool')}</span>
            <div className="pills">
              {COURSES.map((c) => (
                <Pill key={c.key} active={c.key === course} onPick={() => setCourse(c.key)} href={`/clube/${code}?course=${c.key}&gender=${gender}&stroke=${stroke}`}>
                  {t(c.key)}
                </Pill>
              ))}
            </div>
          </div>
        )}
        <div className="filter-group">
          <span className="filter-label">{t('gender')}</span>
          <div className="pills">
            {GENDERS.map((g) => (
              <Pill key={g.key} active={g.key === gender} onPick={() => setGender(g.key)} href={`/clube/${code}?gender=${g.key}`}>
                {t(g.key)}
              </Pill>
            ))}
          </div>
        </div>
        {view === 'rankings' && (
          <div className="filter-group">
            <span className="filter-label">{t('style')}</span>
            <div className="pills">
              {STROKE_TABS.map((s) => (
                <Pill key={s.key} active={s.key === stroke} onPick={() => setStroke(s.key)} href={`/clube/${code}?course=${course}&gender=${gender}&stroke=${s.key}`}>
                  {t(s.key)}
                </Pill>
              ))}
            </div>
          </div>
        )}
      </div>

      {view === 'hof' ? (
        !hofData ? (
          <p className="empty">{t('noDataCombo')}</p>
        ) : (
          <>
            <p className="subtitle">{t('hofIntro')}</p>
            <HofTable title={t('hofOverall')} rows={hofData.overall} highlight />
            {STROKES.map((s) => (
              <HofTable key={s.key} title={t(s.key)} rows={hofData.strokes?.[s.key]} />
            ))}
          </>
        )
      ) : events.length === 0 ? (
        <p className="empty">{t('noDataCombo')}</p>
      ) : (
        events.map((ev) => (
          <div className="event" key={ev.sheet}>
            <div className="event-title">
              {sheetName(ev.sheet)}
              {ev.type === 'relay' && <span className="badge">{t('relayBadge')}</span>}
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th></th>
                    <th>{isRelay ? t('team') : t('name')}</th>
                    {!isRelay && <th className="c">{t('year')}</th>}
                    <th className="c time-col">{t('time')}</th>
                    <th className="c">{t('fina')}</th>
                    {showRudolph && <th className="c">{t('rudolph')}</th>}
                    <th className="c">{t('date')}</th>
                    <th className="c">{t('city')}</th>
                  </tr>
                </thead>
                <tbody>
                  {ev.swimmers.map((s, i) => {
                    const rowKey = `${ev.sheet}#${i}`;
                    const hasLegs = isRelay && s.athletes?.length > 0;
                    const open = hasLegs && !!openRows[rowKey];
                    return (
                    <Fragment key={i}>
                    <tr className={open ? 'relay-open' : undefined}>
                      <td className={`rank${medalCls(s.rank ?? i + 1)}`}>{s.rank ?? i + 1}</td>
                      <td>
                        {hasLegs ? (
                          <button
                            type="button"
                            className="relay-toggle"
                            onClick={() => toggleRow(rowKey)}
                            aria-expanded={open}
                            title={t('showLegs')}
                          >
                            <span className="relay-names">{s.athletes.map((a) => a.name).join(' · ')}</span>
                          </button>
                        ) : (
                          s.name
                        )}
                      </td>
                      {!isRelay && <td className="c">{s.birthYear ?? ''}</td>}
                      <td className="time time-col c">
                        <span className="time-wrap">
                          {s.time}
                          {isRecent(s.meetDate, cutoff) && (
                            <span className="recent-tag" title={t('newTitle')}>{t('newTag')}</span>
                          )}
                        </span>
                      </td>
                      <td className="c">{s.points ?? ''}</td>
                      {showRudolph && <td className="c">{s.rudolphPoints ?? ''}</td>}
                      <td className="cell-meta c">{fmtDate(s.meetDate)}</td>
                      <td className="cell-meta c">{formatCity(s.meetCity)}</td>
                    </tr>
                    {open && (
                      <tr className="relay-detail">
                        <td></td>
                        <td colSpan={showRudolph ? 6 : 5}>
                          <div className="legs">
                            {s.athletes.map((a, j) => (
                              <div className="leg" key={j}>
                                <span className="leg-n">{j + 1}</span>
                                <span className="leg-name">{a.name}</span>
                                <span className={a.leg ? 'leg-time' : 'leg-time none'}>{a.leg ?? '–'}</span>
                                <span className="leg-laps">
                                  {(a.laps || []).map((l, k) => (
                                    <span key={k}>{l}</span>
                                  ))}
                                </span>
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                    </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
    </>
  );
}
