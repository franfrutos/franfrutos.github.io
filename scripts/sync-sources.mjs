#!/usr/bin/env node
/* Pre-render: three public APIs (no keys), cached in data/sources.json (committed, so a
 * failing API means "use the last copy", never a broken build):
 *   - Crossref: for every journal DOI, the reference details (journal, volume, issue,
 *     pages/article number, issued date). withExternal() fills what papers.yml leaves out
 *     and the build warns when papers.yml disagrees. For in-press papers, a title search
 *     warns as soon as the article has a DOI.
 *   - OpenAlex: works listed under the ORCID that are not on the site (journal articles and
 *     PsyArXiv/bioRxiv preprints only) → a warning, so nothing new goes unnoticed.
 *   - cranlogs: total CRAN downloads of each package in cv.yml `software:`.
 * Warnings only print during the build; nothing here is shown to visitors except the
 * Crossref details and the download counts. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from './vendor/js-yaml.mjs';
import { SITE, psyarxivId } from './_shared.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'data', 'sources.json');
const read = (f) => yaml.load(fs.readFileSync(path.join(root, f), 'utf8'));
const { papers, not_on_site: ignored = [] } = read('data/papers.yml');
const cv = read('data/cv.yml');
let cache = { crossref: {}, cran: {} };
try { cache = Object.assign(cache, JSON.parse(fs.readFileSync(OUT, 'utf8'))); } catch { /* first run */ }

const UA = { 'User-Agent': 'fgarrefrutos.com site build' };
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
// Gentle with the free APIs: a short pause before every request, and on 429 (too many
// requests) wait as long as the server asks (or a few seconds) and try again.
async function getJson(url) {
  for (let attempt = 1; ; attempt++) {
    await sleep(400);
    const r = await fetch(url, { signal: AbortSignal.timeout(20000), headers: UA });
    if (r.status === 429 && attempt < 4) { await sleep(1000 * (Number(r.headers.get('retry-after')) || 3 * attempt)); continue; }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
}
const warn = (m) => console.warn('sync-sources: ' + m);
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/<[^>]+>/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const words = (s) => new Set(norm(s).split(' ').filter((w) => w.length > 2));
const similar = (a, b) => { const A = words(a), B = words(b); let n = 0; A.forEach((w) => { if (B.has(w)) n++; }); return n / Math.max(1, Math.min(A.size, B.size)); };
const baseDoi = (d) => String(d || '').toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '').replace(/_v\d+$/, '');
const PREPRINT_DOI = /^10\.(31234|1101|64898)\//;
const doiOf = (p) => baseDoi(p.doi || ((p.url || '').match(/doi\.org\/(.+)$/) || [])[1] || '');
const dateOf = (parts) => (parts && parts[0] ? parts[0].map((n) => String(n).padStart(2, '0')).join('/') : null);
const year = (p) => /^\d/.test(String(p.year));

// ---- Crossref: details for journal DOIs
const journalDois = [...new Set(papers.map(doiOf).filter((d) => d && !PREPRINT_DOI.test(d)))];
let cr = 0;
for (const doi of journalDois) {
  try {
    const m = (await getJson('https://api.crossref.org/works/' + encodeURIComponent(doi))).message;
    cache.crossref[doi] = {
      type: m.type || null,   // 'pending-publication' = accepted, DOI pre-registered, not out yet
      journal: ((m['container-title'] || [])[0] || '').replace(/&amp;/g, '&') || null,
      volume: m.volume || null,
      issue: m.issue || null,
      pages: m.page ? m.page.replace(/-/g, '–') : null,
      articleNumber: m['article-number'] || null,
      issued: dateOf((m.issued || {})['date-parts']),
    };
    cr++;
  } catch (e) {
    if (/404/.test(e.message) && !cache.crossref[doi]) warn(doi + ' has no published-article record in Crossref yet: the site keeps the preprint link until it does');
    else warn('Crossref ' + doi + ' not refreshed (' + e.message + ')');
  }
}
// papers.yml values that disagree with Crossref (papers.yml wins on the site; this only flags it)
for (const p of papers) {
  const c = cache.crossref[doiOf(p)];
  if (!c) continue;
  const same = (a, b) => String(a).replace(/[-–]/g, '–') === String(b).replace(/[-–]/g, '–');
  [['volume', 'volume'], ['issue', 'issue'], ['pages', 'pages'], ['articleno', 'articleNumber']].forEach(([k, ck]) => {
    if (p[k] != null && c[ck] && !same(p[k], c[ck])) warn('"' + p.title + '": ' + k + ' is ' + p[k] + ' in papers.yml but ' + c[ck] + ' in Crossref');
  });
}
// in-press papers: has the article come out?
for (const p of papers.filter((x) => !year(x) && !x.cvOnly && !doiOf(x))) {
  try {
    const q = 'https://api.crossref.org/works?rows=5&filter=type:journal-article&select=DOI,title,container-title&query.bibliographic=' +
      encodeURIComponent(p.title) + '&query.author=' + encodeURIComponent('Garre-Frutos');
    const hit = (await getJson(q)).message.items.find((it) => similar((it.title || [])[0], p.title) >= 0.9);
    if (hit) warn('"' + p.title + '" now has a DOI: https://doi.org/' + hit.DOI + ' (' + ((hit['container-title'] || [])[0] || '') + '): update papers.yml');
  } catch (e) { warn('Crossref search for "' + p.title + '" failed (' + e.message + ')'); }
}

// ---- OpenAlex: works under the ORCID that the site does not list
const orcid = String((SITE.profiles || {}).orcid || '').replace(/^https?:\/\/orcid\.org\//, '');
if (orcid) {
  try {
    const res = (await getJson('https://api.openalex.org/works?per_page=200&select=title,doi,type&filter=author.orcid:' + orcid)).results;
    const known = new Set(ignored.map(baseDoi));
    papers.forEach((p) => {
      if (doiOf(p)) known.add(doiOf(p));
      [p.url, p.osf && p.osf.postprint].forEach((u) => { const id = psyarxivId({ url: u }); if (id) known.add('10.31234/osf.io/' + id); });
    });
    const titles = papers.map((p) => p.title).concat((cv.outreach_publications || []).map((o) => o.title));
    const seen = new Set();
    for (const w of res) {
      const doi = baseDoi(w.doi);
      const relevant = doi && ((w.type === 'article' && !doi.startsWith('10.13140/')) || (w.type === 'preprint' && PREPRINT_DOI.test(doi)));
      if (!relevant || known.has(doi) || seen.has(doi)) continue;
      seen.add(doi);
      if (titles.some((t) => similar(t, w.title) >= 0.75)) continue;
      warn('OpenAlex lists "' + w.title + '" (https://doi.org/' + doi + ') under your ORCID, but it is not on the site (add it, or list the DOI under not_on_site: in papers.yml)');
    }
  } catch (e) { warn('OpenAlex check skipped (' + e.message + ')'); }
}

// ---- cranlogs: total downloads per CRAN package
const today = new Date().toISOString().slice(0, 10);
for (const s of cv.software || []) {
  const pkg = ((s.cran || '').match(/package=([A-Za-z0-9.]+)/) || [])[1];
  if (!pkg) continue;
  try {
    const d = (await getJson('https://cranlogs.r-pkg.org/downloads/total/2015-01-01:' + today + '/' + pkg))[0];
    cache.cran[pkg] = { downloads: d.downloads, until: d.end };
  } catch (e) { warn('cranlogs ' + pkg + ' not refreshed (' + e.message + ')'); }
}

const sortKeys = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
fs.writeFileSync(OUT, JSON.stringify({ crossref: sortKeys(cache.crossref), cran: sortKeys(cache.cran) }, null, 2) + '\n');
console.log('sync-sources: Crossref ' + cr + '/' + journalDois.length + ', CRAN ' + Object.keys(cache.cran).length + ' package(s)');
