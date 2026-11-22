/**
 * parserOptions.pathDaily: pageviews and visitors per path per UTC day, kept in the dataset after
 * the logs are rotated away and exported as time_series.daily_by_path.
 */

const fs = require('fs').promises;
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const { JobExecutor } = require('./job-executor');
const { ConfigurationManager } = require('./config-manager');
const { SchedulerDaemon } = require('./scheduler-daemon');
const { AnalyticsCalculator } = require('../../parser/src/utils/analytics-calculator');
const { YamlDatasetWriter } = require('../../parser/src/utils/yaml-writer');
const { toDashboardSchema } = require('../../parser/src/utils/dashboard-export');

const BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36';
const BOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

/** One nginx combined line; `day` is the day of October 2026. */
function line({ day, time = '15:00:00', ip = '203.0.113.7', uri = '/', status = 302, ua = BROWSER }) {
  return `${ip} - - [${String(day).padStart(2, '0')}/Oct/2026:${time} +0000] "GET ${uri} HTTP/1.1" ${status} 0 "-" "${ua}"`;
}

describe('per-path daily series (parserOptions.pathDaily)', () => {
  let dir;
  let logPath;
  let dashboardDataDir;
  let executor;
  const site = (parserOptions) => ({ siteId: 'short', siteName: 'Short links', domain: 'di.mk', logPath, format: 'nginx', ...(parserOptions && { parserOptions }) });
  const view = async () => yaml.load(await fs.readFile(path.join(dashboardDataDir, 'short.yaml'), 'utf8'));

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'metrona-pathdaily-'));
    logPath = path.join(dir, 'access.log');
    dashboardDataDir = path.join(dir, 'dashboard');
    await fs.mkdir(path.join(dir, 'datasets'));
    executor = new JobExecutor({ outputDir: path.join(dir, 'datasets'), dashboardDataDir, salt: 'test-salt' });
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  const twoDays = () => [
    line({ day: 4, ip: '198.51.100.1', uri: '/tl' }),
    line({ day: 4, ip: '198.51.100.1', uri: '/tl?utm_source=mail', time: '15:01:00' }),
    line({ day: 4, ip: '198.51.100.2', uri: '/tl', time: '16:00:00' }),
    line({ day: 4, ip: '198.51.100.3', uri: '/gh' }),
    line({ day: 4, uri: '/tl', ua: BOT }),
    line({ day: 4, uri: '/nope', status: 404 }),
    line({ day: 5, ip: '198.51.100.4', uri: '/gh', time: '00:10:00' }),
    line({ day: 5, ip: '198.51.100.4', uri: '/tl', time: '23:59:00' }),
  ].join('\n') + '\n';

  test('is off unless the site turns it on', async () => {
    await fs.writeFile(logPath, twoDays());
    await executor.createSiteProcessingJob(site())();
    const out = await view();
    expect(out.time_series.daily.map((d) => d.pageviews)).toEqual([4, 2]);
    expect(out.time_series).not.toHaveProperty('daily_by_path');
  });

  test('counts each path per UTC day, as top pages count it, and exports it by path', async () => {
    await fs.writeFile(logPath, twoDays());
    await executor.createSiteProcessingJob(site({ pathDaily: true }))();

    const dataset = yaml.load(await fs.readFile(path.join(dir, 'datasets', 'analytics-short.yaml'), 'utf8'));
    expect(dataset.timeSeries.dailyByPath.maxPaths).toBe(100);
    expect(dataset.timeSeries.dailyByPath.days.map((d) => [d.date, d.pageviews, d.totalPaths])).toEqual([['2026-10-04', 4, 2], ['2026-10-05', 2, 2]]);

    const out = await view();
    // Redirects count, the query string is dropped, the bot and the 404 don't count.
    expect(out.time_series.daily_by_path).toEqual({
      '/tl': [
        { date: '2026-10-04', pageviews: 3, unique_visitors: 2 },
        { date: '2026-10-05', pageviews: 1, unique_visitors: 1 },
      ],
      '/gh': [
        { date: '2026-10-04', pageviews: 1, unique_visitors: 1 },
        { date: '2026-10-05', pageviews: 1, unique_visitors: 1 },
      ],
    });
    // The site-wide series is unchanged by it.
    expect(out.time_series.daily.map((d) => [d.date, d.pageviews])).toEqual([['2026-10-04', 4], ['2026-10-05', 2]]);
  });

  test('keeps only the most viewed paths of each day', async () => {
    await fs.writeFile(logPath, twoDays());
    await executor.createSiteProcessingJob(site({ pathDaily: true, pathDailyMaxPaths: 1 }))();
    const out = await view();
    // Day 4: /tl (3) beats /gh (1). Day 5: a tie at 1 each, broken by path name.
    expect(out.time_series.daily_by_path).toEqual({
      '/tl': [{ date: '2026-10-04', pageviews: 3, unique_visitors: 2 }],
      '/gh': [{ date: '2026-10-05', pageviews: 1, unique_visitors: 1 }],
    });
  });

  test('keeps the days whose logs were rotated away', async () => {
    await fs.writeFile(logPath, twoDays());
    await executor.createSiteProcessingJob(site({ pathDaily: true }))();

    // Days 4 and 5 rotate out; only day 6 is left in the log.
    await fs.writeFile(logPath, [line({ day: 6, uri: '/tl' }), line({ day: 6, ip: '198.51.100.9', uri: '/new' })].join('\n') + '\n');
    await executor.createSiteProcessingJob(site({ pathDaily: true }))();

    const out = await view();
    expect(out.time_series.daily_by_path['/tl'].map((d) => [d.date, d.pageviews])).toEqual([['2026-10-04', 3], ['2026-10-05', 1], ['2026-10-06', 1]]);
    expect(out.time_series.daily_by_path['/new']).toEqual([{ date: '2026-10-06', pageviews: 1, unique_visitors: 1 }]);
    expect(out.top_pages.map((p) => p.path).sort()).toEqual(['/new', '/tl']);
  });

  test('a second run over the same logs replaces the days instead of adding to them', async () => {
    await fs.writeFile(logPath, twoDays());
    await executor.createSiteProcessingJob(site({ pathDaily: true }))();
    await executor.createSiteProcessingJob(site({ pathDaily: true }))();
    const out = await view();
    expect(out.time_series.daily_by_path['/tl'].map((d) => d.pageviews)).toEqual([3, 1]);
  });

  test('turning it off keeps what was counted and adds no new days', async () => {
    await fs.writeFile(logPath, twoDays());
    await executor.createSiteProcessingJob(site({ pathDaily: true }))();
    await fs.writeFile(logPath, line({ day: 6, uri: '/tl' }) + '\n');
    await executor.createSiteProcessingJob(site())();
    const out = await view();
    expect(out.time_series.daily_by_path['/tl'].map((d) => d.date)).toEqual(['2026-10-04', '2026-10-05']);
  });
});

describe('AnalyticsCalculator.generateDailyByPath', () => {
  const entry = (iso, p, ip = '203.0.113.7', extra = {}) => ({ ip, userAgent: BROWSER, path: p, timestamp: new Date(iso), method: 'GET', status: 200, ...extra });

  test('buckets by UTC day and leaves out what top pages leave out', () => {
    const calc = new AnalyticsCalculator({ salt: 's', timezone: 'America/Los_Angeles' });
    calc.processBatch([
      entry('2026-10-04T23:59:59Z', '/a'),
      entry('2026-10-05T00:00:00Z', '/a'),
      entry('2026-10-05T01:00:00Z', '/a', '198.51.100.1'),
      entry('2026-10-05T02:00:00Z', '/style.css'),
      entry('2026-10-05T03:00:00Z', '/wp-admin/x'),
      entry('2026-10-05T04:00:00Z', '/a', '203.0.113.7', { method: 'POST' }),
    ]);
    const { days } = calc.generateDailyByPath(10);
    expect(days).toEqual([
      { date: '2026-10-04', pageviews: 1, totalPaths: 1, paths: [{ path: '/a', pageviews: 1, uniqueVisitors: 1 }] },
      { date: '2026-10-05', pageviews: 2, totalPaths: 1, paths: [{ path: '/a', pageviews: 2, uniqueVisitors: 2 }] },
    ]);
  });

  test('is empty with nothing counted', () => {
    expect(new AnalyticsCalculator().generateDailyByPath(5)).toEqual({ maxPaths: 5, days: [] });
  });
});

describe('per-path merge at the rotation boundary', () => {
  test('keeps the fuller count for the oldest, partially logged day', () => {
    const writer = new YamlDatasetWriter();
    const day = (date, pageviews) => ({ date, pageviews, totalPaths: 1, paths: [{ path: '/tl', pageviews, uniqueVisitors: 1 }] });
    const merged = writer.mergeDailyByPath(
      { maxPaths: 100, days: [day('2026-10-01', 40), day('2026-10-02', 30)] },
      { maxPaths: 50, days: [day('2026-10-02', 12), day('2026-10-03', 25)] }
    );
    expect(merged.maxPaths).toBe(50);
    expect(merged.days.map((d) => [d.date, d.pageviews])).toEqual([['2026-10-01', 40], ['2026-10-02', 30], ['2026-10-03', 25]]);
  });

  test('the export leaves daily_by_path out for a dataset without it', () => {
    expect(toDashboardSchema({ timeSeries: { daily: { buckets: [] } } }).time_series).toEqual({ daily: [] });
  });
});

describe('pathDaily config validation', () => {
  const validators = [
    ['ConfigurationManager', (opts) => ConfigurationManager.prototype.validateParserOptions.call({}, opts)],
    ['SchedulerDaemon', (opts) => SchedulerDaemon.prototype.validateParserOptions.call({}, opts, 'site')],
  ];

  test.each(validators)('%s accepts it and its cap', (_name, validate) => {
    expect(() => validate({ pathDaily: true, pathDailyMaxPaths: 500 })).not.toThrow();
    expect(() => validate({ pathDaily: false })).not.toThrow();
  });

  test.each(validators)('%s rejects bad values', (_name, validate) => {
    expect(() => validate({ pathDaily: 'yes' })).toThrow(/pathDaily must be true or false/);
    expect(() => validate({ pathDaily: true, pathDailyMaxPaths: 0 })).toThrow(/pathDailyMaxPaths/);
    expect(() => validate({ pathDaily: true, pathDailyMaxPaths: 2.5 })).toThrow(/pathDailyMaxPaths/);
    expect(() => validate({ pathDaily: true, pathDailyMaxPaths: 20000 })).toThrow(/pathDailyMaxPaths/);
  });
});
