// Ported from HR2 components/AttendanceView.tsx (same markup, classes and output; saves through the NB Workbench API).
import React, { useState, useMemo } from 'react';
import type { Employee, Holiday, WorkingDay } from '../types';
import { Printer, Download, Search } from 'lucide-react';
import { MonthToolbar } from './MonthToolbar';
import { APP_LOGO_URL } from '../types';
import { attendanceCsvName, employeeOverlapsMonth, isEffectiveOffDay, isEmployeeActiveOnDate, isHoliday, leaveHalvesOnDate, toLocalDateString, type DayHalf, type LeaveRecord } from '@nbw/shared';
import { printA3Landscape } from '../utils/print';
import { LeavePicker, OvertimePicker, type LeaveType, type OvertimeDays } from './LeavePicker';

/** What half a working day is: at work (x) or a kind of leave. */
type Part = 'x' | 'AL' | 'CL' | 'SL' | 'L';
/** `off` is the kind of off day (H, W or J); `ot` the approved overtime worked on it. */
interface DayStatus { code: string; color: string; am?: Part; pm?: Part; half?: boolean; off?: 'H' | 'W' | 'J'; ot?: number }

const LEAVE_CODE: Record<LeaveType, Part> = { Annual: 'AL', Casual: 'CL', Sick: 'SL', Unpaid: 'L', Other: 'L' };
const PRINT_COLOR: Record<Part, string> = {
  x: 'text-slate-900 font-bold',
  AL: 'bg-green-50 text-green-700',
  CL: 'bg-yellow-50 text-yellow-700',
  SL: 'bg-red-50 text-red-700',
  L: 'bg-slate-100 text-slate-600',
};
const PART_NAME: Record<Part, string> = { x: 'present', AL: 'annual leave', CL: 'casual leave', SL: 'sick leave', L: 'other leave' };

/** Day totals can be halves: 1.5 rather than 1.5000001, and a dash for none. */
const fmtDays = (n: number) => (n ? String(n) : '–');

const randomHex = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
const newLeaveId = () => `L-${randomHex()}`;
const newOvertimeId = () => `OT-${randomHex()}`;

/** Approved overtime days on a date (the employee detail can split a date into several records). */
const approvedOvertimeOn = (emp: Employee, dateStr: string) =>
  (emp.overtime || []).filter(o => o.date === dateStr && o.status === 'Approved').reduce((sum, o) => sum + o.days, 0);
const otCode = (days: number) => (days >= 1 ? 'OT' : days === 0.5 ? '½OT' : `${days}OT`);
const OFF_NAME = { H: 'holiday', W: 'weekend', J: 'joining day' } as const;

interface PickerPosition { emp: Employee; date: string; top: number; left: number; anchor: HTMLElement }
type PickerState =
  | (PickerPosition & { kind: 'leave'; am?: LeaveType; pm?: LeaveType })
  | (PickerPosition & { kind: 'overtime'; dayLabel: string; days: number });

interface AttendanceViewProps {
  employees: Employee[];
  holidays: Holiday[];
  workingDays: WorkingDay[];
  /** Saves the employee; resolves when the server accepted it. */
  onUpdate?: (employee: Employee) => Promise<unknown>;
}

export const AttendanceView: React.FC<AttendanceViewProps> = ({ employees, holidays, workingDays, onUpdate }) => {
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [selectedProject, setSelectedProject] = useState<string>('All');
  const [nameQuery, setNameQuery] = useState('');

  const [picker, setPicker] = useState<PickerState | null>(null);
  const projects = useMemo(() => {
    const projectSet = new Set(employees.map(e => e.projectId).filter(Boolean));
    return ['All', ...Array.from(projectSet)];
  }, [employees]);

  const filteredEmployees = useMemo(() => {
    const query = nameQuery.trim().toLocaleLowerCase();
    return employees.filter(employee => {
      const matchProject = selectedProject === 'All' || employee.projectId === selectedProject;
      const matchName = !query || employee.fullName.toLocaleLowerCase().includes(query);
      return matchProject && matchName && employeeOverlapsMonth(employee, selectedMonth);
    });
  }, [employees, selectedProject, selectedMonth, nameQuery]);

  const daysInMonth = useMemo(() => {
    const [year, month] = selectedMonth.split('-').map(Number);
    const date = new Date(year, month, 0);
    return date.getDate();
  }, [selectedMonth]);

  const datesOfMonth = useMemo(() => {
    const [year, month] = selectedMonth.split('-').map(Number);
    return Array.from({ length: daysInMonth }, (_, i) => new Date(year, month - 1, i + 1));
  }, [selectedMonth, daysInMonth]);

  /** Code, print colour and what the morning and afternoon are (x = at work). Off days have no halves. */
  const getDayStatus = (emp: Employee, date: Date): DayStatus => {
    const dateStr = toLocalDateString(date);
    const joiningDate = emp.joiningDate || '2022-01-01';

    if (!isEmployeeActiveOnDate(emp, dateStr)) {
      return { code: '', color: 'bg-slate-50 text-slate-300' };
    }

    if (isEffectiveOffDay(date, holidays, workingDays)) {
      const off = dateStr === joiningDate ? 'J' : isHoliday(date, holidays) ? 'H' : 'W';
      const ot = approvedOvertimeOn(emp, dateStr);
      if (ot > 0) return { code: otCode(ot), color: 'bg-blue-50 text-blue-700 font-bold', off, ot, half: ot < 1 };
      if (off === 'J') return { code: 'J', color: 'bg-teal-100 text-teal-800 font-bold', off };
      if (off === 'H') return { code: 'H', color: 'bg-purple-50 text-purple-700', off };
      return { code: 'W', color: 'bg-slate-50 text-slate-400', off };
    }

    const { AM, PM } = leaveHalvesOnDate(emp, dateStr);
    const am: Part = AM ? LEAVE_CODE[AM.type] : 'x';
    const pm: Part = PM ? LEAVE_CODE[PM.type] : 'x';
    const leaveCode = am !== 'x' ? am : pm;
    const color = PRINT_COLOR[leaveCode];
    if (am === pm) return { code: am === 'x' && dateStr === joiningDate ? 'J' : am, color, am, pm };
    // Half a day of leave: "½SL"; two different halves: "SL/CL" (morning first).
    return { code: am === 'x' || pm === 'x' ? `½${leaveCode}` : `${am}/${pm}`, color, am, pm, half: true };
  };

  const calculateStats = (emp: Employee) => {
    const total = { x: 0, AL: 0, CL: 0, SL: 0, L: 0 } as Record<Part, number>;
    let totalWorkingDays = 0;
    let ot = 0;

    datesOfMonth.forEach(date => {
      const dateStr = toLocalDateString(date);
      if (!isEmployeeActiveOnDate(emp, dateStr)) return;
      ot += approvedOvertimeOn(emp, dateStr);
      if (isEffectiveOffDay(date, holidays, workingDays)) return;
      totalWorkingDays++;
      const { am, pm } = getDayStatus(emp, date);
      if (am) total[am] += 0.5;
      if (pm) total[pm] += 0.5;
    });

    const { x: worked, AL: al, CL: cl, SL: sl } = total;
    const rate = totalWorkingDays > 0 ? Math.round(((worked + al + sl) / totalWorkingDays) * 100) : 0;
    return { worked, al, cl, sl, ot, rate };
  };

  /** Records on this date the register cannot change: longer or pending leave. */
  const blockedLeave = (emp: Employee, dateStr: string) =>
    (emp.leaves || []).some(l => dateStr >= l.startDate && dateStr <= l.endDate && (l.status !== 'Approved' || l.startDate !== l.endDate));

  const openPicker = (emp: Employee, date: Date, target: HTMLElement) => {
    if (!onUpdate) return;
    const dateStr = toLocalDateString(date);
    if (blockedLeave(emp, dateStr)) {
      alert('This date is part of a longer or pending leave record. Change it in the employee details (Attendance tab).');
      return;
    }
    const { AM, PM } = leaveHalvesOnDate(emp, dateStr);
    const rect = target.getBoundingClientRect();
    setPicker({ kind: 'leave', emp, date: dateStr, am: AM?.type, pm: PM?.type, top: rect.bottom + 6, left: rect.left + rect.width / 2, anchor: target });
  };

  /** Off days (weekends, holidays): the menu sets the overtime worked that day. */
  const openOvertimePicker = (emp: Employee, date: Date, target: HTMLElement) => {
    if (!onUpdate) return;
    const dateStr = toLocalDateString(date);
    if ((emp.overtime || []).some(o => o.date === dateStr && o.status !== 'Approved')) {
      alert('This date has pending overtime. Change it in the employee details (Attendance tab).');
      return;
    }
    const holiday = holidays.find(h => dateStr >= h.startDate && dateStr <= h.endDate);
    const rect = target.getBoundingClientRect();
    setPicker({
      kind: 'overtime',
      emp,
      date: dateStr,
      dayLabel: holiday ? `Holiday${holiday.name ? `: ${holiday.name}` : ''}` : 'Weekend',
      days: approvedOvertimeOn(emp, dateStr),
      top: rect.bottom + 6,
      left: rect.left + rect.width / 2,
      anchor: target,
    });
  };

  /** Replaces the approved overtime of the date with one record of `days` (none for 0), keeping its id and reason. */
  const applyOvertime = (emp: Employee, dateStr: string, days: OvertimeDays) => {
    if (!onUpdate) return;
    const list = emp.overtime || [];
    const onDate = (o: (typeof list)[number]) => o.date === dateStr && o.status === 'Approved';
    const current = list.filter(onDate);
    setPicker(null);
    if (current.reduce((sum, o) => sum + o.days, 0) === days && current.length <= 1) return; // nothing changed
    const rebuilt = days ? [{ ...(current[0] ?? { id: newOvertimeId(), reason: '' }), date: dateStr, days, status: 'Approved' as const }] : [];
    onUpdate({ ...emp, overtime: [...list.filter(o => !onDate(o)), ...rebuilt] }).catch(() => undefined);
  };

  /** Rewrites the single-day leave of the date so that the chosen part (whole day or one half) is `type` (undefined = at work). */
  const applyChoice = (emp: Employee, dateStr: string, part: 'day' | DayHalf, type: LeaveType | undefined) => {
    if (!onUpdate) return;
    const leaves = emp.leaves || [];
    const isSingle = (l: LeaveRecord) => l.status === 'Approved' && l.startDate === dateStr && l.endDate === dateStr;
    const singles = leaves.filter(isSingle);
    const { AM, PM } = leaveHalvesOnDate({ leaves: singles }, dateStr);
    const next = { AM: part === 'PM' ? AM?.type : type, PM: part === 'AM' ? PM?.type : type };
    const wanted: { type: LeaveType; half?: DayHalf }[] =
      next.AM === next.PM ? (next.AM ? [{ type: next.AM }] : []) : (['AM', 'PM'] as const).flatMap(h => (next[h] ? [{ type: next[h]!, half: h }] : []));
    // Keep ids of records that stay the same so the activity log only shows real changes.
    const unused = [...singles];
    const rebuilt = wanted.map(({ type, half }): LeaveRecord => {
      const i = unused.findIndex(l => l.type === type && l.half === half);
      if (i >= 0) return unused.splice(i, 1)[0];
      return { id: newLeaveId(), type, startDate: dateStr, endDate: dateStr, days: half ? 0.5 : 1, status: 'Approved', ...(half ? { half } : {}) };
    });
    setPicker(null);
    if (!unused.length && rebuilt.length === singles.length) return; // nothing changed
    // Saved straight away (NB Workbench has no "Save to server" draft); a refusal is shown above the page.
    onUpdate({ ...emp, leaves: [...leaves.filter(l => !isSingle(l)), ...rebuilt] }).catch(() => undefined);
  };

  const handleExportCSV = () => {
    const dateHeaders = datesOfMonth
      .map(d => `${d.getDate()} (${d.toLocaleDateString('en-US', { weekday: 'narrow' })})`)
      .join(',');
    const headers = `Employee,${dateHeaders},Worked Days,Annual Leave,Casual Leave,Sick Leave,Attendance Rate,Overtime Days`;

    const rows = filteredEmployees
      .map(emp => {
        const stats = calculateStats(emp);
        const dailyStatuses = datesOfMonth
          .map(date => {
            const { code } = getDayStatus(emp, date);
            return code || '-';
          })
          .join(',');

        return `${attendanceCsvName(emp.fullName)},${dailyStatuses},${stats.worked},${stats.al},${stats.cl},${stats.sl},${stats.rate}%,${stats.ot}`;
      })
      .join('\n');

    const csvContent = `\uFEFF${headers}\n${rows}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Attendance_Report_${selectedMonth}_${selectedProject}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handlePrint = () => {
    printA3Landscape();
  };

  const todayStr = toLocalDateString(new Date());
  const rows = filteredEmployees.map(emp => ({ emp, stats: calculateStats(emp) }));
  const workingDayCount = datesOfMonth.filter(d => !isEffectiveOffDay(d, holidays, workingDays)).length;
  const avgRate = rows.length ? Math.round(rows.reduce((s, r) => s + r.stats.rate, 0) / rows.length) : 0;
  const leaveTotals = rows.reduce((t, r) => ({ al: t.al + r.stats.al, cl: t.cl + r.stats.cl, sl: t.sl + r.stats.sl }), { al: 0, cl: 0, sl: 0 });
  const CELL_CLASS: Record<string, string> = { x: 'is-x', J: 'is-j', H: 'is-h', W: 'is-w', AL: 'is-al', CL: 'is-cl', SL: 'is-sl', L: 'is-l' };
  /** Half days take the colour of their leave (the morning's when both halves are leave). */
  const cellClass = (status: DayStatus, inactive: boolean) => {
    if (inactive) return 'is-out';
    if (status.ot) return status.half ? 'is-ot is-half' : 'is-ot';
    if (!status.half) return CELL_CLASS[status.code] || '';
    return `${CELL_CLASS[status.am !== 'x' ? status.am! : status.pm!]} is-half`;
  };
  const initialsOf = (n: string) => n.split(' ').map(w => w[0]).slice(0, 2).join('');

  return (
    <div className="att-view">
      <MonthToolbar
        kicker="Attendance · monthly"
        month={selectedMonth}
        onMonth={setSelectedMonth}
        projects={projects}
        project={selectedProject}
        onProject={setSelectedProject}
        actions={<>
          <div className="hr-search" style={{ width: 220 }}>
            <Search />
            <input type="search" placeholder="Filter by name…" aria-label="Filter by name" value={nameQuery} onChange={e => setNameQuery(e.target.value)} />
          </div>
          <button onClick={handleExportCSV} className="hr-btn ghost"><Download /> Export CSV</button>
          <button onClick={handlePrint} className="hr-btn"><Printer /> Print</button>
        </>}
      />

      <div className="hr-kpis print-hidden" key={`k-${selectedMonth}-${selectedProject}`}>
        <div className="hr-card hr-lift hr-rise hr-kpi" style={{ ['--i' as string]: 0, ['--tone' as string]: 'var(--hr-accent)' } as React.CSSProperties}>
          <div className="hr-kpi-top"><span className="hr-kpi-label">On roster</span><span className="hr-kpi-dot" /></div>
          <div className="hr-kpi-value">{rows.length}<small>people</small></div>
          <span className="hr-kpi-empty">{selectedProject === 'All' ? 'all projects' : selectedProject}</span>
        </div>
        <div className="hr-card hr-lift hr-rise hr-kpi" style={{ ['--i' as string]: 1, ['--tone' as string]: 'var(--hr-info)' } as React.CSSProperties}>
          <div className="hr-kpi-top"><span className="hr-kpi-label">Working days</span><span className="hr-kpi-dot" /></div>
          <div className="hr-kpi-value">{workingDayCount}<small>of {daysInMonth}</small></div>
          <span className="hr-kpi-empty">weekends, holidays &amp; make-up days applied</span>
        </div>
        <div className="hr-card hr-lift hr-rise hr-kpi" style={{ ['--i' as string]: 2, ['--tone' as string]: 'var(--hr-ok)' } as React.CSSProperties}>
          <div className="hr-kpi-top"><span className="hr-kpi-label">Avg. attendance</span><span className="hr-kpi-dot" /></div>
          <div className="hr-kpi-value">{avgRate}<small>%</small></div>
          <span className="att-meter"><i style={{ width: `${avgRate}%` }} /></span>
        </div>
        <div className="hr-card hr-lift hr-rise hr-kpi" style={{ ['--i' as string]: 3, ['--tone' as string]: 'var(--hr-warn)' } as React.CSSProperties}>
          <div className="hr-kpi-top"><span className="hr-kpi-label">Leave days</span><span className="hr-kpi-dot" /></div>
          <div className="hr-kpi-value">{leaveTotals.al + leaveTotals.cl + leaveTotals.sl}</div>
          <span className="att-split">
            <b className="is-al">AL {leaveTotals.al}</b><b className="is-cl">CL {leaveTotals.cl}</b><b className="is-sl">SL {leaveTotals.sl}</b>
          </span>
        </div>
      </div>

      <div className="hr-section-head print-hidden">
        <h3>Daily register</h3>
        <div className="att-legend">
          <span><i className="att-cell is-x">x</i>Present</span>
          <span><i className="att-cell is-al">AL</i>Annual</span>
          <span><i className="att-cell is-cl">CL</i>Casual</span>
          <span><i className="att-cell is-sl">SL</i>Sick</span>
          <span><i className="att-cell is-l">L</i>Unpaid / other</span>
          <span><i className="att-cell is-sl is-half">½SL</i>Half day</span>
          <span><i className="att-cell is-h">H</i>Holiday</span>
          <span><i className="att-cell is-w">W</i>Weekend</span>
          <span><i className="att-cell is-j">J</i>Joined</span>
          <span><i className="att-cell is-ot">OT</i>Overtime</span>
        </div>
      </div>

      <div className="hr-card att-board print-hidden hr-rise" style={{ ['--i' as string]: 4 } as React.CSSProperties} key={`b-${selectedMonth}-${selectedProject}`}>
        <div className="att-scroll custom-scrollbar">
          <table className="att-table">
            <thead>
              <tr>
                <th className="att-name-col">Employee</th>
                {datesOfMonth.map(date => {
                  const off = isEffectiveOffDay(date, holidays, workingDays);
                  const isToday = toLocalDateString(date) === todayStr;
                  return (
                    <th key={date.getDate()} className={`${off ? 'is-off' : ''} ${isToday ? 'is-today' : ''}`}>
                      <span>{date.toLocaleDateString('en-US', { weekday: 'narrow' })}</span>
                      <b>{date.getDate()}</b>
                    </th>
                  );
                })}
                <th className="att-sum">W</th>
                <th className="att-sum">AL</th>
                <th className="att-sum">CL</th>
                <th className="att-sum">SL</th>
                <th className="att-sum">OT</th>
                <th className="att-rate-col">Rate</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ emp, stats }, ri) => (
                <tr key={emp.id} style={{ ['--r' as string]: ri } as React.CSSProperties}>
                  <th className="att-name-col" scope="row">
                    <span className="att-avatar">{initialsOf(emp.fullName)}</span>
                    <span className="att-who"><strong>{emp.fullName}</strong><em>{emp.position}</em></span>
                  </th>
                  {datesOfMonth.map(date => {
                    const status = getDayStatus(emp, date);
                    const off = isEffectiveOffDay(date, holidays, workingDays);
                    const inactive = status.code === '' ;
                    // Any day in employment: working days (the joining day included) take leave, off days take overtime.
                    const isActionable = Boolean(onUpdate) && status.code !== '';
                    const dateStr = toLocalDateString(date);
                    const isToday = dateStr === todayStr;
                    const describe = status.off
                      ? `${OFF_NAME[status.off]}, ${status.ot ? `${status.ot} day overtime` : 'no overtime'}`
                      : status.am && status.am !== status.pm
                        ? `morning ${PART_NAME[status.am]}, afternoon ${PART_NAME[status.pm!]}`
                        : status.code === 'J' ? 'joining day, present' : PART_NAME[status.am ?? 'x'];
                    const action = off ? 'Set overtime' : 'Change attendance';
                    const isOpen = picker?.emp.id === emp.id && picker.date === dateStr;
                    return (
                      <td key={date.getDate()} className={`${off ? 'is-off' : ''} ${isToday ? 'is-today' : ''}`}>
                        {isActionable ? (
                          <button
                            type="button"
                            className={`att-cell ${cellClass(status, inactive)}`}
                            onClick={(e) => (isOpen ? setPicker(null) : (off ? openOvertimePicker : openPicker)(emp, date, e.currentTarget))}
                            aria-label={`${emp.fullName}, ${dateStr}: ${describe}. ${action}`}
                            aria-haspopup="dialog"
                            aria-expanded={isOpen}
                            title={`${describe}. Click to ${off ? 'set overtime' : 'change'}`}
                          >{status.code}</button>
                        ) : (
                          <span className={`att-cell ${cellClass(status, inactive)}`} title={status.half ? describe : undefined}>{status.code}</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="att-sum"><b>{stats.worked}</b></td>
                  <td className="att-sum">{fmtDays(stats.al)}</td>
                  <td className="att-sum">{fmtDays(stats.cl)}</td>
                  <td className="att-sum">{fmtDays(stats.sl)}</td>
                  <td className="att-sum">{fmtDays(stats.ot)}</td>
                  <td className="att-rate-col">
                    <span className={`att-rate ${stats.rate >= 95 ? 'ok' : stats.rate >= 80 ? 'warn' : 'bad'}`}>
                      <i style={{ width: `${stats.rate}%` }} />
                      <b>{stats.rate}%</b>
                    </span>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={daysInMonth + 7} className="att-empty">{nameQuery.trim() ? `No one named “${nameQuery.trim()}” on the roster for this month.` : 'No one on the roster for this month.'}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="att-foot">Rate = (worked + AL + SL) ÷ scheduled working days during employment; a half day counts 0.5.{onUpdate && ' Click a working-day cell to set the whole day, the morning or the afternoon; click a weekend or holiday to set half or whole day overtime. Each change is saved right away.'}</p>
      </div>

      {picker?.kind === 'leave' && onUpdate && (
        <LeavePicker
          title={`${picker.emp.fullName} · ${picker.date}`}
          am={picker.am}
          pm={picker.pm}
          top={picker.top}
          left={picker.left}
          anchor={picker.anchor}
          onChoose={(part, type) => applyChoice(picker.emp, picker.date, part, type)}
          onClose={() => setPicker(null)}
        />
      )}
      {picker?.kind === 'overtime' && onUpdate && (
        <OvertimePicker
          key={`${picker.emp.id}-${picker.date}`}
          title={`${picker.emp.fullName} · ${picker.date}`}
          dayLabel={picker.dayLabel}
          days={picker.days}
          top={picker.top}
          left={picker.left}
          anchor={picker.anchor}
          onChoose={(days) => applyOvertime(picker.emp, picker.date, days)}
          onClose={() => setPicker(null)}
        />
      )}

      <div className="hidden print:block">
        <div className="print:w-full min-w-max">
          <div className="hidden print:flex items-center mb-5 pb-3" style={{ borderBottom: '1px solid #b0b0b0' }}>
            <div className="flex-shrink-0 w-24">
              <img src={APP_LOGO_URL} alt="Company Logo" className="h-14 object-contain" />
            </div>
            <div className="flex-1 text-center">
              <h1 className="text-xl font-light text-black uppercase" style={{ fontFamily: "'Space Grotesk', sans-serif", letterSpacing: '0.15em' }}>Monthly Attendance Record</h1>
              <div className="text-[11px] text-gray-600 mt-1.5 tracking-[0.05em]">
                {selectedMonth} &nbsp;|&nbsp; {selectedProject === 'All' ? 'All Projects' : selectedProject}
              </div>
            </div>
            <div className="flex-shrink-0 w-24" />
          </div>

          <table className="w-full border-collapse border border-slate-200 text-xs print:text-[9px] print:w-full print:font-medium" style={{ borderCollapse: 'collapse' }}>
            <thead>
              <tr className="bg-slate-50 print:text-black">
                <th className="border border-slate-200 text-slate-500 p-2 text-left sticky left-0 bg-slate-50 z-10 w-40 print:border-gray-400 print:text-black print:bg-gray-50 print:static print:w-36 print:font-bold print:text-[9px] print:tracking-wider print:uppercase">
                  Employee
                </th>
                {datesOfMonth.map(date => (
                  <th
                    key={date.getDate()}
                    className={`border border-slate-200 text-slate-500 p-1.5 w-7 text-center ${isEffectiveOffDay(date, holidays, workingDays) ? 'bg-slate-50 text-slate-400 print:bg-gray-100 print:text-black' : 'print:text-black'} print:border-gray-400 print:font-semibold print:text-[9px]`}
                  >
                    {date.getDate()}
                    <div className="text-[9px] font-normal print:text-[8px] print:font-normal print:text-gray-500">
                      {date.toLocaleDateString('en-US', { weekday: 'narrow' })}
                    </div>
                  </th>
                ))}
                <th className="border border-slate-200 text-slate-600 p-1.5 w-9 text-center font-bold print:text-black print:border-gray-400 print:font-bold print:text-[9px] print:tracking-wider print:uppercase">
                  W
                </th>
                <th className="border border-slate-200 text-slate-600 p-1.5 w-9 text-center font-bold print:text-black print:border-gray-400 print:font-bold print:text-[9px] print:tracking-wider print:uppercase">
                  AL
                </th>
                <th className="border border-slate-200 text-slate-600 p-1.5 w-9 text-center font-bold print:text-black print:border-gray-400 print:font-bold print:text-[9px] print:tracking-wider print:uppercase">
                  CL
                </th>
                <th className="border border-slate-200 text-slate-600 p-1.5 w-9 text-center font-bold print:text-black print:border-gray-400 print:font-bold print:text-[9px] print:tracking-wider print:uppercase">
                  SL
                </th>
                <th
                  className="border border-slate-200 text-slate-600 p-1.5 w-10 text-center font-bold print:text-black print:border-gray-400 print:font-bold print:text-[9px] print:tracking-wider print:uppercase"
                  title="Attendance Rate"
                >
                  Rate
                </th>
                <th className="border border-slate-200 text-slate-600 p-1.5 w-9 text-center font-bold print:text-black print:border-gray-400 print:font-bold print:text-[9px] print:tracking-wider print:uppercase">
                  OT
                </th>
                <th className="border border-slate-200 text-slate-600 p-1.5 w-20 text-center font-bold print:text-black print:border-gray-400 print:font-bold print:text-[9px] print:tracking-wider print:uppercase">
                  Sign
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredEmployees.map(emp => {
                const stats = calculateStats(emp);
                return (
                  <tr key={emp.id} className="hover:bg-teal-50/50 transition-colors print:break-inside-avoid print:bg-white">
                    <td className="border border-slate-200 text-slate-700 px-2 py-1 font-medium sticky left-0 bg-white z-10 whitespace-nowrap text-xs print:text-[9px] print:text-black print:border-gray-400 print:bg-white print:py-0.5 print:font-bold">
                      {emp.fullName}
                    </td>
                    {datesOfMonth.map(date => {
                      const status = getDayStatus(emp, date);
                      const isOff = isEffectiveOffDay(date, holidays, workingDays);

                      return (
                        <td
                          key={date.getDate()}
                          className={`border border-slate-200 text-center text-[10px] h-6 ${status.color} ${isOff ? 'print:bg-gray-100' : ''} print:text-black print:border-gray-400 print:h-4 print:text-[8px] print:font-medium`}
                        >
                          {status.code}
                        </td>
                      );
                    })}
                    <td className="border border-slate-200 text-slate-700 p-2 text-center font-bold print:text-black print:border-gray-400 print:bg-white print:p-0.5">
                      {stats.worked}
                    </td>
                    <td className="border border-slate-200 text-slate-700 p-2 text-center font-bold print:text-black print:border-gray-400 print:bg-white print:p-0.5">
                      {stats.al > 0 ? stats.al : '-'}
                    </td>
                    <td className="border border-slate-200 text-slate-700 p-2 text-center font-bold print:text-black print:border-gray-400 print:bg-white print:p-0.5">
                      {stats.cl > 0 ? stats.cl : '-'}
                    </td>
                    <td className="border border-slate-200 text-slate-700 p-2 text-center font-bold print:text-black print:border-gray-400 print:bg-white print:p-0.5">
                      {stats.sl > 0 ? stats.sl : '-'}
                    </td>
                    <td className="border border-slate-200 text-slate-700 p-2 text-center font-bold print:text-black print:border-gray-400 print:bg-white print:p-0.5">
                      {stats.rate}%
                    </td>
                    <td className="border border-slate-200 text-slate-700 p-2 text-center font-bold print:text-black print:border-gray-400 print:bg-white print:p-0.5">
                      {stats.ot > 0 ? stats.ot : '-'}
                    </td>
                    <td className="border border-slate-200 p-2 print:border-gray-400"></td>
                  </tr>
                );
              })}
              {filteredEmployees.length === 0 && (
                <tr>
                  <td colSpan={daysInMonth + 8} className="p-8 text-center text-slate-400 italic border border-slate-200 print:border-gray-400">
                    No employees found for this project.
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          <div className="hidden print:flex items-center justify-center gap-3 mt-3 mb-2 py-2 text-[9px] text-gray-600" style={{ borderTop: '1px solid #ccc', borderBottom: '1px solid #ccc' }}>
            <span>W=Weekend</span>
            <span className="text-gray-300">|</span>
            <span>OT=Overtime (½OT=Half Day)</span>
            <span className="text-gray-300">|</span>
            <span>H=Holiday</span>
            <span className="text-gray-300">|</span>
            <span>AL=Annual Leave</span>
            <span className="text-gray-300">|</span>
            <span>CL=Casual Leave</span>
            <span className="text-gray-300">|</span>
            <span>SL=Sick Leave</span>
            <span className="text-gray-300">|</span>
            <span>L=Unpaid/Other Leave</span>
            <span className="text-gray-300">|</span>
            <span>½=Half Day (A/B = morning/afternoon)</span>
            <span className="text-gray-300">|</span>
            <span><strong>x</strong>=Present</span>
            <span className="text-gray-300">|</span>
            <span><strong className="text-teal-700">J</strong>=Joining Date</span>
            <span className="text-gray-300">|</span>
            <span className="font-medium">Rate=(Worked+AL+SL)/Scheduled Working Days During Employment</span>
          </div>

          <div className="hidden print:flex justify-center items-end mt-6 pt-8 pb-2 gap-16">
            <div className="text-center">
              <div className="w-44" style={{ borderBottom: '1.5px solid #333', marginBottom: '4px' }}></div>
              <p className="text-[10px] font-semibold text-black uppercase tracking-[0.12em]">Prepared By</p>
              <div className="w-36" style={{ borderBottom: '1px solid #999', margin: '24px auto 4px' }}></div>
              <p className="text-[9px] font-medium text-gray-600 uppercase tracking-[0.1em]">Date</p>
            </div>
            <div className="text-center">
              <div className="w-44" style={{ borderBottom: '1.5px solid #333', marginBottom: '4px' }}></div>
              <p className="text-[10px] font-semibold text-black uppercase tracking-[0.12em]">Approved By</p>
              <div className="w-36" style={{ borderBottom: '1px solid #999', margin: '24px auto 4px' }}></div>
              <p className="text-[9px] font-medium text-gray-600 uppercase tracking-[0.1em]">Date</p>
            </div>
          </div>

          <div className="hidden print:flex justify-center mt-8 pt-2 text-[10px] text-gray-400 tracking-wider">
            PG HR workspace
          </div>
        </div>
      </div>
    </div>
  );
};
