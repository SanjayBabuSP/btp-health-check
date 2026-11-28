import {
  asArray,
  errorMessage,
  formatBytes,
  formatPercent,
  isRecord,
  matchesPath,
  redactDeep,
  redactSecret,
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

  it('matches dotted path globs', () => {
    expect(matchesPath('env.*', 'env.HOME')).toBe(true);
    expect(matchesPath('env.**', 'env.A.B')).toBe(true);
    expect(matchesPath('**.plan', 'bindings.db.plan')).toBe(true);
    expect(matchesPath('env.*', 'env.A.B')).toBe(false);
    expect(matchesPath('routes.**', 'routes.app.example.com')).toBe(true);
    expect(matchesPath('env.HOME', 'env.HOME.extra')).toBe(false);
  });
});
