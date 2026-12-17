// Ported from HR2 types/contract.ts and the pure parts of utils/contractGenerator.ts.
// The .docx rendering itself (docxtemplater + pizzip) runs in the browser, see packages/web/src/hr/utils/contractDocx.ts.

export interface ContractEmployee {
  fullName: string;
  idNumber?: string;
  phone?: string;
  address?: string;
}

export interface ContractData {
  employee: ContractEmployee;
  contractNumber?: string;
  startDate: string;
  endDate?: string;
  position: string;
  department: string;
  passportNumber?: string;
  signingDate?: string;
  salary: number;
  currency: string;
  allowance?: number;
  bonus?: number;
  project: string;
  projectLocation?: string;
  shipyard?: string;
  nationality?: string;
  workingHours?: string;
  probationPeriod?: number;
  notes?: string;
  holiday?: number;
  hullNumber?: string;
}

export interface ContractFieldMapping {
  name: string;
  idNumber: string;
  phone: string;
  address: string;
  passportNumber: string;
  contractNumber: string;
  startDate: string;
  endDate: string;
  position: string;
  department: string;
  salary: string;
  currency: string;
  allowance: string;
  bonus: string;
  totalSalary: string;
  project: string;
  projectLocation: string;
  shipyard: string;
  nationality: string;
  workingHours: string;
  probationPeriod: string;
  notes: string;
  holiday: string;
  hullNumber: string;
  today: string;
  signingDate: string;
  generatedDate: string;
  generatedBy: string;
}

const humanDate = (d: Date, utc = false) =>
  d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', ...(utc ? { timeZone: 'UTC' } : {}) });

function validCalendarDate(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function validateContractData(data: Partial<ContractData>): string | null {
  const { startDate, endDate } = data;
  if (!startDate || !validCalendarDate(startDate)) return 'Enter a valid start date.';
  if (endDate) {
    if (!validCalendarDate(endDate)) return 'Enter a valid end date.';
    if (startDate > endDate) return 'End date must be on or after start date.';
  }
  if (data.signingDate && !validCalendarDate(data.signingDate)) return 'Enter a valid signing date.';
  if (!data.position?.trim() || !data.project?.trim()) return 'Position and project name are required.';
  if (data.salary == null || !data.currency?.trim()) return 'Enter the basic salary and currency.';
  for (const [label, value] of Object.entries({ Salary: data.salary, Allowance: data.allowance, Bonus: data.bonus, 'Annual leave': data.holiday, 'Probation period': data.probationPeriod })) {
    if (value != null && (!Number.isFinite(value) || value < 0)) return label + ' must be a finite non-negative number.';
  }
  return null;
}

export function mapContractDataToFields(data: ContractData, now: Date = new Date()): ContractFieldMapping {
  const today = humanDate(now);
  return {
    name: data.employee.fullName,
    idNumber: data.employee.idNumber || '',
    phone: data.employee.phone || '',
    address: data.employee.address || '',
    nationality: data.nationality || 'China',
    passportNumber: data.passportNumber || '',
    contractNumber: data.contractNumber || `CON-${now.getTime()}`,
    startDate: data.startDate,
    endDate: data.endDate ?? '',
    position: data.position,
    department: data.department,
    salary: data.salary.toLocaleString('en-US'),
    currency: data.currency || 'RMB',
    allowance: (data.allowance || 0).toLocaleString('en-US'),
    bonus: (data.bonus || 0).toLocaleString('en-US'),
    totalSalary: (data.salary + (data.allowance || 0) + (data.bonus || 0)).toLocaleString('en-US'),
    project: data.project,
    projectLocation: data.projectLocation || 'Shanghai, China',
    shipyard: data.shipyard || 'Jiangnan',
    workingHours: data.workingHours || 'Standard Working Hours',
    probationPeriod: data.probationPeriod?.toString() || '0',
    notes: data.notes || '',
    holiday: (data.holiday ?? 12).toString(),
    hullNumber: data.hullNumber || '',
    today,
    signingDate: data.signingDate ? humanDate(new Date(data.signingDate + 'T00:00:00Z'), true) : today,
    generatedDate: today,
    generatedBy: 'HR System',
  };
}

/** HR2's template check: a non-empty .docx up to 10 MB. */
export function validateTemplateName(name: string, size: number): string | null {
  if (!/\.docx$/i.test(name)) return '仅支持 .docx 格式的文件（Microsoft Word 2007 及以上版本）';
  if (!size) return 'Template file is empty.';
  if (size > 10 * 1024 * 1024) return '文件大小不能超过 10MB';
  return null;
}
