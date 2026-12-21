import { readFile, writeFile } from 'node:fs/promises';

const path = new URL('../data/scholar.json', import.meta.url);
const previous = JSON.parse(await readFile(path, 'utf8'));
const profile = 'efHHte0AAAAJ';
const key = process.env.SERPAPI_KEY?.trim();
if (!key) throw Error('Missing SERPAPI_KEY in Actions secrets.');

const url = new URL('https://serpapi.com/search.json');
url.search = new URLSearchParams({
  engine: 'google_scholar_author', author_id: profile, hl: 'en', api_key: key
});

// Never log the request URL, raw response, or underlying fetch errors.
const response = await fetch(url, { signal: AbortSignal.timeout(90000), redirect: 'error' })
  .catch(() => { throw Error('Cannot reach SerpApi. Keeping the previous snapshot.'); });
if (!response.ok) throw Error('SerpApi HTTP ' + response.status + '. Keeping the previous snapshot.');
const result = await response.json().catch(() => { throw Error('Invalid SerpApi JSON.'); });
if (result.error || result.search_metadata?.status !== 'Success' ||
    result.search_parameters?.author_id !== profile || !/^Qishen Zhou\b/i.test(result.author?.name || '')) {
  throw Error('Unsuccessful search or unexpected Scholar profile. Keeping the previous snapshot.');
}

function count(value) {
  if (typeof value === 'string' && /^\d{1,3}(,\d{3})*$|^\d+$/.test(value)) value = Number(value.replaceAll(',', ''));
  if (!Number.isSafeInteger(value) || value < 0) throw Error('Missing or invalid Scholar count.');
  return value;
}

// Scholar reports the total and year-by-year graph independently.
const { table, graph } = result.cited_by || {};
if (!Array.isArray(table) || !Array.isArray(graph) || !graph.length) throw Error('Missing Scholar metrics or graph.');
const totals = Object.assign({}, ...table);
const citations = count(totals.citations?.all);
const hIndex = count(totals.h_index?.all);
const i10Index = count(totals.i10_index?.all);
const asOf = new Date().toISOString().slice(0, 10);
const byYear = {};
for (const item of graph) {
  const year = count(item.year);
  if (year < 1900 || year > Number(asOf.slice(0, 4)) || Object.hasOwn(byYear, year)) {
    throw Error('Invalid year in Scholar graph.');
  }
  byYear[year] = count(item.citations);
}
if (!citations || !hIndex || !i10Index || !Object.values(byYear).some(Boolean) ||
    Object.keys(previous.byYear).some(year => !Object.hasOwn(byYear, year))) {
  throw Error('Incomplete Scholar metrics or graph. Keeping the previous snapshot.');
}

const next = { profile, asOf, citations, hIndex, i10Index, byYear };
console.log({ citations, hIndex, i10Index, byYear });
if (JSON.stringify({ ...previous, asOf }) !== JSON.stringify(next)) {
  await writeFile(path, JSON.stringify(next, null, 2) + '\n');
}
