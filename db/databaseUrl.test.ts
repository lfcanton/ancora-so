// Row L1-ACT fix round, L1ACT-3: the remote URL is judged on what the DRIVER will use (`pg` builds its connection parameters with `pg-connection-string`), not only on what `URL` reads.
// `resolveRemoteAwareUrl` is shared by db/migrate.ts, db/seed.ts and scripts/rollout.ts, so this table covers all three. Every D29/D30 accept case stays accepted (db/seed.test.ts,
// db/migrate.test.ts hold the full matrix); here are the malformed URLs that must be refused, and the redaction of a user given as a query parameter.
import { describe, expect, test } from 'vitest';
import { assertRemoteTls, redactSecrets, resolveRemoteAwareUrl } from './databaseUrl.ts';

const USER = 'matrix_owner';
const PASSWORD = 'hunter2-matrix-pw';
const HOST = 'ep-cool-123456.eu-central-1.aws.neon.tech';
const ok = (query = '', host = HOST, scheme = 'postgres') => `${scheme}://${USER}:${PASSWORD}@${host}/neondb${query}`;
const resolve = (url: string) => resolveRemoteAwareUrl(undefined, { DATABASE_URL: url, ALLOW_REMOTE_DB: '1' });

describe('malformed remote URLs are refused with a one-line message that names nothing from the URL', () => {
  test.each([
    ['a leading space (URL trims it, the driver reads host "base")', ` ${ok('?sslmode=require')}`],
    ['a trailing newline', `${ok('?sslmode=require')}\n`],
    ['a tab inside', ok('?sslmode=require&application_name=a\tb')],
    ['a NUL in the query', ok('?sslmode=require&application_name=a\u0000b')],
    ['a socket scheme (the driver reads host "/db" and no TLS)', ok('?sslmode=require', HOST, 'socket').replace('socket://', 'socket://')],
    ['a postgres+unix scheme', ok('?sslmode=require', HOST, 'postgres+unix')],
    ['another database scheme', ok('?sslmode=require', HOST, 'mysql')],
    ['an uppercase scheme', ok('?sslmode=require', HOST, 'POSTGRES')],
    ['no scheme', `${USER}:${PASSWORD}@${HOST}/neondb?sslmode=require`],
    ['a host with an encoded slash (the driver reads a path)', ok('?sslmode=require', `${HOST}%2Fx`)],
    ['an encoded unix socket host', `postgres://${USER}@%2Fvar%2Frun%2Fpostgresql/neondb?sslmode=require`],
    ['an empty host', `postgres://${USER}:${PASSWORD}@/neondb?sslmode=require`],
    ['a pooler host with an encoded hyphen', ok('?sslmode=require', 'ep-cool-123456%2Dpooler.eu-central-1.aws.neon.tech')],
    ['a host query override', ok(`?sslmode=require&host=other.example.com`)],
    ['an uppercase host query override', ok(`?sslmode=require&HOST=other.example.com`)],
    ['a hostaddr override', ok(`?sslmode=require&hostaddr=203.0.113.9`)],
    ['sslmode=require then disable', ok('?sslmode=require&sslmode=disable')],
    ['sslmode=require then an empty one', ok('?sslmode=require&sslmode=')],
    ['sslmode=prefer', ok('?sslmode=prefer')],
    ['sslmode=no-verify', ok('?sslmode=no-verify')],
    ['an uppercase sslmode key only', ok('?SSLMODE=require')],
    ['an uppercase sslmode value', ok('?sslmode=Require')],
    ['no sslmode at all', ok('')],
    ['ssl=false with no sslmode', ok('?ssl=false')],
    ['ssl=true with no sslmode', ok('?ssl=true')],
    ['ssl=0 with no sslmode', ok('?ssl=0')],
    ['a root certificate file the parser would read from disk', ok('?sslmode=require&sslrootcert=/etc/hosts')],
    ['a client certificate file', ok('?sslmode=require&sslcert=/etc/hosts')],
    ['a client key file (uppercase key)', ok('?sslmode=require&SSLKEY=/etc/hosts')],
  ])('%s', (_name, url) => {
    let message = '';
    try {
      resolve(url);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message, 'it must be refused').not.toBe('');
    expect(message).not.toMatch(/\n/);
    expect(message).not.toContain(PASSWORD);
    expect(message).not.toContain(USER);
    expect(message).not.toMatch(/postgres(?:ql)?:\/\/\S/); // a URL, not the words "postgres:// or postgresql://"
    expect(() => assertRemoteTls(url), 'the TLS guard alone refuses it too').toThrow();
  });

  test('the driver-agreement refusal is ONE fixed message', () => {
    const messages = new Set<string>();
    for (const url of [` ${ok('?sslmode=require')}`, ok('?sslmode=require', `${HOST}%2Fx`), ok('?sslmode=require', HOST, 'socket')]) {
      try {
        assertRemoteTls(url);
      } catch (error) {
        messages.add((error as Error).message);
      }
    }
    expect([...messages].filter((message) => /read differently/.test(message))).toHaveLength(1);
  });
});

describe('the D29/D30 accept cases stay accepted', () => {
  test.each([
    ['sslmode=require', ok('?sslmode=require')],
    ['sslmode=verify-full', ok('?sslmode=verify-full')],
    ['sslmode=verify-ca', ok('?sslmode=verify-ca')],
    ['the postgresql scheme', ok('?sslmode=require', HOST, 'postgresql')],
    ['an explicit port', `postgres://${USER}:${PASSWORD}@${HOST}:5432/neondb?sslmode=require`],
    ['sslmode=disable then require (the last one wins in both readers)', ok('?sslmode=disable&sslmode=require')],
    ['an encoded sslmode key', ok('?sslmod%65=require')],
    ['channel_binding and application_name beside sslmode', ok('?sslmode=require&channel_binding=require&application_name=ancora')],
    ['ssl=false beside sslmode=require (sslmode wins in the driver too)', ok('?ssl=false&sslmode=require')],
  ])('%s', (_name, url) => {
    expect(resolve(url)).toBe(url);
  });
});

describe('redactSecrets also removes a user given as a query parameter', () => {
  test('?user=… is removed from a message, as the authority user is', () => {
    const url = `postgres://${HOST}/neondb?user=query_owner&password=query-pw-1&sslmode=require`;
    const message = `password authentication failed for user "query_owner" at ${url} (query-pw-1)`;
    const safe = redactSecrets(message, url);
    expect(safe).not.toContain('query_owner');
    expect(safe).not.toContain('query-pw-1');
    expect(safe).not.toContain('postgres://' + HOST);
  });
  test('an encoded user too', () => {
    const url = `postgres://${HOST}/neondb?username=ann%20lee&sslmode=require`;
    expect(redactSecrets('role "ann lee" does not exist', url)).not.toContain('ann lee');
  });
});
