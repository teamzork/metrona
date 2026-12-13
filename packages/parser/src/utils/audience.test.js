const { calculateAudience } = require('./audience');
const { classifyUserAgent } = require('./user-agent');
const { GeoLookup } = require('./geo');
const { AnalyticsCalculator } = require('./analytics-calculator');
const { toDashboardSchema } = require('./dashboard-export');

const UA = {
  macSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  winChrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  winEdge:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  ipadChrome:
    'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1',
  androidPhone:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  androidTablet:
    'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Safari/537.36',
  linuxFirefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
};

describe('classifyUserAgent', () => {
  test.each([
    ['macSafari', 'Safari', 'macOS', 'Desktop'],
    ['winChrome', 'Chrome', 'Windows', 'Desktop'],
    ['winEdge', 'Edge', 'Windows', 'Desktop'],
    ['iphone', 'Safari', 'iOS', 'Mobile'],
    ['ipadChrome', 'Chrome', 'iPadOS', 'Tablet'],
    ['androidPhone', 'Chrome', 'Android', 'Mobile'],
    ['androidTablet', 'Samsung Internet', 'Android', 'Tablet'],
    ['linuxFirefox', 'Firefox', 'Linux', 'Desktop'],
  ])('%s', (key, browser, os, device) => {
    expect(classifyUserAgent(UA[key])).toEqual({ browser, os, device });
  });

  test('unknown strings are Other on a desktop', () => {
    expect(classifyUserAgent('SomethingElse/1.0')).toEqual({ browser: 'Other', os: 'Other', device: 'Desktop' });
  });
});

const t0 = Date.parse('2026-12-01T10:00:00Z');
const at = (min) => new Date(t0 + min * 60000);
const view = (visitor, min, path, extra = {}) => ({ visitor, ip: `10.0.0.${visitor.length}`, userAgent: UA.macSafari, path, timestamp: at(min), ...extra });
const noGeo = { available: false, lookup: () => null };

describe('calculateAudience', () => {
  test('splits visits on a 30-minute gap and derives bounce, duration, entry and exit', () => {
    const entries = [
      // a: one visit of three pages over 20 minutes, then a lone pageview an hour later
      view('a', 0, '/'),
      view('a', 10, '/blog'),
      view('a', 20, '/about'),
      view('a', 80, '/blog'),
      // bb: a single bounce
      view('bb', 5, '/blog'),
    ];
    const a = calculateAudience(entries, { geo: noGeo });
    expect(a.visits).toMatchObject({ total: 3, bounces: 2, bounceRate: 66.67, viewsPerVisit: 1.67, avgDurationSeconds: 400 });
    expect(a.entryPages).toEqual([
      { path: '/blog', visits: 2, percentage: 66.67 },
      { path: '/', visits: 1, percentage: 33.33 },
    ]);
    expect(a.exitPages[0]).toEqual({ path: '/blog', visits: 2, percentage: 66.67 });
    expect(a.geography).toBeUndefined();
  });

  test('order of input does not matter', () => {
    const entries = [view('a', 20, '/c'), view('a', 0, '/a'), view('a', 10, '/b')];
    const a = calculateAudience(entries, { geo: noGeo });
    expect(a.visits.total).toBe(1);
    expect(a.entryPages[0].path).toBe('/a');
    expect(a.exitPages[0].path).toBe('/c');
  });

  test('technology counts each visitor once, by their first pageview', () => {
    const entries = [
      view('a', 0, '/', { userAgent: UA.iphone }),
      view('a', 1, '/x', { userAgent: UA.iphone }),
      view('bb', 0, '/', { userAgent: UA.winChrome }),
      view('ccc', 0, '/', { userAgent: UA.winEdge }),
    ];
    const { technology } = calculateAudience(entries, { geo: noGeo });
    expect(technology.operatingSystems).toEqual([
      { name: 'Windows', visitors: 2, percentage: 66.67 },
      { name: 'iOS', visitors: 1, percentage: 33.33 },
    ]);
    expect(technology.devices.map((d) => d.name)).toEqual(['Desktop', 'Mobile']);
  });

  test('geography with a lookup: countries, regions and cities of visitors', () => {
    const places = {
      '10.0.0.1': { country: 'United States', countryCode: 'US', region: 'California', city: 'San Jose' },
      '10.0.0.2': { country: 'North Macedonia', countryCode: 'MK', region: 'Skopje', city: 'Skopje' },
      '10.0.0.3': { country: 'United States', countryCode: 'US', region: 'New York', city: null },
    };
    const geo = { available: true, lookup: (ip) => places[ip] || null };
    const entries = [view('a', 0, '/'), view('bb', 0, '/'), view('ccc', 0, '/'), view('dddd', 0, '/')];
    const { geography } = calculateAudience(entries, { geo });
    expect(geography.locatedVisitors).toBe(3);
    expect(geography.countries).toEqual([
      { code: 'US', name: 'United States', visitors: 2, percentage: 50 },
      { code: 'MK', name: 'North Macedonia', visitors: 1, percentage: 25 },
    ]);
    expect(geography.regions).toHaveLength(3);
    expect(geography.cities.map((c) => c.name).sort()).toEqual(['San Jose', 'Skopje']);
  });
});

describe('GeoLookup', () => {
  test('without a database it is unavailable and returns null', () => {
    const geo = new GeoLookup('/nonexistent/geo.mmdb');
    expect(geo.available).toBe(false);
    expect(geo.lookup('8.8.8.8')).toBeNull();
  });
});

describe('through the calculator into the dashboard file', () => {
  test('summary gains visits, bounce rate, views per visit and duration', () => {
    const calc = new AnalyticsCalculator({ salt: 's' });
    const base = { method: 'GET', status: 200, userAgent: UA.macSafari };
    calc.processBatch([
      { ...base, ip: '1.1.1.1', path: '/', timestamp: at(0) },
      { ...base, ip: '1.1.1.1', path: '/blog', timestamp: at(2) },
      { ...base, ip: '2.2.2.2', path: '/blog', timestamp: at(3) },
    ]);
    const audience = calc.generateAudienceData(10, { geo: noGeo });
    const out = toDashboardSchema({ metadata: { site: { id: 'x' } }, summary: {}, audience });
    expect(out.summary).toMatchObject({ visits: 2, bounce_rate: 50, views_per_visit: 1.5, avg_visit_duration_seconds: 60 });
    expect(out.entry_pages.map((p) => p.path).sort()).toEqual(['/', '/blog']);
    expect(out.technology.browsers).toEqual([{ name: 'Safari', visitors: 2, percentage: 100 }]);
    expect(out.geography).toBeUndefined();
  });
});
