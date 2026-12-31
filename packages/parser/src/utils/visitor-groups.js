/**
 * @fileoverview Who is behind the requests: people, robots, or visits nobody can tell.
 *
 * The other numbers leave robots out and count what is left as people. On a small site most of
 * what is left is still not people: crawlers that copy a browser's user agent, open one page and
 * never come back. This sorts every request instead of dropping it:
 *
 * - **People**: visits with a sign of a person. They came through a link on another site, opened a
 *   second page from a page of this one (not at once, as a frame does), or a browser confirmed them (browser-confirm.js).
 * - **Suspicious**: visits that came through a link but look like a crowd of fake ones: one page, in
 *   a browser years out of date, from a site that sends hardly anyone else. Some may be real, so
 *   they are kept whole, beside the people and not among them.
 * - **Unsure**: visits that pass the bot filters and show no such sign. Some are people who typed
 *   the address or opened a bookmark.
 * - **Robots**: by purpose (robots.js), plus scripts and scanners that pretend to be browsers.
 *
 * What it keeps per day has no address and no visitor hash: a visit is where it came from, the
 * country, the device, how long it lasted and the pages it opened.
 */

const { dropAutomatedVisitors, isHostingNetwork } = require('./bot-filter');
const { classifyUserAgent, isOldBrowser } = require('./user-agent');
const { identifyRobot } = require('./robots');
const { isConfirmRequest, confirmedKeys, confirmKeyOf } = require('./browser-confirm');
const { VISIT_GAP_MS } = require('./audience');

/** Only scanners ask for these; an address that got an error for one is not a person's. */
const EXPLOIT = /\.(?:php\d?|env|aspx?|jsp|sql|git|cgi|bak|swp)\b|\/wp-|\/\.(?!well-known)|xmlrpc|phpmy|cgi-bin|\/vendor\/|\/actuator|\/etc\/|\/server-status/i;
/** Often a scanner, but a real site may have them, so they only keep a missing page out of the broken links. */
const PROBE = /\.(?:ya?ml|log|old|save|conf|prod|toml|py|orig|key|db|local|dev|gz|rtf|ini|zip|tar|rar)$|\/(?:admin|config|api|login|backup|debug|graphql|console|_next|swagger|\.well-known)\b/i;

/** Files people fetch to keep. Never pages; counted on their own. */
const DOWNLOAD_TYPES = ['dmg', 'pkg', 'zip', 'exe', 'msi', 'apk', 'deb', 'rpm', 'iso', '7z', 'rar', 'gz', 'epub'];
/** Apps fetching their own updates: Apple's networking library names the app and says CFNetwork. */
const APP_UPDATER = /\bCFNetwork\/|\bSparkle\/|^Homebrew\//;
/** More different files than this in a day is a robot emptying the shelf. */
const MANY_DOWNLOADS = 30;

/** Sites that send fake visits so their address shows up in reports like this one. */
const REFERRER_SPAM = ['semalt.com', 'buttons-for-website.com', 'linksdirectory.', 'serpcraft.', 'universitas-brot'];

/** Six pages or more in under ten seconds each is a machine reading, not a person. */
const TOO_FAST = { pages: 6, secondsPerPage: 10 };

/** A page opened sooner than this after the last one is a frame or a redirect, not a click. */
const CLICK_MS = 2000;

/**
 * A visit is judged with the others from its source: one person with an old phone is not suspicious,
 * a site whose visitors nearly all have old browsers and leave at once is.
 */
const FAKE_CROWD = { visits: 3, share: 0.75 };

const LIMITS = { visitsPerDay: 1000, pathLength: 200, broken: 300, linkedFrom: 5, robotsPerDay: 40, keyRows: 100 };

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

function bump(map, key, by = 1) {
  map.set(key, (map.get(key) || 0) + by);
}

const top = (map, limit) => [...map].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, limit);

/** The page an address stands for: no query, no trailing slash, readable letters. */
function pageOf(address) {
  let p = String(address || '/').split(/[?#]/)[0].replace(/\/{2,}/g, '/');
  try {
    p = decodeURIComponent(p);
  } catch {
    // A stray % sign: keep the address as it was written
  }
  if (p.length > 1) p = p.replace(/\/+$/, '') || '/';
  return p.slice(0, LIMITS.pathLength);
}

/** @returns {string|null} The referrer's host, or null for none and for bare IP addresses */
function hostOf(referrer) {
  if (!referrer || referrer === '-') return null;
  try {
    const host = new URL(referrer).hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
    if (!host.includes('.') || /^[\d.]+$/.test(host) || host.startsWith('[')) return null;
    return host.slice(0, 100);
  } catch {
    return null;
  }
}

/**
 * What a day's visits add up to, kept for good after the visits themselves are dropped: how many
 * visits had each source, country, device, browser and system, and entered at and left from each page.
 * @param {Array} rows - Visits as finish() lists them
 */
function keyNumbers(rows) {
  const lists = { sources: 0, countries: 1, devices: 2, browsers: 3, systems: 4 };
  const key = {};
  const count = (name, value) => {
    const map = new Map();
    for (const row of rows) {
      const v = value(row);
      if (v !== null && v !== undefined) bump(map, v);
    }
    key[name] = Object.fromEntries(top(map, LIMITS.keyRows));
  };
  for (const [name, column] of Object.entries(lists)) count(name, (row) => row[column]);
  count('entered', (row) => row[6][0]);
  count('left', (row) => row[6][row[6].length - 1]);
  return key;
}

class VisitorGroups {
  /**
   * @param {Object} options
   * @param {string[]} options.ownDomains - The site's hostnames; their subdomains count as own too
   * @param {(entry: Object) => boolean} options.isPage - Whether a request opened a page
   * @param {import('./geo').GeoLookup} options.geo
   * @param {import('./geo').NetworkLookup} options.networks
   * @param {Object|false} [options.botFilter] - parserOptions.botFilter
   * @param {string} [options.confirmPath] - parserOptions.confirmPath
   * @param {string[]} [options.ignoreAgents] - Text in the user agent of your own monitors
   * @param {string[]} [options.forwardingHosts] - Domains that only redirect here
   * @param {string[]} [options.referrerSpam] - More hosts (or parts of one) to distrust
   * @param {string[]} [options.downloadTypes] - More file endings that are downloads on this site, such as otf
   * @param {string[]} [options.siblingSites] - Your other sites: a download from one of their pages
   *   keeps the page's address, where any other site keeps only its name
   */
  constructor(options) {
    this.options = options;
    this.own = (options.ownDomains || []).map((d) => String(d).toLowerCase().replace(/^www\./, ''));
    this.ignore = (options.ignoreAgents || []).map((a) => a.toLowerCase());
    this.forwarding = (options.forwardingHosts || []).map((h) => h.toLowerCase());
    const types = [...DOWNLOAD_TYPES, ...(options.downloadTypes || []).map((t) => t.toLowerCase().replace(/^\./, ''))];
    this.isDownload = (page) => types.includes(/\.([a-z0-9]+)$/i.exec(page)?.[1].toLowerCase());
    this.siblings = (options.siblingSites || []).map((d) => String(d).toLowerCase().replace(/^www\./, ''));
    this.spam = [...REFERRER_SPAM, ...(options.referrerSpam || []).map((h) => h.toLowerCase())];

    this.agents = new Map(); // user agent → robot, null (reads like a browser) or 'ignore'
    this.pages = new Map(); // address → page, so repeated addresses share one string
    this.days = new Map(); // day → { requests, probes, broken, robots, bots }
    this.scanners = new Set(); // addresses that asked for an exploit
    this.browserPages = []; // pages opened by what reads like a browser
    this.browserOther = new Map(); // address → day → other requests
    this.confirms = [];
    this.downloads = []; // { t, page, ip, agent, from, kind } where kind is 'robots', 'apps' or null (a browser)
    this.missing = []; // 404s by what reads like a browser: { t, page, from, ip }
    this.brokenPages = new Map();
    this.robotViews = new Map(); // page → views
    this.firstSeen = new Map(); // page → ms
    this.lastFound = new Map(); // page → ms it was last answered properly
  }

  isOwn(host) {
    return this.own.some((d) => host === d || host.endsWith(`.${d}`));
  }

  day(ms) {
    const key = dayOf(ms);
    if (!this.days.has(key)) this.days.set(key, { requests: 0, probes: 0, broken: 0, robots: new Map(), bots: new Map() });
    return this.days.get(key);
  }

  agent(userAgent) {
    if (!this.agents.has(userAgent)) {
      const lower = String(userAgent || '').toLowerCase();
      this.agents.set(userAgent, this.ignore.some((a) => lower.includes(a)) ? 'ignore' : this.options.botFilter === false ? null : identifyRobot(userAgent));
    }
    return this.agents.get(userAgent);
  }

  page(address) {
    let page = this.pages.get(address);
    if (page === undefined) {
      page = pageOf(address);
      this.pages.set(address, page);
    }
    return page;
  }

  /** One parsed log line. */
  add(entry) {
    const t = new Date(entry.timestamp).getTime();
    if (Number.isNaN(t) || !entry.path) return;
    const robot = this.agent(entry.userAgent);
    if (robot === 'ignore') return;
    const day = this.day(t);
    day.requests++;
    if (isConfirmRequest(entry, this.options.confirmPath)) {
      if (!robot) this.confirms.push(entry);
      return;
    }

    const page = this.page(entry.path);
    if (entry.status >= 400 && EXPLOIT.test(page)) {
      day.probes++;
      if (robot) {
        this.countRobot(day, robot, entry);
      } else {
        this.scanners.add(entry.ip);
        this.countOther(entry.ip, t);
      }
      return;
    }

    const opened = this.options.isPage(entry);
    if (opened) {
      if (!this.firstSeen.has(page) || t < this.firstSeen.get(page)) this.firstSeen.set(page, t);
      if (!(this.lastFound.get(page) >= t)) this.lastFound.set(page, t);
    }
    // 304: a CDN checked its copy with the server, then gave the visitor the whole file
    if (entry.method === 'GET' && [200, 206, 304].includes(entry.status) && this.isDownload(page)) {
      const updater = APP_UPDATER.test(entry.userAgent);
      this.downloads.push({ t, page, ip: entry.ip, agent: entry.userAgent, from: this.linkOf(entry.referrer), kind: updater ? 'apps' : robot ? 'robots' : null });
      // An app updating itself is no robot reading the site
      if (updater) return;
    }
    if (robot) {
      this.countRobot(day, robot, entry);
      if (opened) bump(this.robotViews, page);
      if (entry.status === 404 && entry.method === 'GET') this.countMissing(entry, page, t, robot.kind);
    } else if (opened) {
      this.browserPages.push(entry);
    } else {
      this.countOther(entry.ip, t);
      if (entry.status === 404 && entry.method === 'GET') this.missing.push({ entry, page, t });
    }
  }

  countOther(ip, t) {
    if (!this.browserOther.has(ip)) this.browserOther.set(ip, new Map());
    bump(this.browserOther.get(ip), dayOf(t));
  }

  countRobot(day, robot, entry) {
    bump(day.robots, robot.kind);
    if (!day.bots.has(robot.name)) day.bots.set(robot.name, { company: robot.company, kind: robot.kind, requests: 0, missing: 0 });
    const bot = day.bots.get(robot.name);
    bot.requests++;
    if (entry.status === 404) bot.missing++;
  }

  countMissing(entry, page, t, kind) {
    // A page of this site that links here. Robots often name the page itself or the home page
    // without having followed a link, so neither counts.
    let from = null;
    let outside = null;
    const host = hostOf(entry.referrer);
    if (host && this.isOwn(host)) {
      const p = pageOf(entry.referrer.replace(/^[a-z]+:\/\/[^/]+/i, '') || '/');
      if (p !== page && p !== '/') from = p;
    } else if (host && !this.isSpam(host)) outside = host;
    if (!from && PROBE.test(page)) {
      this.day(t).probes++;
      return;
    }
    this.day(t).broken++;
    if (!this.brokenPages.has(page)) this.brokenPages.set(page, { browsers: 0, search: 0, ai: 0, other: 0, from: new Map(), outside: new Map(), first: t, last: t });
    const b = this.brokenPages.get(page);
    b[kind === null ? 'browsers' : kind === 'search' ? 'search' : kind.startsWith('ai_') ? 'ai' : 'other']++;
    b.first = Math.min(b.first, t);
    b.last = Math.max(b.last, t);
    if (from) bump(b.from, from);
    if (outside) bump(b.outside, outside);
  }

  /** Where a download was started: a page of this site or a sibling, else the site's name. */
  linkOf(referrer) {
    const host = hostOf(referrer);
    if (!host || this.isSpam(host)) return null;
    const page = () => pageOf(referrer.replace(/^[a-z-]+:\/\/[^/]+/i, '') || '/');
    if (this.isOwn(host)) return page();
    return this.siblings.some((d) => host === d || host.endsWith(`.${d}`)) ? `${host}${page()}` : host;
  }

  /**
   * Downloads per day and file. The same visitor fetching the same file again that day is one
   * download: browsers ask twice, and download managers take a file in parts.
   */
  downloadDays(isScript) {
    const files = new Map(); // visitor-day → the different files it took
    const visitorDay = (d) => `${d.ip}\u0000${d.agent}\u0000${dayOf(d.t)}`;
    for (const d of this.downloads) {
      if (!files.has(visitorDay(d))) files.set(visitorDay(d), new Set());
      files.get(visitorDay(d)).add(d.page);
    }
    const seen = new Set();
    const days = new Map();
    // One with a link first, so a repeat without it does not hide where the download came from
    for (const d of [...this.downloads].sort((a, b) => (b.from !== null) - (a.from !== null) || a.t - b.t)) {
      const key = `${visitorDay(d)}\u0000${d.page}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const automated = this.options.botFilter !== false && (isScript(d.ip) || files.get(visitorDay(d)).size > MANY_DOWNLOADS);
      const kind = d.kind || (automated ? 'robots' : d.from ? 'people' : 'unsure');
      const date = dayOf(d.t);
      if (!days.has(date)) days.set(date, new Map());
      const day = days.get(date);
      if (!day.has(d.page)) day.set(d.page, { people: 0, unsure: 0, apps: 0, robots: 0, from: new Map() });
      const file = day.get(d.page);
      file[kind]++;
      if (kind === 'people') bump(file.from, d.from);
    }
    return days;
  }

  isSpam(host) {
    return this.spam.some((s) => host.includes(s));
  }

  /** Splits what reads like a browser into visits and scripts. */
  visits() {
    const { botFilter, networks } = this.options;
    const hosted = new Map();
    const fromHosting = (ip) => {
      if (botFilter === false || botFilter?.hostingNetworks === false || !networks?.available) return false;
      if (!hosted.has(ip)) hosted.set(ip, isHostingNetwork(networks.organisation(ip)));
      return hosted.get(ip);
    };
    const isScript = (ip) => botFilter !== false && (this.scanners.has(ip) || fromHosting(ip));
    this.downloaded = this.downloadDays(isScript);
    const calm = botFilter === false ? this.browserPages : dropAutomatedVisitors(this.browserPages, botFilter || {}).kept;
    const calmSet = new Set(calm);

    const script = { name: 'Fake browsers and scanners', company: null, kind: 'script' };
    const kept = [];
    for (const e of this.browserPages) {
      if (calmSet.has(e) && !isScript(e.ip)) {
        kept.push(e);
        continue;
      }
      this.countRobot(this.day(new Date(e.timestamp).getTime()), script, e);
      bump(this.robotViews, this.page(e.path));
    }
    for (const [ip, perDay] of this.browserOther) {
      if (!isScript(ip)) continue;
      for (const [d, n] of perDay) {
        const day = this.days.get(d);
        bump(day.robots, 'script', n);
        if (!day.bots.has(script.name)) day.bots.set(script.name, { company: null, kind: 'script', requests: 0, missing: 0 });
        day.bots.get(script.name).requests += n;
      }
    }
    for (const { entry, page, t } of this.missing) if (!isScript(entry.ip)) this.countMissing(entry, page, t, null);

    const byVisitor = new Map();
    for (const e of kept) {
      const key = `${e.ip}\u0000${e.userAgent}`;
      if (!byVisitor.has(key)) byVisitor.set(key, []);
      byVisitor.get(key).push(e);
    }
    const confirmed = confirmedKeys(kept, this.confirms).keys;
    const visits = [];
    for (const [visitor, views] of byVisitor) {
      views.sort((a, b) => a.timestamp - b.timestamp);
      let start = 0;
      for (let i = 1; i <= views.length; i++) {
        if (i < views.length && views[i].timestamp - views[i - 1].timestamp <= VISIT_GAP_MS) continue;
        visits.push(this.visit(visitor, views.slice(start, i), confirmed));
        start = i;
      }
    }
    if (botFilter !== false) this.markSuspicious(visits);
    return visits.sort((a, b) => a.t - b.t);
  }

  markSuspicious(visits) {
    const bySource = new Map();
    for (const v of visits) {
      if (!v.person || !v.source) continue;
      if (!bySource.has(v.source)) bySource.set(v.source, []);
      bySource.get(v.source).push(v);
    }
    for (const list of bySource.values()) {
      const alike = list.filter((v) => !v.proven && v.pages.length === 1 && isOldBrowser(v.userAgent, v.t));
      if (alike.length < FAKE_CROWD.visits || alike.length / list.length < FAKE_CROWD.share) continue;
      for (const v of alike) v.suspicious = true;
    }
  }

  visit(visitor, views, confirmed) {
    const first = views[0];
    const t = first.timestamp.getTime();
    const pages = [];
    for (const v of views) {
      const p = this.page(v.path);
      if (pages[pages.length - 1] !== p) pages.push(p); // a reload or a redirect to itself is one page
    }
    const seconds = (views[views.length - 1].timestamp - first.timestamp) / 1000;
    const host = hostOf(first.referrer);
    const source = host && !this.isOwn(host) ? host : null;
    // Scanners follow a forwarding domain's redirect and stop at the page it leads to.
    const forwardedOnly = source !== null && pages.length === 1 && this.forwarding.some((h) => source === h || source.endsWith(`.${h}`));
    const cameThroughLink = source !== null && !this.isSpam(source) && !forwardedOnly;
    const wentOn = pages.length > 1 && views.some((v, i) => {
      if (i === 0 || v.timestamp - views[i - 1].timestamp < CLICK_MS) return false;
      if (this.page(v.path) === this.page(views[i - 1].path)) return false;
      const from = hostOf(v.referrer);
      return from !== null && this.isOwn(from);
    });
    const tooFast = pages.length >= TOO_FAST.pages && seconds / pages.length < TOO_FAST.secondsPerPage;
    const seenByBrowser = views.some((v) => confirmed.has(confirmKeyOf(v)));
    const spam = source !== null && this.isSpam(source);
    return {
      visitor,
      t,
      day: dayOf(t),
      person: !tooFast && !spam && (cameThroughLink || wentOn || seenByBrowser),
      proven: seenByBrowser || wentOn,
      source: spam ? null : source,
      ip: first.ip,
      userAgent: first.userAgent,
      minutes: Math.round(seconds / 60),
      pages,
    };
  }

  /**
   * @returns {Object} `days` (one record per UTC day in the logs) and what is only known over the
   *   whole window: `pages` and `broken`
   */
  finish() {
    const visits = this.visits();
    const geo = this.options.geo;
    const unsureViews = new Map();
    const lastPerson = new Map();
    const perDay = new Map([...this.days.keys()].map((d) => [d, []]));
    for (const v of visits) {
      perDay.get(v.day).push(v);
      for (const p of v.pages) {
        if (!v.person) bump(unsureViews, p);
        else if (v.suspicious) continue;
        else if (!(lastPerson.get(p) > v.day)) lastPerson.set(p, v.day);
      }
    }

    const summary = (list) => ({
      visits: list.length,
      visitors: new Set(list.map((v) => v.visitor)).size,
      views: list.reduce((n, v) => n + v.pages.length, 0),
      one_page: list.filter((v) => v.pages.length === 1).length,
    });

    /** All that is kept about a day's visits of one kind. */
    const group = (list) => {
      const views = new Map();
      const cities = new Map();
      const rows = list.map((v) => {
        for (const p of v.pages) bump(views, p);
        const place = geo.lookup(v.ip);
        if (place && place.countryCode && (place.region || place.city)) bump(cities, `${place.countryCode}|${place.region || ''}|${place.city || ''}`);
        const tech = classifyUserAgent(v.userAgent);
        return [v.source, (place && place.countryCode) || null, tech.device, tech.browser, tech.os, v.minutes, v.pages];
      });
      return {
        total: summary(list),
        pages: Object.fromEntries(top(views, 500)),
        cities: Object.fromEntries(top(cities, 100)),
        key: keyNumbers(rows),
        visits: rows.slice(0, LIMITS.visitsPerDay),
      };
    };

    const days = [...this.days.keys()].sort().map((date) => {
      const d = this.days.get(date);
      const ofDay = perDay.get(date);
      const people = group(ofDay.filter((v) => v.person && !v.suspicious));
      const suspicious = ofDay.filter((v) => v.suspicious);
      return {
        date,
        requests: d.requests,
        people: people.total,
        unsure: summary(ofDay.filter((v) => !v.person)),
        ...(suspicious.length > 0 && { suspicious: group(suspicious) }),
        robots: Object.fromEntries(top(d.robots, 20)),
        bots: [...d.bots]
          .sort((a, b) => b[1].requests - a[1].requests)
          .slice(0, LIMITS.robotsPerDay)
          .map(([name, b]) => [name, b.company, b.kind, b.requests, b.missing]),
        probes: d.probes,
        broken: d.broken,
        pages: people.pages,
        cities: people.cities,
        key: people.key,
        ...(this.downloaded.has(date) && {
          downloads: Object.fromEntries([...this.downloaded.get(date)].slice(0, LIMITS.keyRows).map(([file, d]) => [file, { ...d, from: Object.fromEntries(top(d.from, 20)) }])),
        }),
        visits: people.visits,
      };
    });

    const known = new Set([...lastPerson.keys(), ...unsureViews.keys()]);
    const pages = new Map();
    for (const p of new Set([...known, ...this.robotViews.keys()])) {
      pages.set(p, {
        unsure: unsureViews.get(p) || 0,
        robots: this.robotViews.get(p) || 0,
        first_seen: this.firstSeen.has(p) ? dayOf(this.firstSeen.get(p)) : null,
        last_person: lastPerson.get(p) || null,
      });
    }

    const hits = (b) => b.browsers + b.search + b.ai + b.other;
    const broken = [...this.brokenPages]
      .filter(([, b]) => b.from.size || b.outside.size)
      .sort((a, b) => (b[1].from.size > 0) - (a[1].from.size > 0) || hits(b[1]) - hits(a[1]))
      .slice(0, LIMITS.broken)
      .map(([path, b]) => ({
        path,
        browsers: b.browsers,
        search: b.search,
        ai: b.ai,
        other: b.other,
        linked_from: top(b.from, LIMITS.linkedFrom).map(([p]) => p),
        outside: top(b.outside, LIMITS.linkedFrom).map(([h]) => h),
        first_seen: dayOf(b.first),
        last_seen: dayOf(b.last),
        // Answered properly since the last failure
        fixed: (this.lastFound.get(path) || 0) > b.last,
      }));
    return { days, pages, broken };
  }
}

module.exports = { VisitorGroups, keyNumbers, pageOf, hostOf };
