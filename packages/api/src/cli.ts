import { chmodSync, mkdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { openDb } from './db';
import { importBoard, importHr2, importParticulars, loadHr2Source } from './import';

const [command, ...args] = process.argv.slice(2);
const dataDir = process.env.NBW_DATA_DIR;
if (!dataDir || !isAbsolute(dataDir)) {
  console.error('NBW_DATA_DIR must be set to an absolute path.');
  process.exit(2);
}

const usage = `nbworkbench CLI (set NBW_DATA_DIR)
  init                         create the database and apply migrations
  check                        integrity check and row counts
  backup [dir]                 consistent copy of the database (default: <data>/backups)
  import-hr2 <file> [--force] [--files <folder>]
                               import HR2 employees (with contracts, leave, overtime, project history, remarks,
                               salary, evaluations), holidays and make-up days from a JSON backup or hr2.sqlite;
                               --files: a copy of HR2's WebDAV folder, to bring over résumés and cont*.docx templates
  import-board <file>          replace the board with an export of the old standalone board
  import-particulars <file> [--overwrite]
                               fill ship particulars from JSON, matched by hull no. (see data/)`;

try {
  const db = openDb(resolve(dataDir));
  switch (command) {
    case 'init':
      console.log('Database ready.');
      break;
    case 'check': {
      const integrity = (db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
      const fk = db.prepare('PRAGMA foreign_key_check').all().length;
      const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
      console.log({ integrity, foreignKeyViolations: fk, employees: count('employees'), projects: count('projects'), ships: count('ships'), assignments: count('assignments') });
      if (integrity !== 'ok' || fk) process.exitCode = 1;
      break;
    }
    case 'backup': {
      const dir = args[0] ? resolve(args[0]) : join(resolve(dataDir), 'backups');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      // 确保备份目录和备份文件仅属主可访问
      if (process.platform !== 'win32') chmodSync(dir, 0o700);
      const target = join(dir, `nbworkshop-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`);
      db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
      if (process.platform !== 'win32') chmodSync(target, 0o600);
      console.log('Backup written to ' + target);
      break;
    }
    case 'import-hr2': {
      if (!args[0]) throw new Error('Usage: import-hr2 <file> [--force] [--files <folder>]');
      const at = args.indexOf('--files');
      if (at >= 0 && !args[at + 1]) throw new Error('--files needs a folder.');
      const report = importHr2(db, loadHr2Source(resolve(args[0])), { force: args.includes('--force'), filesDir: at >= 0 ? resolve(args[at + 1]) : undefined });
      console.log({ ...report, missingResumes: report.missingResumes.length });
      if (report.missingResumes.length) console.warn('Résumé files not found in the folder (links kept as they were): ' + report.missingResumes.join(', '));
      break;
    }
    case 'import-board': {
      if (!args[0]) throw new Error('Usage: import-board <file>');
      const report = importBoard(db, JSON.parse(readFileSync(resolve(args[0]), 'utf8')));
      console.log(report);
      if (report.droppedAssignments) console.warn(`${report.droppedAssignments} assignment(s) skipped: ${report.unmatchedPeople.join(', ')}`);
      break;
    }
    case 'import-particulars': {
      if (!args[0]) throw new Error('Usage: import-particulars <file> [--overwrite]');
      const report = importParticulars(db, JSON.parse(readFileSync(resolve(args[0]), 'utf8')), { overwrite: args.includes('--overwrite') });
      console.log({ fleet: report.fleet, updated: report.updated.length, unchanged: report.unchanged.length, unknownHulls: report.unknownHulls, keptExistingValues: report.kept.length });
      if (report.unknownHulls.length) console.warn('Add these ships on the Ships page first, then run the import again: ' + report.unknownHulls.join(', '));
      if (report.kept.length) console.warn('Kept existing values (use --overwrite to replace): ' + report.kept.map((k) => `${k.hullNumber}.${k.key}`).join(', '));
      break;
    }
    default:
      console.log(usage);
      process.exitCode = command ? 2 : 0;
  }
  db.close();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
