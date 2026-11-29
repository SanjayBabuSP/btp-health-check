import {
  asArray,
  errorMessage,
  formatBytes,
  formatPercent,
  isRecord,
  isSecretName,
  matchesPath,
  redactDeep,
  redactSecret,
  redactText,
  sha256Prefix,
  truncate,
  unique,
} from '../../src/utils';

describe('utils', () => {
  it.each([{}, { a: 1 }, Object.create(null)])('isRecord accepts object records', (value) => {
    expect(isRecord(value)).toBe(true);
  });

  it.each([null, undefined, [], 'text', 1, true, () => undefined])(
    'isRecord rejects %p',
    (value) => {
      expect(isRecord(value)).toBe(false);
    }
  );

  it('wraps single values into arrays', () => {
    expect(asArray('a')).toEqual(['a']);
    expect(asArray(['a', 'b'])).toEqual(['a', 'b']);
    expect(asArray(undefined)).toEqual([]);
    expect(asArray(null)).toEqual([]);
  });

  it('creates stable hashes and redacts secrets recursively', () => {
    expect(sha256Prefix('secret', 8)).toHaveLength(8);
    expect(redactSecret('secret')).toBe(redactSecret('secret'));
    expect(redactDeep({ password: 'p', nested: { clientSecret: 'c' }, safe: 'ok' })).toEqual({
      password: expect.stringContaining('redacted'),
      nested: { clientSecret: expect.stringContaining('redacted') },
      safe: 'ok',
    });
    expect(redactDeep(['token', 'x'])).toEqual(['token', 'x']);
  });

  it('formats bytes and percentages', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1024 ** 3)).toBe('1.0 GB');
    expect(formatBytes(undefined)).toBe('unknown');
    expect(formatPercent(0.5)).toBe('50.0%');
    expect(formatPercent(undefined)).toBe('unknown');
  });

  it('normalizes errors and unique values', () => {
    expect(errorMessage(new Error('boom'))).toBe('boom');
    expect(errorMessage('text')).toBe('text');
    expect(errorMessage({ a: 1 })).toBe('{"a":1}');
    expect(unique(['a', 'a', 'b'])).toEqual(['a', 'b']);
    expect(truncate('abcdef', 4)).toBe('abc…');
    expect(truncate('abc', 4)).toBe('abc');
  });

  it('redacts opaque bearer, basic and api-key credentials', () => {
    expect(redactText('Authorization: Bearer abc123opaqueTOKENvalue')).toBe(
      'Authorization: Bearer ‹redacted›'
    );
    expect(redactText('authorization: bearer abc123opaqueTOKENvalue')).toBe(
      'authorization: bearer ‹redacted›'
    );
    expect(redactText('Authorization: Basic dXNlcjpwYXNz')).toBe('Authorization: Basic ‹redacted›');
    expect(redactText('x-api-key: abc123opaqueKEY')).toBe('x-api-key: ‹redacted›');
    expect(redactText('api-key=abc123opaqueKEY')).toBe('api-key: ‹redacted›');
    expect(redactText('Basic authentication failed')).toBe('Basic authentication failed');
    expect(redactText('Bearer ‹redacted›')).toBe('Bearer ‹redacted›');
    expect(redactText('agent --token abc123opaque --password=pw')).toBe(
      'agent --token ‹redacted› --password=‹redacted›'
    );
  });

  it('matches hyphenated, sas, pwd and key-suffix secret names', () => {
    for (const name of [
      'api-key',
      'apikey',
      'x-api-key',
      'SAS_TOKEN',
      'sas',
      'connection_string',
      'connectionString',
      'pwd',
      'DB_PWD',
      'storageKey',
      'access-key',
      'SIGNING_KEY',
      'key',
    ]) {
      expect(isSecretName(name)).toBe(true);
    }

    for (const name of ['keys', 'keyboard', 'monkey', 'LOG_LEVEL', 'URL']) {
      expect(isSecretName(name)).toBe(false);
    }
  });

  it('redacts embedded JWTs without destroying log evidence', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIiwiaWF0IjoxNzAwMDAwMDAwfQ.signature123456';
    const line = `request failed status 401 invalid_client token=${jwt}`;
    const redacted = redactText(line);

    expect(redacted).toContain('status 401 invalid_client');
    expect(redacted).not.toContain(jwt);
    expect(redacted).toMatch(/‹redacted-jwt:[a-f0-9]+›/);
    expect(redactText(jwt)).toBe(redactSecret(jwt));
  });

  it('redacts an embedded PEM block but keeps surrounding evidence', () => {
    const pem = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0\n-----END PRIVATE KEY-----';
    const redacted = redactText(`staging failed: ${pem} after retry`);

    expect(redacted).toContain('staging failed');
    expect(redacted).toContain('after retry');
    expect(redacted).not.toContain('MIIEvQIBADANBgkqhkiG9w0');
    expect(redacted).toMatch(/‹redacted-pem:[a-f0-9]+›/);
    expect(redactText(pem)).toBe(redactSecret(pem));
  });

  it('matches dotted path globs', () => {
    expect(matchesPath('env.*', 'env.HOME')).toBe(true);
    expect(matchesPath('env.**', 'env.A.B')).toBe(true);
    expect(matchesPath('**.plan', 'bindings.db.plan')).toBe(true);
    expect(matchesPath('env.*', 'env.A.B')).toBe(false);
    expect(matchesPath('routes.**', 'routes.app.example.com')).toBe(true);
    expect(matchesPath('env.HOME', 'env.HOME.extra')).toBe(false);
  });
});
