const { isLikelyBot, dropAutomatedVisitors } = require('./bot-filter');

describe('isLikelyBot keeps the browsers people use', () => {
  test.each([
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36 Edg/145.0.0.0',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:161.0) Gecko/20100101 Firefox/161.0',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36 EdgA/156.0.0.0',
    'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Safari/537.36',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 330.0.0.0',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/470.0]',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
  ])('%s', (ua) => {
    expect(isLikelyBot(ua)).toBe(false);
  });
});

describe('isLikelyBot drops what is not a person reading', () => {
  test.each([
    // Seen counted on dimka.com before this filter
    'WhatsApp/3.0.0.0 A',
    'Turnitin (https://bit.ly/2UvnfoQ)',
    'search.marginalia.nu',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36 (compatible; meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler))',
    'Mozilla/5.0 (X11; U; SunOS sun4u; en-US; rv:1.8.1.12) Gecko/20080210 Firefox/2.0.0.12',
    'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/48.0.2564.116 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36 (compatible; Epochal-Search/1.0; +https://crawler.epochal.com)',
    // Already dropped before; still are
    'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)',
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'curl/8.5.0',
    'zwatch-monitor',
    'Mozilla/5.0',
    '-',
    '',
  ])('%s', (ua) => {
    expect(isLikelyBot(ua)).toBe(true);
  });
});

describe('dropAutomatedVisitors', () => {
  const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
  const t0 = Date.parse('2026-12-01T08:00:00Z');
  const views = (ip, n, gapMs, start = t0) =>
    Array.from({ length: n }, (_, i) => ({ ip, userAgent: UA, path: `/p${i}`, timestamp: new Date(start + i * gapMs) }));

  test('a reader with a few pages a day is kept', () => {
    const entries = views('1.1.1.1', 8, 45_000);
    expect(dropAutomatedVisitors(entries)).toEqual({ kept: entries, dropped: 0, droppedVisitorDays: 0 });
  });

  test('more than 50 pageviews in a day is a crawler, however slow', () => {
    const entries = [...views('2.2.2.2', 51, 60_000), ...views('1.1.1.1', 3, 30_000)];
    const out = dropAutomatedVisitors(entries);
    expect(out.dropped).toBe(51);
    expect(out.droppedVisitorDays).toBe(1);
    expect(out.kept.map((e) => e.ip)).toEqual(['1.1.1.1', '1.1.1.1', '1.1.1.1']);
  });

  test('ten pages a second apart is a crawler; ten pages minutes apart is not', () => {
    const out = dropAutomatedVisitors([...views('3.3.3.3', 10, 1000), ...views('4.4.4.4', 10, 120_000)]);
    expect(out.dropped).toBe(10);
    expect(new Set(out.kept.map((e) => e.ip))).toEqual(new Set(['4.4.4.4']));
  });

  test('days are judged apart: a heavy day does not drop a quiet one', () => {
    const heavy = views('5.5.5.5', 60, 10_000);
    const nextDay = views('5.5.5.5', 3, 60_000, t0 + 86_400_000);
    const out = dropAutomatedVisitors([...heavy, ...nextDay]);
    expect(out.kept).toEqual(nextDay);
  });

  test('limits can be tuned per site', () => {
    const entries = views('6.6.6.6', 30, 60_000);
    expect(dropAutomatedVisitors(entries).dropped).toBe(0);
    expect(dropAutomatedVisitors(entries, { maxDailyPageviews: 20 }).dropped).toBe(30);
  });
});

describe('hosting networks', () => {
  const { isHostingNetwork, dropHostingNetworks } = require('./bot-filter');

  test.each([
    'Shenzhen Tencent Computer Systems Company Limited',
    'Alibaba (US) Technology Co., Ltd.',
    'Google LLC',
    'Huawei Cloud Service data center',
    'Byteplus Pte. Ltd.',
    'Amazon.com, Inc.',
    'Oracle Corporation',
    'OVH SAS',
    'Contabo GmbH',
    'Zenlayer Inc',
    'IHOR HOSTING LTD',
    'DigitalOcean, LLC',
  ])('%s is a hosting network', (org) => expect(isHostingNetwork(org)).toBe(true));

  test.each([
    'Comcast Cable Communications, LLC',
    'TELEFÔNICA BRASIL S.A',
    'Verizon Business',
    'Space Exploration Technologies Corporation',
    'Cloudflare, Inc.', // iCloud Private Relay and WARP
    'Akamai Technologies, Inc.', // iCloud Private Relay
    'M247 Europe SRL', // VPNs
    'Datacamp Limited', // VPNs
    'Makedonski Telekom AD-Skopje',
  ])('%s is people', (org) => expect(isHostingNetwork(org)).toBe(false));

  test('drops only with a database, and only hosting networks', () => {
    const entries = [{ ip: '1.1.1.1' }, { ip: '2.2.2.2' }];
    expect(dropHostingNetworks(entries, { available: false, organisation: () => 'Amazon.com, Inc.' })).toEqual({ kept: entries, dropped: 0 });
    const orgs = { '1.1.1.1': 'Amazon.com, Inc.', '2.2.2.2': 'Comcast Cable Communications, LLC' };
    const out = dropHostingNetworks(entries, { available: true, organisation: (ip) => orgs[ip] });
    expect(out).toEqual({ kept: [{ ip: '2.2.2.2' }], dropped: 1 });
  });
});
