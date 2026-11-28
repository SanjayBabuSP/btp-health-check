import type { CdsRuntime } from '../types';
import { isRecord } from '../utils';

export interface DevUser {
  id: string;
  password?: string;
  roles: string[];
  attributes: Record<string, unknown>;
  tenant?: string;
  features?: string[];
}

export const DEV_USER_COOKIE = 'cds-dev-user';
export const ANONYMOUS_USER = '__anonymous__';

/** Returns true only for development profiles with mocked/basic authentication. */
export function isDevProfile(cds: CdsRuntime): boolean {
  if (process.env.NODE_ENV === 'production' || cds.env?.production === true) {
    return false;
  }

  const auth = isRecord(cds.env?.requires?.auth) ? cds.env.requires.auth : undefined;
  const kind = typeof auth?.kind === 'string' ? auth.kind : undefined;

  if (kind === undefined) {
    return true;
  }

  return /^(mocked|mocked-auth|basic|basic-auth)$/i.test(kind);
}

/** Reads the mocked users configured under `cds.requires.auth.users`. */
export function listMockedUsers(cds: CdsRuntime): DevUser[] {
  const auth = isRecord(cds.env?.requires?.auth) ? cds.env.requires.auth : undefined;
  const users = isRecord(auth?.users) ? auth.users : {};
  const result: DevUser[] = [];

  for (const [configuredId, value] of Object.entries(users)) {
    if (configuredId === '*' || value === false) {
      continue;
    }

    if (value === true) {
      result.push({ id: configuredId, roles: [], attributes: {} });
      continue;
    }

    if (typeof value === 'string') {
      result.push({ id: configuredId, password: value, roles: [], attributes: {} });
      continue;
    }

    if (isRecord(value)) {
      const id = typeof value.id === 'string' ? value.id : configuredId;
      const roles = Array.isArray(value.roles) ? value.roles.map(String) : [];
      const attributes = isRecord(value.attr)
        ? value.attr
        : isRecord(value.attributes)
          ? value.attributes
          : {};
      const features = Array.isArray(value.features) ? value.features.map(String) : undefined;

      result.push({
        id,
        password: typeof value.password === 'string' ? value.password : undefined,
        roles,
        attributes,
        tenant: typeof value.tenant === 'string' ? value.tenant : undefined,
        features,
      });
    }
  }

  return result.sort((left, right) => left.id.localeCompare(right.id));
}

/** Finds one configured mocked user by id. */
export function findDevUser(cds: CdsRuntime, id: string): DevUser | undefined {
  return listMockedUsers(cds).find((user) => user.id === id);
}
