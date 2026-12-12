import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { createApp, type App, type AppDeps } from '../src/app';
import { readConfig, type Config } from '../src/config';
import { createKjxTestSigner, SERVICE_TOKEN_TYP } from '../src/vendor/kjx-auth-client';

export const ORIGIN = 'https://nbw.example.test';
export const ISSUER = 'https://identity.example.test';

export interface Harness {
  base: string;
  app: App;
  config: Config;
  token: (role: string, sub?: string, extra?: Record<string, unknown>) => string;
  /** A kjx-auth service token (typ svc+jwt) for client `nbins`, addressed to this app unless claims say otherwise. */
  serviceToken: (scope: string, claims?: Record<string, unknown>) => string;
  call: (token: string, path: string, init?: { method?: string; body?: unknown; headers?: Record<string, string>; origin?: string | null }) => Promise<{ status: number; body: any; text: string; headers: Headers }>;
  close: () => Promise<void>;
}

export async function startHarness({ env = {}, ...deps }: Pick<AppDeps, 'accounts'> & { env?: Record<string, string> } = {}): Promise<Harness> {
  const root = mkdtempSync(join(tmpdir(), 'nbw-test-'));
  const dist = join(root, 'dist');
  mkdirSync(dist);
  mkdirSync(join(dist, 'assets'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>nbw</title>');
  writeFileSync(join(dist, 'assets', 'app.js'), 'console.log(1)');
  const signer = createKjxTestSigner();
  const servers: Server[] = [];
  const listen = (s: Server) => new Promise<string>((ok) => s.listen(0, '127.0.0.1', () => ok('http://127.0.0.1:' + (s.address() as AddressInfo).port)));
  const keys = createServer((_, res) => res.end(JSON.stringify(signer.jwks())));
  servers.push(keys);
  const keyBase = await listen(keys);
  const config = readConfig({
    NBW_ORIGIN: ORIGIN,
    KJX_ISSUER: ISSUER,
    KJX_JWKS_URL: keyBase + '/keys',
    NBW_DATA_DIR: join(root, 'private'),
    NBW_DIST_DIR: dist,
    ...env,
  });
  // No kjx-auth service client unless the test brings a fake one.
  const app = createApp(config, { accounts: null, ...deps });
  const web = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }) as unknown as Server;
  servers.push(web);
  await new Promise((ok) => (web.listening ? ok(null) : web.once('listening', () => ok(null))));
  const base = 'http://127.0.0.1:' + (web.address() as AddressInfo).port;
  const token = (role: string, sub = 'tester', extra: Record<string, unknown> = {}) =>
    signer.signUser('nbworkshop', { role, sub, name: 'User ' + sub, ...extra }, { issuer: ISSUER });
  const serviceToken = (scope: string, claims: Record<string, unknown> = {}) => {
    const iat = Math.floor(Date.now() / 1000);
    return signer.sign({ iss: ISSUER, aud: 'nbworkshop', sub: 'client:nbins', scope, iat, exp: iat + 300, ...claims }, { typ: SERVICE_TOKEN_TYP });
  };
  return {
    base,
    app,
    config,
    token,
    serviceToken,
    async call(tok, path, init = {}) {
      const method = init.method ?? 'GET';
      const headers: Record<string, string> = { 'x-auth-token': tok, ...(init.headers ?? {}) };
      if (init.body !== undefined) headers['content-type'] = 'application/json';
      if (method !== 'GET' && init.origin !== null) headers.origin = init.origin ?? ORIGIN;
      const res = await fetch(base + path, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
      const text = await res.text();
      let body: any;
      try {
        body = JSON.parse(text);
      } catch {
        body = undefined;
      }
      return { status: res.status, body, text, headers: res.headers };
    },
    async close() {
      for (const s of servers.reverse()) await new Promise<void>((ok) => s.close(() => ok()));
      app.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

export const SALARY = 98765;
export const sampleHr2 = () => ({
  employees: [
    {
      id: 'E1', fullName: 'Zhang San', department: 'Machinery', position: 'Supervisor', status: 'Active', joiningDate: '2024-01-01',
      annualLeaveEntitlement: 12, passport: 'P123', futureField: 'kept',
      salaryHistory: [{ id: 's1', effectiveDate: '2024-01-01', amount: SALARY, currency: 'USD', changeReason: 'start' }],
      evaluations: [{ id: 'v1', year: 2025, score: 91, comments: 'secret review text', evaluator: 'HR' }],
      remarks: [{ id: 'r1', date: '2025-01-01', content: 'note' }],
      leaves: [{ id: 'l1', type: 'Annual', startDate: '2025-02-01', endDate: '2025-02-03', days: 3, status: 'Approved' }],
      contracts: [{ id: 'c1', startDate: '2024-01-01', endDate: '2026-12-31', type: 'Fixed' }],
    },
    { id: 'E2', fullName: 'Li Si', department: 'Hull', position: 'Specialist', status: 'Active', joiningDate: '2024-02-01' },
    { id: 'E3', fullName: 'Zhao Liu', department: 'Coating', position: 'Cadet', status: 'Resigned', joiningDate: '2023-01-01', resignationDate: '2025-06-30' },
  ],
  holidays: [{ id: 'h1', startDate: '2026-01-01', endDate: '2026-01-02', name: 'New Year' }],
  workingDays: [{ id: 'w1', date: '2026-01-04', name: 'Make-up' }],
});
