/**
 * Bot filter for anonymous metrics (W5).
 *
 * Known crawlers and preview fetchers are never counted; they still receive
 * the exact same response as a person (we do not cloak). A missing or empty
 * User-Agent counts as a bot because no real browser omits it.
 */

/**
 * Documented lower-case tokens matching common crawlers, preview fetchers and
 * scripted clients. `bot`, `crawler` and `spider` are generic catch-alls.
 */
export const KNOWN_BOT_TOKENS: readonly string[] = [
  'googlebot',
  'bingbot',
  'duckduckbot',
  'baiduspider',
  'yandexbot',
  'applebot',
  'facebookexternalhit',
  'twitterbot',
  'linkedinbot',
  'slackbot',
  'whatsapp',
  'telegrambot',
  'discordbot',
  'curl',
  'wget',
  'python-requests',
  'headlesschrome',
  'bot',
  'crawler',
  'spider',
];

/** True when the User-Agent is missing, empty or names a known bot token. */
export function isKnownBot(userAgent: string | null): boolean {
  if (typeof userAgent !== 'string') return true;
  const value = userAgent.trim().toLowerCase();
  if (value === '') return true;
  return KNOWN_BOT_TOKENS.some((token) => value.includes(token));
}
