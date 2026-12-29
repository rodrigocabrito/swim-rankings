# 🏊 Rankings de Natação — Portugal

A website showing the **all‑time top‑10 swimmers per event, for every swimming club in Portugal**.

**Live site:** https://rankingswim.vercel.app

---

## 🤖 About this project (please read)

This project — the code, the data pipeline, the website, and this README — was **built almost entirely with AI** (Anthropic's Claude, via Claude Code), pair‑programmed with the repository owner over a series of conversations. Design decisions, the club list, logos, and the overall product direction are the owner's; the implementation was AI‑generated.

It's a personal, non‑commercial hobby project for the Portuguese swimming community. It is **not affiliated with, endorsed by, or operated by swimrankings.net** or any swimming federation.

---

## What it does

For each Portuguese club you can browse:

- **Top 10 per event**, split by:
  - **Piscina** — Long Course (50 m, LCM) and Short Course (25 m, SCM)
  - **Género** — Masculino / Feminino
  - **Estilo** — Livres, Costas, Bruços, Mariposa, Estilos, plus **Estafetas** (relays) and **Passagens** (individual split times)
- Each entry shows swimmer, birth year, time, FINA points, Rudolph points (LCM only), and the **date + city** of the swim. Meets held abroad are tagged with a country code (e.g. `Gijon (ESP)`).
- 🏆 **Hall of Fame** — a per‑club, per‑gender ranking that aggregates all events of a stroke into a single "best athletes" table (see below), plus an overall ranking across all strokes.
- **Light / dark mode**, club logos (with dark‑mode variants for some), and a searchable club list.

### Hall of Fame scoring

The Hall of Fame combines **both courses (LCM + SCM)** and awards **place‑points** for each event a swimmer appears in the club's top 10: **10 points for 1st, 9 for 2nd … 1 for 10th**. Points are summed per stroke to rank athletes within that stroke, and the five stroke totals are summed for the overall ranking. Ties are broken by average placement, and tied ranks share the same position (e.g. two 1st places). This mirrors a hand‑built spreadsheet the club owner used previously.

---

## Where the data comes from

All data originates from **[swimrankings.net](https://www.swimrankings.net)** — specifically each club's *all‑time* ranking pages, exported as Excel (`.xlsx`) files, one per **club × gender × course**. Each file contains one sheet per event with the club's ranked swimmers.

The rankings only change when a swimmer sets a **new personal best**, so the data evolves slowly — a weekly refresh is more than enough.

---

## How it operates (weekly self‑update)

swimrankings.net is protected by **Cloudflare's interactive Turnstile challenge**. Automated/headless browsers and datacenter IPs (like cloud servers) get blocked, so the data can't be scraped from a normal cloud cron job. The workaround:

> The refresh runs on a **home laptop** (a residential IP that Cloudflare trusts). Instead of launching a browser it can detect, the scraper **attaches to a real Chrome** the user starts, after the user solves the checkbox once. From there it downloads every club's files, parses them, and uploads the result to the cloud.

The weekly cycle:

1. **Windows Task Scheduler** launches `refresh.bat` weekly (with catch‑up if the laptop was off).
2. A debug Chrome opens; the user solves the Cloudflare checkbox **once**.
3. `scrape-cdp.js` attaches to that Chrome and downloads all clubs' Excel files (throttled, with resume + back‑off). For each club × gender × course it also loads the **relay view** (`stroke=6`) and saves `downloads/POR-<club>_<course>_<gender>.relays.json` with the 4 athletes and the split times of every relay (the Excel has neither). Use `--no-relays` to skip that. Every downloaded Excel is checked against its name (`check-download.js`: each row's `COURSE`/`GENDER` must match). The site once served the LCM export for an SCM request, so a wrong file is retried, and on a later run it is treated as missing. `parse.js` does not parse a file that is wrong (so the wrong times are never published): it keeps that file's last good output, parses everything else, and prints a warning at the very end. A full ~404‑file run completes fine. *(`rotate-downloads.js` can refresh only a batch of the stalest clubs if you ever want lighter runs, but it isn't needed.)*
4. `parse.js` turns all the Excel files into JSON (top‑10 per event + Hall of Fame). Relay athletes arrive abbreviated ("Correia D."); `parse.js` expands them, in this order: (1) the athlete's full name from `athletes.json` (names read earlier from the athlete's own page — exact, always wins); (2) the only swimmer of the same club+gender with that surname + initial in the individual results; (3) when two or more fit, the one who swam individual events at the **same meets (date + city)** as the athlete's relays, but only if exactly one candidate has such evidence over at least 2 meets (an offline check on 112 athletes with a known name got 111 right, so a wrong name is possible, mostly between relatives with the same surname and initial; these are listed in `artifacts/inferred-athletes.json`). Whatever is left stays abbreviated and is listed in `artifacts/unresolved-athletes.json`.
5. `upload.js` writes everything to **Firestore**.
6. The **website reads from Firestore** and is always online — independent of the laptop.

If some downloads fail (e.g. temporary `502`s), `recover.bat` re‑runs only the missing ones.

If swimrankings.net shows **"No access available — reached the limit for viewing different pages"**, the scraper stops at once (nothing downloaded is lost). The site applies that limit on purpose and its notice says automated scraping is restricted and that data access is coordinated through the national federations. Don't retry in a loop or try to work around it: come back much later and run `recover.bat` for what is missing, or ask the federation for official access to the data.

**Relay swimmer names:** `node scrape-cdp.js --athletes` (opens each unresolved athlete's page and caches the full name in `athletes.json`) is **not** part of `refresh.bat` / `recover.bat` any more, because it makes hundreds of extra page views and triggered the limit. Names already in `athletes.json` are still used. Don't run it in batches. To fill in a name by hand, open `artifacts/athletes-to-check.md` (rewritten on every `parse.js` run, from local files only): each abbreviated athlete has a link to their page, candidate full names and a ready-to-paste `athletes.json` line.

---

## Architecture

```
  HOME LAPTOP (weekly, ~1 checkbox)            CLOUD (always on)
  ┌──────────────────────────────┐
  │ scrape-cdp.js  (attach Chrome)│            ┌─────────────┐      ┌──────────────────┐
  │ parse.js       (xlsx → JSON)  │  write     │  Firestore  │ read │  Next.js on       │
  │ upload.js      (→ Firestore)  │ ─────────► │  (database) │ ◄─── │  Vercel           │
  └──────────────────────────────┘            └─────────────┘      │  (static + ISR)   │
        residential IP                                              └──────────────────┘
```

- **Scraper / parser / uploader** — Node.js (Playwright via CDP attach, SheetJS, firebase‑admin).
- **Database** — Cloud Firestore (public read, writes only from the laptop's admin key).
- **Website** — Next.js 14 (App Router) on Vercel. Club pages are **statically pre‑rendered** and all filtering happens **client‑side**, so navigation and filter changes are instant; content refreshes via ISR / redeploys.

---

## Repository layout

```
clubs.json            Configurable club list (id, name, code) — add clubs here
scrape-cdp.js         Downloads swimrankings Excel files via an attached Chrome
rotate-downloads.js   (optional) Refresh only a batch of the stalest clubs
parse.js              Excel → JSON (top-10 per event) + Hall of Fame + new-city detector
upload.js             Uploads parsed JSON to Firestore
refresh.bat           Weekly: clear → scrape → parse → upload
recover.bat           Re-download only files that failed, then re-upload
known-cities.json     Ledger of meet cities already seen (to flag new foreign ones)
athletes.json         Cache athleteId → full name for relay swimmers (names already read from athlete pages; used by parse.js)

web/                  Next.js website
  app/                Pages (home, club page + client-side filtering, Hall of Fame)
  lib/cities.js       Foreign meet-city → country code map (IOC codes)
  public/logos/       Club logos, named by club code (<CODE>.png, <CODE>-dark.png)
  scripts/gen-logos-manifest.js   Builds a manifest of available logos
```

### Configuration & secrets (not in the repo)

- `serviceAccountKey.json` — Firebase Admin key, **laptop‑only** (git‑ignored). Used by `upload.js`.
- `web/.env.local` — public Firebase web config for local dev (git‑ignored); the same values live in Vercel's environment variables.

---

## Running it yourself

**Refresh the data** (on the laptop, with Chrome + the debug flag as `refresh.bat` sets up):

```bash
node scrape-cdp.js   # download (resumes; skips files you already have)
node parse.js        # build JSON + Hall of Fame
node upload.js       # push to Firestore
```

**Run the website locally:**

```bash
cd web
npm install
npm run dev          # http://localhost:3000
```

**Add a club:** append `{ "id", "name", "code" }` to `clubs.json` (the `id` is the swimrankings `clubId`), then run a refresh.

**Add a logo:** drop `web/public/logos/<CODE>.png` (transparent PNG). Optionally add `<CODE>-dark.png` for a dark‑mode variant. Clubs without a logo fall back to the federation logo, then to a monogram.

---

## Notes & limitations

- The scraping approach depends on swimrankings' current site/Cloudflare behaviour and could break if they change things. The site now publishes a notice restricting automated access, so keep the volume of page views low and prefer official access through the federation.
- Some relay swimmers still show an abbreviated name ("Rodrigues L."): the club has several swimmers with that surname + initial and the data we already have can't tell them apart.
- Meet‑country tagging is a manual lookup (the source data has no country field); the parser flags newly‑seen cities so foreign ones can be added to `web/lib/cities.js`.
- Data freshness is bounded by the weekly cycle and the site's cache — new personal bests appear after the next refresh + revalidation.

## License / usage

Personal, non‑commercial project. Swimming data belongs to swimrankings.net and the respective athletes/clubs; club logos are the property of their clubs.
