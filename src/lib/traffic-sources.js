/**
 * Turns a visit's raw referrer host and UTM tags into a named source
 * ("ChatGPT", "Google Search", "motionmart.store") and a category.
 *
 * Visits are stored raw and classified when the admin dashboard reads them,
 * so adding a source here also re-sorts every visit already recorded.
 */

export const CATEGORIES = {
  ai: 'AI assistants',
  search: 'Search engines',
  social: 'Social',
  email: 'Email',
  ads: 'Paid ads',
  referral: 'Other websites',
  campaign: 'Campaigns',
  direct: 'Direct',
};

// Host (or the end of a host) → [source name, category]. More specific hosts
// come before the general ones they'd otherwise match (mail.google.com before google).
const HOSTS = [
  // AI assistants
  ['chatgpt.com', 'ChatGPT', 'ai'],
  ['chat.openai.com', 'ChatGPT', 'ai'],
  ['openai.com', 'ChatGPT', 'ai'],
  ['perplexity.ai', 'Perplexity', 'ai'],
  ['gemini.google.com', 'Gemini', 'ai'],
  ['bard.google.com', 'Gemini', 'ai'],
  ['claude.ai', 'Claude', 'ai'],
  ['copilot.microsoft.com', 'Copilot', 'ai'],
  ['copilot.cloud.microsoft', 'Copilot', 'ai'],
  ['deepseek.com', 'DeepSeek', 'ai'],
  ['grok.com', 'Grok', 'ai'],
  ['x.ai', 'Grok', 'ai'],
  ['meta.ai', 'Meta AI', 'ai'],
  ['chat.mistral.ai', 'Mistral', 'ai'],
  ['poe.com', 'Poe', 'ai'],
  ['you.com', 'You.com', 'ai'],
  ['phind.com', 'Phind', 'ai'],
  // Email (before google / yahoo / outlook search)
  ['mail.google.com', 'Gmail', 'email'],
  ['com.google.android.gm', 'Gmail', 'email'],
  ['outlook.live.com', 'Outlook', 'email'],
  ['outlook.office.com', 'Outlook', 'email'],
  ['outlook.office365.com', 'Outlook', 'email'],
  ['mail.yahoo.com', 'Yahoo Mail', 'email'],
  // Search engines
  ['com.google.android.googlequicksearchbox', 'Google Search', 'search'],
  ['bing.com', 'Bing', 'search'],
  ['duckduckgo.com', 'DuckDuckGo', 'search'],
  ['search.yahoo.com', 'Yahoo', 'search'],
  ['yahoo.com', 'Yahoo', 'search'],
  ['search.brave.com', 'Brave Search', 'search'],
  ['ecosia.org', 'Ecosia', 'search'],
  ['baidu.com', 'Baidu', 'search'],
  ['startpage.com', 'Startpage', 'search'],
  ['qwant.com', 'Qwant', 'search'],
  // Social
  ['facebook.com', 'Facebook', 'social'],
  ['fb.com', 'Facebook', 'social'],
  ['instagram.com', 'Instagram', 'social'],
  ['linkedin.com', 'LinkedIn', 'social'],
  ['lnkd.in', 'LinkedIn', 'social'],
  ['com.linkedin.android', 'LinkedIn', 'social'],
  ['t.co', 'X (Twitter)', 'social'],
  ['x.com', 'X (Twitter)', 'social'],
  ['twitter.com', 'X (Twitter)', 'social'],
  ['youtube.com', 'YouTube', 'social'],
  ['youtu.be', 'YouTube', 'social'],
  ['reddit.com', 'Reddit', 'social'],
  ['tiktok.com', 'TikTok', 'social'],
  ['threads.net', 'Threads', 'social'],
  ['threads.com', 'Threads', 'social'],
  ['whatsapp.com', 'WhatsApp', 'social'],
  ['wa.me', 'WhatsApp', 'social'],
  ['t.me', 'Telegram', 'social'],
  ['quora.com', 'Quora', 'social'],
  ['medium.com', 'Medium', 'social'],
  ['news.ycombinator.com', 'Hacker News', 'social'],
  ['producthunt.com', 'Product Hunt', 'social'],
  ['behance.net', 'Behance', 'social'],
  ['dribbble.com', 'Dribbble', 'social'],
];

// utm_source values that aren't hosts
const UTM_NAMES = {
  chatgpt: ['ChatGPT', 'ai'],
  openai: ['ChatGPT', 'ai'],
  perplexity: ['Perplexity', 'ai'],
  gemini: ['Gemini', 'ai'],
  claude: ['Claude', 'ai'],
  copilot: ['Copilot', 'ai'],
  google: ['Google Search', 'search'],
  bing: ['Bing', 'search'],
  facebook: ['Facebook', 'social'],
  fb: ['Facebook', 'social'],
  instagram: ['Instagram', 'social'],
  ig: ['Instagram', 'social'],
  linkedin: ['LinkedIn', 'social'],
  twitter: ['X (Twitter)', 'social'],
  x: ['X (Twitter)', 'social'],
  youtube: ['YouTube', 'social'],
  reddit: ['Reddit', 'social'],
  tiktok: ['TikTok', 'social'],
  whatsapp: ['WhatsApp', 'social'],
  newsletter: ['Newsletter', 'email'],
  email: ['Email', 'email'],
};

function cleanHost(host) {
  return String(host || '')
    .trim()
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/^(m|l|lm|mobile)\.(?=(facebook|instagram|youtube|reddit)\.)/, '');
}

function matchHost(host) {
  if (!host) return null;
  for (const [h, name, cat] of HOSTS) {
    if (host === h || host.endsWith('.' + h)) return [name, cat];
  }
  // google.com, google.co.uk, google.com.pk … (gemini and mail are matched above)
  if (/(^|\.)google\.[a-z.]+$/.test(host)) return ['Google Search', 'search'];
  if (/(^|\.)yandex\.[a-z.]+$/.test(host)) return ['Yandex', 'search'];
  if (/(^|\.)pinterest\.[a-z.]+$/.test(host)) return ['Pinterest', 'social'];
  return null;
}

/**
 * @param {{ ref?: string, utmSource?: string, utmMedium?: string }} visit
 * @returns {{ source: string, category: keyof CATEGORIES }}
 */
export function classifyVisit({ ref, utmSource, utmMedium } = {}) {
  const medium = String(utmMedium || '').trim().toLowerCase();
  const rawUtm = String(utmSource || '').trim();

  if (rawUtm) {
    const utm = cleanHost(rawUtm);
    const hit = matchHost(utm) || UTM_NAMES[utm] || null;
    const paid = /^(cpc|ppc|paid|paidsearch|paid_social|paidsocial|display|ads?)$/.test(medium);
    if (hit) {
      const [name, cat] = hit;
      if (paid) return { source: `${name} ads`, category: 'ads' };
      return { source: name, category: medium === 'email' ? 'email' : cat };
    }
    if (paid) return { source: rawUtm, category: 'ads' };
    if (medium === 'email') return { source: rawUtm, category: 'email' };
    if (medium === 'social') return { source: rawUtm, category: 'social' };
    return { source: rawUtm, category: 'campaign' };
  }

  const host = cleanHost(ref);
  if (!host) return { source: 'Direct', category: 'direct' };
  const hit = matchHost(host);
  if (hit) return { source: hit[0], category: hit[1] };
  return { source: host, category: 'referral' };
}
