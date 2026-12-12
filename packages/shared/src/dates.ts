export type ISODate = string;

export const isValidIsoDate = (value: unknown): value is ISODate => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    !Number.isNaN(date.getTime()) &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
};

export const isDateOrderValid = (ship: {
  startDate: string;
  dockInDate: string;
  dockOutDate: string;
  /** Sea trial. Optional: an empty value means "not planned yet". */
  trialDate?: string;
  deliveryDate: string;
}): boolean =>
  ship.startDate <= ship.dockInDate &&
  ship.dockInDate <= ship.dockOutDate &&
  ship.dockOutDate <= ship.deliveryDate &&
  (!ship.trialDate || (ship.dockOutDate <= ship.trialDate && ship.trialDate <= ship.deliveryDate));
