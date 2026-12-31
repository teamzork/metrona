const fs = require('fs').promises;
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const { JobExecutor } = require('./job-executor');

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const line = (ip, time, req, status = 200) => `${ip} - - [${time} +0000] "${req} HTTP/1.1" ${status} 10 "-" "${UA}"`;

describe('confirmPath through the site job', () => {
  let dir;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'metrona-confirm-'));
    await fs.mkdir(path.join(dir, 'out'));
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  const run = async (lines, parserOptions) => {
    const logPath = path.join(dir, 'access.log');
    await fs.writeFile(logPath, lines.join('\n') + '\n');
    const ex = new JobExecutor({ outputDir: path.join(dir, 'out'), dashboardDataDir: path.join(dir, 'dash'), salt: 's' });
    await ex.createSiteProcessingJob({ siteId: 'x', siteName: 'x', domain: 'x.com', logPath, format: 'nginx', schedule: 'hourly', parserOptions })();
    return yaml.load(await fs.readFile(path.join(dir, 'dash', 'x.yaml'), 'utf8'));
  };

  const day1 = [
    line('1.1.1.1', '01/Dec/2026:10:00:00', 'GET /'),
    line('1.1.1.1', '01/Dec/2026:10:00:01', 'POST /_m/v', 204),
    line('2.2.2.2', '01/Dec/2026:11:00:00', 'GET /'),
    line('3.3.3.3', '01/Dec/2026:12:00:00', 'GET /_m/v', 204),
  ];

  test('main numbers are unchanged, confirmations are reported beside them', async () => {
    const out = await run(day1, { confirmPath: '/_m/v' });
    expect(out.summary.total_pageviews).toBe(2);
    expect(out.confirmation.all).toMatchObject({ total_pageviews: 2, unique_visitors: 2 });
    expect(out.confirmation.confirmed).toMatchObject({ total_pageviews: 1, unique_visitors: 1 });
  });

  test('absent when no page confirms', async () => {
    expect((await run([day1[0]], { confirmPath: '/_m/v' })).confirmation).toBeUndefined();
  });

  test('confirmed days survive the logs they came from', async () => {
    await run(day1, { confirmPath: '/_m/v' });
    const later = await run([line('1.1.1.1', '05/Jan/2027:10:00:00', 'GET /'), line('1.1.1.1', '05/Jan/2027:10:00:01', 'POST /_m/v', 204)], { confirmPath: '/_m/v' });
    expect(later.confirmation.daily.map((d) => d.date)).toEqual(['2026-12-01', '2027-01-05']);
  });
});
