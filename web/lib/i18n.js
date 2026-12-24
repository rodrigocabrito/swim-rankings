'use client';

import { createContext, useContext, useEffect, useState, useCallback } from 'react';

// Lightweight PT/EN switch: a dictionary + a React context. The pages are
// statically generated in Portuguese; the saved/browser language is applied
// right after hydration (so English visitors may see a brief flash of PT).

const DICT = {
  pt: {
    brand: 'Rankings de Natação',
    footer: 'Dados de swimrankings.net · Atualizado semanalmente',
    themeAria: 'Alternar modo claro/escuro',
    themeTitle: 'Alternar tema',
    langAria: 'Mudar idioma para inglês',
    langTitle: 'English',
    langLabel: 'EN',

    heroSubtitle: 'Top 10 por prova · Piscina longa (50m) e curta (25m) · Masculino e Feminino.',
    noClubsData: 'Ainda não há dados. Corre o scraper para carregar os clubes.',
    searchPlaceholder: 'Procurar clube por nome ou sigla…',
    searchAria: 'Procurar clube',
    noClubFound: (q) => `Nenhum clube encontrado para “${q}”.`,

    notFoundTitle: 'Página não encontrada',
    notFoundText: 'Não encontrámos o que procuravas.',
    backHome: 'Voltar ao início',
    errorTitle: 'Algo correu mal',
    errorText: 'Não foi possível carregar esta página. Pode ser um problema temporário de ligação aos dados.',
    retry: 'Tentar novamente',

    backAll: '← Todos os clubes',
    view: 'Ver',
    rankings: 'Rankings',
    hof: '🏆 Hall of Fame',
    pool: 'Piscina',
    LCM: 'Piscina Longa (50m)',
    SCM: 'Piscina Curta (25m)',
    gender: 'Género',
    M: 'Masculino',
    F: 'Feminino',
    style: 'Estilo',
    Liv: 'Livres',
    Cos: 'Costas',
    Bru: 'Bruços',
    Mar: 'Mariposa',
    Est: 'Estilos',
    Rel: 'Estafetas',
    Lap: 'Passagens',
    relayBadge: 'Estafeta',

    athlete: 'Atleta',
    name: 'Nome',
    team: 'Equipa',
    year: 'Ano',
    time: 'Tempo',
    fina: 'FINA',
    rudolph: 'Rudolph',
    date: 'Data',
    city: 'Cidade',
    pts: 'Pts',
    avg: 'Méd.',
    noData: 'Sem dados.',
    noDataCombo: 'Sem dados para esta combinação.',
    hofIntro:
      'Pontuação combinada (piscina longa + curta): 10 pts pelo 1.º lugar do clube em cada prova, até 1 pt pelo 10.º.',
    hofOverall: 'Geral — Todos os Estilos',
    newTag: 'NEW',
    newTitle: 'Tempo feito nos últimos 9 meses',
    showLegs: 'Ver atletas e parciais',
  },
  en: {
    brand: 'Swimming Rankings',
    footer: 'Data from swimrankings.net · Updated weekly',
    themeAria: 'Toggle light/dark mode',
    themeTitle: 'Toggle theme',
    langAria: 'Switch language to Portuguese',
    langTitle: 'Português',
    langLabel: 'PT',

    heroSubtitle: 'Top 10 per event · Long course (50m) and short course (25m) · Men and Women.',
    noClubsData: 'No data yet. Run the scraper to load the clubs.',
    searchPlaceholder: 'Search club by name or code…',
    searchAria: 'Search club',
    noClubFound: (q) => `No club found for “${q}”.`,

    notFoundTitle: 'Page not found',
    notFoundText: "We couldn't find what you were looking for.",
    backHome: 'Back to home',
    errorTitle: 'Something went wrong',
    errorText: 'This page could not be loaded. It may be a temporary problem connecting to the data.',
    retry: 'Try again',

    backAll: '← All clubs',
    view: 'View',
    rankings: 'Rankings',
    hof: '🏆 Hall of Fame',
    pool: 'Pool',
    LCM: 'Long Course (50m)',
    SCM: 'Short Course (25m)',
    gender: 'Gender',
    M: 'Men',
    F: 'Women',
    style: 'Stroke',
    Liv: 'Freestyle',
    Cos: 'Backstroke',
    Bru: 'Breaststroke',
    Mar: 'Butterfly',
    Est: 'Medley',
    Rel: 'Relays',
    Lap: 'Splits',
    relayBadge: 'Relay',

    athlete: 'Athlete',
    name: 'Name',
    team: 'Team',
    year: 'Year',
    time: 'Time',
    fina: 'FINA',
    rudolph: 'Rudolph',
    date: 'Date',
    city: 'City',
    pts: 'Pts',
    avg: 'Avg.',
    noData: 'No data.',
    noDataCombo: 'No data for this combination.',
    hofIntro:
      'Combined score (long + short course): 10 pts for the club’s 1st place in each event, down to 1 pt for 10th.',
    hofOverall: 'Overall — All Strokes',
    newTag: 'NEW',
    newTitle: 'Time set in the last 9 months',
    showLegs: 'Show athletes and splits',
  },
};

// Event sheet names come from the data in Portuguese ("100m Liv", "4 x 50m Est",
// "50m Liv Lap"); translate the stroke abbreviations when showing English.
const SHEET_EN = { Liv: 'Free', Cos: 'Back', Bru: 'Breast', Mar: 'Fly', Est: 'IM', Lap: 'Split' };

const LangContext = createContext({
  lang: 'pt',
  setLang: () => {},
  t: (k) => DICT.pt[k] ?? k,
  sheetName: (s) => s,
});

export function LangProvider({ children }) {
  const [lang, setLangState] = useState('pt');

  // After hydration: saved choice, else browser language.
  useEffect(() => {
    let l = null;
    try {
      l = localStorage.getItem('lang');
    } catch {}
    if (l !== 'pt' && l !== 'en') {
      l = (navigator.language || 'pt').toLowerCase().startsWith('pt') ? 'pt' : 'en';
    }
    setLangState(l);
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((l) => {
    setLangState(l);
    try {
      localStorage.setItem('lang', l);
    } catch {}
  }, []);

  const t = useCallback(
    (key, ...args) => {
      const v = DICT[lang][key] ?? DICT.pt[key] ?? key;
      return typeof v === 'function' ? v(...args) : v;
    },
    [lang]
  );

  const sheetName = useCallback(
    (sheet) =>
      lang === 'en' && sheet
        ? sheet.replace(/\b(Liv|Cos|Bru|Mar|Est|Lap)\b/g, (m) => SHEET_EN[m])
        : sheet,
    [lang]
  );

  return <LangContext.Provider value={{ lang, setLang, t, sheetName }}>{children}</LangContext.Provider>;
}

export const useLang = () => useContext(LangContext);
