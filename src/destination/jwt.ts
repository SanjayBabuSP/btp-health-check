import type { Finding } from '../types';

export interface DecodedJwt {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signature: string;
}

export interface JwtExpectations {
  clientId?: string;
  identityZone?: string;
  requiredScopes?: string[];
  now?: Date;
}

export interface JwtInspection {
  decoded?: DecodedJwt;
  findings: Finding[];
}

/** Decodes a JWT without verifying its signature. Never use this for authorization. */
export function decodeJwt(token: string): DecodedJwt {
  const parts = token.trim().split('.');

  if (parts.length !== 3) {
    throw new Error('Not a JWT: expected three dot-separated segments.');
  }

  const [encodedHeader, encodedPayload, signature] = parts;
  const header = parseSegment(encodedHeader ?? '', 'header');
  const payload = parseSegment(encodedPayload ?? '', 'payload');

  return { header, payload, signature: signature ?? '' };
}

/**
 * Inspects claims used by CAP and BTP destinations. The signature is not
 * validated; the result is diagnostic evidence, not an authentication decision.
 */
export function inspectJwt(token: string, expectations: JwtExpectations = {}): JwtInspection {
  let decoded: DecodedJwt;

  try {
    decoded = decodeJwt(token);
  } catch (error) {
    return {
      findings: [
        {
          severity: 'error',
          code: 'jwt-malformed',
          message: error instanceof Error ? error.message : String(error),
          hint: 'Pass a compact JWT from an authenticated request (Authorization: Bearer …).',
        },
      ],
    };
  }

  const findings: Finding[] = [];
  const { payload } = decoded;
  const now = Math.floor((expectations.now?.getTime() ?? Date.now()) / 1000);

  if (typeof payload.exp !== 'number') {
    findings.push({
      severity: 'warning',
      code: 'jwt-no-expiry',
      message: 'The token has no exp claim.',
    });
  } else if (payload.exp <= now) {
    findings.push({
      severity: 'error',
      code: 'jwt-expired',
      message: `The token expired at ${new Date(payload.exp * 1000).toISOString()}.`,
      hint: 'Obtain a fresh user token from the application session.',
    });
  }

  if (typeof payload.nbf === 'number' && payload.nbf > now) {
    findings.push({
      severity: 'error',
      code: 'jwt-not-yet-valid',
      message: `The token is not valid before ${new Date(payload.nbf * 1000).toISOString()}.`,
    });
  }

  if (expectations.identityZone && payload.zid !== expectations.identityZone) {
    findings.push({
      severity: 'error',
      code: 'jwt-wrong-zone',
      message: `Token zone "${String(payload.zid ?? 'none')}" does not match "${expectations.identityZone}".`,
      hint: 'Use a token issued for the same subaccount or tenant as the destination binding.',
    });
  }

  if (expectations.clientId) {
    const audiences = toArray(payload.aud);

    if (!audiences.includes(expectations.clientId)) {
      findings.push({
        severity: 'error',
        code: 'jwt-wrong-audience',
        message: `Token audience [${audiences.join(', ')}] does not include "${expectations.clientId}".`,
        hint: 'Request a token for the client that owns the destination or XSUAA binding.',
      });
    }
  }

  if (expectations.requiredScopes) {
    const scopes = toArray(payload.scope).flatMap((scope) => String(scope).split(/\s+/));
    const missing = expectations.requiredScopes.filter((scope) => !scopes.includes(scope));

    if (missing.length > 0) {
      findings.push({
        severity: 'error',
        code: 'jwt-missing-scopes',
        message: `Token is missing scopes: ${missing.join(', ')}.`,
        hint: 'Add the scopes to the role collection or request a token with the right scopes.',
      });
    }
  }

  return { decoded, findings };
}

function parseSegment(segment: string, name: string): Record<string, unknown> {
  const text = Buffer.from(segment, 'base64url').toString('utf8');

  try {
    const value: unknown = JSON.parse(text);

    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    throw new Error(`JWT ${name} is not valid JSON.`);
  }

  throw new Error(`JWT ${name} is not a JSON object.`);
}

function toArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(String);
  }

  return value === undefined || value === null ? [] : [String(value)];
}
