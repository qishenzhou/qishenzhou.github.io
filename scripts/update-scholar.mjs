// Public Google Scholar profile only. Never derive the total from the bars.
import { readFile, writeFile } from 'node:fs/promises';

const path = new URL('../data/scholar.json', import.meta.url);
const previous = JSON.parse(await readFile(path, 'utf8'));
const profile = 'efHHte0AAAAJ';
const url = 'https://scholar.google.com/citations?user=' + profile + '&hl=en';
const response = await fetch(url, { signal: AbortSignal.timeout(30000), redirect: 'error' });
if (!response.ok) throw Error('Scholar HTTP ' + response.status + '. Keeping the previous snapshot.');
const html = await response.text();
if (!/id="gsc_prf_in"[^>]*>\s*Qishen Zhou\b/i.test(html)) {
  throw Error('Profile unavailable or unexpected name. Keeping the previous snapshot.');
}

function values(markup, cssClass) {
  const pattern = new RegExp('class="' + cssClass + '"[^>]*>([0-9,]+)<', 'g');
  return [...markup.matchAll(pattern)].map(match => Number(match[1].replaceAll(',', '')));
}

const table = html.match(/<table id="gsc_rsb_st"[^>]*>([\s\S]*?)<\/table>/)?.[1] || '';
const stats = values(table, 'gsc_rsb_std');
const years = values(html, 'gsc_g_t');
const bars = values(html, 'gsc_g_al');
const [citations, , hIndex, , i10Index] = stats;
const asOf = new Date().toISOString().slice(0, 10);
if (stats.length !== 6 || !/Citations[\s\S]*h-index[\s\S]*i10-index/i.test(table) ||
    !citations || !hIndex || !i10Index || !years.length || years.length !== bars.length ||
    !bars.some(n => n > 0) || years.some((y, i) => y < 1900 || y > Number(asOf.slice(0, 4)) ||
      (i > 0 && y <= years[i-1])) || years.at(-1) < Math.max(...Object.keys(previous.byYear))) {
  throw Error('Incomplete Scholar metrics or graph. Keeping the previous snapshot.');
}
const byYear = Object.fromEntries(years.map((year, i) => [year, bars[i]]));
const next = { profile, asOf, citations, hIndex, i10Index, byYear };
console.log({ citations, hIndex, i10Index, byYear });
if (JSON.stringify({ ...previous, asOf }) !== JSON.stringify(next)) {
  await writeFile(path, JSON.stringify(next, null, 2) + '\n');
}
