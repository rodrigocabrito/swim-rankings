/**
 * Parser: turns the downloaded swimrankings .xlsx files into clean JSON.
 *
 * Input:  downloads/POR-<CODE>_<COURSE>_<GENDER>.xlsx  (one club x course x gender)
 * Output: parsed/<CODE>_<COURSE>_<GENDER>.json         (top 10 per event)
 *         parsed/index.json                            (summary for site nav / Firestore)
 *
 * Relay athletes + splits (not in the Excel) come from the optional
 *   downloads/POR-<CODE>_<COURSE>_<GENDER>.relays.json   (scraped from the relay view)
 * and are merged into the relay events (see mergeRelays).
 *
 * Each input sheet = one event. Rows are pre-sorted by PLACE, so "top 10" = first 10.
 * No browser / network here — pure transformation, runs on the files already on disk.
 */

const XLSX = require('xlsx');
const fs = require('fs');
const path = require('path');
const { checkXlsxContents } = require('./check-download');

const DL_DIR = path.join(__dirname, 'downloads');
// athleteId -> full name, filled by `node scrape-cdp.js --athletes` for relay swimmers
// that can't be resolved from the individual rankings. Permanent (never wiped).
const ATHLETES_FILE = path.join(__dirname, 'athletes.json');
const UNRESOLVED_FILE = path.join(__dirname, 'artifacts', 'unresolved-athletes.json');
let athleteCache = {};
try { athleteCache = JSON.parse(fs.readFileSync(ATHLETES_FILE, 'utf8')); } catch {}
const unresolved = new Map(); // athleteId -> abbreviated name still shown on the site
const nameById = new Map(); // athleteId -> full name found in ANY club (same id = same person), reused where that club alone can't tell
const inferred = new Map(); // athleteId -> { short, name, meets, candidates } deduced from meets (not confirmed)
const OUT_DIR = path.join(__dirname, 'parsed');
const HOF_DIR = path.join(OUT_DIR, 'hof');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(HOF_DIR, { recursive: true });

const STROKE_ORDER = ['Liv', 'Cos', 'Bru', 'Mar', 'Est'];

// Clean club display names come from the config we control, not the messy sheet title.
const CLUB_NAMES = Object.fromEntries(
  JSON.parse(fs.readFileSync(path.join(__dirname, 'clubs.json'), 'utf8')).map((c) => [c.code, c.name])
);

const TOP_N = 10;

// Portuguese stroke names for the four codes + medley.
const STROKE_NAMES = {
  Liv: 'Livre',
  Cos: 'Costas',
  Bru: 'Bruços',
  Mar: 'Mariposa',
  Est: 'Estilos',
};

const log = (...a) => console.log(...a);

// POR-CFB_LCM_Men.xlsx -> { code:'CFB', course:'LCM', gender:'M' }
function parseFileName(fn) {
  const m = fn.match(/^POR-(.+)_(LCM|SCM)_(Men|Women)\.xlsx$/i);
  if (!m) return null;
  return {
    code: m[1],
    course: m[2].toUpperCase(),
    gender: m[3].toLowerCase() === 'men' ? 'M' : 'F',
  };
}

// Event kind from the sheet name.
function classifyEvent(sheetName) {
  const s = sheetName.toLowerCase();
  if (s.includes('lap')) return 'split'; // e.g. "50m Liv Lap" — passage/split times
  if (s.includes('x')) return 'relay';   // e.g. "4 x 100m Liv"
  return 'individual';
}

function toISODate(v) {
  // Use LOCAL components — SheetJS dates are at local midnight, so toISOString()
  // (UTC) would shift the day back by one in timezones ahead of UTC.
  if (v instanceof Date && !isNaN(v)) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return null;
}
function toYear(v) {
  if (v instanceof Date && !isNaN(v)) return v.getFullYear();
  return null;
}
function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return isNaN(n) ? null : n;
}

function parseSheet(ws, sheetName) {
  // header:1 -> array of arrays. Row 0 = club title, Row 1 = header, Row 2+ = data.
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, cellDates: true, defval: null });
  if (rows.length < 3) return null;

  const header = rows[1].map((h) => (h == null ? '' : String(h).trim()));
  const col = {};
  header.forEach((h, i) => (col[h] = i));
  const get = (row, name) => (col[name] != null ? row[col[name]] : null);

  const dataRows = rows.slice(2).filter((r) => r && r.some((c) => c != null));
  const top = dataRows.slice(0, TOP_N);
  if (top.length === 0) return null;
  const allNames = dataRows.map((r) => get(r, 'FULLNAME')).filter(Boolean); // whole sheet, not just top 10
  const allSwims = dataRows // [name, ISO date, city] of every row, for relay name inference
    .map((r) => [get(r, 'FULLNAME'), toISODate(get(r, 'MEETDATE')), get(r, 'MEETCITY')])
    .filter((x) => x[0] && x[1] && x[2]);

  const type = classifyEvent(sheetName);
  const first = top[0];

  const swimmers = top.map((r) => ({
    rank: num(get(r, 'PLACE')),
    name: get(r, 'FULLNAME') || null,
    birthYear: toYear(get(r, 'BIRTHDATE')),
    nation: get(r, 'NATION') || null,
    time: get(r, 'SWIMTIME') != null ? String(get(r, 'SWIMTIME')) : null,
    timeSeconds: num(get(r, 'SWIMTIME_N')),
    points: num(get(r, 'PTS_FINA')),
    rudolphPoints: num(get(r, 'PTS_RUDOLPH')),
    meetDate: toISODate(get(r, 'MEETDATE')),
    meetCity: get(r, 'MEETCITY') || null,
    meetName: get(r, 'MEETNAME') || null,
  }));

  // swimrankings numbers tied times 4, 5 (by order in the file). Equal times share a
  // place instead: 1, 2, 3, 4, 4, 6 (standard competition ranking).
  swimmers.forEach((sw, i) => {
    const prev = swimmers[i - 1];
    const same =
      prev &&
      (sw.timeSeconds != null && prev.timeSeconds != null
        ? Math.round(sw.timeSeconds * 100) === Math.round(prev.timeSeconds * 100)
        : sw.time != null && sw.time === prev.time);
    sw.rank = same ? prev.rank : (sw.rank ?? i + 1);
  });

  return {
    sheet: sheetName,
    distance: get(first, 'DISTANCE') != null ? String(get(first, 'DISTANCE')) : null,
    stroke: get(first, 'STROKE') || null,
    strokeName: STROKE_NAMES[get(first, 'STROKE')] || get(first, 'STROKE') || null,
    type,
    swimmers,
    _names: allNames, // internal; stripped before writing
    _swims: allSwims, // internal; stripped before writing
  };
}

// ---- Relay athletes + splits ------------------------------------------------
// "1:15.71" / "24.32" <-> hundredths of a second
function toCs(t) {
  const m = String(t || '').trim().match(/^(?:(\d+):)?(\d+)\.(\d\d)/);
  return m ? (Number(m[1] || 0) * 60 + Number(m[2])) * 100 + Number(m[3]) : null;
}
function fromCs(cs) {
  const m = Math.floor(cs / 6000);
  const r = cs - m * 6000;
  const sec = String(Math.floor(r / 100)).padStart(m ? 2 : 1, '0');
  const c = String(r % 100).padStart(2, '0');
  return m ? `${m}:${sec}.${c}` : `${sec}.${c}`;
}
// "4 x 50m Livres" -> "4x50mliv" (same key as the Excel sheet "4 x 50m Liv")
const relayKey = (t) => String(t).toLowerCase().replace(/\s+/g, '').replace(/^(\d+x\d+m)(\w{3})\w*$/, '$1$2');

// Spelling variants of one person ("Sónia" / "Sonia") count as one candidate.
function uniqueByFold(set) {
  const m = new Map();
  for (const c of set || []) {
    const f = fold(c);
    if (!m.has(f) || /[^\x00-\x7f]/.test(c)) m.set(f, c); // prefer the accented spelling
  }
  return [...m.values()];
}
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function relayMeetKey(date, city) { // "26 Jul 2018" + "Oeiras" -> "2018-07-26|oeiras"
  const m = String(date || '').match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})/);
  if (!m || !MON[m[2].toLowerCase()] || !city) return null;
  return `${m[3]}-${String(MON[m[2].toLowerCase()]).padStart(2, '0')}-${m[1].padStart(2, '0')}|${fold(city)}`;
}
// Inference from meets, used only when the athlete's own page is not cached and
// the abbreviation fits 2+ swimmers. A candidate who swam an individual event at
// the same meet (date + city) as the athlete's relays is probably the one. Accepted
// only when exactly ONE candidate has such evidence and it covers >= MIN_INFER_MEETS
// different meets (offline test on 263 known athletes: 62/62 correct at 2, 139/141 at 1).
const MIN_INFER_MEETS = 2;
function inferName(cands, meets, swims) {
  if (!meets || !swims) return null;
  const scored = cands
    .map((c) => ({ name: c, n: [...meets].filter((m) => (swims.get(fold(c)) || new Set()).has(m)).length }))
    .filter((x) => x.n > 0);
  return scored.length === 1 && scored[0].n >= MIN_INFER_MEETS ? scored[0] : null;
}

// Relay athletes come abbreviated ("Padrela J."). Resolve them to the full name
// ("PADRELA, Joao Esteves") using the names in the same club+gender's individual
// rankings: same surname + first initial. Ambiguous or unknown -> keep the short name.
const fold = (x) =>
  String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
function fullNameKey(full) {
  const i = full.indexOf(',');
  if (i < 0) return null;
  const sur = fold(full.slice(0, i));
  const giv = fold(full.slice(i + 1));
  return sur && giv ? `${sur} ${giv[0]}` : null;
}
function shortNameKey(short) {
  const tok = fold(short).replace(/\./g, ' ').split(' ').filter(Boolean);
  return tok.length >= 2 ? `${tok.slice(0, -1).join(' ')} ${tok[tok.length - 1][0]}` : null;
}

// One scraped relay row -> athletes with their leg time and 50m laps. Splits are
// looked up by DISTANCE: older results only have a few (e.g. 50m, 100m, 200m, 800m),
// so a leg time needs the cumulative time at both its start and end distance, and
// the 50m laps need every 50m split of the leg. Anything missing is simply left out.
function buildRelayAthletes(row, resolveName) {
  const nAth = row.athletes.length;
  const cum = new Map(); // distance (m) -> cumulative time in hundredths
  for (const x of row.splits || []) {
    const d = parseInt(x.dist, 10);
    const c = toCs(x.cum);
    if (d > 0 && c != null) cum.set(d, c);
  }
  const total = cum.size ? Math.max(...cum.keys()) : 0;
  const legDist = nAth && total % nAth === 0 ? total / nAth : 0;
  cum.set(0, 0);
  return row.athletes.map((a, i) => {
    const out = { name: resolveName(a.name, a.id), id: a.id };
    if (legDist) {
      const from = i * legDist;
      const to = (i + 1) * legDist;
      if (cum.has(from) && cum.has(to)) out.leg = fromCs(cum.get(to) - cum.get(from));
      if (legDist > 50) {
        const laps = [];
        for (let d = from + 50; d <= to; d += 50) {
          if (!cum.has(d) || !cum.has(d - 50)) break;
          laps.push(fromCs(cum.get(d) - cum.get(d - 50)));
        }
        if (laps.length === legDist / 50) out.laps = laps;
      }
    }
    return out;
  });
}

// Attach athletes/legs to the Excel's relay rows. Rows are matched by time
// (same order in both sources); anything that doesn't match is left as-is.
function mergeRelays(events, relaysFile, pool, ctx = {}) {
  let matched = 0, total = 0, resolved = 0, names = 0;
  const resolveName = (short, id) => {
    names++;
    // 1) the athlete's own page (cache from --athletes), exact; 2) same club's individual rankings.
    if (id && athleteCache[id]) {
      resolved++;
      return athleteCache[id];
    }
    const cands = uniqueByFold(pool && pool.get(shortNameKey(short)));
    if (cands.length === 1) {
      resolved++;
      if (id) nameById.set(String(id), cands[0]);
      return cands[0];
    }
    if (cands.length > 1 && id) {
      const inf = inferName(cands, ctx.meets && ctx.meets.get(String(id)), ctx.swims);
      if (inf) {
        resolved++;
        inferred.set(String(id), { short, name: inf.name, meets: inf.n, candidates: cands.length });
        nameById.set(String(id), inf.name);
        return inf.name;
      }
    }
    // 3) the same athleteId was resolved in another club/gender (relays for two clubs).
    if (id && nameById.has(String(id))) {
      resolved++;
      return nameById.get(String(id));
    }
    if (id) unresolved.set(String(id), short);
    return short;
  };
  const byKey = new Map((relaysFile.events || []).map((e) => [relayKey(e.title), e]));
  for (const ev of events) {
    if (ev.type !== 'relay') continue;
    const src = byKey.get(relayKey(ev.sheet));
    total += ev.swimmers.length;
    if (!src) continue;
    const used = new Set();
    ev.swimmers.forEach((sw, i) => {
      const t = toCs(sw.time);
      const ok = (j) => !used.has(j) && src.rows[j] && toCs(src.rows[j].time) === t;
      const j = ok(i) ? i : src.rows.findIndex((_, x) => ok(x));
      if (t == null || j < 0) return;
      used.add(j);
      sw.athletes = buildRelayAthletes(src.rows[j], resolveName);
      matched++;
    });
  }
  return { matched, total, resolved, names };
}

// Reports cities never seen before, so new FOREIGN cities can be tagged in
// web/lib/cities.js. Keeps a committed ledger (known-cities.json); anything not
// in it is "new". Cross-checks the web map to say which new ones still need a code.
function detectNewCities(allCities) {
  const LEDGER = path.join(__dirname, 'known-cities.json');
  let known = [];
  try {
    known = JSON.parse(fs.readFileSync(LEDGER, 'utf8'));
  } catch {}

  const current = [...allCities].sort((a, b) => a.localeCompare(b, 'pt'));

  // First run: silently establish the baseline (already reflected in cities.js).
  if (known.length === 0) {
    fs.writeFileSync(LEDGER, JSON.stringify(current, null, 2) + '\n');
    log(`\n🌍 Seeded known-cities baseline with ${current.length} cities.`);
    return;
  }

  const knownSet = new Set(known);
  const newOnes = current.filter((c) => !knownSet.has(c));

  // Which cities already have a country code in the web app's cities.js?
  const classified = new Set();
  try {
    const txt = fs.readFileSync(path.join(__dirname, 'web', 'lib', 'cities.js'), 'utf8');
    const re = /(?:'([^']+)'|([A-Za-z][\w.]*))\s*:\s*'[A-Z]{3}'/g;
    let m;
    while ((m = re.exec(txt))) classified.add(m[1] || m[2]);
  } catch {}

  if (newOnes.length === 0) {
    log('\n🌍 No new cities this sync.');
  } else {
    log(`\n🌍 ${newOnes.length} NEW cit${newOnes.length === 1 ? 'y' : 'ies'} this sync — check if any are foreign:`);
    for (const c of newOnes) {
      const tag = classified.has(c)
        ? 'already tagged ✅'
        : '❓ if foreign, add to web/lib/cities.js';
      log(`   • ${c}  →  ${tag}`);
    }
  }

  const merged = [...new Set([...known, ...current])].sort((a, b) => a.localeCompare(b, 'pt'));
  fs.writeFileSync(LEDGER, JSON.stringify(merged, null, 2) + '\n');
}

// Rank a set of athlete records. Never ties. Order: place-points (desc), then average
// place (asc), then who has more 1st places, then more 2nd places, ... up to 10th;
// only if all of that is identical does the name decide. Returns top 10.
function rankList(records) {
  const rows = Object.values(records)
    .filter((r) => r.points > 0)
    .map((r) => {
      const counts = Array(TOP_N).fill(0); // counts[0] = number of 1st places, ...
      for (const p of r.ranks) if (p >= 1 && p <= TOP_N) counts[p - 1]++;
      const avg = r.ranks.length ? r.ranks.reduce((a, b) => a + b, 0) / r.ranks.length : 99;
      return {
        counts,
        avg,
        name: r.name,
        birthYear: r.birthYear ?? null,
        points: r.points,
        events: r.ranks.length,
        avgRank: r.ranks.length ? Math.round(avg * 100) / 100 : null,
      };
    });
  rows.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (a.avg !== b.avg) return a.avg - b.avg;
    for (let i = 0; i < TOP_N; i++) if (a.counts[i] !== b.counts[i]) return b.counts[i] - a.counts[i];
    return a.name.localeCompare(b.name, 'pt');
  });
  return rows.slice(0, TOP_N).map(({ counts, avg, ...r }, i) => ({ rank: i + 1, ...r }));
}

// Build a club+gender Hall of Fame from accumulated place-points.
// acc.byStroke[stroke][name] = { name, birthYear, points, ranks[] }.
function buildHof(acc, generatedAt) {
  const overall = {};
  const strokes = {};
  for (const stroke of STROKE_ORDER) {
    const bs = acc.byStroke[stroke] || {};
    strokes[stroke] = rankList(bs);
    for (const rec of Object.values(bs)) {
      const o = (overall[rec.name] ||= { name: rec.name, birthYear: rec.birthYear, points: 0, ranks: [] });
      o.points += rec.points;
      o.ranks.push(...rec.ranks);
      if (o.birthYear == null && rec.birthYear != null) o.birthYear = rec.birthYear;
    }
  }
  return {
    club: acc.club,
    gender: acc.gender,
    generatedAt,
    overall: rankList(overall),
    strokes,
  };
}

// Add an individual event's top-10 into the club+gender place-points accumulator.
function accumulateHof(acc, ev) {
  const bs = (acc.byStroke[ev.stroke] ||= {});
  ev.swimmers.forEach((s, i) => {
    const rank = s.rank || i + 1;
    const pts = 11 - rank; // 1st = 10 ... 10th = 1
    if (pts <= 0 || !s.name) return;
    const rec = (bs[s.name] ||= { name: s.name, birthYear: s.birthYear ?? null, points: 0, ranks: [] });
    rec.points += pts;
    rec.ranks.push(rank);
    if (rec.birthYear == null && s.birthYear != null) rec.birthYear = s.birthYear;
  });
}

function main() {
  const files = fs
    .readdirSync(DL_DIR)
    .filter((f) => /^POR-.+_(LCM|SCM)_(Men|Women)\.xlsx$/i.test(f));

  if (files.length === 0) {
    log('No downloaded files found in', DL_DIR);
    return;
  }

  // Files whose rows are for another course/gender than their name says (the site once
  // served the LCM export for an SCM request) are NOT parsed — that would publish the
  // wrong times — but they no longer stop the run: everything else is parsed, parsed/ keeps
  // that file's last good output, and a warning is printed at the very end.
  const wrong = new Map(); // file name -> reason
  for (const fn of files) {
    const meta = parseFileName(fn);
    const bad = meta && checkXlsxContents(path.join(DL_DIR, fn), meta.course, meta.gender);
    if (bad) wrong.set(fn, bad);
  }

  const index = { generatedAt: new Date().toISOString(), clubs: {} };
  let totalEvents = 0;
  const allCities = new Set();
  const hof = {}; // `${code}_${gender}` -> { club, gender, byStroke }
  const pools = {}; // `${code}_${gender}` -> Map(shortKey -> Set(fullName)), for relay athlete names
  const swimsBy = {}; // `${code}_${gender}` -> Map(fold(fullName) -> Set('date|city')), meet evidence
  const pending = []; // files written after the loop (relay merge needs the pools of both courses)

  for (const fn of files) {
    const meta = parseFileName(fn);
    if (!meta) {
      log('  skip (bad name):', fn);
      continue;
    }
    if (wrong.has(fn)) {
      // Keep this club/course in the site index using its last good output, if there is one.
      const prev = path.join(OUT_DIR, `${meta.code}_${meta.course}_${meta.gender}.json`);
      if (fs.existsSync(prev)) {
        try {
          const old = JSON.parse(fs.readFileSync(prev, 'utf8'));
          index.clubs[meta.code] = index.clubs[meta.code] || { code: meta.code, name: (old.club && old.club.name) || meta.code, files: [] };
          index.clubs[meta.code].files.push({ course: meta.course, gender: meta.gender, events: old.eventCount || 0, file: path.basename(prev) });
        } catch (e) { /* unreadable previous output: leave it out */ }
      }
      continue;
    }
    const wb = XLSX.readFile(path.join(DL_DIR, fn), { cellDates: true });
    const events = [];
    let clubName = meta.code;

    for (const sheetName of wb.SheetNames) {
      if (sheetName.toLowerCase().includes('top results')) continue; // summary sheet
      const parsed = parseSheet(wb.Sheets[sheetName], sheetName);
      if (!parsed) continue;
      for (const s of parsed.swimmers) if (s.meetCity) allCities.add(s.meetCity);
      if (parsed.type !== 'relay') {
        const pool = (pools[`${meta.code}_${meta.gender}`] ||= new Map());
        for (const nm of parsed._names) {
          const k = fullNameKey(nm);
          if (k) (pool.get(k) || pool.set(k, new Set()).get(k)).add(nm);
        }
      }
      if (parsed.type !== 'relay') {
        const sm = (swimsBy[`${meta.code}_${meta.gender}`] ||= new Map());
        for (const [nm, d, c] of parsed._swims) {
          const k = fold(nm);
          (sm.get(k) || sm.set(k, new Set()).get(k)).add(`${d}|${fold(c)}`);
        }
      }
      delete parsed._names;
      delete parsed._swims;
      events.push(parsed);
    }

    // Clean display name from our config; fall back to the sheet title row.
    if (CLUB_NAMES[meta.code]) {
      clubName = CLUB_NAMES[meta.code];
    } else {
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const titleRow = XLSX.utils.sheet_to_json(firstSheet, { header: 1, raw: false })[0];
      if (titleRow && titleRow[0]) clubName = String(titleRow[0]).trim();
    }

    const out = {
      club: { code: meta.code, name: clubName },
      course: meta.course,
      gender: meta.gender,
      generatedAt: index.generatedAt,
      eventCount: events.length,
      events,
    };
    const outName = `${meta.code}_${meta.course}_${meta.gender}.json`;
    pending.push({ fn, outName, out, hkey: `${meta.code}_${meta.gender}` });
    totalEvents += events.length;

    // Accumulate Hall of Fame place-points (individual events, combining LCM+SCM).
    const hkey = `${meta.code}_${meta.gender}`;
    const acc = (hof[hkey] ||= { club: { code: meta.code, name: clubName }, gender: meta.gender, byStroke: {} });
    acc.club.name = clubName;
    for (const ev of events) if (ev.type === 'individual') accumulateHof(acc, ev);

    // Build index.
    const ck = meta.code;
    index.clubs[ck] = index.clubs[ck] || { code: meta.code, name: clubName, files: [] };
    index.clubs[ck].name = clubName;
    index.clubs[ck].files.push({ course: meta.course, gender: meta.gender, events: events.length, file: outName });
  }

  // Merge relay athletes + splits (optional; scraped separately), then write the files.
  let relayRows = 0, relayMatched = 0, namesAll = 0, namesFull = 0;
  // Pre-pass: every meet (date|city) each relay athlete id appears at, per club+gender (LCM + SCM).
  const relayData = {}, meetsBy = {};
  for (const { fn, hkey } of pending) {
    const rp = path.join(DL_DIR, fn.replace(/\.xlsx$/i, '.relays.json'));
    if (!fs.existsSync(rp)) continue;
    try {
      relayData[fn] = JSON.parse(fs.readFileSync(rp, 'utf8'));
    } catch { continue; }
    const mm = (meetsBy[hkey] ||= new Map());
    for (const ev of relayData[fn].events || []) for (const row of ev.rows || []) {
      const mk = relayMeetKey(row.date, row.city);
      if (!mk) continue;
      for (const a of row.athletes || []) {
        if (!a.id) continue;
        (mm.get(String(a.id)) || mm.set(String(a.id), new Set()).get(String(a.id))).add(mk);
      }
    }
  }
  // Pass 1 (dry run): learn which athleteIds resolve in some club, so a club that can't
  // tell by itself can reuse the name. Pass 2 below does the real merge and writes.
  for (const { fn, out, hkey } of pending) {
    if (!relayData[fn]) continue;
    try { mergeRelays(out.events, relayData[fn], pools[hkey], { meets: meetsBy[hkey], swims: swimsBy[hkey] }); } catch {}
  }
  unresolved.clear();
  inferred.clear();
  for (const { fn, outName, out, hkey } of pending) {
    let relayNote = '';
    if (relayData[fn]) {
      try {
        const r = mergeRelays(out.events, relayData[fn], pools[hkey], { meets: meetsBy[hkey], swims: swimsBy[hkey] });
        relayRows += r.total; relayMatched += r.matched; namesAll += r.names; namesFull += r.resolved;
        relayNote = ` · relay athletes ${r.matched}/${r.total}`;
        if (r.matched < r.total) log(`  ⚠️  ${fn}: only ${r.matched}/${r.total} relay rows matched`);
      } catch (e) {
        log(`  ⚠️  ${fn}: could not read relays file (${e.message})`);
      }
    }
    fs.writeFileSync(path.join(OUT_DIR, outName), JSON.stringify(out, null, 2));
    log(`  ${outName.padEnd(22)} ${out.events.length} events, top-${TOP_N} each${relayNote}`);
  }
  if (relayRows) {
    log(`\nRelays: ${relayMatched}/${relayRows} rows matched; ${namesFull}/${namesAll} athlete names resolved to full names (rest stay abbreviated).`);
  }

  if (inferred.size) {
    log(`  ${inferred.size} relay athletes named by meet evidence (not confirmed on their page) — see artifacts/inferred-athletes.json`);
  }
  fs.mkdirSync(path.dirname(UNRESOLVED_FILE), { recursive: true });
  fs.writeFileSync(
    path.join(path.dirname(UNRESOLVED_FILE), 'inferred-athletes.json'),
    JSON.stringify([...inferred].map(([id, v]) => ({ id, ...v })), null, 2)
  );
  fs.writeFileSync(UNRESOLVED_FILE, JSON.stringify([...unresolved].map(([id, name]) => ({ id, name })), null, 2));
  if (unresolved.size) log(`  ${unresolved.size} relay athletes still abbreviated (ambiguous, kept as is) — see artifacts/athletes-to-check.md`);
  if (unresolved.size) {
    try { require('child_process').execFileSync(process.execPath, [path.join(__dirname, 'athletes-to-check.js')], { stdio: 'pipe' }); }
    catch (e) { log('  (could not write artifacts/athletes-to-check.md: ' + String(e.message).split('\n')[0] + ')'); }
  }

  fs.writeFileSync(path.join(OUT_DIR, 'index.json'), JSON.stringify(index, null, 2));
  log(`\nParsed ${files.length - wrong.size} files, ${Object.keys(index.clubs).length} clubs, ${totalEvents} events total.`);
  log('Output in parsed/');

  // Hall of Fame: one doc per club+gender (place-points, LCM+SCM combined).
  let hofCount = 0;
  for (const key of Object.keys(hof)) {
    fs.writeFileSync(path.join(HOF_DIR, `${key}.json`), JSON.stringify(buildHof(hof[key], index.generatedAt), null, 2));
    hofCount++;
  }
  log(`Hall of Fame: ${hofCount} club+gender docs in parsed/hof/`);

  detectNewCities(allCities);

  if (wrong.size) {
    log(`\n⚠️  ${wrong.size} downloaded file(s) hold the wrong course/gender and were NOT parsed:`);
    for (const [fn, why] of wrong) log(`   ${fn}: ${why}`);
    log('   Their last good output in parsed/ was kept as is, but the Hall of Fame docs of those clubs');
    log('   are built without them. Replace the files (recover.bat, or save the right Excel in downloads/)');
    log('   and run parse.js again.');
  }
}

main();
