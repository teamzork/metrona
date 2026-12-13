/**
 * @fileoverview Visits and who made them, over the pageviews of one run (the logs still on disk).
 *
 * A visit is one visitor's pageviews with no gap longer than 30 minutes — the same rule most
 * analytics tools use. From the visits come bounce rate (visits of one pageview), duration (first
 * to last pageview; a log cannot see time spent on the last page, so a one-page visit lasts 0 s),
 * entry pages and exit pages. Browsers, systems, devices and places count unique visitors, each
 * by the first pageview they made.
 */

const { classifyUserAgent } = require('./user-agent');
const { GeoLookup } = require('./geo');

const VISIT_GAP_MS = 30 * 60 * 1000;

/** Map of name → count, as [{name, count, percentage}] largest first, `limit` long. */
function ranked(counts, total, limit, key = 'name', countKey = 'visitors') {
  return [...counts]
    .sort(([na, a], [nb, b]) => b - a || String(na).localeCompare(String(nb)))
    .slice(0, limit)
    .map(([name, count]) => ({ [key]: name, [countKey]: count, percentage: total ? Math.round((count / total) * 10000) / 100 : 0 }));
}

function bump(map, key, by = 1) {
  map.set(key, (map.get(key) || 0) + by);
}

/**
 * @param {Array<{visitor: string, ip: string, userAgent: string, path: string, timestamp: Date}>} entries
 *   Pageviews, each with its visitor hash
 * @param {Object} [options]
 * @param {number} [options.limit=20] - Rows kept per list
 * @param {GeoLookup} [options.geo] - Defaults to one on METRONA_GEOIP_DB
 */
function calculateAudience(entries, options = {}) {
  const limit = options.limit || 20;
  const geo = options.geo || new GeoLookup();

  /** visitor → their pageviews, oldest first */
  const byVisitor = new Map();
  for (const e of entries) {
    if (!byVisitor.has(e.visitor)) byVisitor.set(e.visitor, []);
    byVisitor.get(e.visitor).push(e);
  }

  let visits = 0;
  let bounces = 0;
  let durationMs = 0;
  const entryPages = new Map();
  const exitPages = new Map();
  const browsers = new Map();
  const systems = new Map();
  const devices = new Map();
  const countries = new Map(); // "US|United States" → visitors
  const regions = new Map(); // "US|California" → visitors
  const cities = new Map(); // "US|California|San Jose" → visitors
  let located = 0;

  for (const views of byVisitor.values()) {
    views.sort((a, b) => a.timestamp - b.timestamp);

    let start = 0;
    for (let i = 1; i <= views.length; i++) {
      if (i < views.length && views[i].timestamp - views[i - 1].timestamp <= VISIT_GAP_MS) continue;
      const first = views[start];
      const last = views[i - 1];
      visits++;
      if (i - start === 1) bounces++;
      durationMs += last.timestamp - first.timestamp;
      bump(entryPages, first.path);
      bump(exitPages, last.path);
      start = i;
    }

    const tech = classifyUserAgent(views[0].userAgent);
    bump(browsers, tech.browser);
    bump(systems, tech.os);
    bump(devices, tech.device);

    const place = geo.lookup(views[0].ip);
    if (place && place.countryCode) {
      located++;
      bump(countries, `${place.countryCode}|${place.country || place.countryCode}`);
      if (place.region) bump(regions, `${place.countryCode}|${place.region}`);
      if (place.city) bump(cities, `${place.countryCode}|${place.region || ''}|${place.city}`);
    }
  }

  const visitors = byVisitor.size;
  const split = (rows, fields) =>
    rows.map((r) => {
      const parts = r.name.split('|');
      const out = {};
      fields.forEach((f, i) => (out[f] = parts[i] || null));
      return { ...out, visitors: r.visitors, percentage: r.percentage };
    });

  const audience = {
    visits: {
      total: visits,
      bounces,
      bounceRate: visits ? Math.round((bounces / visits) * 10000) / 100 : 0,
      viewsPerVisit: visits ? Math.round((entries.length / visits) * 100) / 100 : 0,
      avgDurationSeconds: visits ? Math.round(durationMs / visits / 1000) : 0,
      gapMinutes: VISIT_GAP_MS / 60000,
    },
    entryPages: ranked(entryPages, visits, limit, 'path', 'visits'),
    exitPages: ranked(exitPages, visits, limit, 'path', 'visits'),
    technology: {
      browsers: ranked(browsers, visitors, limit),
      operatingSystems: ranked(systems, visitors, limit),
      devices: ranked(devices, visitors, limit),
    },
  };

  if (geo.available) {
    audience.geography = {
      locatedVisitors: located,
      countries: split(ranked(countries, visitors, 250), ['code', 'name']),
      regions: split(ranked(regions, visitors, limit), ['countryCode', 'name']),
      cities: split(ranked(cities, visitors, limit), ['countryCode', 'region', 'name']),
    };
  }
  return audience;
}

module.exports = { calculateAudience, VISIT_GAP_MS };
