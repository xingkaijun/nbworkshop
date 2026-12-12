// Ship particulars: the registration sheet each ship opens from its hull number.
//
// PARTICULAR_SECTIONS follows the company's "Ship Particulars" workbook. Keys are stored in the database,
// so rename a label freely but keep a key once data has been entered under it (or migrate the data).
//
// Sources, one section per worksheet:
//   ship      "Hull No. / Ship Name / IMO No."
//   principal the per-series dimensions sheet (e.g. "VLEC"): column headings exactly as in the sheet
//   registry, owner  the "Vessel Info" worksheet: identifiers, communications and registered owner of each ship
//   manager   "Manage&DPA Info": the same for every ship, so it is one fleet-wide record (scope 'fleet').
//             Office Email and Emergency/24 hr. Tel were read from a small screenshot only.
// The main "Ship Particulars" worksheet was not legible in the material received; its columns are still to add.

import { ValidationError } from './employee';

export type ParticularType = 'text' | 'number' | 'date' | 'textarea' | 'imo';

export interface ParticularItem {
  key: string;
  label: string;
  type?: ParticularType;
  /** Shown after the value, for example "m". */
  unit?: string;
  placeholder?: string;
}

export interface ParticularSection {
  id: string;
  title: string;
  /** One line under the section title, for example where the data comes from. */
  note?: string;
  /** 'fleet': one record shared by every ship, edited once. Default: per ship. */
  scope?: 'ship' | 'fleet';
  items: ParticularItem[];
}

export const PARTICULAR_SECTIONS: ParticularSection[] = [
  {
    id: 'ship',
    title: 'Ship',
    items: [
      { key: 'shipName', label: 'Ship Name' },
      { key: 'imoNumber', label: 'IMO No.', type: 'imo', placeholder: '7 digits' },
    ],
  },
  {
    id: 'principal',
    title: 'Principal particulars',
    note: '* as on the tonnage certificate',
    items: [
      { key: 'loa', label: 'Length-LOA', type: 'number', unit: 'm' },
      { key: 'length', label: 'Length*', type: 'number', unit: 'm' },
      { key: 'breadth', label: 'Breadth*', type: 'number', unit: 'm' },
      { key: 'depth', label: 'Depth*', type: 'number', unit: 'm' },
      { key: 'netTonnage', label: 'Net Tons*', type: 'number' },
      { key: 'grossTonnage', label: 'Gross Tons*', type: 'number' },
      { key: 'dwtSsw', label: 'DWT SSW', type: 'number' },
      { key: 'classSociety', label: 'Classification Society (IACS only)', placeholder: 'e.g. ABS' },
    ],
  },
  {
    id: 'registry',
    title: 'Registry & communications',
    note: 'From the "Vessel Info" worksheet',
    items: [
      { key: 'officialNumber', label: 'Official Number' },
      { key: 'callSign', label: 'Call Sign' },
      { key: 'mmsi', label: 'MMSI' },
      { key: 'imn1', label: 'IMN1' },
      { key: 'imn2', label: 'IMN2' },
      { key: 'imnMini', label: 'IMN-mini' },
      { key: 'absId', label: 'ABS ID' },
      { key: 'shipEmail', label: "Ship's email" },
      { key: 'satPhone1', label: 'SAT Phone 1' },
      { key: 'satPhone2', label: 'SAT Phone 2' },
    ],
  },
  {
    id: 'owner',
    title: 'Registered owner',
    note: 'From the "Vessel Info" worksheet',
    items: [
      { key: 'ownerName', label: 'Registered Owner' },
      { key: 'ownerAddress', label: 'Registered Owner Address', type: 'textarea' },
      { key: 'ownerContactName', label: 'Registered Owning Company contact name' },
      { key: 'ownerContactTel', label: 'Registered Owning Company contact Tel. Number' },
      { key: 'ownerContactEmail', label: 'Registered Owning Company contact Email Address' },
      // Company numbers do not follow the ship IMO check digit, so this is plain text.
      { key: 'ownerImoNumber', label: 'IMO registered owner identification number' },
    ],
  },
  {
    id: 'manager',
    title: 'Manager & DPA',
    note: 'Same for all ships',
    scope: 'fleet',
    items: [
      { key: 'dpaName', label: "DPA's Name" },
      { key: 'dpaTitle', label: "DPA's Title" },
      { key: 'dpaTel', label: "DPA's best Tel. Nos." },
      { key: 'dpaEmail', label: "DPA's Email" },
      { key: 'managementCompany', label: 'Management Company' },
      { key: 'streetAddress', label: 'Street Address', type: 'textarea' },
      // Company numbers do not follow the ship IMO check digit, so this is plain text.
      { key: 'managerImoNumber', label: 'IMO Managing Company identification number', placeholder: '7 digits' },
      { key: 'city', label: 'City' },
      { key: 'postCode', label: 'Post Code' },
      { key: 'country', label: 'Country' },
      { key: 'contactName', label: 'Contact Name' },
      { key: 'officeTel', label: 'Office Day Telephone' },
      { key: 'officeEmail', label: 'Office Email' },
      { key: 'emergencyTel', label: 'Emergency/24 hr. Tel' },
    ],
  },
];

/** IMO ship and company numbers: 7 digits, the last a check digit (weights 7..2 on the first six). */
export const isValidImoNumber = (value: string): boolean => {
  const digits = value.replace(/^IMO\s*/i, '').trim();
  if (!/^\d{7}$/.test(digits)) return false;
  const sum = [...digits.slice(0, 6)].reduce((n, d, i) => n + Number(d) * (7 - i), 0);
  return sum % 10 === Number(digits[6]);
};

export type ParticularScope = 'ship' | 'fleet';
export const scopeOf = (section: ParticularSection): ParticularScope => section.scope ?? 'ship';
export const sectionsFor = (scope: ParticularScope) => PARTICULAR_SECTIONS.filter((section) => scopeOf(section) === scope);
const keysFor = (scope: ParticularScope): ReadonlySet<string> => new Set(sectionsFor(scope).flatMap((section) => section.items.map((item) => item.key)));
export const PARTICULAR_KEYS: ReadonlySet<string> = new Set(PARTICULAR_SECTIONS.flatMap((section) => section.items.map((item) => item.key)));
export const SHIP_PARTICULAR_KEYS = keysFor('ship');
export const FLEET_PARTICULAR_KEYS = keysFor('fleet');
/** Storage id of the fleet-wide record. Not a valid ship id (ship ids never contain "*"). */
export const FLEET_PARTICULARS_ID = '*fleet*';

export const MAX_PARTICULAR_VALUE = 2000;
export const MAX_CUSTOM_ITEMS = 100;

/** Who last changed an item and when. */
export interface ParticularStamp {
  updatedAt: string;
  updatedBy: string;
  updatedByName: string;
}

export interface ParticularValue extends ParticularStamp {
  value: string;
}

/** An item added for one ship only, outside the template. */
export interface CustomParticular extends ParticularValue {
  id: string;
  label: string;
}

export interface ShipParticulars {
  shipId: string;
  version: number;
  fields: Record<string, ParticularValue>;
  custom: CustomParticular[];
}

/** What the browser sends: plain values, no stamps. The server stamps every item that changed. */
export interface ParticularsInput {
  values: Record<string, string>;
  custom: Array<{ id: string; label: string; value: string }>;
}

const obj = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const text = (value: unknown, max: number, code: string): string => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > max) throw new ValidationError(code);
  return value;
};

export const parseParticularsInput = (raw: unknown, scope: ParticularScope = 'ship'): ParticularsInput => {
  const input = obj(raw);
  const allowed = scope === 'fleet' ? FLEET_PARTICULAR_KEYS : SHIP_PARTICULAR_KEYS;
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj(input.values))) {
    if (!allowed.has(key)) throw new ValidationError('unknown_particular');
    values[key] = text(value, MAX_PARTICULAR_VALUE, 'invalid_particular').trim();
  }
  const list = input.custom === undefined ? [] : input.custom;
  if (!Array.isArray(list) || list.length > MAX_CUSTOM_ITEMS) throw new ValidationError('invalid_custom_particular');
  const custom = list.map((item) => {
    const c = obj(item);
    const id = text(c.id, 100, 'invalid_custom_particular');
    const label = text(c.label, 200, 'invalid_custom_particular').trim();
    if (!id || !label) throw new ValidationError('invalid_custom_particular');
    return { id, label, value: text(c.value, MAX_PARTICULAR_VALUE, 'invalid_custom_particular').trim() };
  });
  if (new Set(custom.map((c) => c.id)).size !== custom.length) throw new ValidationError('duplicate_record_id');
  return { values, custom };
};
