/**
 * Rotational refresh: instead of re-downloading ALL clubs every week (which
 * swimrankings rate-limits with 502s after ~95 files), delete just the N
 * "stalest" clubs' downloaded files. The scraper (which resumes/skips existing
 * files) then re-downloads only those N, keeping each run small and under the
 * rate limit. All clubs cycle through over a few weeks.
 *
 * Staleness = oldest download timestamp; clubs missing files go first.
 * Batch size: env REFRESH_BATCH (default 20).
 *
 * Run inside refresh.bat, BEFORE scrape-cdp.js.
 */
const fs = require('fs');
const path = require('path');

const N = Number(process.env.REFRESH_BATCH || 20);
const CLUBS = JSON.parse(fs.readFileSync(path.join(__dirname, 'clubs.json'), 'utf8'));
const DL = path.join(__dirname, 'downloads');
fs.mkdirSync(DL, { recursive: true });

const all = fs.readdirSync(DL);
const clubFiles = (code) => all.filter((f) => f.startsWith(`POR-${code}_`));

const info = CLUBS.map((c) => {
  const files = clubFiles(c.code);
  const mtime = files.length ? Math.max(...files.map((f) => fs.statSync(path.join(DL, f)).mtimeMs)) : 0;
  return { code: c.code, count: files.length, mtime };
});

// Incomplete/missing clubs (count < 4) are treated as maximally stale (mtime 0),
// then the oldest-downloaded complete clubs.
info.sort((a, b) => (a.count < 4 ? 0 : a.mtime) - (b.count < 4 ? 0 : b.mtime));

const selected = info.slice(0, N);
let deleted = 0;
for (const s of selected) {
  for (const f of clubFiles(s.code)) {
    fs.unlinkSync(path.join(DL, f));
    deleted++;
  }
}

console.log(
  `Rotational refresh: re-downloading ${selected.length} stalest club(s) ` +
    `(${deleted} files removed): ${selected.map((s) => s.code).join(', ')}`
);
console.log(`(Batch size ${N} — set REFRESH_BATCH to change. The rest keep their existing data.)`);
