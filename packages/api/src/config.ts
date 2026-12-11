import { isAbsolute, relative, resolve, sep } from 'node:path';
import { mkdirSync, realpathSync } from 'node:fs';

export interface Config {
  /** Public origin of the app, e.g. https://nbworkshop.kjxing.com. Writes must carry this Origin. */
  origin: string;
  issuer: string;
  jwksUrl: string;
  /** Where the browser is sent to sign out. */
  logoutUrl: string;
  /** kjx-auth app id; the `aud` of user tokens. */
  audience: string;
  dataDir: string;
  distDir: string;
  host: string;
  port: number;
}

function safeUrl(value: string | undefined, name: string, allowPath = false): URL {
  if (!value) throw Error(name + ' is required.');
  const url = new URL(value);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (!allowPath && url.pathname !== '/') ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
  ) {
    throw Error(name + ' must use HTTPS (or loopback HTTP), without credentials, query or fragment.');
  }
  return url;
}

export function inside(parent: string, child: string): boolean {
  const tail = relative(parent, child);
  return tail === '' || (tail !== '..' && !tail.startsWith('..' + sep) && !isAbsolute(tail));
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const origin = safeUrl(env.NBW_ORIGIN, 'NBW_ORIGIN').origin;
  const issuer = safeUrl(env.KJX_ISSUER, 'KJX_ISSUER').origin;
  const jwks = safeUrl(env.KJX_JWKS_URL, 'KJX_JWKS_URL', true);
  const authOrigin = safeUrl(env.KJX_AUTH_ORIGIN ?? issuer, 'KJX_AUTH_ORIGIN').origin;
  if (!env.NBW_DATA_DIR || !isAbsolute(env.NBW_DATA_DIR)) throw Error('NBW_DATA_DIR must be absolute.');
  const dataDir = resolve(env.NBW_DATA_DIR);
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  if (realpathSync(dataDir) !== dataDir) throw Error('NBW_DATA_DIR must not be a symlink.');
  const distDir = realpathSync(resolve(env.NBW_DIST_DIR || 'packages/web/dist'));
  if (inside(distDir, dataDir) || inside(dataDir, distDir)) throw Error('Data and dist directories must be separate.');
  const host = env.NBW_HOST || '127.0.0.1';
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) throw Error('NBW_HOST must be a loopback address; nginx is the public entry.');
  const port = Number(env.NBW_PORT || 8791);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid NBW_PORT.');
  return {
    origin,
    issuer,
    jwksUrl: jwks.href,
    logoutUrl: authOrigin + '/logout',
    audience: env.NBW_AUDIENCE || 'nbworkshop',
    dataDir,
    distDir,
    host,
    port,
  };
}
