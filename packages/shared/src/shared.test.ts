import { describe, expect, it } from 'vitest';
import { can, ADMIN_KINDS, MEMBER_KINDS, parseBoardFile, parseEmployeeCore, parseRecords, validateSchedule, ValidationError } from './index';

const project = { id: 'p1', name: 'VLEC', color: '#2A78D6', order: 0, active: true };
const ship = { id: 's1', projectId: 'p1', hullNumber: 'H1', startDate: '2026-01-01', dockInDate: '2026-02-01', dockOutDate: '2026-03-01', deliveryDate: '2026-04-01', order: 0 };

describe('roles', () => {
  it('only admin reads or writes salary and evaluations', () => {
    for (const action of ['salary.read', 'salary.write', 'evaluation.read', 'evaluation.write', 'payroll.read', 'template.read', 'template.write'] as const) {
      expect(can('admin', action)).toBe(true);
      expect(can('member', action)).toBe(false);
    }
    for (const action of ['employee.read', 'employee.write', 'board.read', 'board.write', 'audit.read'] as const) {
      expect(can('member', action)).toBe(true);
    }
  });
  it('keeps the two kind lists disjoint', () => {
    expect(ADMIN_KINDS.filter((k) => (MEMBER_KINDS as readonly string[]).includes(k))).toEqual([]);
  });
});

describe('parseEmployeeCore', () => {
  const valid = { fullName: ' Zhang San ', department: 'Hull', position: 'Supervisor', status: 'Active', joiningDate: '2024-01-01' };
  it('fills defaults and trims the name', () => {
    const e = parseEmployeeCore(valid, 'E1');
    expect(e).toMatchObject({ id: 'E1', fullName: 'Zhang San', annualLeaveEntitlement: 12, employmentBreaks: [], phone: '' });
  });
  it('rejects null annualLeaveEntitlement while keeping undefined default', () => {
    expect(parseEmployeeCore({ ...valid, annualLeaveEntitlement: undefined }, 'E1').annualLeaveEntitlement).toBe(12);
    expect(() => parseEmployeeCore({ ...valid, annualLeaveEntitlement: null }, 'E1')).toThrow('invalid_annualLeaveEntitlement');
  });
  it('rejects bad input with a stable code', () => {
    expect(() => parseEmployeeCore({ ...valid, fullName: '' }, 'E1')).toThrow(ValidationError);
    expect(() => parseEmployeeCore({ ...valid, joiningDate: '2024-13-01' }, 'E1')).toThrow('invalid_joiningDate');
    expect(() => parseEmployeeCore({ ...valid, resignationDate: '2023-01-01' }, 'E1')).toThrow('invalid_resignationDate');
    expect(() => parseEmployeeCore({ ...valid, status: 'Gone' }, 'E1')).toThrow('invalid_status');
    expect(() => parseEmployeeCore({ ...valid, employmentBreaks: [{ lastDay: '2024-05-01', returnDate: '2024-04-01' }] }, 'E1')).toThrow('invalid_employmentBreaks');
  });
});

describe('parseRecords', () => {
  it('validates each kind and rejects duplicate ids', () => {
    expect(parseRecords('salary', [{ id: 'a', effectiveDate: '2024-01-01', amount: 100, currency: 'USD', changeReason: '' }])).toHaveLength(1);
    expect(() => parseRecords('salary', [{ id: 'a', effectiveDate: '2024-01-01', amount: -1, currency: 'USD' }])).toThrow('invalid_salary');
    const rec = { id: 'a', date: '2024-01-01', days: 1, reason: '', status: 'Approved' };
    expect(() => parseRecords('overtime', [rec, rec])).toThrow('duplicate_record_id');
    expect(() => parseRecords('overtime', [{ ...rec, days: 3 }])).toThrow('invalid_overtime');
  });
});

describe('validateSchedule', () => {
  const base = { version: 3, projects: [project], ships: [ship], assignments: [] };
  it('keeps only known fields', () => {
    const out = validateSchedule({ ...base, ships: [{ ...ship, extra: 'x' }] });
    expect(out.ships[0]).not.toHaveProperty('extra');
  });
  it('rejects broken references and dates', () => {
    expect(() => validateSchedule({ ...base, ships: [{ ...ship, projectId: 'nope' }] })).toThrow();
    expect(() => validateSchedule({ ...base, ships: [{ ...ship, deliveryDate: '2025-01-01' }] })).toThrow();
    expect(() => validateSchedule({ ...base, assignments: [{ id: 'a', personId: 'E1', projectId: 'p1', startDate: '2026-05-01', endDate: '2026-04-01', note: '' }] })).toThrow();
    expect(() => validateSchedule({ ...base, projects: [project, project] })).toThrow('Duplicate');
  });
});

describe('parseBoardFile', () => {
  const employees = [{ id: 'E1', fullName: 'Zhang San' }, { id: 'E2', fullName: 'Li Si' }, { id: 'E3', fullName: 'Li Si' }];
  it('maps version 2 people by hrEmployeeId, then by unique name, and drops the rest', () => {
    const file = {
      version: 2,
      projects: [project],
      ships: [ship],
      people: [
        { id: 'a', name: 'Old Name', hrEmployeeId: 'E1' },
        { id: 'b', name: 'Li Si' },
        { id: 'c', name: 'Nobody' },
        { id: 'd', name: 'Zhang San' },
      ],
      assignments: [
        { id: '1', personId: 'a', projectId: 'p1', startDate: '2026-01-05', endDate: '2026-02-01', note: '' },
        { id: '2', personId: 'b', projectId: 'p1', startDate: '2026-01-05', endDate: '2026-02-01', note: '' },
        { id: '3', personId: 'c', projectId: 'p1', startDate: '2026-01-05', endDate: '2026-02-01', note: '' },
        { id: '4', personId: 'd', projectId: 'p1', startDate: '2026-03-05', endDate: '2026-04-01', note: '' },
      ],
    };
    const out = parseBoardFile(file, employees);
    expect(out.data.assignments.map((a) => a.personId)).toEqual(['E1', 'E1']);
    expect(out.droppedAssignments).toBe(2);
    expect(out.unmatchedPeople.sort()).toEqual(['Li Si', 'Nobody']);
  });
  it('passes version 3 through', () => {
    expect(parseBoardFile({ version: 3, projects: [], ships: [], assignments: [] }, []).droppedAssignments).toBe(0);
    expect(() => parseBoardFile({ version: 1 }, [])).toThrow();
  });
});
