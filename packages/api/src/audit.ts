import type { AppRole } from '@nbw/shared';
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
}

export function audit(db: Db, who: Principal, entry: AuditEntry): void {
  db.prepare(
    'INSERT INTO audit_log(at, user_id, user_name, role, action, entity, entity_id, admin_only, summary) VALUES (?,?,?,?,?,?,?,?,?)',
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
}

export function listAudit(db: Db, role: AppRole, opts: { limit: number; before?: number; entity?: string; entityId?: string }): AuditRow[] {
  const where: string[] = [];
  const args: Array<string | number> = [];
  if (role !== 'admin') where.push('admin_only = 0');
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
  const sql = `SELECT id, at, user_id, user_name, role, action, entity, entity_id, summary FROM audit_log ${
    where.length ? 'WHERE ' + where.join(' AND ') : ''
  } ORDER BY id DESC LIMIT ?`;
  const rows = db.prepare(sql).all(...args, opts.limit) as Array<Record<string, string | number>>;
  return rows.map((r) => ({
    id: Number(r.id),
    at: String(r.at),
    userId: String(r.user_id),
    userName: String(r.user_name),
    role: String(r.role),
    action: String(r.action),
    entity: String(r.entity),
    entityId: String(r.entity_id),
    summary: String(r.summary),
  }));
}
