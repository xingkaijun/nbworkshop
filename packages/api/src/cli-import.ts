import type { Db } from './db';
import { importAccountSummary, syncImportedStatusChanges, type ImportAccountReport } from './employee-accounts';
import { importHr2, SYSTEM_USER, type Hr2ImportResult } from './import';
import type { KjxAccounts } from './kjx-accounts';

export interface CliOutput {
  log: (line: unknown) => void;
  warn: (line: string) => void;
}

/**
 * `import-hr2`: the import, then for every linked employee whose status the import changed (Active ↔ Resigned) the
 * same sign-in account request as the HTTP path. Without a kjx-auth client the accounts are listed for an admin.
 */
export async function runImportHr2(
  db: Db,
  payload: unknown,
  opts: { force?: boolean; filesDir?: string },
  accounts: KjxAccounts | undefined,
  out: CliOutput = { log: console.log, warn: console.warn },
): Promise<{ report: Hr2ImportResult; accounts: ImportAccountReport }> {
  const report = importHr2(db, payload, opts);
  out.log({ ...report, missingResumes: report.missingResumes.length, statusChanges: report.statusChanges.length });
  if (report.missingResumes.length) out.warn('Résumé files not found in the folder (links kept as they were): ' + report.missingResumes.join(', '));
  const sync = await syncImportedStatusChanges(db, accounts, SYSTEM_USER, report.statusChanges);
  const summary = importAccountSummary(sync, !!accounts);
  for (const line of summary.info) out.log(line);
  for (const line of summary.warn) out.warn(line);
  return { report, accounts: sync };
}
