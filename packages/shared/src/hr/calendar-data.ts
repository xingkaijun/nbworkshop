import { isValidIsoDate } from '../dates';
import { ValidationError } from '../employee';
import type { Holiday, WorkingDay } from './types';

export interface HrCalendar {
  holidays: Holiday[];
  workingDays: WorkingDay[];
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown, max: number, code: string, required = true) => {
  if (typeof v !== 'string' || v.length > max || (required && !v.trim())) throw new ValidationError(code);
  return v;
};

/** Validates the holiday and make-up working day lists (HR2 Settings › Calendar). */
export function parseCalendar(raw: unknown): HrCalendar {
  const c = obj(raw);
  if (!Array.isArray(c.holidays) || !Array.isArray(c.workingDays) || c.holidays.length > 2000 || c.workingDays.length > 2000)
    throw new ValidationError('invalid_calendar');
  const holidays = c.holidays.map((item) => {
    const h = obj(item);
    const startDate = h.startDate;
    const endDate = h.endDate || h.startDate;
    if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate) || endDate < startDate) throw new ValidationError('invalid_holiday');
    return { id: str(h.id, 100, 'invalid_holiday'), startDate, endDate, name: str(h.name, 200, 'invalid_holiday') };
  });
  const workingDays = c.workingDays.map((item) => {
    const w = obj(item);
    if (!isValidIsoDate(w.date)) throw new ValidationError('invalid_working_day');
    return { id: str(w.id, 100, 'invalid_working_day'), date: w.date, name: str(w.name, 200, 'invalid_working_day') };
  });
  if (new Set(holidays.map((h) => h.id)).size !== holidays.length || new Set(workingDays.map((w) => w.id)).size !== workingDays.length)
    throw new ValidationError('duplicate_calendar_id');
  return { holidays, workingDays };
}
