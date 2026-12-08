#!/usr/bin/env node
/* Pre-render: pull each paper's PsyArXiv record from the public API
 * (https://www.psyarxiv.org/api/v1, no key) into data/psyarxiv.json:
 *   - the latest version and its posting date → a preprint's `date` (ordering,
 *     citation_publication_date), so it never needs setting by hand;
 *   - views and downloads → shown on the paper page;
 *   - the journal DOI PsyArXiv knows about → a warning when papers.yml still
 *     lists the paper as a preprint or in press.
 * data/psyarxiv.json is committed: if the API is down, the build uses the last copy. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from './vendor/js-yaml.mjs';
import { psyarxivId } from './_shared.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'data', 'psyarxiv.json');
const API = 'https://www.psyarxiv.org/api/v1/preprints/';

const { papers } = yaml.load(fs.readFileSync(path.join(root, 'data', 'papers.yml'), 'utf8'));
let cache = {};
try { cache = JSON.parse(fs.readFileSync(OUT, 'utf8')).preprints || {}; } catch { /* first run */ }

const day = (ts) => (ts ? String(ts).slice(0, 10).replace(/-/g, '/') : null);
async function record(id) {
  const r = await fetch(API + id, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'fgarrefrutos.com site build' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const d = await r.json();
  return {
    version: d.version,
    firstPosted: day(d.firstPostedAt),
    versionPosted: day(d.versionPostedAt),
    views: d.metrics ? d.metrics.views : null,
    downloads: d.metrics ? d.metrics.downloads : null,
    publicationDoi: d.publicationDoi || null,
  };
}

const ids = [...new Set(papers.map(psyarxivId).filter(Boolean))];
let fresh = 0, kept = 0;
for (const id of ids) {
  try { cache[id] = await record(id); fresh++; }
  catch (e) { kept++; console.warn('sync-psyarxiv: ' + id + ' not refreshed (' + e.message + ')' + (cache[id] ? ', using the last copy' : '')); }
}

// A journal DOI on PsyArXiv for a paper the site still lists as a preprint / in press.
for (const p of papers) {
  const rec = cache[psyarxivId(p)];
  if (rec && rec.publicationDoi && (p.preprint || !/^\d/.test(String(p.year)))) {
    console.warn('sync-psyarxiv: PsyArXiv links "' + p.title + '" to a journal article (https://doi.org/' + rec.publicationDoi + '): update papers.yml');
  }
}

const sorted = Object.fromEntries(Object.keys(cache).sort().map((k) => [k, cache[k]]));
fs.writeFileSync(OUT, JSON.stringify({ source: API.replace(/preprints\/$/, ''), preprints: sorted }, null, 2) + '\n');
console.log('sync-psyarxiv: ' + fresh + ' preprints refreshed' + (kept ? ', ' + kept + ' from the last copy' : ''));
