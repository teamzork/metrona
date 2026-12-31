const { VisitorGroups, pageOf, hostOf } = require('./visitor-groups');
const { identifyRobot } = require('./robots');
const { parseSitemap, mergeHistory } = require('./visitor-history');

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const GPT = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)';
const at = (time) => new Date(`2026-12-01T${time}Z`);
const hit = (ip, time, path, extra = {}) => ({ ip, userAgent: UA, timestamp: at(time), method: 'GET', path, status: 200, referrer: '-', ...extra });

function sort(entries, options = {}) {
  const groups = new VisitorGroups({
    ownDomains: ['example.com'],
    isPage: (e) => e.method === 'GET' && e.status < 400 && !/\.css$/.test(e.path),
    geo: { available: true, lookup: () => ({ countryCode: 'DE', country: 'Germany', region: 'Berlin', city: 'Berlin' }) },
    networks: { available: true, organisation: (ip) => (ip.startsWith('9.') ? 'Amazon.com, Inc.' : 'Home ISP') },
    ...options,
  });
  entries.forEach((e) => groups.add(e));
  return groups.finish();
}
const own = (p) => ({ referrer: `https://www.example.com${p}` });

describe('people and unsure visits', () => {
  const one = (entries, options) => {
    const [d] = sort(entries, options).days;
    return [d.people.visits, d.unsure.visits];
  };
  test('a link from another site is a sign of a person', () => expect(one([hit('1.1.1.1', '10:00:00', '/', { referrer: 'https://www.google.com/' })])).toEqual([1, 0]));
  test('a second page from a page of this site is too', () => expect(one([hit('1.1.1.1', '10:00:00', '/'), hit('1.1.1.1', '10:01:00', '/a', own('/'))])).toEqual([1, 0]));
  test('one page and no link is unsure', () => expect(one([hit('1.1.1.1', '10:00:00', '/')])).toEqual([0, 1]));
  test('two pages without following a link is unsure', () => expect(one([hit('1.1.1.1', '10:00:00', '/'), hit('1.1.1.1', '10:01:00', '/a')])).toEqual([0, 1]));
  test('a frame that loads with its page is not a second page', () => expect(one([hit('1.1.1.1', '10:00:00', '/frames'), hit('1.1.1.1', '10:00:01', '/frame', own('/frames'))])).toEqual([0, 1]));
  test('a reload is not a second page', () => expect(one([hit('1.1.1.1', '10:00:00', '/a'), hit('1.1.1.1', '10:01:00', '/a/', own('/a'))])).toEqual([0, 1]));
  test('a confirmed visit is a person', () =>
    expect(one([hit('1.1.1.1', '10:00:00', '/'), hit('1.1.1.1', '10:00:01', '/_m/v', { method: 'POST', status: 204 })], { confirmPath: '/_m/v' })).toEqual([1, 0]));
  test('referrer spam and bare addresses are not signs', () => {
    expect(one([hit('1.1.1.1', '10:00:00', '/', { referrer: 'http://semalt.com/x' })])).toEqual([0, 1]);
    expect(one([hit('1.1.1.1', '10:00:00', '/', { referrer: 'http://10.0.0.8/' })])).toEqual([0, 1]);
  });
  test('a forwarding domain counts only when the visitor goes on', () => {
    const o = { forwardingHosts: ['old.example.org'] };
    const via = { referrer: 'https://old.example.org/' };
    expect(one([hit('1.1.1.1', '10:00:00', '/', via)], o)).toEqual([0, 1]);
    expect(one([hit('1.1.1.1', '10:00:00', '/', via), hit('1.1.1.1', '10:01:00', '/a', own('/'))], o)).toEqual([1, 0]);
  });
  test('six pages at a few seconds each is not a person', () => {
    const pages = (step) => Array.from({ length: 6 }, (_, i) => hit('1.1.1.1', `10:${String(Math.floor((i * step) / 60)).padStart(2, '0')}:${String((i * step) % 60).padStart(2, '0')}`, `/p${i}`, own('/p')));
    expect(one(pages(4))).toEqual([0, 1]);
    expect(one(pages(30))).toEqual([1, 0]);
  });
});

test('a visit keeps where, what and how long, and nothing that names the visitor', () => {
  const found = sort([hit('203.0.113.77', '10:00:00', '/?token=secret', { referrer: 'https://www.google.com/search?q=private' }), hit('203.0.113.77', '10:05:00', '/a/?x=1', own('/'))]);
  expect(found.days[0].visits).toEqual([['google.com', 'DE', 'Desktop', 'Safari', 'macOS', 5, ['/', '/a']]]);
  expect(found.days[0].pages).toEqual({ '/': 1, '/a': 1 });
  expect(found.days[0].key).toEqual({ sources: { 'google.com': 1 }, countries: { DE: 1 }, devices: { Desktop: 1 }, browsers: { Safari: 1 }, systems: { macOS: 1 }, entered: { '/': 1 }, left: { '/a': 1 } });
  expect(found.days[0].cities).toEqual({ 'DE|Berlin|Berlin': 1 });
  const text = JSON.stringify({ ...found, pages: [...found.pages] });
  for (const secret of ['203.0.113', 'secret', 'private', 'AppleWebKit']) expect(text).not.toContain(secret);
});

describe('robots', () => {
  test('by purpose', () => {
    const kind = (ua) => identifyRobot(ua)?.kind ?? null;
    expect(kind(GPT)).toBe('ai_training');
    expect(kind('Mozilla/5.0 (compatible; ChatGPT-User/1.0; +https://openai.com/bot)')).toBe('ai_assistant');
    expect(kind('Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)')).toBe('search');
    expect(kind('curl/8.0')).toBe('script');
    expect(identifyRobot('Mozilla/5.0 (compatible; NewThingBot/2.0)')).toMatchObject({ name: 'NewThingBot', kind: 'other' });
    expect(kind(UA)).toBeNull();
    expect(kind('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 YaBrowser/24.12 Yowser/2.5 Safari/537.36')).toBeNull();
  });
  test('hosting networks and exploit scanners are scripts, with everything they asked for', () => {
    const [d] = sort([
      hit('9.9.9.9', '10:00:00', '/', { referrer: 'https://www.google.com/' }),
      hit('9.9.9.9', '10:00:01', '/s.css'),
      hit('2.2.2.2', '11:00:00', '/', { referrer: 'https://www.google.com/' }),
      hit('2.2.2.2', '11:00:01', '/wp-login.php', { status: 404 }),
    ]).days;
    expect(d.robots).toEqual({ script: 4 });
    expect(d.probes).toBe(1);
    expect(d.people.visits + d.unsure.visits).toBe(0);
  });
  test('a failed API call does not make a visitor a scanner', () => {
    const [d] = sort([hit('1.1.1.1', '10:00:00', '/', { referrer: 'https://www.google.com/' }), hit('1.1.1.1', '10:00:01', '/api/score', { status: 404, ...own('/game') })]).days;
    expect(d.people.visits).toBe(1);
  });
  test('own monitors are ignored', () => expect(sort([hit('1.1.1.1', '10:00:00', '/', { userAgent: 'my-monitor/1' })], { ignoreAgents: ['my-monitor'] }).days).toEqual([]));
  test('botFilter: false sorts nothing out', () => expect(sort([hit('9.9.9.9', '10:00:00', '/', { userAgent: GPT })], { botFilter: false }).days[0].unsure.visits).toBe(1));
});

describe('broken links', () => {
  const dead = (path, extra) => hit('1.1.1.1', '10:00:00', path, { status: 404, ...extra });
  test('who hit it, where the link is, and whether it was fixed', () => {
    const { broken, days } = sort([dead('/gone', own('/list')), dead('/gone', { userAgent: GPT }), dead('/back', { referrer: 'https://other.org/x' }), hit('1.1.1.2', '12:00:00', '/back')]);
    expect(broken).toMatchObject([
      { path: '/gone', browsers: 1, ai: 1, linked_from: ['/list'], fixed: false },
      { path: '/back', browsers: 1, outside: ['other.org'], fixed: true },
    ]);
    expect(days[0].broken).toBe(3);
  });
  test('guesses with no link anywhere are left out', () => {
    const { broken, days } = sort([dead('/nothing'), dead('/backup.zip'), dead('/me', own('/me'))]);
    expect(broken).toEqual([]);
    expect(days[0]).toMatchObject({ broken: 2, probes: 1 });
  });
});

test('addresses', () => {
  expect(pageOf('//a//b/?q=1')).toBe('/a/b');
  expect(pageOf('/caf%C3%A9')).toBe('/café');
  expect(pageOf('/100%')).toBe('/100%');
  expect(hostOf('android-app://com.google.android.googlequicksearchbox/')).toBe('com.google.android.googlequicksearchbox');
  expect(hostOf('nonsense')).toBeNull();
});

describe('history', () => {
  const site = { id: 'x', name: 'x', domain: 'example.com' };
  const day = (date, requests, visits = [['a.com', 'DE', 'Mobile', 'Safari', 'iOS', 1, ['/']]]) => ({ date, requests, visits });
  const found = (days, pages = []) => ({ days, pages: new Map(pages), broken: [] });
  const now = new Date('2026-12-20T00:00:00Z');

  test('a half-deleted log never replaces the whole day, a fuller one does', () => {
    const first = mergeHistory(null, found([day('2026-12-01', 100), day('2026-12-02', 50)]), { site, now });
    const next = mergeHistory(first, found([day('2026-12-01', 40), day('2026-12-02', 60)]), { site, now });
    expect(next.days.map((d) => d.requests)).toEqual([100, 60]);
  });
  test('single visits go after visitDays, the day stays', () => {
    const { days } = mergeHistory(null, found([day('2026-12-01', 5), day('2026-12-19', 5)]), { site, now, visitDays: 7 });
    expect(days.map((d) => d.visits.length)).toEqual([0, 1]);
  });
  test('a day keeps its key numbers when its visits go, even one written before they existed', () => {
    const out = mergeHistory(null, found([day('2026-12-01', 5), day('2026-12-19', 5)]), { site, now, visitDays: 7 });
    expect(out.days[0]).toMatchObject({ visits: [], key: { sources: { 'a.com': 1 }, countries: { DE: 1 }, entered: { '/': 1 } } });
    expect(out.visits_from).toBe('2026-12-19');
    const later = mergeHistory(out, found([day('2027-06-01', 5)]), { site, now: new Date('2027-06-02T00:00:00Z'), visitDays: 7 });
    expect(later.days.map((d) => d.key.sources)).toEqual([{ 'a.com': 1 }, { 'a.com': 1 }, { 'a.com': 1 }]);
  });
  test('pages keep their first dates, and listed pages nobody opened are there', () => {
    const info = (o) => ({ unsure: 0, robots: 0, first_seen: null, last_person: null, ...o });
    const first = mergeHistory(null, found([day('2026-12-01', 1)], [['/a', info({ first_seen: '2026-12-01', last_person: '2026-12-01' })], ['/junk', info({ robots: 9 })]]), { site, now, sitemap: new Map([['/a', '2026-11-30'], ['/quiet', null]]) });
    expect(first.pages.map((p) => p.path)).toEqual(['/a', '/quiet']);
    const next = mergeHistory(first, found([day('2027-02-01', 1)], [['/a', info({ first_seen: '2027-02-01' })]]), { site, now, sitemap: new Map([['/a', '2027-01-15']]) });
    expect(next.pages).toEqual([expect.objectContaining({ path: '/a', added: '2026-11-30', first_seen: '2026-12-01', last_person: '2026-12-01' })]);
  });
  test('sitemap', () => {
    const xml = '<urlset><url><loc>https://example.com/</loc></url><url>\n<loc> https://example.com/a&amp;b/ </loc><lastmod>2026-12-05T10:00:00Z</lastmod></url></urlset>';
    expect([...parseSitemap(xml)]).toEqual([['/', null], ['/a&b', '2026-12-05']]);
  });
});
