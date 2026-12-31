/**
 * @fileoverview Which robot a user agent says it is, whose it is and what it is for.
 *
 * Robots are grouped by purpose, because "bots" on its own hides the interesting part: a company
 * collecting text to train a model, a search engine that may send visitors back, and an assistant
 * opening a page because a person asked about it are three different things.
 */

const { isLikelyBot } = require('./bot-filter');

/** What the groups mean, in the order they are shown. */
const ROBOT_KINDS = {
  ai_training: 'Collects pages to train AI models',
  ai_search: 'Collects pages for an AI search engine',
  ai_assistant: 'Opens a page because a person asked an AI assistant',
  search: 'Search engines',
  seo: 'SEO and marketing tools',
  preview: 'Link previews and feed readers',
  other: 'Other crawlers that say what they are',
  script: 'Scripts, scanners and fake browsers',
};

/** [text in the user agent, name shown, company, kind]. The first match wins. */
const ROBOTS = [
  ['ChatGPT-User', 'ChatGPT', 'OpenAI', 'ai_assistant'],
  ['Claude-User', 'Claude', 'Anthropic', 'ai_assistant'],
  ['Perplexity-User', 'Perplexity assistant', 'Perplexity', 'ai_assistant'],
  ['MistralAI-User', 'Mistral', 'Mistral', 'ai_assistant'],
  ['meta-externalfetcher', 'Meta AI', 'Meta', 'ai_assistant'],
  ['DuckAssistBot', 'DuckAssist', 'DuckDuckGo', 'ai_assistant'],
  ['Google-NotebookLM', 'NotebookLM', 'Google', 'ai_assistant'],
  ['OAI-SearchBot', 'OAI-SearchBot', 'OpenAI', 'ai_search'],
  ['Claude-SearchBot', 'Claude-SearchBot', 'Anthropic', 'ai_search'],
  ['PerplexityBot', 'PerplexityBot', 'Perplexity', 'ai_search'],
  ['YouBot', 'YouBot', 'You.com', 'ai_search'],
  ['GPTBot', 'GPTBot', 'OpenAI', 'ai_training'],
  ['ClaudeBot', 'ClaudeBot', 'Anthropic', 'ai_training'],
  ['anthropic-ai', 'anthropic-ai', 'Anthropic', 'ai_training'],
  ['meta-externalagent', 'Meta-ExternalAgent', 'Meta', 'ai_training'],
  ['Amazonbot', 'Amazonbot', 'Amazon', 'ai_training'],
  ['Bytespider', 'Bytespider', 'ByteDance', 'ai_training'],
  ['CCBot', 'CCBot', 'Common Crawl', 'ai_training'],
  ['cohere-', 'Cohere', 'Cohere', 'ai_training'],
  ['Diffbot', 'Diffbot', 'Diffbot', 'ai_training'],
  ['PanguBot', 'PanguBot', 'Huawei', 'ai_training'],
  ['AI2Bot', 'AI2Bot', 'Ai2', 'ai_training'],
  ['ImagesiftBot', 'ImagesiftBot', 'Hive', 'ai_training'],
  ['Googlebot', 'Googlebot', 'Google', 'search'],
  ['Google-InspectionTool', 'Google inspection', 'Google', 'search'],
  ['GoogleOther', 'GoogleOther', 'Google', 'search'],
  ['bingbot', 'Bingbot', 'Microsoft Bing', 'search'],
  ['Baiduspider', 'Baiduspider', 'Baidu', 'search'],
  ['Yandex', 'YandexBot', 'Yandex', 'search'],
  ['DuckDuckBot', 'DuckDuckBot', 'DuckDuckGo', 'search'],
  ['Applebot', 'Applebot', 'Apple', 'search'],
  ['Sogou web spider', 'Sogou', 'Sogou', 'search'],
  ['PetalBot', 'PetalBot', 'Huawei', 'search'],
  ['SeznamBot', 'SeznamBot', 'Seznam', 'search'],
  ['Qwantbot', 'Qwantbot', 'Qwant', 'search'],
  ['Slurp', 'Yahoo Slurp', 'Yahoo', 'search'],
  ['MojeekBot', 'MojeekBot', 'Mojeek', 'search'],
  ['SeekportBot', 'SeekportBot', 'Seekport', 'search'],
  ['Yeti/', 'Yeti', 'Naver', 'search'],
  ['coccocbot', 'Coc Coc', 'Coc Coc', 'search'],
  ['Semrush', 'SemrushBot', 'Semrush', 'seo'],
  ['Ahrefs', 'AhrefsBot', 'Ahrefs', 'seo'],
  ['DataForSeo', 'DataForSeoBot', 'DataForSEO', 'seo'],
  ['SERanking', 'SE Ranking', 'SE Ranking', 'seo'],
  ['serpstat', 'Serpstat', 'Serpstat', 'seo'],
  ['MJ12bot', 'MJ12bot', 'Majestic', 'seo'],
  ['DotBot', 'DotBot', 'Moz', 'seo'],
  ['rogerbot', 'rogerbot', 'Moz', 'seo'],
  ['Barkrowler', 'Barkrowler', 'Babbar', 'seo'],
  ['BLEXBot', 'BLEXBot', 'SEO PowerSuite', 'seo'],
  ['facebookexternalhit', 'Facebook previews', 'Meta', 'preview'],
  ['WhatsApp', 'WhatsApp previews', 'Meta', 'preview'],
  ['TelegramBot', 'Telegram previews', 'Telegram', 'preview'],
  ['Slackbot', 'Slack previews', 'Slack', 'preview'],
  ['Twitterbot', 'X previews', 'X', 'preview'],
  ['Discordbot', 'Discord previews', 'Discord', 'preview'],
  ['LinkedInBot', 'LinkedIn previews', 'LinkedIn', 'preview'],
  ['Pinterestbot', 'Pinterest', 'Pinterest', 'preview'],
  ['SkypeUriPreview', 'Skype previews', 'Microsoft', 'preview'],
  ['vkShare', 'VK previews', 'VK', 'preview'],
].map(([text, name, company, kind]) => ({ text: text.toLowerCase(), name, company, kind }));

const FEED_READER = /feedfetcher|feedly|inoreader|newsblur|\brss\b/i;
const SAYS_CRAWLER = /bot\b|bot\/|crawl|spider|archiver|search\//i;
/** "Name" of a crawler nobody listed: the word that carries "bot", "crawler" or "spider". */
const CRAWLER_NAME = /([A-Za-z][\w.-]{0,40}?(?:bot|crawler|spider|archiver)[\w-]{0,20})/i;

/**
 * @param {string} userAgent
 * @returns {{name: string, company: string|null, kind: string}|null} Null when it reads like a browser
 */
function identifyRobot(userAgent) {
  const ua = String(userAgent || '');
  const lower = ua.toLowerCase();
  const known = ROBOTS.find((r) => lower.includes(r.text));
  // The Yandex browser is a person's browser; only Yandex's crawlers say "bot" or "yandex.com/bots".
  if (known && !(known.company === 'Yandex' && !/yandex\w*bot|yandex\.com\/bots/.test(lower))) {
    return { name: known.name, company: known.company, kind: known.kind };
  }
  if (!isLikelyBot(ua)) return null;
  if (FEED_READER.test(ua)) return { name: 'Feed readers', company: null, kind: 'preview' };
  if (SAYS_CRAWLER.test(ua)) {
    const name = CRAWLER_NAME.exec(ua);
    return { name: name ? name[1] : 'Unnamed crawlers', company: null, kind: 'other' };
  }
  return { name: /^Mozilla\/5\.0 /.test(ua) ? 'Fake or long-dead browsers' : 'Scripts', company: null, kind: 'script' };
}

module.exports = { identifyRobot, ROBOT_KINDS };
