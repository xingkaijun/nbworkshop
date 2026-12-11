import { isAppRole } from '@nbw/shared';
import type { Config } from './config';
import { HttpProblem } from './errors';
import type { Principal } from './audit';
import { createKjxVerifier } from './vendor/kjx-auth-client';

export type Authenticator = (tokens: string[] | undefined) => Promise<Principal>;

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
