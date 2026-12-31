const { isConfirmRequest, splitConfirmed, confirmedAnalytics } = require('./browser-confirm');

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const view = (ip, time, path = '/', extra = {}) => ({ ip, userAgent: UA, path, method: 'GET', status: 200, timestamp: new Date(time), ...extra });
const ping = (ip, time, extra = {}) => view(ip, time, '/_m/v', { method: 'POST', status: 204, ...extra });
const paths = (list) => list.map((e) => `${e.ip}${e.path}`);

test('the confirm address is recognised with a query, and only when set', () => {
  expect(isConfirmRequest({ path: '/_m/v?x=1' }, '/_m/v')).toBe(true);
  expect(isConfirmRequest({ path: '/_m/video' }, '/_m/v')).toBe(false);
  expect(isConfirmRequest({ path: '/_m/v' }, undefined)).toBe(false);
});

test('one confirmation covers the visitor for the day, and nobody else', () => {
  const views = [view('1.1.1.1', '2026-12-01T10:00:00Z'), view('1.1.1.1', '2026-12-01T15:00:00Z', '/b'), view('2.2.2.2', '2026-12-01T11:00:00Z'), view('1.1.1.1', '2026-12-02T10:00:00Z', '/c')];
  const out = splitConfirmed(views, [ping('1.1.1.1', '2026-12-01T10:00:01Z')]);
  expect(paths(out.confirmed)).toEqual(['1.1.1.1/', '1.1.1.1/b']);
  expect(out.all).toHaveLength(4);
});

test('another browser on the same address is another visitor', () => {
  const out = splitConfirmed([view('1.1.1.1', '2026-12-01T10:00:00Z', '/', { userAgent: 'other' })], [ping('1.1.1.1', '2026-12-01T10:00:01Z')]);
  expect(out).toBeNull();
});

test('a stray POST from a client with no pageview does not start the comparison', () => {
  const views = [view('1.1.1.1', '2026-12-01T09:00:00Z'), view('1.1.1.1', '2026-12-03T10:00:00Z')];
  const out = splitConfirmed(views, [ping('9.9.9.9', '2026-12-01T08:00:00Z', { userAgent: 'curl/8' }), ping('1.1.1.1', '2026-12-03T10:00:01Z')]);
  expect(new Date(out.since).toISOString()).toBe('2026-12-03T10:00:01.000Z');
  expect(out.all).toHaveLength(1);
});

test('GET, and a POST answered 404, confirm nothing', () => {
  const views = [view('1.1.1.1', '2026-12-01T10:00:00Z')];
  expect(splitConfirmed(views, [ping('1.1.1.1', '2026-12-01T10:00:01Z', { method: 'GET' }), ping('1.1.1.1', '2026-12-01T10:00:01Z', { status: 404 })])).toBeNull();
});

test('a page opened just before midnight is confirmed just after', () => {
  const out = splitConfirmed([view('1.1.1.1', '2026-12-01T23:59:58Z')], [ping('1.1.1.1', '2026-12-02T00:00:01Z')]);
  expect(out.confirmed).toHaveLength(1);
});

test('pageviews from before the script went live are left out of both sides', () => {
  const out = splitConfirmed([view('1.1.1.1', '2026-11-20T10:00:00Z'), view('1.1.1.1', '2026-12-01T10:00:00Z')], [ping('1.1.1.1', '2026-12-01T10:00:01Z')]);
  expect(out.all).toHaveLength(1);
});

test('totals for both sides', () => {
  const split = splitConfirmed([view('1.1.1.1', '2026-12-01T10:00:00Z'), view('1.1.1.1', '2026-12-01T10:02:00Z', '/b'), view('2.2.2.2', '2026-12-01T11:00:00Z')], [ping('1.1.1.1', '2026-12-01T10:00:01Z')]);
  const c = confirmedAnalytics(split, { salt: 's', timezone: 'UTC' });
  expect(c.since).toBe('2026-12-01T10:00:01.000Z');
  expect(c.all).toMatchObject({ pageviews: 3, uniqueVisitors: 2, visits: { total: 2, bounceRate: 50 } });
  expect(c.confirmed).toMatchObject({ pageviews: 2, uniqueVisitors: 1, visits: { total: 1, bounceRate: 0, avgDurationSeconds: 120 } });
  expect(c.daily.buckets).toHaveLength(1);
  expect(confirmedAnalytics(null, {})).toBeNull();
});
