import {
  FLEET_PARTICULARS_ID,
  parseParticularsInput,
  PARTICULAR_SECTIONS,
  type CustomParticular,
  type ParticularValue,
  type ShipParticulars,
} from '@nbw/shared';
import { audit, type Principal } from './audit';
import { tx, type Db } from './db';
import { HttpProblem } from './errors';

type Stored = { fields: Record<string, ParticularValue>; custom: CustomParticular[] };

const LABELS = new Map(PARTICULAR_SECTIONS.flatMap((section) => section.items.map((item) => [item.key, item.label] as const)));

/** What the sheet belongs to: one ship, or the fleet-wide record. */
function target(db: Db, shipId: string): { scope: 'ship' | 'fleet'; name: string } {
  if (shipId === FLEET_PARTICULARS_ID) return { scope: 'fleet', name: 'All ships' };
  return { scope: 'ship', name: 'Ship ' + shipExists(db, shipId).hullNumber };
}

function shipExists(db: Db, shipId: string): { hullNumber: string } {
  const row = db.prepare('SELECT hull_number FROM ships WHERE id = ?').get(shipId) as { hull_number: string } | undefined;
  if (!row) throw new HttpProblem(404, 'ship_not_found');
  return { hullNumber: row.hull_number };
}

function load(db: Db, shipId: string): { stored: Stored; version: number } {
  const row = db.prepare('SELECT data, version FROM ship_particulars WHERE ship_id = ?').get(shipId) as { data: string; version: number } | undefined;
  if (!row) return { stored: { fields: {}, custom: [] }, version: 0 };
  return { stored: JSON.parse(row.data) as Stored, version: Number(row.version) };
}

export function readParticulars(db: Db, shipId: string): ShipParticulars {
  target(db, shipId);
  const { stored, version } = load(db, shipId);
  return { shipId, version, fields: stored.fields, custom: stored.custom };
}

/** Ship Name from every ship's particulars, keyed by ship id. Ships without a name are left out. */
export function readShipNames(db: Db): Record<string, string> {
  const rows = db.prepare('SELECT ship_id, data FROM ship_particulars WHERE ship_id != ?').all(FLEET_PARTICULARS_ID) as Array<{ ship_id: string; data: string }>;
  const names: Record<string, string> = {};
  for (const row of rows) {
    const name = (JSON.parse(row.data) as Stored).fields.shipName?.value.trim();
    if (name) names[row.ship_id] = name;
  }
  return names;
}

/**
 * 在已有事务中保存整份船舶或船队资料（不主动开启事务，供批量导入等单事务场景复用）。
 */
export function writeParticularsInTx(db: Db, who: Principal, shipId: string, version: unknown, raw: unknown): ShipParticulars {
  if (!Number.isInteger(version)) throw new HttpProblem(428, 'version_required');
  const scope = shipId === FLEET_PARTICULARS_ID ? 'fleet' : 'ship';
  const input = parseParticularsInput(raw, scope);
  if (scope === 'fleet' && input.custom.length) throw new HttpProblem(422, 'invalid_custom_particular');
  const { name } = target(db, shipId);
  const current = load(db, shipId);
  if (current.version !== version) throw new HttpProblem(409, 'version_conflict');

  const now = new Date().toISOString();
  const stamp = { updatedAt: now, updatedBy: who.id, updatedByName: who.name };
  const changed: string[] = [];

  const fields: Record<string, ParticularValue> = {};
  for (const [key, previous] of Object.entries(current.stored.fields)) {
    if (!(key in input.values)) fields[key] = previous; // template items not sent are left as they were
  }
  for (const [key, value] of Object.entries(input.values)) {
    const previous = current.stored.fields[key];
    if ((previous?.value ?? '') === value) {
      if (previous) fields[key] = previous;
      continue;
    }
    changed.push(LABELS.get(key) ?? key);
    // An emptied item keeps its stamp, so the sheet shows who cleared it and when.
    fields[key] = { value, ...stamp };
  }

  const oldCustom = new Map(current.stored.custom.map((c) => [c.id, c]));
  const custom: CustomParticular[] = input.custom.map((item) => {
    const previous = oldCustom.get(item.id);
    if (previous && previous.value === item.value && previous.label === item.label) return previous;
    changed.push(previous && previous.label !== item.label ? `${previous.label} → ${item.label}` : item.label);
    return { id: item.id, label: item.label, value: item.value, ...stamp };
  });
  for (const previous of current.stored.custom) {
    if (!input.custom.some((c) => c.id === previous.id)) changed.push(`${previous.label} (removed)`);
  }

  if (changed.length === 0) return { shipId, version: current.version, fields: current.stored.fields, custom: current.stored.custom };

  const nextVersion = current.version + 1;
  const data = JSON.stringify({ fields, custom } satisfies Stored);
  db.prepare(
    `INSERT INTO ship_particulars(ship_id, data, version, updated_at, updated_by) VALUES (?,?,?,?,?)
     ON CONFLICT(ship_id) DO UPDATE SET data=excluded.data, version=excluded.version, updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
  ).run(shipId, data, nextVersion, now, who.id);
  const shown = changed.slice(0, 8).join(', ') + (changed.length > 8 ? ` and ${changed.length - 8} more` : '');
  audit(db, who, {
    action: scope === 'fleet' ? 'fleet.particulars' : 'ship.particulars',
    entity: scope === 'fleet' ? 'fleet' : 'ship',
    entityId: scope === 'fleet' ? '' : shipId,
    summary: `${name} particulars: ${shown}`,
    // The sheet as it was, so a mistaken edit can be compared and put back.
    details: { snapshot: current.stored },
  });
  return { shipId, version: nextVersion, fields, custom };
}

/**
 * Saves the whole sheet if `version` is still current (0 for a sheet never saved). Only items whose value
 * (or label, for custom items) changed get a new timestamp and editor; everything else keeps its stamp.
 */
export function writeParticulars(db: Db, who: Principal, shipId: string, version: unknown, raw: unknown): ShipParticulars {
  return tx(db, () => writeParticularsInTx(db, who, shipId, version, raw));
}
