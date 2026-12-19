import { can, type AppRole } from '@nbw/shared';
import type { Db } from './db';

export type Principal = { id: string; sid: string; name: string; role: AppRole };

export interface AuditEntry {
  action: string;
  entity: string;
  entityId?: string;
  /** Visible to admins only (salary and evaluation changes). */
  adminOnly?: boolean;
  /** Plain-language summary. Never put salary or evaluation values here. */
  summary: string;
  /** What the change replaced (see AuditDetails). Same visibility as the entry; never salary or evaluation values. */
  details?: AuditDetails;
}

/** A field that changed, with its value before and after (sensitive values already masked). */
export interface FieldChange {
  field: string;
  before: string;
  after: string;
}

export type AuditDetails =
  | { changes: FieldChange[] }
  /** The whole list (or calendar) as it was before it was replaced. */
  | { snapshot: unknown };

export function audit(db: Db, who: Principal, entry: AuditEntry): void {
  db.prepare(
    'INSERT INTO audit_log(at, user_id, user_name, role, action, entity, entity_id, admin_only, summary, details) VALUES (?,?,?,?,?,?,?,?,?,?)',
  ).run(
    new Date().toISOString(),
    who.id,
    who.name,
    who.role,
    entry.action,
    entry.entity,
    entry.entityId ?? '',
    entry.adminOnly ? 1 : 0,
    entry.summary.slice(0, 500),
    entry.details ? JSON.stringify(entry.details) : '',
  );
}

export interface AuditRow {
  id: number;
  at: string;
  userId: string;
  userName: string;
  role: string;
  action: string;
  entity: string;
  entityId: string;
  summary: string;
  /** True when the entry keeps the previous values; read them with getAuditEntry. */
  hasDetails: boolean;
}

export interface AuditEntryWithDetails extends AuditRow {
  details: AuditDetails | null;
}

// Also hide filenames recorded before contract templates became admin-only.
function auditFilters(role: AppRole): string[] {
  const where: string[] = [];
  if (role !== 'admin') where.push('admin_only = 0');
  if (!can(role, 'template.read')) where.push("entity <> 'template'");
  return where;
}

export function listAudit(db: Db, role: AppRole, opts: { limit: number; before?: number; entity?: string; entityId?: string }): AuditRow[] {
  const where = auditFilters(role);
  const args: Array<string | number> = [];
  if (opts.before !== undefined) {
    where.push('id < ?');
    args.push(opts.before);
  }
  if (opts.entity) {
    where.push('entity = ?');
    args.push(opts.entity);
  }
  if (opts.entityId) {
    where.push('entity_id = ?');
    args.push(opts.entityId);
  }
  const sql = `SELECT id, at, user_id, user_name, role, action, entity, entity_id, summary, details != '' AS has_details FROM audit_log ${
    where.length ? 'WHERE ' + where.join(' AND ') : ''
  } ORDER BY id DESC LIMIT ?`;
  const rows = db.prepare(sql).all(...args, opts.limit) as Array<Record<string, string | number>>;
  return rows.map(toRow);
}

const toRow = (r: Record<string, string | number>): AuditRow => ({
  id: Number(r.id),
  at: String(r.at),
  userId: String(r.user_id),
  userName: String(r.user_name),
  role: String(r.role),
  action: String(r.action),
  entity: String(r.entity),
  entityId: String(r.entity_id),
  summary: String(r.summary),
  hasDetails: Number(r.has_details) === 1,
});

/** One entry with its details, or undefined when it does not exist or the role may not see it. */
export function getAuditEntry(db: Db, role: AppRole, id: number): AuditEntryWithDetails | undefined {
  const where = ['id = ?', ...auditFilters(role)];
  const r = db
    .prepare(`SELECT id, at, user_id, user_name, role, action, entity, entity_id, summary, details != '' AS has_details, details FROM audit_log WHERE ${where.join(' AND ')}`)
    .get(id) as Record<string, string | number> | undefined;
  if (!r) return undefined;
  return { ...toRow(r), details: r.details ? (JSON.parse(String(r.details)) as AuditDetails) : null };
}
