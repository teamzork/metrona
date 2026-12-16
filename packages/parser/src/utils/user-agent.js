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

module.exports = { classifyUserAgent };
