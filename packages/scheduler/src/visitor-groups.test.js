const fs = require('fs').promises;
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const { JobExecutor } = require('./job-executor');

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const line = (ip, date, req, referrer = '-', status = 200) => `${ip} - - [${date}:10:00:00 +0000] "GET ${req} HTTP/1.1" ${status} 10 "${referrer}" "${UA}"`;

describe('visitor groups through the site job', () => {
  let dir;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'metrona-groups-'));
    await fs.mkdir(path.join(dir, 'out'));
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  const file = () => path.join(dir, 'dash', 'visitors', 'x.yaml');
  const run = async (lines, parserOptions) => {
    const logPath = path.join(dir, 'access.log');
    await fs.writeFile(logPath, lines.join('\n') + '\n');
    const ex = new JobExecutor({ outputDir: path.join(dir, 'out'), dashboardDataDir: path.join(dir, 'dash'), salt: 's' });
    await ex.createSiteProcessingJob({ siteId: 'x', siteName: 'x', domain: 'x.com', logPath, format: 'nginx', schedule: 'hourly', parserOptions })();
    return yaml.load(await fs.readFile(path.join(dir, 'dash', 'x.yaml'), 'utf8'));
  };
  const visitors = async () => yaml.load(await fs.readFile(file(), 'utf8'));

  test('days outlive their logs', async () => {
    await run([line('1.1.1.1', '01/Dec/2026', '/', 'https://a.org/')]);
    await run([line('1.1.1.1', '05/Jan/2027', '/')]);
    const v = await visitors();
    expect(v.days.map((d) => [d.date, d.people.visits, d.unsure.visits])).toEqual([['2026-12-01', 1, 0], ['2027-01-05', 0, 1]]);
    expect(v.window).toEqual({ from: '2027-01-05', to: '2027-01-05' });
  });

  test('excludePaths are not pages, here or in the main numbers', async () => {
    const out = await run([line('1.1.1.1', '01/Dec/2026', '/'), line('1.1.1.1', '01/Dec/2026', '/api/x?y=1'), line('1.1.1.1', '01/Dec/2026', '/apiary')], { excludePaths: ['/api'] });
    expect(out.summary.total_pageviews).toBe(2);
    expect((await visitors()).days[0].unsure.views).toBe(2);
  });

  test('a file that cannot be read is left alone, and the main numbers are still written', async () => {
    await fs.mkdir(path.dirname(file()), { recursive: true });
    await fs.writeFile(file(), 'days: [unclosed');
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    const out = await run([line('1.1.1.1', '01/Dec/2026', '/')]);
    quiet.mockRestore();
    expect(out.summary.total_pageviews).toBe(1);
    expect(await fs.readFile(file(), 'utf8')).toBe('days: [unclosed');
  });

  test('visitorGroups: false writes nothing', async () => {
    await run([line('1.1.1.1', '01/Dec/2026', '/')], { visitorGroups: false });
    await expect(fs.access(file())).rejects.toThrow();
  });
});
