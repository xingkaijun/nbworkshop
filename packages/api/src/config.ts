import { isAbsolute, relative, resolve, sep } from 'node:path';
import { mkdirSync, realpathSync } from 'node:fs';

export interface Config {
  /** Public origin of the app, e.g. https://nb.kjxing.com. Writes must carry this Origin. */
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
  /**
   * kjx-auth service client for creating sign-in accounts and asking admins to disable leavers' accounts.
   * Undefined when NBW_KJX_CLIENT_ID / NBW_KJX_CLIENT_SECRET are not set: the feature is then off.
   */
  kjxService?: KjxServiceConfig;
  /** Company email domains whose employees get a sign-in account (NBW_ACCOUNT_EMAIL_DOMAINS), lowercase. */
  accountEmailDomains: string[];
}

export interface KjxServiceConfig {
  /** client_credentials token endpoint, e.g. http://127.0.0.1:8090/oauth/token */
  tokenUrl: string;
  /** Origin of kjx-auth's /api/service/* endpoints, e.g. http://127.0.0.1:8090 */
  serviceUrl: string;
  clientId: string;
  clientSecret: string;
}

const DOMAIN = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** NBW_ACCOUNT_EMAIL_DOMAINS: comma-separated list, default pgnewbuilding.com. */
export function readAccountEmailDomains(env: NodeJS.ProcessEnv): string[] {
  const raw = env.NBW_ACCOUNT_EMAIL_DOMAINS?.trim() || 'pgnewbuilding.com';
  const domains = [...new Set(raw.split(',').map((d) => d.trim().toLowerCase()).filter(Boolean))];
  if (!domains.length || domains.some((d) => !DOMAIN.test(d))) throw Error('NBW_ACCOUNT_EMAIL_DOMAINS must be a comma-separated list of domains.');
  return domains;
}

/** The kjx-auth service client, or undefined when it is not configured (also used by the CLI). */
export function readKjxService(env: NodeJS.ProcessEnv): KjxServiceConfig | undefined {
  const clientId = env.NBW_KJX_CLIENT_ID?.trim() ?? '';
  const clientSecret = env.NBW_KJX_CLIENT_SECRET ?? '';
  if (!clientId && !clientSecret) return undefined;
  // Half a configuration is a mistake, not "off": say so at start-up instead of failing on the first new employee.
  if (!clientId || !clientSecret) throw Error('Set both NBW_KJX_CLIENT_ID and NBW_KJX_CLIENT_SECRET, or neither.');
  const serviceUrl = safeUrl(env.KJX_SERVICE_URL, 'KJX_SERVICE_URL').origin;
  const tokenUrl = safeUrl(env.KJX_TOKEN_URL || serviceUrl + '/oauth/token', 'KJX_TOKEN_URL', true).href;
  return { tokenUrl, serviceUrl, clientId, clientSecret };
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
    kjxService: readKjxService(env),
    accountEmailDomains: readAccountEmailDomains(env),
  };
}
