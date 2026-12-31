/**
 * @fileoverview Which pageviews came from a real browser that showed the page.
 *
 * A page can carry a few lines of script that POST to `parserOptions.confirmPath` once the page is
 * visible (docs/setup.md has the script and the web server rule). A client that only downloads
 * HTML never does. A visitor (address + user agent) who made that request confirms the pageviews
 * they made the same UTC day. Only a POST answered 2xx confirms: crawlers that follow every URL
 * they find in a script do it with GET.
 */

const { AnalyticsCalculator } = require('./analytics-calculator');

/** A page opened just before midnight may be confirmed just after it. */
const MIDNIGHT_GRACE_MS = 5 * 60 * 1000;

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const keyOf = (e, ms) => `${e.ip}\u0000${e.userAgent}\u0000${dayOf(ms)}`;
const timeOf = (e) => new Date(e.timestamp).getTime();
/** The visitor-day a pageview belongs to. */
const confirmKeyOf = (e) => keyOf(e, timeOf(e));

/** @returns {boolean} Whether this request is for the confirm address (any method); never a pageview */
function isConfirmRequest(entry, confirmPath) {
  return Boolean(confirmPath) && String(entry.path).split('?')[0] === confirmPath;
}

/**
 * @param {Array} pageviews - Pageviews that passed the bot filters
 * @param {Array} requests - Every request for the confirm address
 * @returns {{since: number, all: Array, confirmed: Array}|null} `since` is the first confirmation of
 *   a pageview; `all` is every pageview from then on, `confirmed` those a browser vouched for. Null
 *   when nothing confirms (the script is not on the site yet).
 */
function splitConfirmed(pageviews, requests) {
  const { keys, since } = confirmedKeys(pageviews, requests);
  if (keys.size === 0) return null;
  // The page itself was fetched a moment before it could confirm
  const all = pageviews.filter((e) => timeOf(e) >= since - MIDNIGHT_GRACE_MS);
  return { since, all, confirmed: all.filter((e) => keys.has(confirmKeyOf(e))) };
}

/**
 * The visitor-days a browser vouched for (compare with confirmKeyOf), and when the first was.
 * @returns {{keys: Set<string>, since: number}}
 */
function confirmedKeys(pageviews, requests) {
  // Only a confirmation of a counted pageview says the script is live: a scanner's or a test's
  // stray POST must not start the comparison.
  const counted = new Set(requests.length ? pageviews.map(confirmKeyOf) : []);
  const keys = new Set();
  let since = Infinity;
  for (const r of requests) {
    if (r.method !== 'POST' || !(r.status >= 200 && r.status < 300)) continue;
    const t = timeOf(r);
    if (Number.isNaN(t)) continue;
    for (const key of [keyOf(r, t), keyOf(r, t - MIDNIGHT_GRACE_MS)]) {
      if (!counted.has(key)) continue;
      since = Math.min(since, t);
      keys.add(key);
    }
  }
  return { keys, since };
}

/**
 * Both counts over the same span, for comparing them.
 * @param {ReturnType<typeof splitConfirmed>} split
 * @param {Object} calculatorOptions - The options the site's own calculator got
 * @returns {Object|null}
 */
function confirmedAnalytics(split, calculatorOptions) {
  if (!split) return null;
  const noGeo = { available: false, lookup: () => null };
  const count = (entries) => {
    const calculator = new AnalyticsCalculator(calculatorOptions);
    calculator.processBatch(entries);
    const { visits, technology } = calculator.generateAudienceData(20, { geo: noGeo });
    return {
      totals: { pageviews: calculator.processedEntries.length, uniqueVisitors: calculator.uniqueVisitors.size, visits },
      devices: technology.devices,
      daily: calculator.generateTimeSeriesData('daily'),
    };
  };
  const confirmed = count(split.confirmed);
  const all = count(split.all);
  return {
    since: new Date(split.since).toISOString(),
    all: { ...all.totals, devices: all.devices },
    confirmed: { ...confirmed.totals, devices: confirmed.devices },
    daily: confirmed.daily,
  };
}

module.exports = { isConfirmRequest, confirmedKeys, confirmKeyOf, splitConfirmed, confirmedAnalytics };
