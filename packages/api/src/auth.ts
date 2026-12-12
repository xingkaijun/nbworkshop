import { isAppRole } from '@nbw/shared';
import type { Config } from './config';
import { HttpProblem } from './errors';
import type { Principal } from './audit';
import { createKjxVerifier } from './vendor/kjx-auth-client';

export type Authenticator = (tokens: string[] | undefined) => Promise<Principal>;

/** Another app calling /api/service/*, authenticated by a kjx-auth service token. */
export type ServiceCaller = { clientId: string; scopes: string[] };
export type ServiceAuthenticator = (authorization: string[] | undefined, scope: string) => Promise<ServiceCaller>;

/**
 * Verifies `Authorization: Bearer <service token>` (typ svc+jwt, aud = this app, sub client:<id>) and the scope.
 * User tokens are refused by the verifier (wrong typ), so a signed-in browser cannot use these routes.
 */
export function createServiceAuthenticator(config: Config): ServiceAuthenticator {
  const verifier = createKjxVerifier({ jwksUrl: config.jwksUrl, issuer: config.issuer, audience: config.audience, clockSkewSec: 0 });
  return async (authorization, scope) => {
    const match = authorization?.length === 1 ? /^Bearer ([A-Za-z0-9_.-]+)$/.exec(authorization[0]) : null;
    if (!match) throw new HttpProblem(401, 'invalid_token');
    const caller = await verifier.verifyService(match[1]);
    if (!caller) throw new HttpProblem(401, 'invalid_token');
    if (!caller.scopes.includes(scope)) throw new HttpProblem(403, 'insufficient_scope');
    return { clientId: caller.clientId, scopes: caller.scopes };
  };
}

/** Verifies the single `X-Auth-Token` that nginx forwards after kjx-auth approved the session. */
export function createAuthenticator(config: Config): Authenticator {
  const verifier = createKjxVerifier({ jwksUrl: config.jwksUrl, issuer: config.issuer, audience: config.audience, clockSkewSec: 0 });
  return async (tokens) => {
    if (tokens?.length !== 1 || !tokens[0]) throw new HttpProblem(401, 'authentication_required');
    const token = tokens[0];
    const result = await verifier.verifyWithStatus(token);
    if (result.unavailable) throw new HttpProblem(503, 'auth_keys_unavailable');
    const user = result.user;
    if (!user?.id || !user.sid || !Number.isSafeInteger(user.exp) || user.exp <= Date.now() / 1000)
      throw new HttpProblem(401, 'authentication_required');
    // The shared SDK accepts JWT audience arrays; this app wants the single-purpose user token.
    const [head, claims] = token.split('.').map((part, i) => (i < 2 ? JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) : null));
    if (head.typ !== 'JWT' || claims.aud !== config.audience) throw new HttpProblem(401, 'authentication_required');
    if (!isAppRole(user.role)) throw new HttpProblem(403, 'app_access_required');
    return { id: user.id, sid: user.sid, name: user.name, role: user.role };
  };
}
