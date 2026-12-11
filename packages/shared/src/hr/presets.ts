// Official China public holidays and make-up working days, copied from HR2 constants.ts.
import type { Holiday, WorkingDay } from './types';

export interface CalendarPreset { holidays: Holiday[]; workingDays: WorkingDay[] }

export const PRESETS_CN_2024: CalendarPreset = {
  holidays: [
    { id: 'cn-2024-ny', startDate: '2024-01-01', endDate: '2024-01-01', name: 'New Year Day (元旦)' },
    { id: 'cn-2024-sf', startDate: '2024-02-10', endDate: '2024-02-17', name: 'Spring Festival (春节)' },
    { id: 'cn-2024-qm', startDate: '2024-04-04', endDate: '2024-04-06', name: 'Qingming Festival (清明节)' },
    { id: 'cn-2024-ld', startDate: '2024-05-01', endDate: '2024-05-05', name: 'Labor Day (劳动节)' },
    { id: 'cn-2024-db', startDate: '2024-06-08', endDate: '2024-06-10', name: 'Dragon Boat Festival (端午节)' },
    { id: 'cn-2024-ma', startDate: '2024-09-15', endDate: '2024-09-17', name: 'Mid-Autumn Festival (中秋节)' },
    { id: 'cn-2024-nd', startDate: '2024-10-01', endDate: '2024-10-07', name: 'National Day (国庆节)' },
  ],
  workingDays: [
    { id: 'cn-2024-wd1', date: '2024-02-04', name: 'Spring Festival Makeup' },
    { id: 'cn-2024-wd2', date: '2024-02-18', name: 'Spring Festival Makeup' },
    { id: 'cn-2024-wd3', date: '2024-04-07', name: 'Qingming Makeup' },
    { id: 'cn-2024-wd4', date: '2024-04-28', name: 'Labor Day Makeup' },
    { id: 'cn-2024-wd5', date: '2024-05-11', name: 'Labor Day Makeup' },
    { id: 'cn-2024-wd6', date: '2024-09-14', name: 'Mid-Autumn Makeup' },
    { id: 'cn-2024-wd7', date: '2024-09-29', name: 'National Day Makeup' },
    { id: 'cn-2024-wd8', date: '2024-10-12', name: 'National Day Makeup' },
  ]
};

export const PRESETS_CN_2025: CalendarPreset = {

  holidays: [
    { id: 'cn-2025-ny', startDate: '2025-01-01', endDate: '2025-01-01', name: 'New Year Day (元旦)' },
    { id: 'cn-2025-sf', startDate: '2025-01-28', endDate: '2025-02-04', name: 'Spring Festival (春节)' },
    { id: 'cn-2025-qm', startDate: '2025-04-04', endDate: '2025-04-06', name: 'Qingming Festival (清明节)' },
    { id: 'cn-2025-ld', startDate: '2025-05-01', endDate: '2025-05-05', name: 'Labor Day (劳动节)' },
    { id: 'cn-2025-db', startDate: '2025-05-31', endDate: '2025-06-02', name: 'Dragon Boat Festival (端午节)' },
    { id: 'cn-2025-nd', startDate: '2025-10-01', endDate: '2025-10-08', name: 'National Day & Mid-Autumn (国庆/中秋)' },
  ],
  workingDays: [
    { id: 'cn-2025-wd1', date: '2025-01-26', name: 'Spring Festival Makeup' },
    { id: 'cn-2025-wd2', date: '2025-02-08', name: 'Spring Festival Makeup' },
    { id: 'cn-2025-wd3', date: '2025-04-27', name: 'Labor Day Makeup' },
    { id: 'cn-2025-wd4', date: '2025-09-28', name: 'National Day Makeup' },
    { id: 'cn-2025-wd5', date: '2025-10-11', name: 'National Day Makeup' },
  ]
};

export const PRESETS_CN_2026: CalendarPreset = {
  holidays: [
    { id: 'cn-2026-ny', startDate: '2026-01-01', endDate: '2026-01-03', name: 'New Year Day (元旦)' },
    { id: 'cn-2026-sf', startDate: '2026-02-15', endDate: '2026-02-23', name: 'Spring Festival (春节)' },
    { id: 'cn-2026-qm', startDate: '2026-04-04', endDate: '2026-04-06', name: 'Qingming Festival (清明节)' },
    { id: 'cn-2026-ld', startDate: '2026-05-01', endDate: '2026-05-05', name: 'Labor Day (劳动节)' },
    { id: 'cn-2026-db', startDate: '2026-06-19', endDate: '2026-06-21', name: 'Dragon Boat Festival (端午节)' },
    { id: 'cn-2026-ma', startDate: '2026-09-25', endDate: '2026-09-27', name: 'Mid-Autumn Festival (中秋节)' },
    { id: 'cn-2026-nd', startDate: '2026-10-01', endDate: '2026-10-07', name: 'National Day (国庆节)' },
  ],
  workingDays: [
    { id: 'cn-2026-wd1', date: '2026-01-04', name: 'New Year Makeup' },
    { id: 'cn-2026-wd2', date: '2026-02-14', name: 'Spring Festival Makeup' },
    { id: 'cn-2026-wd3', date: '2026-02-28', name: 'Spring Festival Makeup' },
    { id: 'cn-2026-wd4', date: '2026-05-09', name: 'Labor Day Makeup' },
    { id: 'cn-2026-wd5', date: '2026-09-20', name: 'National Day Makeup' },
    { id: 'cn-2026-wd6', date: '2026-10-10', name: 'National Day Makeup' },
  ]

};
export const CALENDAR_PRESETS: Record<number, CalendarPreset> = { 2024: PRESETS_CN_2024, 2025: PRESETS_CN_2025, 2026: PRESETS_CN_2026 };
