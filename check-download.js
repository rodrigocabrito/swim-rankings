/**
 * Checks that a downloaded swimrankings Excel really holds the course and gender
 * its file name says. Each data row carries COURSE (LCM/SCM) and GENDER (M/F)
 * columns; the site has once served the LCM export for an SCM request, which the
 * file name alone can't reveal.
 *
 * Used by scrape-cdp.js (after each download, and to re-fetch a bad file on resume)
 * and by parse.js (to refuse a bad file instead of publishing it under the wrong course).
 */

const XLSX = require('xlsx');

// Returns null when every data row matches, or a short reason string when it doesn't.
// course: 'LCM' | 'SCM'; gender: 'M' | 'F'.
function checkXlsxContents(filePath, course, gender) {
  let wb;
  try {
    wb = XLSX.readFile(filePath);
  } catch (e) {
    return `cannot read file (${e.message.split('\n')[0]})`;
  }
  const found = new Map(); // "COURSE/GENDER" -> rows
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false });
    const h = rows.findIndex((r) => r && String(r[0] || '').trim().toUpperCase() === 'COURSE');
    if (h < 0) continue;
    const ci = rows[h].findIndex((c) => String(c || '').trim().toUpperCase() === 'COURSE');
    const gi = rows[h].findIndex((c) => String(c || '').trim().toUpperCase() === 'GENDER');
    if (gi < 0) return `sheet "${name}" has no GENDER column`;
    for (const r of rows.slice(h + 1)) {
      if (!r || !r.length) continue;
      const c = String(r[ci] || '').trim().toUpperCase();
      const g = String(r[gi] || '').trim().toUpperCase();
      if (!c && !g) continue;
      const k = `${c}/${g}`;
      found.set(k, (found.get(k) || 0) + 1);
    }
  }
  const want = `${course}/${gender}`;
  const wrong = [...found].filter(([k]) => k !== want);
  if (!wrong.length) return null;
  return `expected ${want} but found ` + wrong.map(([k, n]) => `${n} row(s) ${k}`).join(', ');
}

// 'Men' | 'Women' (file names, scraper) -> 'M' | 'F' (sheet GENDER column)
const genderLetter = (g) => (/^w/i.test(g) ? 'F' : 'M');

module.exports = { checkXlsxContents, genderLetter };
