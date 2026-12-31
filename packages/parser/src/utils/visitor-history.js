/**
 * @fileoverview Keeps what visitor-groups.js found after the logs it came from are gone:
 * `<dataDir>/visitors/<siteId>.yaml`, one file per site.
 *
 * Every run re-reads the logs still on disk, so a day is written again and again until its log
 * is deleted. The record made from the most requests wins: a day whose log is half rotated away
 * never replaces the full one.
 */

const fs = require('fs').promises;
const path = require('path');
const yaml = require('js-yaml');
const { pageOf, keyNumbers } = require('./visitor-groups');

const VERSION = 1;
const DEFAULTS = { visitDays: 90, pages: 5000 };

const unescapeXml = (s) => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e]);

/**
 * The pages a sitemap file lists. Metrona has no network, so whoever runs it fetches the file.
 * @param {string} xml
 * @returns {Map<string, string|null>} page → its lastmod day
 */
function parseSitemap(xml) {
  const pages = new Map();
  for (const [, block] of String(xml).matchAll(/<url\b[^>]*>([\s\S]*?)<\/url>/g)) {
    const loc = /<loc>\s*([\s\S]*?)\s*<\/loc>/.exec(block);
    if (!loc) continue;
    const mod = /<lastmod>\s*(\d{4}-\d{2}-\d{2})/.exec(block);
    pages.set(pageOf(unescapeXml(loc[1]).replace(/^[a-z]+:\/\/[^/]+/i, '') || '/'), mod ? mod[1] : null);
  }
  return pages;
}

/** @returns {Promise<Map|null>} Null without a sitemap, or when it cannot be read or lists nothing */
async function readSitemap(file) {
  if (!file) return null;
  try {
    const pages = parseSitemap(await fs.readFile(file, 'utf8'));
    if (pages.size) return pages;
    console.warn(`Metrona: ${file} lists no pages`);
  } catch (error) {
    console.warn(`Metrona: cannot read the sitemap ${file}: ${error.message}`);
  }
  return null;
}

const earliest = (a, b) => (a && b ? (a < b ? a : b) : a || b || null);
const latest = (a, b) => (a && b ? (a > b ? a : b) : a || b || null);

/**
 * @param {Object|null} kept - The file as last written
 * @param {ReturnType<import('./visitor-groups').VisitorGroups['finish']>} found
 * @param {Object} options
 * @param {Object} options.site - { id, name, domain }
 * @param {Map|null} [options.sitemap]
 * @param {number} [options.visitDays] - Days single visits are kept; the daily numbers stay
 * @param {Date} [options.now]
 */
function mergeHistory(kept, found, options) {
  const { site, sitemap = null, visitDays = DEFAULTS.visitDays, now = new Date() } = options;
  const byDate = new Map((kept?.days || []).map((d) => [d.date, d]));
  for (const day of found.days) {
    const old = byDate.get(day.date);
    if (!old || day.requests >= old.requests) byDate.set(day.date, day);
  }
  const keepVisitsFrom = new Date(now.getTime() - visitDays * 86400000).toISOString().slice(0, 10);
  const days = [...byDate.values()]
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    // Days written before key numbers existed get them now, while their visits are still there
    .map((d) => (d.key || !d.visits.length ? d : { ...d, key: keyNumbers(d.visits) }))
    .map((d) => (d.date < keepVisitsFrom && d.visits.length ? { ...d, visits: [] } : d))
    .map((d) => (d.date < keepVisitsFrom && d.suspicious?.visits.length ? { ...d, suspicious: { ...d.suspicious, visits: [] } } : d));

  // Pages: what the sitemap lists, and whatever else a browser opened. Pages only robots found
  // outside the sitemap are mostly made-up addresses.
  const old = new Map((kept?.pages || []).map((p) => [p.path, p]));
  const paths = new Set(sitemap ? sitemap.keys() : []);
  for (const [p, info] of found.pages) if (info.last_person || info.unsure) paths.add(p);
  for (const [p, info] of old) if (info.last_person || (!sitemap && info.listed)) paths.add(p);
  const rows = [...paths].map((p) => {
    const was = old.get(p);
    const is = found.pages.get(p);
    return {
      path: p,
      listed: sitemap ? sitemap.has(p) : was?.listed || false,
      // The sitemap's date moves when a page is edited, so the first one seen is kept
      added: sitemap?.has(p) ? was?.added || sitemap.get(p) : was?.added || null,
      first_seen: earliest(was?.first_seen, is?.first_seen),
      last_person: latest(was?.last_person, is?.last_person),
      unsure: is?.unsure || 0,
      robots: is?.robots || 0,
    };
  });
  rows.sort((a, b) => b.listed - a.listed || (b.last_person || '').localeCompare(a.last_person || '') || b.unsure - a.unsure || a.path.localeCompare(b.path));

  return {
    version: VERSION,
    site,
    generated_at: now.toISOString(),
    // What `pages` and `broken` cover: the logs still on disk
    window: { from: found.days[0]?.date || null, to: found.days[found.days.length - 1]?.date || null },
    history_from: days[0]?.date || null,
    // The first day whose single visits are still kept; earlier days have only their numbers
    visits_from: days.find((d) => d.date >= keepVisitsFrom)?.date || null,
    visit_columns: ['source', 'country', 'device', 'browser', 'system', 'minutes', 'pages'],
    bot_columns: ['name', 'company', 'kind', 'requests', 'missing'],
    days,
    pages: rows.slice(0, Math.max(DEFAULTS.pages, sitemap ? sitemap.size : 0)),
    broken: found.broken,
  };
}

/**
 * Merges this run into the site's file, atomically.
 * @returns {Promise<string>} The path written
 */
async function updateVisitorFile(dataDir, found, options) {
  const dir = path.join(dataDir, 'visitors');
  const target = path.join(dir, `${options.site.id}.yaml`);
  await fs.mkdir(dir, { recursive: true });
  let kept = null;
  try {
    kept = yaml.load(await fs.readFile(target, 'utf8'));
  } catch (error) {
    // Any other failure stops here: writing would lose the days whose logs are gone
    if (error.code !== 'ENOENT') throw new Error(`cannot read ${target}, so it was left as it is: ${error.message}`);
  }
  if (kept && kept.version > VERSION) throw new Error(`${target} was written by a newer Metrona, so it was left as it is`);
  const merged = mergeHistory(kept, found, options);
  const tmp = `${target}.tmp-${process.pid}`;
  // Visits and counts on one line each: a tenth of the lines, and still readable
  await fs.writeFile(tmp, yaml.dump(merged, { indent: 1, flowLevel: 3, lineWidth: -1, noRefs: true }), 'utf8');
  await fs.rename(tmp, target);
  return target;
}

module.exports = { parseSitemap, readSitemap, mergeHistory, updateVisitorFile };
