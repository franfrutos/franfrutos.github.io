/* Shared constants for the pre-render build scripts (build-papers.mjs,
 * build-cv.mjs, build-og.mjs, build-meta.mjs). Keep render-time-only values
 * here so they live in one place.
 *
 * NOTE: assets/js/site.js (browser) keeps its own copy of the badge list AND of
 * slugify — it runs in the browser and can't import this Node module. If you
 * edit BADGES or slugify here, mirror the change in site.js.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from './vendor/js-yaml.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

// Site identity & SEO — the single source of truth (data/site.yml).
export const SITE = yaml.load(fs.readFileSync(path.join(here, '../data/site.yml'), 'utf8'));

// Slug from a title: lowercase, ASCII, dash-separated, capped at ~60 chars on a
// word boundary. MUST match site.js's copy so on-site links and og-card
// filenames line up.
export function slugify(s) {
  const b = String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  if (b.length <= 60) return b;
  const c = b.slice(0, 60), h = c.lastIndexOf('-');
  return (h > 20 ? c.slice(0, h) : c).replace(/-+$/, '');
}
export const paperSlug = (p) => p.slug || slugify(p.title);

// What the † on an author means: shown by the tooltip in site.js on every page.
export const DAG_TITLE = 'Shared first authorship — these authors contributed equally';

// Prereg slot of a Stage 1 Registered Report (`osf.stage1: true`): the protocol is under
// review and is only registered at in-principle acceptance, so it is neither on nor off.
export const STAGE1_TIP = 'Stage 1 Registered Report — protocol under peer review, registered at in-principle acceptance';

// Which preprint server a paper's read-link belongs to: drives the badge glyph,
// its tooltip and the page button. PsyArXiv unless the venue or url says bioRxiv.
export const preprintServer = (p) => (/biorxiv/i.test(String(p.venue || '') + ' ' + String(p.url || ''))
  ? { name: 'bioRxiv', icon: 'ai ai-biorxiv', badge: 'biorxiv' }
  : { name: 'PsyArXiv', icon: 'ai ai-psyarxiv', badge: 'preprint' });

// Sort key for reverse-chronological paper lists (CV + website): the `date`
// field (YYYY/MM/DD — Crossref issued date, or the PsyArXiv posting date of
// the cited version) when present, else 1 January of `year`. Non-numeric
// years ("in press") rank newest. Ties keep the papers.yml order.
export const pubTime = (p) => {
  if (p.date) { const [y, m, d] = String(p.date).split('/').map(Number); return Date.UTC(y, (m || 1) - 1, d || 1); }
  const n = Number(p.year);
  return Number.isFinite(n) ? Date.UTC(n, 0, 1) : Number.MAX_SAFE_INTEGER;
};
export const byDateDesc = (a, b) => pubTime(b) - pubTime(a);

// PsyArXiv id (OSF guid) of a paper's read-link, from either URL form:
// https://www.psyarxiv.org/preprint/<id> (since Dec 2026) or osf.io/preprints/psyarxiv/<id>.
export const psyarxivId = (p) => {
  const m = String((p && p.url) || '').match(/psyarxiv(?:\.org\/(?:preprint\/)?|\/)([a-z0-9]{5})(?![a-z0-9])/i);
  return m ? m[1].toLowerCase() : null;
};

const readData = (f) => { try { return JSON.parse(fs.readFileSync(path.join(here, '../data', f), 'utf8')); } catch { return {}; } };
// A paper's journal DOI (preprint DOIs excluded), lower-case, from `doi:` or a doi.org url.
export const journalDoi = (p) => {
  const d = String(p.doi || (String(p.url || '').match(/doi\.org\/(.+)$/) || [])[1] || '').toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '');
  return d && !/^10\.(31234|1101|64898)\//.test(d) ? d : '';
};

// Merge what the pre-render syncs fetched into the papers (papers.yml always wins):
//   data/psyarxiv.json (sync-psyarxiv.mjs): a preprint takes the posting date of its latest
//     version; a paper whose read-link is on PsyArXiv carries its views and downloads.
//   data/sources.json (sync-sources.mjs): a paper with a journal DOI gets the volume, issue,
//     pages / article number and issued date that papers.yml leaves out, from Crossref; an
//     "in press" paper that already has its DOI takes the issued year.
// Without the files, nothing changes.
export function withExternal(papers) {
  const px = readData('psyarxiv.json').preprints || {};
  const cr = readData('sources.json').crossref || {};
  return papers.map((p) => {
    const q = { ...p };
    const rec = px[psyarxivId(p)];
    if (rec) {
      q.psyarxiv = { version: rec.version, views: rec.views, downloads: rec.downloads };
      if (p.preprint && rec.versionPosted) q.date = rec.versionPosted;
    }
    const jd = journalDoi(p);
    // Crossref's "pending publication" record (DOI pre-registered at acceptance, resolving to an
    // intent page) is not the article yet: treat it as not registered.
    const c = cr[jd] && cr[jd].type !== 'pending-publication' ? cr[jd] : null;
    // A DOI Crossref does not know yet (assigned in production, not registered): keep it out
    // of links, citations and Zotero until it resolves, so nothing points at a dead DOI.
    if (jd && !c && p.doi) { delete q.doi; q.doiPending = jd; }
    // Once registered, an in-press paper still linking to its preprint switches to the DOI.
    if (c && psyarxivId(p) && p.doi) q.url = 'https://doi.org/' + jd;
    if (c) {
      if (q.volume == null && c.volume) q.volume = c.volume;
      if (q.issue == null && c.issue) q.issue = c.issue;
      if (q.pages == null && q.articleno == null) { if (c.pages) q.pages = c.pages; else if (c.articleNumber) q.articleno = c.articleNumber; }
      if (q.date == null && c.issued && c.issued.length === 10) q.date = c.issued;
      if (!/^\d/.test(String(q.year)) && c.issued) q.year = Number(c.issued.slice(0, 4));
    }
    return q;
  });
}

// CRAN downloads of a package (cranlogs, via sync-sources.mjs), or null.
export const cranDownloads = (pkg) => { const c = (readData('sources.json').cran || {})[pkg]; return c ? c.downloads : null; };

// The "hills" wordmark mark, shown in the page navs.
export const LOGO = '<svg width="37" height="21" viewBox="0 0 38 22" fill="none" aria-hidden="true" style="display:block; overflow:visible; transform:translateY(-1px);"><path d="M3,17.4 C9,17.4 10,9.2 18,8.2 C25,7.4 30,7.2 35,7" fill="none" style="stroke:var(--ink3); stroke-width:1.3; opacity:.6;" stroke-linecap="round"></path><circle cx="35" cy="7" r="2.9" fill="none" style="stroke:var(--ink3); stroke-width:1; opacity:.55;"></circle><circle cx="35" cy="7" r="1.3" style="fill:var(--ink3); opacity:.6;"></circle><line x1="2" y1="18" x2="34" y2="18" style="stroke:var(--ink3); stroke-width:.9; opacity:.3;"></line><path d="M2,18 C5.5,18 5.5,8.5 9,8.5 C12.5,8.5 12.5,18 16,18 Z" style="fill:var(--ink3); opacity:.42;"></path><path d="M9,18 C13,18 13,5 17,5 C21,5 21,18 25,18 Z" style="fill:var(--logo-ocre); opacity:.52;"></path><path d="M18,18 C21.5,18 21.5,9.5 25,9.5 C28.5,9.5 28.5,18 32,18 Z" style="fill:var(--accent); opacity:.42;"></path></svg>';

// Open-science badges, in display order. `icon` is the full icon class
// (Academicons or Font Awesome); `label` is the visible/tooltip text.
export const BADGES = [
  { key: 'prereg', icon: 'ai ai-preregistered', label: 'Preregistered', tip: 'Preregistered — hypotheses & analysis plan registered before data collection', off: 'Not preregistered' },
  { key: 'materials', icon: 'ai ai-open-materials', label: 'Open materials', tip: 'Open materials — study materials are publicly available', off: 'Open materials not available' },
  { key: 'data', icon: 'ai ai-open-data', label: 'Open data', tip: 'Open data — the data are publicly available', off: 'Open data not available' },
  { key: 'code', icon: 'fa-solid fa-code', label: 'Open code', tip: 'Open code — the analysis code is publicly available', off: 'Analysis code not available' },
  { key: 'oa', icon: 'ai ai-open-access', label: 'Open access', tip: 'Open access — the article is free to read', off: 'Not open access' },
];
