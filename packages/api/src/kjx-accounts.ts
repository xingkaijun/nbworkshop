import type { KjxServiceConfig } from './config';

/**
 * kjx-auth's service endpoints for sign-in accounts: create an account for a new employee, and ask the auth admins
 * to disable (or no longer disable) a leaver's account. Calls go to the loopback auth service with a
 * client_credentials token (audience `kjx-auth`).
 *
 * Each call has one deadline (KJX_BUDGET_MS) that covers the token request and the call itself, so a hanging auth
 * service never holds a request longer than that.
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
  | 'account_in_use'
  | 'account_disabled'
  | 'rate_limited'
  | 'unavailable';

export type AccountResult<T> = { ok: true; value: T } | { ok: false; error: AccountErrorCode };

export interface AuthUser {
  id: string;
  username: string;
  name: string;
}

export interface CreateUserInput {
  username: string;
  displayName: string;
  title?: string;
  disciplines?: string[];
  requestedBy: RequestedBy;
  /** `nbworkshop:<employee id>`. kjx-auth replays the same account for the same ref instead of creating another. */
  externalRef: string;
}

export interface CreatedUser {
  user: AuthUser;
  roles: Record<string, string>;
  skippedRoles: Record<string, unknown>;
  tempPassword: string;
  /** The account existed for this externalRef already; the password is a new one. */
  replayed: boolean;
}

/**
 * account_in_use (first sign-in done) and account_disabled come with the account kjx-auth created earlier for this
 * externalRef.
 */
export type CreateUserResult = { ok: true; value: CreatedUser } | { ok: false; error: AccountErrorCode; existingUser?: AuthUser };

export interface DisableInput {
  userId: string;
  reason?: string;
  effectiveDate?: string;
  requestedBy: RequestedBy;
  externalRef?: string;
}
export interface WithdrawInput {
  userId: string;
  requestedBy: RequestedBy;
  externalRef?: string;
}

export interface DisableRequest {
  id: string;
  userId: string;
  username: string;
  status: string;
  createdAt: string;
}

export interface KjxAccounts {
  /** Never retried here: a retry is the caller's choice, and kjx-auth replays it for the same externalRef. */
  createUser(input: CreateUserInput): Promise<CreateUserResult>;
  /** Idempotent on the auth side. */
  requestDisable(input: DisableInput): Promise<AccountResult<{ request: DisableRequest | null; alreadyDisabled: boolean }>>;
  /** `userActive: false`: the account is disabled in Auth (an admin has to re-enable it). */
  withdrawDisable(input: WithdrawInput): Promise<AccountResult<{ withdrawn: boolean; userActive: boolean }>>;
}

/** Overall time for one call, token request included. */
export const KJX_BUDGET_MS = 8000;

const KNOWN: ReadonlySet<string> = new Set<AccountErrorCode>([
  'invalid_username',
  'invalid_name',
  'invalid_token',
  'insufficient_scope',
  'username_taken',
  'user_not_found',
  'account_in_use',
  'account_disabled',
  'rate_limited',
]);

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown) => (typeof value === 'string' ? value : '');
const userOf = (value: unknown): AuthUser | null => {
  const u = isObject(value) ? value : {};
  return str(u.id) && str(u.username) ? { id: str(u.id), username: str(u.username), name: str(u.name) } : null;
};

export function createKjxAccounts(config: KjxServiceConfig, deps: { fetch?: typeof fetch; budgetMs?: number; now?: () => number } = {}): KjxAccounts {
  const baseFetch = deps.fetch ?? fetch;
  const budgetMs = deps.budgetMs ?? KJX_BUDGET_MS;
  const now = deps.now ?? (() => Date.now());
  /** No redirects: a redirect would carry the token or the secret elsewhere. */
  const doFetch = (url: string, init: RequestInit, signal: AbortSignal) => baseFetch(url, { ...init, redirect: 'error', signal });

  let cached: { token: string; until: number } | null = null;
  const invalidate = () => {
    cached = null;
  };

  async function getToken(signal: AbortSignal): Promise<string> {
    if (cached && now() < cached.until) return cached.token;
    const res = await doFetch(
      config.tokenUrl,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: config.clientId, client_secret: config.clientSecret, audience: 'kjx-auth' }).toString(),
      },
      signal,
    );
    if (!res.ok) throw Error('token request failed');
    const body = (await res.json()) as unknown;
    const token = isObject(body) ? str(body.access_token) : '';
    if (!token) throw Error('token request failed');
    const expiresIn = isObject(body) && typeof body.expires_in === 'number' && Number.isFinite(body.expires_in) ? body.expires_in : 0;
    cached = { token, until: now() + Math.max(0, expiresIn - 60) * 1000 };
    return token;
  }

  /** status 0: no answer (network error, deadline passed, redirect, token endpoint failed). */
  type Raw = { status: number; body: unknown };

  async function post(path: string, body: unknown, signal: AbortSignal): Promise<Raw> {
    try {
      const token = await getToken(signal);
      const res = await doFetch(
        config.serviceUrl + path,
        {
          method: 'POST',
          headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(body),
        },
        signal,
      );
      let parsed: unknown = null;
      try {
        parsed = await res.json();
      } catch {
        if (signal.aborted) return { status: 0, body: null };
        parsed = null;
      }
      return { status: res.status, body: parsed };
    } catch {
      return { status: 0, body: null };
    }
  }

  /**
   * Runs `work` under one deadline. The deadline also settles the call by itself, so a fetch that ignores the abort
   * signal cannot hold it either.
   */
  async function withDeadline(work: (signal: AbortSignal) => Promise<Raw>): Promise<Raw> {
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<Raw>((resolve) => {
      timer = setTimeout(() => {
        ctrl.abort();
        resolve({ status: 0, body: null });
      }, budgetMs);
    });
    try {
      return await Promise.race([work(ctrl.signal), expired]);
    } finally {
      clearTimeout(timer);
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

  /** For idempotent calls: on 401 the cached token is dropped and the call made once more, within the same deadline. */
  const postIdempotent = (path: string, body: unknown): Promise<Raw> =>
    withDeadline(async (signal) => {
      const first = await post(path, body, signal);
      if (first.status !== 401) return first;
      invalidate();
      return post(path, body, signal);
    });

  return {
    async createUser(input) {
      const raw = await withDeadline((signal) =>
        post(
          '/api/service/users',
          {
            username: input.username,
            displayName: input.displayName,
            ...(input.title ? { title: input.title } : {}),
            ...(input.disciplines?.length ? { disciplines: input.disciplines } : {}),
            requestedBy: input.requestedBy,
            externalRef: input.externalRef,
          },
          signal,
        ),
      );
      if (raw.status === 401) invalidate();
      if (raw.status !== 201 && raw.status !== 200) {
        const error = errorOf(raw);
        if (raw.status === 409 && (error === 'account_in_use' || error === 'account_disabled')) {
          const existingUser = userOf(isObject(raw.body) ? raw.body.user : null);
          return existingUser ? { ok: false, error, existingUser } : { ok: false, error };
        }
        return { ok: false, error };
      }
      const b = isObject(raw.body) ? raw.body : {};
      const user = userOf(b.user);
      if (!user || !str(b.tempPassword)) return { ok: false, error: 'unavailable' };
      const roles = isObject(b.roles) ? Object.fromEntries(Object.entries(b.roles).filter((e): e is [string, string] => typeof e[1] === 'string')) : {};
      return {
        ok: true,
        value: {
          user,
          roles,
          skippedRoles: isObject(b.skippedRoles) ? b.skippedRoles : {},
          tempPassword: str(b.tempPassword),
          replayed: b.replayed === true,
        },
      };
    },

    async requestDisable(input) {
      const raw = await postIdempotent('/api/service/disable-requests', {
        userId: input.userId,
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
        userId: input.userId,
        requestedBy: input.requestedBy,
        ...(input.externalRef ? { externalRef: input.externalRef } : {}),
      });
      if (raw.status !== 200) return { ok: false, error: errorOf(raw) };
      const b = isObject(raw.body) ? raw.body : {};
      if (typeof b.withdrawn !== 'boolean') return { ok: false, error: 'unavailable' };
      // Only an explicit false means disabled; an older auth service without the field is treated as active.
      return { ok: true, value: { withdrawn: b.withdrawn, userActive: b.userActive !== false } };
    },
  };
}
