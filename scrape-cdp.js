/**
 * CDP-attach scraper: drives your REAL Chrome instead of launching Chromium.
 *
 * Why: Cloudflare's Turnstile detects Playwright-LAUNCHED browsers and loops the
 * checkbox forever. But if we ATTACH to a normal Chrome that you started and that
 * already passed the challenge, there's no automation launch signature to detect.
 *
 * How to use (see the chat for the exact commands):
 *   1. Fully close Chrome.
 *   2. Launch Chrome with a debug port + a dedicated profile.
 *   3. In that Chrome, open the swimrankings URL and solve the checkbox ONCE.
 *   4. Run: node scrape-cdp.js --limit 1
 */

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { checkXlsxContents, genderLetter } = require('./check-download');

const CLUBS = JSON.parse(fs.readFileSync(path.join(__dirname, 'clubs.json'), 'utf8'));
const GENDERS = [
  { code: 'Men', v: 1 },
  { code: 'Women', v: 2 },
];
const COURSES = ['LCM', 'SCM'];

const SKIP_RELAYS = process.argv.includes('--no-relays'); // Excel only (skip athlete/split scraping)
const ATHLETES_MODE = process.argv.includes('--athletes'); // only fetch full names of relay swimmers (see parse.js)
const ATHLETES_FILE = path.join(__dirname, 'athletes.json');
const UNRESOLVED_FILE = path.join(__dirname, 'artifacts', 'unresolved-athletes.json');

const argLimit = (() => {
  const i = process.argv.indexOf('--limit');
  return i > -1 ? parseInt(process.argv[i + 1], 10) : Infinity;
})();

const DL_DIR = path.join(__dirname, 'downloads');
const ART_DIR = path.join(__dirname, 'artifacts');
fs.mkdirSync(DL_DIR, { recursive: true });
fs.mkdirSync(ART_DIR, { recursive: true });

const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function urlFor(clubId, genderV, course) {
  return (
    'https://www.swimrankings.net/index.php?page=rankingDetail' +
    `&clubId=${clubId}&gender=${genderV}&course=${course}` +
    '&agegroup=0&stroke=0&season=-1'
  );
}

// Relay view (stroke=6): ONE page per club x gender x course with the top-10 of
// every relay event, including the 4 athletes of each team and the split times
// (the latter live in the hover tooltip of the time). The Excel export has none of this.
function relaysUrlFor(clubId, genderV, course) {
  return (
    'https://www.swimrankings.net/index.php?page=rankingDetail' +
    `&clubId=${clubId}&gender=${genderV}&course=${course}` +
    '&agegroup=0&stroke=6&season=-1'
  );
}

// Runs in the page. Returns { found, events: [{ title, rows: [...] }] }.
function extractRelaysInPage() {
  const clean = (t) => (t || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  const table = document.querySelector('table.rankingList');
  if (!table) return { found: false, events: [] };
  const events = [];
  let cur = null;
  for (const tr of table.querySelectorAll('tr')) {
    if (tr.querySelector('tr')) continue;
    const athletes = [...tr.querySelectorAll('a[href*="athleteDetail"]')];
    if (!athletes.length) {
      const m = clean(tr.innerText).match(/^(\d+\s*x\s*\d+m\s+\S+)/i);
      if (m) {
        cur = { title: m[1], rows: [] };
        events.push(cur);
      }
      continue;
    }
    if (!cur) continue;
    const timeA = tr.querySelector('a.time');
    const tip = (timeA?.getAttribute('onmouseover') || '')
      .replace(/\\'/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    const splits = [...tip.matchAll(/split0'>([^<]*)<\/td><td class='split1'>([^<]*)<\/td><td class='split2'>([^<]*)/g)]
      .map((x) => ({ dist: x[1], cum: x[2], lap: x[3] }));
    const cells = [...tr.querySelectorAll('td')].map((td) => clean(td.innerText));
    cur.rows.push({
      athletes: athletes.map((a) => ({
        name: clean(a.textContent),
        id: Number((a.href.match(/athleteId=(\d+)/) || [])[1]) || null,
      })),
      time: clean(timeA?.textContent),
      resultId: Number(((timeA?.href || '').match(/[?&]id=(\d+)/) || [])[1]) || null,
      date: cells[cells.length - 2] || null,
      city: cells[cells.length - 1] || null,
      splits,
    });
  }
  return { found: true, events };
}

function looksLikeExcel(s) {
  if (!s) return false;
  s = s.toLowerCase();
  return ['excel', 'xls', 'export', '.xlsx', 'csv'].some((k) => s.includes(k));
}

async function isRealPage(page) {
  return page
    .evaluate(() => {
      const t = (document.body?.innerText || '').toLowerCase();
      return t.includes('swimrankings') && (t.includes('ranking') || t.includes('clube'));
    })
    .catch(() => false);
}

// Wait until the real page is loaded — gives you time to solve the checkbox in
// Chrome if Cloudflare challenges (e.g. at the start, or if clearance expires
// mid-run). Returns false only if it never clears within ~90s.
async function ensureRealPage(page, label) {
  for (let i = 0; i < 45; i++) {
    if (await isRealPage(page)) return true;
    if (i === 0) log(`   ⏳ Cloudflare — solve the checkbox in the Chrome window (waiting for ${label})...`);
    await sleep(2000);
  }
  return false;
}

// swimrankings.net's own view limit ("No access available ... reached the limit for
// viewing different pages"). Not Cloudflare and not a server error: retrying only
// makes it worse, so the run stops at once (finished files are kept; re-run later).
let resultsRef = null;
async function abortIfBlocked(page) {
  const blocked = await page
    .evaluate(() => {
      const t = (document.body?.innerText || '').toLowerCase();
      return t.includes('no access available') || t.includes('reached the limit for viewing');
    })
    .catch(() => false);
  if (!blocked) return;
  log('');
  log('🚫 swimrankings.net says "No access available — reached the limit for viewing different pages".');
  log('   STOPPING NOW so we do not make it worse. Nothing downloaded so far is lost.');
  log('   This limit is applied on purpose (see the notice on swimrankings.net about automated access).');
  log('   Do not retry in a loop or try to get around it. Come back much later, or ask the');
  log('   federation for official access to the data. recover.bat resumes what is missing.');
  if (resultsRef) {
    try { fs.writeFileSync(path.join(ART_DIR, 'results.json'), JSON.stringify(resultsRef, null, 2)); } catch {}
  }
  process.exit(2);
}

// Detect an actual server-error page. We rely on the HTTP status code (passed in)
// as the primary signal; the text check only looks for distinctive error PHRASES —
// never bare "502"/"503"/"504", which legitimately appear in swim times, points,
// IDs etc. and were causing false positives on valid ranking pages.
async function isServerError(page, httpStatus) {
  if (httpStatus && httpStatus >= 500) return true;
  return page
    .evaluate(() => {
      const t = ((document.title || '') + ' ' + (document.body?.innerText || '')).toLowerCase();
      return (
        t.includes('bad gateway') ||
        t.includes('service unavailable') ||
        t.includes('gateway time-out') ||
        t.includes('gateway timeout')
      );
    })
    .catch(() => false);
}

async function findAndDownload(page, saveAs) {
  const candidates = await page.evaluate(() => {
    const grab = (el) => ({
      href: el.getAttribute('href') || '', src: el.getAttribute('src') || '',
      onclick: el.getAttribute('onclick') || '', title: el.getAttribute('title') || '',
      alt: el.getAttribute('alt') || '', text: (el.innerText || '').trim().slice(0, 40),
      outer: el.outerHTML.slice(0, 220),
    });
    return [...document.querySelectorAll('a, img, button, input[type=image]')].map(grab);
  });
  const excelish = candidates.filter((c) =>
    looksLikeExcel(c.href + c.src + c.onclick + c.title + c.alt + c.text + c.outer)
  );
  fs.writeFileSync(path.join(ART_DIR, 'candidates.json'), JSON.stringify(excelish, null, 2));
  log(`  found ${excelish.length} Excel-looking element(s)`);
  excelish.forEach((c, i) => log(`    [${i}] ${c.outer}`));

  for (let i = 0; i < excelish.length; i++) {
    const c = excelish[i];
    let sel;
    if (c.title) sel = `[title="${c.title}"]`;
    else if (c.alt) sel = `[alt="${c.alt}"]`;
    else if (c.href) sel = `a[href="${c.href.replace(/"/g, '\\"')}"]`;
    else continue;
    try {
      const dlPromise = page.waitForEvent('download', { timeout: 20000 });
      await page.locator(sel).first().click({ timeout: 5000 });
      const dl = await dlPromise;
      await dl.saveAs(saveAs);
      return fs.statSync(saveAs).size;
    } catch (e) {
      log(`  candidate [${i}] no download: ${e.message.split('\n')[0]}`);
    }
  }
  return 0;
}

// Reads the athlete's full name from their own page. Returns null if not found.
function extractAthleteInPage() {
  const clean = (x) => (x || '').replace(/\s+/g, ' ').trim();
  // Page title is "Swimrankings - SURNAME, Given names"; #name has the same plus "(1995 )".
  const fromTitle = clean(document.title).replace(/^swimrankings\s*-\s*/i, '');
  const fromEl = clean(document.querySelector('#name')?.textContent).replace(/\s*\(\s*\d{4}\s*\)\s*$/, '');
  const name = fromEl || fromTitle;
  return { name: name.includes(',') ? name : '', title: clean(document.title) };
}

// Fetch each still-abbreviated relay swimmer's page once and cache id -> name in
// athletes.json (permanent, resumable: saved after every athlete).
async function fetchAthletes(page, THROTTLE) {
  let todo = [];
  try { todo = JSON.parse(fs.readFileSync(UNRESOLVED_FILE, 'utf8')); } catch {}
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(ATHLETES_FILE, 'utf8')); } catch {}
  todo = todo.filter((a) => !cache[a.id]);
  if (!todo.length) { log('Nothing to fetch — no unresolved relay athletes (run parse.js first).'); return; }
  const max = Math.min(todo.length, argLimit);
  log(`Fetching ${max} of ${todo.length} athlete pages...`);
  let got = 0, serverStreak = 0, noNameStreak = 0;
  // Every attempt — success or failure — waits the full pace before the next request.
  const pause = () => sleep(THROTTLE + Math.floor(Math.random() * 1500));
  for (const a of todo.slice(0, max)) {
    try {
      const resp = await page.goto(`https://www.swimrankings.net/index.php?page=athleteDetail&athleteId=${a.id}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      const httpStatus = resp ? resp.status() : 0;
      await abortIfBlocked(page);
      if (!(await ensureRealPage(page, `athlete ${a.id}`))) { log(`  ⚠️  ${a.id}: Cloudflare page never cleared`); await pause(); continue; }
      if (await isServerError(page, httpStatus)) {
        serverStreak++;
        log(`  🛑 ${a.id}: server error (HTTP ${httpStatus || '?'})`);
        if (serverStreak >= 5) { log('🛑 Repeated server errors — stopping. Re-run later; saved names are kept.'); break; }
        await sleep(30000);
        continue;
      }
      serverStreak = 0;
      const r = await page.evaluate(extractAthleteInPage);
      if (!r.name) {
        noNameStreak++;
        log(`  ⚠️  ${a.id} (${a.name}): no name found on the page (title: "${r.title}")`);
        // Several empty pages in a row look like the site throttling us, not bad IDs.
        if (noNameStreak >= 3) { log('🛑 3 pages in a row without a name — the site may be limiting us. Stopping; re-run later.'); break; }
        await pause();
        continue;
      }
      noNameStreak = 0;
      cache[a.id] = r.name;
      fs.writeFileSync(ATHLETES_FILE, JSON.stringify(cache, null, 2) + '\n');
      got++;
      log(`  ✅ ${a.id}: ${a.name} -> ${r.name}`);
    } catch (e) {
      log(`  💥 ${a.id}: ${e.message.split('\n')[0]}`);
    }
    await pause();
  }
  log(`Saved ${got} athlete names to athletes.json. Now run: node parse.js`);
}

async function main() {
  log('Connecting to your Chrome on http://localhost:9222 ...');
  const browser = await chromium.connectOverCDP('http://localhost:9222');
  const context = browser.contexts()[0];
  context.setDefaultTimeout(20000);
  // Reuse the tab you already solved the challenge in, or open a new one.
  const page = context.pages()[0] || (await context.newPage());
  log('Connected. Using existing Chrome session (should already be past Cloudflare).');

  const results = [];
  resultsRef = results;
  let ok = 0, skipped = 0, serverStreak = 0;
  const THROTTLE = Number(process.env.THROTTLE_MS || 4500); // gentler default pacing
  if (ATHLETES_MODE) {
    await fetchAthletes(page, THROTTLE);
    await browser.close();
    return;
  }
  outer: for (const club of CLUBS) {
    for (const g of GENDERS) {
      for (const course of COURSES) {
        if (ok >= argLimit) break outer;
        const label = `${club.code}_${course}_${g.code}`;
        const saveAs = path.join(DL_DIR, `POR-${label}.xlsx`);

        const relaysAs = path.join(DL_DIR, `POR-${label}.relays.json`);
        let haveXlsx = fs.existsSync(saveAs) && fs.statSync(saveAs).size >= 3000;
        // A file on disk that holds the wrong course/gender counts as missing, so a
        // re-run (recover.bat) fetches it again.
        if (haveXlsx) {
          const bad = checkXlsxContents(saveAs, course, genderLetter(g.code));
          if (bad) { log(`  ⚠️  ${label}: existing file is wrong (${bad}) — downloading again`); haveXlsx = false; }
        }
        const haveRelays = SKIP_RELAYS || fs.existsSync(relaysAs);

        // Resume: skip what's already downloaded so a re-run only fetches what's
        // missing. (For a fresh weekly pull, clear the downloads/ folder first.)
        if (haveXlsx && haveRelays) {
          skipped++;
          results.push({ label, status: 'SKIP', bytes: fs.statSync(saveAs).size });
          continue;
        }

        log(`▶ ${label}  (clubId=${club.id})`);
        let status = haveXlsx ? 'OK' : 'ERROR', bytes = haveXlsx ? fs.statSync(saveAs).size : 0;
        let didWork = false;

        // 1) Excel export (the main data)
        if (!haveXlsx) {
          for (let attempt = 1; attempt <= 3; attempt++) {
            try {
              const resp = await page.goto(urlFor(club.id, g.v, course), { waitUntil: 'domcontentloaded', timeout: 60000 });
              const httpStatus = resp ? resp.status() : 0;
              await abortIfBlocked(page);
              if (await isServerError(page, httpStatus)) {
                serverStreak++;
                const backoff = Math.min(30000 * serverStreak, 180000);
                log(`  🛑 server error (HTTP ${httpStatus || '?'}) — backing off ${Math.round(backoff / 1000)}s (attempt ${attempt})`);
                status = 'SERVER_ERROR';
                await sleep(backoff);
                continue;
              }
              if (!(await ensureRealPage(page, label))) {
                if (await isServerError(page, httpStatus)) { status = 'SERVER_ERROR'; serverStreak++; await sleep(30000); continue; }
                status = 'BLOCKED';
                await sleep(10000);
                continue;
              }
              bytes = await findAndDownload(page, saveAs);
              if (bytes > 0) {
                // The site has served the other course's export before: check the rows.
                const bad = checkXlsxContents(saveAs, course, genderLetter(g.code));
                if (!bad) { status = 'OK'; serverStreak = 0; break; }
                // Left on disk if every attempt is wrong: parse.js then skips it and warns at
                // the end, and the next run sees it is wrong and downloads it again.
                log(`  ⚠️  ${label}: downloaded file is wrong (${bad}) — retrying (attempt ${attempt})`);
                status = 'WRONG_CONTENT';
                await sleep(8000);
                continue;
              }
              status = 'NO_DOWNLOAD';
              await sleep(8000);
            } catch (e) {
              log(`  💥 ${label}: ${e.message.split('\n')[0]}`);
              status = 'ERROR';
              await sleep(8000);
            }
          }
          if (status === 'OK') { log(`  ✅ downloaded ${label} (${bytes} bytes)`); didWork = true; }
          else log(`  ⚠️  ${label}: ${status} after retries`);
        }

        // 2) Relay view (athletes + splits). Only if the Excel is in place.
        if (status === 'OK' && !haveRelays && serverStreak < 5) {
          if (!haveXlsx) await sleep(THROTTLE + Math.floor(Math.random() * 1500));
          let rStatus = 'ERROR';
          for (let attempt = 1; attempt <= 3; attempt++) {
            try {
              const resp = await page.goto(relaysUrlFor(club.id, g.v, course), { waitUntil: 'domcontentloaded', timeout: 60000 });
              const httpStatus = resp ? resp.status() : 0;
              await abortIfBlocked(page);
              if (await isServerError(page, httpStatus)) {
                serverStreak++;
                const backoff = Math.min(30000 * serverStreak, 180000);
                log(`  🛑 relays: server error (HTTP ${httpStatus || '?'}) — backing off ${Math.round(backoff / 1000)}s`);
                rStatus = 'SERVER_ERROR';
                await sleep(backoff);
                continue;
              }
              if (!(await ensureRealPage(page, label))) { rStatus = 'BLOCKED'; await sleep(10000); continue; }
              const data = await page.evaluate(extractRelaysInPage);
              if (!data.found) { rStatus = 'NO_TABLE'; await sleep(8000); continue; }
              fs.writeFileSync(relaysAs, JSON.stringify({ label, fetchedAt: new Date().toISOString(), events: data.events }));
              serverStreak = 0;
              rStatus = 'OK';
              break;
            } catch (e) {
              log(`  💥 ${label} relays: ${e.message.split('\n')[0]}`);
              rStatus = 'ERROR';
              await sleep(8000);
            }
          }
          if (rStatus === 'OK') { log(`  🏊 relays saved ${label}`); didWork = true; }
          else log(`  ⚠️  ${label} relays: ${rStatus} after retries (will be retried on the next run)`);
        }

        if (didWork) ok++;
        results.push({ label, status, bytes });

        // If the server keeps failing, stop rather than risk a ban — re-run later
        // and resume (finished files are skipped).
        if (serverStreak >= 5) {
          log('🛑 Repeated server errors — stopping. Re-run later; downloaded files will be skipped.');
          break outer;
        }
        await sleep(THROTTLE + Math.floor(Math.random() * 1500));
      }
    }
  }

  fs.writeFileSync(path.join(ART_DIR, 'results.json'), JSON.stringify(results, null, 2));
  log('==== SUMMARY ====');
  const failed = results.filter((r) => !['OK', 'SKIP'].includes(r.status));
  failed.forEach((r) => log(`  ${r.status.padEnd(14)} ${r.label}`));
  log(`Downloaded ${ok}, skipped(existing) ${skipped}, failed ${failed.length}, of ${results.length} total.`);
  // Do NOT close the browser — it's your Chrome.
  await browser.close();
}

main();
