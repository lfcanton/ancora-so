import { describe, expect, test } from 'vitest';
import { KNOWN_BOT_TOKENS, isKnownBot } from './bots';
import { DESKTOP_CHROME_USER_AGENT } from '../../e2e/journeys/userAgent';

describe('isKnownBot (W5)', () => {
  test('missing and blank user agents count as bots', () => {
    expect(isKnownBot(null)).toBe(true);
    expect(isKnownBot(undefined as unknown as string)).toBe(true);
    expect(isKnownBot('')).toBe(true);
    expect(isKnownBot('   ')).toBe(true);
  });

  test('known crawlers, preview fetchers and scripted clients are bots', () => {
    const cases = [
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
      'DuckDuckBot/1.0; (+http://duckduckgo.com/duckduckbot.html)',
      'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)',
      'Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)',
      'Mozilla/5.0 (Macintosh) Applebot/0.1',
      'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
      'Twitterbot/1.0',
      'LinkedInBot/1.0',
      'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
      'WhatsApp/2.23.20.0',
      'TelegramBot (like TwitterBot)',
      'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
      'curl/8.4.0',
      'Wget/1.21.4',
      'python-requests/2.31.0',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/131.0.0.0 Safari/537.36',
      'SomeGenericBot/1.2',
      'MyCrawler/0.1',
      'spider/1.0',
    ];
    for (const userAgent of cases) {
      expect(isKnownBot(userAgent), userAgent).toBe(true);
    }
  });

  test('matching is case-insensitive and covers every documented token', () => {
    for (const token of KNOWN_BOT_TOKENS) {
      expect(isKnownBot(`TestClient ${token.toUpperCase()}/1.0`), token).toBe(
        true,
      );
    }
  });

  test('W11-9 the journeys desktop Chrome UA is not a bot; HeadlessChrome is', () => {
    expect(isKnownBot(DESKTOP_CHROME_USER_AGENT)).toBe(false);
    expect(
      isKnownBot(
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
      ),
    ).toBe(true);
  });

  test('ordinary browser user agents are not bots', () => {
    const cases = [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    ];
    for (const userAgent of cases) {
      expect(isKnownBot(userAgent), userAgent).toBe(false);
    }
  });
});
