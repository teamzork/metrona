/**
 * @fileoverview Names the browser, operating system and kind of device in a user agent string.
 * A short list of rules, not a full UA database: it knows the browsers and systems people
 * actually use and calls everything else "Other". Order matters — Edge, Opera, Samsung and the
 * in-app browsers all also say "Chrome" or "Safari", so they are tested first.
 */

/** [name, pattern] — the first match wins. */
const BROWSERS = [
  ['Edge', /\bEdg(?:e|A|iOS)?\//],
  ['Opera', /\bOPR\/|\bOpera\b|\bOPiOS\//],
  ['Samsung Internet', /\bSamsungBrowser\//],
  ['Yandex', /\bYaBrowser\//],
  ['Vivaldi', /\bVivaldi\//],
  ['Brave', /\bBrave\b/],
  ['DuckDuckGo', /\bDdg\/|\bDuckDuckGo\//],
  ['Facebook', /\bFBAN\/|\bFBAV\//],
  ['Instagram', /\bInstagram\b/],
  ['Telegram', /\bTelegram\b/],
  ['Firefox', /\bFirefox\/|\bFxiOS\//],
  ['Chrome', /\bChrome\/|\bCriOS\/|\bCrMo\//],
  ['Safari', /\bVersion\/[\d.]+.*\bSafari\/|\bAppleWebKit\/.*\bMobile\/\w+$/],
];

const SYSTEMS = [
  ['iPadOS', /\biPad\b/],
  ['iOS', /\biPhone\b|\biPod\b/],
  ['Android', /\bAndroid\b/],
  ['ChromeOS', /\bCrOS\b/],
  ['Windows', /\bWindows\b/],
  ['macOS', /\bMac OS X\b|\bMacintosh\b/],
  ['Linux', /\bLinux\b|\bX11\b/],
];

/**
 * @param {string} userAgent
 * @returns {{browser: string, os: string, device: 'Desktop'|'Mobile'|'Tablet'}}
 */
function classifyUserAgent(userAgent) {
  const ua = String(userAgent || '');
  const browser = (BROWSERS.find(([, re]) => re.test(ua)) || ['Other'])[0];
  const os = (SYSTEMS.find(([, re]) => re.test(ua)) || ['Other'])[0];
  let device = 'Desktop';
  if (/\biPad\b|\bTablet\b/.test(ua) || (os === 'Android' && !/\bMobile\b/.test(ua))) device = 'Tablet';
  else if (/\bMobi|\biPhone\b|\biPod\b/.test(ua)) device = 'Mobile';
  return { browser, os, device };
}

const DAY = 86400000;

/**
 * About when a newer version replaced the one a browser names. Chrome (and what is built on it) and
 * Firefox have come out every four weeks since 2021-2023, Safari every September.
 * @returns {number|null} ms, or null for a browser it cannot date
 */
function replacedAt(userAgent) {
  const ua = String(userAgent || '');
  const version = (re) => Number(re.exec(ua)?.[1]) || null;
  const firefox = version(/\b(?:Firefox|FxiOS)\/(\d+)/);
  if (firefox) return Date.UTC(2023, 11, 19) + (firefox + 1 - 121) * 28 * DAY;
  const chrome = version(/\b(?:Chrome|CriOS)\/(\d+)/);
  if (chrome) return Date.UTC(2023, 11, 5) + (chrome + 1 - 120) * 28 * DAY;
  const safari = version(/\bVersion\/(\d+)[\d.]* .*\bSafari\//);
  // 18 came out in 2024, and the next one, in 2025, was called 26
  if (safari) return Date.UTC(safari >= 26 ? 2000 + safari : safari === 18 ? 2025 : 2007 + safari, 8, 15);
  return null;
}

/** Whether the browser was replaced more than two years before `at`. Browsers update themselves, so few people have one. */
function isOldBrowser(userAgent, at) {
  const replaced = replacedAt(userAgent);
  return replaced !== null && at - replaced > 730 * DAY;
}

module.exports = { classifyUserAgent, isOldBrowser };
