import type { Application, NextFunction, Request, RequestHandler, Response } from 'express';
import type { CdsRuntime, Logger } from '../types';
import { LOG_NAMESPACE, PLUGIN_NAME } from '../meta';
import {
  ANONYMOUS_USER,
  DEV_USER_COOKIE,
  findDevUser,
  isDevProfile,
  listMockedUsers,
} from './users';

export const USERS_ENDPOINT = '/-/users';
export const LOGOUT_ENDPOINT = '/-/logout';

export interface DevUsersOptions {
  endpoint?: string;
  logger?: Logger;
}

/**
 * Builds the development-only middleware. It translates the `cds-dev-user`
 * cookie into an HTTP Basic `Authorization` header before CAP's auth middleware
 * runs and serves a small user picker at `/-/users`.
 */
export function createDevUsersMiddleware(
  cds: CdsRuntime,
  options: DevUsersOptions = {}
): RequestHandler {
  const endpoint = options.endpoint ?? USERS_ENDPOINT;
  const logger = options.logger ?? cds.log(LOG_NAMESPACE);

  return (req: Request, res: Response, next: NextFunction): void => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;

    if (pathname === endpoint || pathname === `${endpoint}/`) {
      handlePicker(cds, res, url, logger);
      return;
    }

    if (pathname === LOGOUT_ENDPOINT || pathname === `${LOGOUT_ENDPOINT}/`) {
      setCookie(res, ANONYMOUS_USER, 60 * 60 * 24);
      redirect(res, `${endpoint}?loggedOut=1`);
      return;
    }

    const cookie = readCookie(req, DEV_USER_COOKIE);

    if (cookie === ANONYMOUS_USER) {
      delete req.headers.authorization;
    } else if (cookie) {
      const user = findDevUser(cds, cookie);

      if (user) {
        req.headers.authorization = `Basic ${Buffer.from(
          `${user.id}:${user.password ?? ''}`
        ).toString('base64')}`;
      }
    }

    next();
  };
}

/** Installs the dev-user middleware on the CAP Express app when allowed. */
export function installDevUsers(
  cds: CdsRuntime,
  app: Application,
  options: DevUsersOptions = {}
): boolean {
  if (!isDevProfile(cds)) {
    cds
      .log(LOG_NAMESPACE)
      .debug(`[${PLUGIN_NAME}] dev users disabled outside a mocked development profile`);
    return false;
  }

  app.use(createDevUsersMiddleware(cds, options));
  cds
    .log(LOG_NAMESPACE)
    .info(`[${PLUGIN_NAME}] dev user switcher available at ${options.endpoint ?? USERS_ENDPOINT}`);
  return true;
}

function handlePicker(cds: CdsRuntime, res: Response, url: URL, logger: Logger): void {
  const selected = url.searchParams.get('user');

  if (selected) {
    const user = findDevUser(cds, selected);

    if (!user) {
      sendHtml(
        res,
        400,
        page('Unknown user', `<p>User "${escapeHtml(selected)}" is not configured.</p>`)
      );
      return;
    }

    setCookie(res, user.id);
    logger.info(`[${PLUGIN_NAME}] dev user switched to ${user.id}`);
    const redirectTo = safeRedirect(url.searchParams.get('redirect'));
    redirect(res, redirectTo);
    return;
  }

  const users = listMockedUsers(cds);
  const rows = users
    .map(
      (user) => `<tr>
  <td><a href="${USERS_ENDPOINT}?user=${encodeURIComponent(user.id)}&redirect=${encodeURIComponent(
    safeRedirect(url.searchParams.get('redirect'))
  )}">${escapeHtml(user.id)}</a></td>
  <td>${escapeHtml(user.tenant ?? '')}</td>
  <td>${user.roles.map((role) => `<code>${escapeHtml(role)}</code>`).join(' ') || '—'}</td>
  <td>${
    Object.entries(user.attributes)
      .map(([key, value]) => `<code>${escapeHtml(key)}=${escapeHtml(String(value))}</code>`)
      .join(' ') || '—'
  }</td>
</tr>`
    )
    .join('\n');
  const loggedOut = url.searchParams.get('loggedOut') === '1';
  const body = `
${loggedOut ? '<p class="notice">The dev-user cookie now forces anonymous access. Pick a user to continue.</p>' : ''}
<table>
<thead><tr><th>User</th><th>Tenant</th><th>Roles</th><th>Attributes</th></tr></thead>
<tbody>
${rows || '<tr><td colspan="4">No mocked users configured under cds.requires.auth.users.</td></tr>'}
</tbody>
</table>
<p><a href="${LOGOUT_ENDPOINT}">Log out / force anonymous</a></p>
<p class="hint">This page exists only in mocked development profiles. Production is never affected.</p>`;

  sendHtml(res, 200, page('CAP dev users', body));
}

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
body{font-family:system-ui,sans-serif;margin:2rem;color:#1d2329}
table{border-collapse:collapse;min-width:36rem}
th,td{border:1px solid #d8dee4;padding:.5rem .7rem;text-align:left}
th{background:#f6f8fa}
code{background:#eff1f3;padding:.1rem .3rem;border-radius:.25rem}
.notice{background:#fff8c5;border:1px solid #d4a72c;padding:.6rem .8rem}
.hint{color:#57606a;font-size:.9rem;margin-top:2rem}
</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
${body}
</body>
</html>
`;
}

function sendHtml(res: Response, status: number, html: string): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(html);
}

function redirect(res: Response, location: string): void {
  res.statusCode = 302;
  res.setHeader('Location', location);
  res.end();
}

function setCookie(res: Response, value: string, maxAgeSeconds = 60 * 60 * 8): void {
  res.setHeader(
    'Set-Cookie',
    `${DEV_USER_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`
  );
}

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;

  if (!header) {
    return undefined;
  }

  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');

    if (key === name) {
      return decodeURIComponent(rest.join('='));
    }
  }

  return undefined;
}

function safeRedirect(value: string | null): string {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : '/';
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
