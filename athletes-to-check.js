// Builds artifacts/athletes-to-check.md: a checklist of relay athletes still shown abbreviated,
// with candidate full names and a link to each athlete's page. Uses ONLY local files
// (downloads/, athletes.json, artifacts/unresolved-athletes.json) — it makes no request to the site.
// parse.js runs it at the end; you can also run it alone: node athletes-to-check.js
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const ROOT = __dirname;
const OUT = path.join(ROOT, 'artifacts', 'athletes-to-check.md');
const DL = path.join(ROOT, 'downloads');

const fold = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const fullKey = (full) => { const i = full.indexOf(','); if (i < 0) return null; const s = fold(full.slice(0, i)), g = fold(full.slice(i + 1)); return s && g ? `${s} ${g[0]}` : null; };
const shortKey = (short) => { const t = fold(short).replace(/\./g, ' ').split(' ').filter(Boolean); return t.length >= 2 ? `${t.slice(0, -1).join(' ')} ${t[t.length - 1][0]}` : null; };
const iso = (v) => v instanceof Date && !isNaN(v) ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : null;
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const relayDate = (s) => { const m = String(s || '').match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})/); return m ? `${m[3]}-${String(MON[m[2].toLowerCase()]).padStart(2, '0')}-${m[1].padStart(2, '0')}` : null; };

const unresolved = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, 'artifacts', 'unresolved-athletes.json'), 'utf8')).map((x) => String(x.id)));
const cache = JSON.parse(fs.readFileSync(path.join(ROOT, 'athletes.json'), 'utf8'));

const groups = {};
for (const fn of fs.readdirSync(DL).filter((f) => /^POR-.+_(LCM|SCM)_(Men|Women)\.xlsx$/i.test(f))) {
  const m = fn.match(/^POR-(.+)_(LCM|SCM)_(Men|Women)\.xlsx$/i);
  const key = `${m[1]}_${m[3].toLowerCase()}`;
  const g = (groups[key] ||= { code: m[1], gender: m[3].toLowerCase() === 'men' ? 'M' : 'F', club: m[1], pool: new Map(), swims: new Map(), apps: new Map() });
  const wb = XLSX.readFile(path.join(DL, fn), { cellDates: true });
  for (const sn of wb.SheetNames) {
    if (/top results/i.test(sn) || (!/lap/i.test(sn) && /x/i.test(sn.replace(/\d+m/g, '')))) continue; // Lap sheets count, like in parse.js
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: true, cellDates: true, defval: null });
    const head = rows[1] || [];
    const iN = head.indexOf('FULLNAME'), iD = head.indexOf('MEETDATE'), iC = head.indexOf('MEETCITY'), iCl = head.indexOf('CLUBNAME');
    if (iN < 0) continue;
    for (const r of rows.slice(2)) {
      const nm = r[iN]; if (!nm) continue;
      if (iCl >= 0 && r[iCl]) g.club = r[iCl];
      const k = fullKey(nm); if (!k) continue;
      (g.pool.get(k) || g.pool.set(k, new Set()).get(k)).add(nm);
      const d = iso(r[iD]);
      if (d) (g.swims.get(fold(nm)) || g.swims.set(fold(nm), new Set()).get(fold(nm))).add(`${d}|${fold(r[iC])}`);
    }
  }
  const rf = path.join(DL, fn.replace(/\.xlsx$/i, '.relays.json'));
  if (fs.existsSync(rf)) {
    for (const ev of JSON.parse(fs.readFileSync(rf, 'utf8')).events || []) for (const row of ev.rows || []) {
      const d = relayDate(row.date), c = fold(row.city);
      for (const a of row.athletes || []) {
        if (!a.id) continue;
        const e = g.apps.get(String(a.id)) || g.apps.set(String(a.id), { short: a.name, meets: new Set(), cities: new Set(), dates: [], n: 0 }).get(String(a.id));
        e.n++; if (d) { e.meets.add(`${d}|${c}`); e.dates.push(d); } if (row.city) e.cities.add(row.city);
      }
    }
  }
}

const byClub = new Map();
let total = 0;
for (const g of Object.values(groups)) {
  for (const [id, e] of g.apps) {
    if (!unresolved.has(id) || cache[id]) continue;
    const cm = new Map();
    for (const c of g.pool.get(shortKey(e.short)) || []) { const f = fold(c); if (!cm.has(f) || /[^\x00-\x7f]/.test(c)) cm.set(f, c); }
    const cands = [...cm.values()].map((c) => ({ c, n: [...e.meets].filter((m) => (g.swims.get(fold(c)) || new Set()).has(m)).length })).sort((a, b) => b.n - a.n);
    e.dates.sort();
    const label = `${g.club} (${g.gender === 'M' ? 'masc.' : 'fem.'})`;
    (byClub.get(label) || byClub.set(label, []).get(label)).push({ id, short: e.short, n: e.n, from: e.dates[0], to: e.dates[e.dates.length - 1], cities: [...e.cities].slice(0, 3), cands });
    total++;
  }
}

const lines = [];
lines.push('# Atletas de estafetas ainda abreviados', '');
lines.push(`${total} casos, gerados só a partir dos ficheiros já descarregados (nenhum pedido ao site).`, '');
lines.push('Como usar: para cada atleta, o **id** é um link para a página dele no swimrankings.net (abre só os que precisares). ' +
  'Em **Candidatos**, o número entre parênteses é quantas competições (data + cidade) a candidata partilha com as estafetas do atleta. ' +
  'Quando souberes o nome, copia a linha da última coluna para `athletes.json`.', '');
const clubs = [...byClub.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'pt'));
for (const [label, rows] of clubs) {
  lines.push(`## ${label} — ${rows.length}`, '');
  lines.push('| Atleta | Id (página) | Estafetas | Período | Cidades | Candidatos (competições em comum) | Linha para o athletes.json |');
  lines.push('|---|---|---|---|---|---|---|');
  rows.sort((a, b) => b.n - a.n);
  for (const r of rows) {
    const cand = r.cands.length ? r.cands.map((x) => `${x.c} (${x.n})`).join('; ') : '_sem provas individuais no clube_';
    const per = r.from ? (r.from.slice(0, 4) === r.to.slice(0, 4) ? r.from.slice(0, 4) : `${r.from.slice(0, 4)}–${r.to.slice(0, 4)}`) : '';
    lines.push(`| ${r.short} | [${r.id}](https://www.swimrankings.net/index.php?page=athleteDetail&athleteId=${r.id}) | ${r.n} | ${per} | ${r.cities.join(', ')} | ${cand} | \`"${r.id}": "",\` |`);
  }
  lines.push('');
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, lines.join('\n'));
console.log('rows:', total, 'clubs:', clubs.length, 'with 1 candidate listed:', [...byClub.values()].flat().filter((r) => r.cands.length === 1).length,
  'no candidates:', [...byClub.values()].flat().filter((r) => r.cands.length === 0).length);
