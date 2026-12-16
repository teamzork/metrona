/**
 * @fileoverview Keeps automated traffic out of the counts, two ways:
 *
 * - isLikelyBot(userAgent): crawlers, link previews, monitors and scripted clients that say what
 *   they are, plus browser strings no person still uses (Chrome before 100, Firefox before 90,
 *   iOS before 14, "Chrome" with no rendering engine, anything not starting "Mozilla/5.0").
 *   A heuristic that errs towards keeping real browsers.
 * - dropAutomatedVisitors(pageviews): clients that pretend to be a browser but read like a
 *   crawler. A visitor (address + user agent) is dropped for a UTC day when it made more than
 *   `maxDailyPageviews` pageviews that day, or at least `fastMinPageviews` with a median gap
 *   under `fastMedianGapMs` between them. On dimka.com in Dec 2026 a few dozen such visitors
 *   made ~45% of all "pageviews", crawling thousands of distinct pages a day from cloud ranges.
 */

const BOT_PATTERN = new RegExp(
  [
    'bot\\b', 'bot/', 'crawl', 'spider', 'slurp', 'mediapartners', 'facebookexternalhit', 'embedly',
    'preview', 'monitor', 'uptime', 'pingdom', 'headless', 'phantomjs', 'lighthouse', 'pagespeed',
    'curl/', 'wget/', 'python-requests', 'python-urllib', 'aiohttp', 'httpx', 'go-http-client',
    'okhttp', 'java/', 'libwww', 'node-fetch', 'undici', 'axios/', 'scrapy', 'feedfetcher', 'rss',
    'masko-sites-check',
    // Link previews and fetchers that are not someone reading the page
    'externalagent', 'externalfetcher', 'skypeuripreview', 'turnitin', 'marginalia', 'search/',
    'archiver', 'feedly', 'inoreader', 'newsblur', 'validator', 'scanner', 'nuclei', 'zgrab',
    'censys', 'nessus', 'nikto', 'sqlmap', 'httpclient',
    // Operating systems no person browses from any more
    'sunos', 'windows 9[58]', 'windows nt [45]\\.', 'windows ce',
  ].join('|'),
  'i'
);

/** Browser versions from before ~2021. People on them are vanishingly rare; scrapers use them a lot. */
function isOutdatedBrowser(ua) {
  const chrome = /\b(?:Chrome|CriOS)\/(\d+)\./.exec(ua);
  if (chrome && Number(chrome[1]) < 100) return true;
  const firefox = /\b(?:Firefox|FxiOS)\/(\d+)\./.exec(ua);
  if (firefox && Number(firefox[1]) < 90) return true;
  const ios = /\b(?:iPhone|CPU) OS (\d+)_/.exec(ua);
  if (ios && Number(ios[1]) < 14) return true;
  // "Chrome/120" with no engine token is hand-written, not a browser
  if (chrome && !/AppleWebKit|Gecko/.test(ua)) return true;
  return false;
}

/**
 * @param {string} userAgent
 * @returns {boolean} True for empty user agents, known automated clients and long-dead browsers
 */
function isLikelyBot(userAgent) {
  if (!userAgent || userAgent === '-') return true;
  // Every browser a person uses today starts like this; WhatsApp, Turnitin and the like do not.
  if (!/^Mozilla\/5\.0 /.test(userAgent)) return true;
  return BOT_PATTERN.test(userAgent) || isOutdatedBrowser(userAgent);
}

const BOT_FILTER_DEFAULTS = { maxDailyPageviews: 50, fastMinPageviews: 10, fastMedianGapMs: 2000 };

/**
 * Removes the pageviews of visitors that behave like crawlers (see the file comment).
 * @param {Array<{ip: string, userAgent: string, timestamp: Date|string}>} pageviews
 * @param {Object} [options] - maxDailyPageviews, fastMinPageviews, fastMedianGapMs
 * @returns {{kept: Array, dropped: number, droppedVisitorDays: number}}
 */
function dropAutomatedVisitors(pageviews, options = {}) {
  const o = { ...BOT_FILTER_DEFAULTS, ...options };
  const groups = new Map();
  pageviews.forEach((e, i) => {
    const t = new Date(e.timestamp).getTime();
    const day = Number.isNaN(t) ? '' : new Date(t).toISOString().slice(0, 10);
    const key = `${e.ip}\u0000${e.userAgent}\u0000${day}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push([t, i]);
  });

  const drop = new Set();
  let droppedVisitorDays = 0;
  for (const views of groups.values()) {
    let automated = views.length > o.maxDailyPageviews;
    if (!automated && views.length >= o.fastMinPageviews) {
      const times = views.map(([t]) => t).sort((a, b) => a - b);
      const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
      automated = gaps[Math.floor(gaps.length / 2)] < o.fastMedianGapMs;
    }
    if (automated) {
      droppedVisitorDays++;
      for (const [, i] of views) drop.add(i);
    }
  }
  return { kept: drop.size ? pageviews.filter((_, i) => !drop.has(i)) : pageviews, dropped: drop.size, droppedVisitorDays };
}

/**
 * Cloud and hosting networks: servers live there, people do not. VPN-style hosts (M247,
 * Datacamp) and the networks that carry iCloud Private Relay (Cloudflare, Akamai, Fastly) are
 * deliberately not here, so people behind them still count.
 */
const HOSTING_PATTERN = new RegExp(
  [
    'tencent', 'alibaba', 'aliyun', 'huawei cloud', 'huawei international', 'byteplus', 'bytedance',
    'volcano engine', 'baidu', '^google llc', 'google cloud', 'amazon', 'aws', 'microsoft', 'oracle',
    'digitalocean', 'linode', 'ovh', 'hetzner', 'contabo', 'scaleway', 'online s\\.a\\.s', 'vultr',
    'the constant company', 'choopa', 'leaseweb', 'hostinger', 'zenlayer', 'webglobe', 'web2objects',
    'colocrossing', 'psychz', 'kamatera', 'ionos', 'netcup', 'ucloud', 'kingsoft', 'tencent cloud',
    'hosting', 'datacenter', 'data center', 'server', 'vps', 'cloud computing', 'cloud infrastructure',
  ].join('|'),
  'i'
);

/** @param {string|null} organisation - An autonomous system's organisation name */
function isHostingNetwork(organisation) {
  return Boolean(organisation) && HOSTING_PATTERN.test(organisation);
}

/**
 * Removes pageviews from cloud and hosting networks, when an ASN database is there to say which.
 * @param {Array<{ip: string}>} pageviews
 * @param {{available: boolean, organisation: (ip: string) => string|null}} networks - A NetworkLookup
 * @returns {{kept: Array, dropped: number}}
 */
function dropHostingNetworks(pageviews, networks) {
  if (!networks || !networks.available) return { kept: pageviews, dropped: 0 };
  const kept = pageviews.filter((e) => !isHostingNetwork(networks.organisation(e.ip)));
  return { kept, dropped: pageviews.length - kept.length };
}

module.exports = { isLikelyBot, dropAutomatedVisitors, isHostingNetwork, dropHostingNetworks, BOT_FILTER_DEFAULTS };
