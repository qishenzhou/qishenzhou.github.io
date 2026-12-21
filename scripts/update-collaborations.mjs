// Refresh the public DOI -> co-author affiliations cache.
import { readFile, writeFile } from 'node:fs/promises';
import { lookup, normalize } from './openalex.mjs';

const path = new URL('../data/collaborations.json', import.meta.url);
const bib = await readFile(new URL('papers_eng.bib', path), 'utf8');
const dois = new Set([...bib.matchAll(/(?:^|,)\s*doi\s*=\s*[{"]?([^}\s",]+)/gim)].map(m => normalize(m[1])));
if (!dois.size) throw Error('No DOIs found. Keeping the existing cache.');

const previous = JSON.parse(await readFile(path, 'utf8').catch(err => {
  if (err.code === 'ENOENT') return '{}';
  throw err;
}));
const data = await lookup(dois, previous, process.env.OPENALEX_API_KEY);
await writeFile(path, JSON.stringify(data, null, 2) + '\n');
console.log(Object.keys(data.works).length, 'of', dois.size, 'DOIs mapped to', Object.keys(data.institutions).length, 'institutions');
