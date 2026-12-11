// Local end-to-end harness: the real NB Workbench server, a fake kjx-auth key server, and sample data.
// It signs test tokens for two users and writes them to e2e/.tokens.json. Never deploy this.
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from '../packages/api/src/app';
import { readConfig } from '../packages/api/src/config';
import { importHr2 } from '../packages/api/src/import';
import { createKjxTestSigner } from '../packages/api/src/vendor/kjx-auth-client';

const PORT = Number(process.env.PORT || 8790);
const origin = 'http://127.0.0.1:' + PORT;
const issuer = 'https://identity.example.test';
const signer = createKjxTestSigner();

const person = (id: string, fullName: string, department: string, status = 'Active', extra: Record<string, unknown> = {}) => ({
  id, fullName, department, position: 'Supervisor', status, joiningDate: '2024-01-01',
  ...(status === 'Resigned' ? { resignationDate: '2025-06-30' } : {}),
  ...extra,
});
const hr2 = {
  employees: [
    person('E1', 'Zhang San', 'Machinery', 'Active', {
      projectId: 'H1024',
      salaryHistory: [{ id: 's1', effectiveDate: '2024-01-01', amount: 98765, currency: 'USD', changeReason: 'start' }],
      evaluations: [{ id: 'v1', year: 2025, score: 91, comments: 'secret review text', evaluator: 'HR' }],
      remarks: [{ id: 'r1', date: '2025-01-01', content: 'Joined from the yard team' }],
      contracts: [{ id: 'c1', startDate: '2024-01-01', endDate: '2026-12-31', type: 'Fixed term' }],
    }),
    person('E2', 'Li Si', 'Hull', 'Active', {
      projectId: 'H2747',
      salaryHistory: [{ id: 's2', effectiveDate: '2024-01-01', amount: 21750, currency: 'RMB', changeReason: 'start' }],
      leaves: [{ id: 'l1', type: 'Annual', startDate: '2026-03-10', endDate: '2026-03-12', days: 3, status: 'Approved' }],
      overtime: [{ id: 'o1', date: '2026-03-14', days: 1, reason: 'Sea trial', status: 'Approved' }],
      contracts: [{ id: 'c2', startDate: '2024-01-01', endDate: '2026-01-31', type: 'Local' }],
    }),
    person('E3', 'Wang Wu', 'Electric', 'Active', { projectId: 'H2747' }),
    person('E4', 'Zhao Liu', 'Coating', 'Resigned'),
  ],
  holidays: [{ id: 'cn-2026-sf', startDate: '2026-02-15', endDate: '2026-02-23', name: 'Spring Festival (春节)' }],
  workingDays: [{ id: 'cn-2026-wd2', date: '2026-02-14', name: 'Spring Festival Makeup' }],
};

const keys = createServer((_, res) => res.end(JSON.stringify(signer.jwks())));
keys.listen(PORT + 1, '127.0.0.1', () => {
  const config = readConfig({
    NBW_ORIGIN: origin,
    KJX_ISSUER: issuer,
    KJX_JWKS_URL: `http://127.0.0.1:${PORT + 1}/keys`,
    NBW_DATA_DIR: mkdtempSync(join(tmpdir(), 'nbw-e2e-')),
    NBW_DIST_DIR: resolve(process.env.NBW_DIST_DIR || 'packages/web/dist'),
  });
  const app = createApp(config);
  importHr2(app.db, hr2);
  serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' }, () => {
    const token = (role: string, sub: string, name: string) => signer.signUser('nbworkshop', { role, sub, name }, { issuer, ttlSec: 7200 });
    writeFileSync(
      resolve('e2e/.tokens.json'),
      JSON.stringify({ admin: token('admin', 'admin-1', 'Alice Admin'), admin2: token('admin', 'admin-2', 'Bob Admin'), member: token('member', 'member-1', 'Mia Member') }),
    );
    console.log('ready ' + origin);
  });
});
