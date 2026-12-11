export * from './types';
export * from './calendar';
export * from './payroll';
export * from './rules';
export * from './presets';
export * from './calendar-data';
export * from './contract';
export * from './files';

/** Escape a free-text cell for spreadsheet readers without changing the stored value (HR2 utils/attendanceCsv.ts). */
export function attendanceCsvName(name: string) {
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(name) ? "'" + name : name;
  return '"' + safe.replace(/"/g, '""') + '"';
}
