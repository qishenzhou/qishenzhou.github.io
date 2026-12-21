export const normalize = doi => doi.trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '');
async function query(endpoint, field, values, select, key) {
  const rows = [];
  for (let i = 0; i < values.length; i += 40) {
    const batch = values.slice(i, i + 40);
    const url = new URL('https://api.openalex.org/' + endpoint);
    url.searchParams.set('filter', field + ':' + batch.join('|'));
    url.searchParams.set('select', select);
    url.searchParams.set('per_page', '100');
    if (key) url.searchParams.set('api_key', key);
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
        if (!response.ok) throw Error('OpenAlex HTTP ' + response.status);
        rows.push(...(await response.json()).results);
        break;
      } catch (error) {
        if (attempt >= 2) throw error;
        await new Promise(resolve => setTimeout(resolve, 5000 * (attempt + 1)));
      }
    }
  }
  return rows;
}

export async function lookup(dois, previous = {}, key) {
  const records = await query('works', 'doi', [...dois], 'doi,authorships', key);
  if (!records.length) throw Error('Empty response from OpenAlex');
  const works = {};
  for (const doi of dois) {
    if (previous.works?.[doi]) works[doi] = previous.works[doi];
  }
  for (const work of records) {
    if (!work.doi) continue;
    const doi = normalize(work.doi);
    if (!dois.has(doi)) continue;
    const groups = {};
    for (const entry of work.authorships) {
      const name = entry.raw_author_name || entry.author.display_name;
      if (!name || entry.author.id?.endsWith('/A5005339778') || /^(qishen zhou|zhou,? qishen)$/i.test(name)) continue;
      const ids = new Set();
      for (const org of entry.institutions) {
        if (!org.id) continue;
        let id = org.id.split('/').pop();
        // ETH's transport institute is part of ETH. The ZJU-UIUC Institute
        // in Haining should not put a marker in Urbana.
        if (id === 'I4405254721') id = 'I35440088';
        if (id === 'I157725225') {
          const affiliations = entry.raw_affiliation_strings || [];
          const joint = affiliations.some(s => /zju[–-]uiuc|zhejiang.{0,60}illinois.{0,45}institute/i.test(s));
          const separate = affiliations.some(s => /illinois|uiuc/i.test(s) && !/zhejiang|zju/i.test(s));
          if (joint) ids.add('I76130692');
          if (joint && !separate) continue;
        }
        ids.add(id);
      }
      for (const id of ids) (groups[id] ??= []).push(name);
    }
    if (Object.keys(groups).length) {
      works[doi] = Object.fromEntries(Object.keys(groups).sort().map(id => [id, [...new Set(groups[id])].sort()]));
    }
  }

  const ids = [...new Set(Object.values(works).flatMap(Object.keys))].sort();
  const locations = await query('institutions', 'id', ids, 'id,display_name,geo', key);
  const institutions = {};
  for (const id of ids) {
    const row = locations.find(i => i.id.endsWith('/' + id));
    const geo = row?.geo;
    if (Number.isFinite(geo?.longitude) && Number.isFinite(geo?.latitude)) {
      institutions[id] = { name: row.display_name, city: geo.city, lat: geo.latitude, lon: geo.longitude };
    } else if (previous.institutions?.[id]) institutions[id] = previous.institutions[id];
    else console.warn('No coordinates:', id);
  }
  if (!Object.keys(institutions).length) throw Error('No valid locations');
  const sorted = Object.fromEntries(Object.keys(works).sort().map(doi => [doi, works[doi]]));
  return { institutions, works: sorted };
}
