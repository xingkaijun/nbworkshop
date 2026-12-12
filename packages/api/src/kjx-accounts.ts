import type { KjxServiceConfig } from './config';
import { createKjxServiceTokenClient } from './vendor/kjx-auth-client';

/**
 * kjx-auth's service endpoints for sign-in accounts: create an account for a new employee, and ask the auth admins
 * to disable (or no longer disable) a leaver's account. Calls go to the loopback auth service with a
 * client_credentials token (audience `kjx-auth`).
 *
 * Nothing here logs or throws with a response body: the create call returns a temporary password, and only the
 * caller decides where it goes (to the member who created the employee, nowhere else).
 */

export interface RequestedBy {
  id: string;
  name: string;
}

/** Error codes reported to callers. Codes from kjx-auth are passed through; `unavailable` covers everything else. */
export type AccountErrorCode =
  | 'invalid_username'
  | 'invalid_name'
  | 'invalid_token'
  | 'insufficient_scope'
  | 'username_taken'
  | 'user_not_found'
  | 'rate_limited'
  | 'unavailable';

export type AccountResult<T> = { ok: true; value: T } | { ok: false; error: AccountErrorCode };

export interface CreateUserInput {
  username: string;
  displayName: string;
  title?: string;
  disciplines?: string[];
  requestedBy: RequestedBy;
  externalRef?: string;
}

export interface CreatedUser {
  user: { id: string; username: string; name: string };
  roles: Record<string, string>;
  skippedRoles: Record<string, unknown>;
  tempPassword: string;
}

/** Either the user id or the username identifies the account. */
export type AccountRef = { userId: string; username?: never } | { username: string; userId?: never };

export type DisableInput = AccountRef & { reason?: string; effectiveDate?: string; requestedBy: RequestedBy; externalRef?: string };
export type WithdrawInput = AccountRef & { requestedBy: RequestedBy; externalRef?: string };

export interface DisableRequest {
  id: string;
  userId: string;
  username: string;
  status: string;
  createdAt: string;
}

export interface KjxAccounts {
  /** Never retried: a retry after a lost response could create a second account. */
  createUser(input: CreateUserInput): Promise<AccountResult<CreatedUser>>;
  /** Idempotent on the auth side. */
  requestDisable(input: DisableInput): Promise<AccountResult<{ request: DisableRequest | null; alreadyDisabled: boolean }>>;
  withdrawDisable(input: WithdrawInput): Promise<AccountResult<{ withdrawn: boolean }>>;
}

export const KJX_TIMEOUT_MS = 5000;

const KNOWN: ReadonlySet<string> = new Set<AccountErrorCode>([
  'invalid_username',
  'invalid_name',
  'invalid_token',
  'insufficient_scope',
  'username_taken',
  'user_not_found',
  'rate_limited',
]);

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown) => (typeof value === 'string' ? value : '');

/** Wraps fetch with a 5 s timeout and no redirects (a redirect would carry the token or the secret elsewhere). */
function guardedFetch(base: typeof fetch): typeof fetch {
  return (input, init = {}) => base(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(KJX_TIMEOUT_MS) });
}

export function createKjxAccounts(config: KjxServiceConfig, deps: { fetch?: typeof fetch } = {}): KjxAccounts {
  const doFetch = guardedFetch(deps.fetch ?? fetch);
  const newTokens = () =>
    createKjxServiceTokenClient({ tokenUrl: config.tokenUrl, clientId: config.clientId, clientSecret: config.clientSecret, audience: 'kjx-auth', fetch: doFetch });
  let tokens = newTokens();
  /** The vendored client has no "forget": a fresh client drops the cached token. */
  const invalidate = () => {
    tokens = newTokens();
  };

  /** status 0: no answer (network error, timeout, redirect, token endpoint failed). */
  type Raw = { status: number; body: unknown };

  async function post(path: string, body: unknown): Promise<Raw> {
    let token: string;
    try {
      token = await tokens.getToken();
    } catch {
      return { status: 0, body: null };
    }
    try {
      const res = await doFetch(config.serviceUrl + path, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
      });
      let parsed: unknown = null;
      try {
        parsed = await res.json();
      } catch {
        parsed = null;
      }
      return { status: res.status, body: parsed };
    } catch {
      return { status: 0, body: null };
    }
  }

  const errorOf = (raw: Raw): AccountErrorCode => {
    if (raw.status === 0) return 'unavailable';
    const body = raw.body;
    const code = isObject(body) ? str(body.error) : '';
    if (KNOWN.has(code)) return code as AccountErrorCode;
    if (raw.status === 401) return 'invalid_token';
    if (raw.status === 403) return 'insufficient_scope';
    if (raw.status === 429) return 'rate_limited';
    return 'unavailable';
  };

  /** For idempotent calls: on 401 the cached token is dropped and the call made once more with a new one. */
  async function postIdempotent(path: string, body: unknown): Promise<Raw> {
    const first = await post(path, body);
    if (first.status !== 401) return first;
    invalidate();
    return post(path, body);
  }

  const refOf = (input: AccountRef) => (input.userId ? { userId: input.userId } : { username: input.username });

  return {
    async createUser(input) {
      const raw = await post('/api/service/users', {
        username: input.username,
        displayName: input.displayName,
        ...(input.title ? { title: input.title } : {}),
        ...(input.disciplines?.length ? { disciplines: input.disciplines } : {}),
        requestedBy: input.requestedBy,
        ...(input.externalRef ? { externalRef: input.externalRef } : {}),
      });
      if (raw.status === 401) invalidate();
      if (raw.status !== 201) return { ok: false, error: errorOf(raw) };
      const b = isObject(raw.body) ? raw.body : {};
      const user = isObject(b.user) ? b.user : {};
      if (!str(user.id) || !str(user.username) || !str(b.tempPassword)) return { ok: false, error: 'unavailable' };
      const roles = isObject(b.roles) ? Object.fromEntries(Object.entries(b.roles).filter((e): e is [string, string] => typeof e[1] === 'string')) : {};
      return {
        ok: true,
        value: {
          user: { id: str(user.id), username: str(user.username), name: str(user.name) },
          roles,
          skippedRoles: isObject(b.skippedRoles) ? b.skippedRoles : {},
          tempPassword: str(b.tempPassword),
        },
      };
    },

    async requestDisable(input) {
      const raw = await postIdempotent('/api/service/disable-requests', {
        ...refOf(input),
        ...(input.reason ? { reason: input.reason } : {}),
        ...(input.effectiveDate ? { effectiveDate: input.effectiveDate } : {}),
        requestedBy: input.requestedBy,
        ...(input.externalRef ? { externalRef: input.externalRef } : {}),
      });
      if (raw.status !== 200 && raw.status !== 201) return { ok: false, error: errorOf(raw) };
      const b = isObject(raw.body) ? raw.body : {};
      if (b.alreadyDisabled === true) return { ok: true, value: { request: null, alreadyDisabled: true } };
      const r = isObject(b.request) ? b.request : null;
      if (!r || !str(r.id)) return { ok: false, error: 'unavailable' };
      return {
        ok: true,
        value: {
          request: { id: str(r.id), userId: str(r.userId), username: str(r.username), status: str(r.status), createdAt: str(r.createdAt) },
          alreadyDisabled: false,
        },
      };
    },

    async withdrawDisable(input) {
      const raw = await postIdempotent('/api/service/disable-requests/withdraw', {
        ...refOf(input),
        requestedBy: input.requestedBy,
        ...(input.externalRef ? { externalRef: input.externalRef } : {}),
      });
      if (raw.status !== 200) return { ok: false, error: errorOf(raw) };
      const b = isObject(raw.body) ? raw.body : {};
      if (typeof b.withdrawn !== 'boolean') return { ok: false, error: 'unavailable' };
      return { ok: true, value: { withdrawn: b.withdrawn } };
    },
  };
}
