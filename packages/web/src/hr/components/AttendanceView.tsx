// Ported from HR2 components/AttendanceView.tsx (same markup, classes and output; saves through the NB Workshop API).
import React, { useState, useMemo } from 'react';
import type { Employee, Holiday, WorkingDay } from '../types';
import { Printer, Download } from 'lucide-react';
import { MonthToolbar } from './MonthToolbar';
import { APP_LOGO_URL } from '../types';
import { attendanceCsvName, employeeOverlapsMonth, findApprovedLeaveOnDate, isEffectiveOffDay, isEmployeeActiveOnDate, isHoliday, toLocalDateString, type LeaveRecord } from '@nbw/shared';
import { printA3Landscape } from '../utils/print';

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

  const [editMode, setEditMode] = useState(false);
  const projects = useMemo(() => {
    const projectSet = new Set(employees.map(e => e.projectId).filter(Boolean));
    return ['All', ...Array.from(projectSet)];
  }, [employees]);

  const filteredEmployees = useMemo(() => {
    return employees.filter(employee => {
      const matchProject = selectedProject === 'All' || employee.projectId === selectedProject;
      return matchProject && employeeOverlapsMonth(employee, selectedMonth);
    });
  }, [employees, selectedProject, selectedMonth]);

  const daysInMonth = useMemo(() => {
    const [year, month] = selectedMonth.split('-').map(Number);
    const date = new Date(year, month, 0);
    return date.getDate();
  }, [selectedMonth]);

  const datesOfMonth = useMemo(() => {
    const [year, month] = selectedMonth.split('-').map(Number);
    return Array.from({ length: daysInMonth }, (_, i) => new Date(year, month - 1, i + 1));
  }, [selectedMonth, daysInMonth]);

  const getDayStatus = (emp: Employee, date: Date) => {
    const dateStr = toLocalDateString(date);
    const joiningDate = emp.joiningDate || '2022-01-01';

    if (!isEmployeeActiveOnDate(emp, dateStr)) {
      return { code: '', color: 'bg-slate-50 text-slate-300' };
    }

    if (isEffectiveOffDay(date, holidays, workingDays)) {
      if (dateStr === joiningDate) return { code: 'J', color: 'bg-teal-100 text-teal-800 font-bold' };
      if (isHoliday(date, holidays)) return { code: 'H', color: 'bg-purple-50 text-purple-700' };
      return { code: 'W', color: 'bg-slate-50 text-slate-400' };
    }

    const leave = findApprovedLeaveOnDate(emp, dateStr);

    if (leave) {
      if (leave.type === 'Annual') return { code: 'AL', color: 'bg-green-50 text-green-700' };
      if (leave.type === 'Casual') return { code: 'CL', color: 'bg-yellow-50 text-yellow-700' };
      if (leave.type === 'Sick') return { code: 'SL', color: 'bg-red-50 text-red-700' };
      return { code: 'L', color: 'bg-slate-100 text-slate-600' };
    }

    if (dateStr === joiningDate) return { code: 'J', color: 'bg-teal-100 text-teal-800 font-bold' };
    return { code: 'x', color: 'text-slate-900 font-bold' };
  };

  const calculateStats = (emp: Employee) => {
    let worked = 0;
    let al = 0;
    let cl = 0;
    let sl = 0;
    let totalWorkingDays = 0;

    datesOfMonth.forEach(date => {
      const dateStr = toLocalDateString(date);
      if (!isEmployeeActiveOnDate(emp, dateStr) || isEffectiveOffDay(date, holidays, workingDays)) return;
      totalWorkingDays++;
      const { code } = getDayStatus(emp, date);
      if (code === 'x' || code === 'J') worked++;
      if (code === 'AL') al++;
      if (code === 'CL') cl++;
      if (code === 'SL') sl++;
    });

    const rate = totalWorkingDays > 0 ? Math.round(((worked + al + sl) / totalWorkingDays) * 100) : 0;
    return { worked, al, cl, sl, rate };
  };

  const handleToggleStatus = (emp: Employee, date: Date) => {
    if (!onUpdate || !editMode) return;
    const dateStr = toLocalDateString(date);

    const newLeaves = [...(emp.leaves || [])];
    const covering = newLeaves.filter(l => dateStr >= l.startDate && dateStr <= l.endDate);
    if (covering.length > 1 || covering.some(l => l.status !== 'Approved' || !['Annual', 'Casual', 'Sick'].includes(l.type))) {
      alert('This date has an existing leave record outside the quick-edit cycle. Please review it in employee details.');
      return;
    }
    const existingIndex = newLeaves.findIndex(
      l => l.status === 'Approved' && dateStr >= l.startDate && dateStr <= l.endDate
    );

    if (existingIndex >= 0) {
      const leave = newLeaves[existingIndex];

      if (leave.startDate !== leave.endDate) {
        alert('Cannot toggle multi-day leave from this view. Please edit in details.');
        return;
      }

      if (leave.type === 'Annual') {
        newLeaves[existingIndex] = { ...leave, type: 'Casual' } as LeaveRecord;
      } else if (leave.type === 'Casual') {
        newLeaves[existingIndex] = { ...leave, type: 'Sick' } as LeaveRecord;
      } else {
        newLeaves.splice(existingIndex, 1);
      }
    } else {
      const newId = `L-${Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('')}`;
      newLeaves.push({
        id: newId,
        type: 'Annual',
        startDate: dateStr,
        endDate: dateStr,
        days: 1,
        status: 'Approved'
      });
    }

    // Saved straight away (NB Workshop has no "Save to server" draft); a refusal is shown above the page.
    onUpdate({ ...emp, leaves: newLeaves }).catch(() => undefined);
  };

  const handleExportCSV = () => {
    const dateHeaders = datesOfMonth
      .map(d => `${d.getDate()} (${d.toLocaleDateString('en-US', { weekday: 'narrow' })})`)
      .join(',');
    const headers = `Employee,${dateHeaders},Worked Days,Annual Leave,Casual Leave,Sick Leave,Attendance Rate`;

    const rows = filteredEmployees
      .map(emp => {
        const stats = calculateStats(emp);
        const dailyStatuses = datesOfMonth
          .map(date => {
            const { code } = getDayStatus(emp, date);
            return code || '-';
          })
          .join(',');

        return `${attendanceCsvName(emp.fullName)},${dailyStatuses},${stats.worked},${stats.al},${stats.cl},${stats.sl},${stats.rate}%`;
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
  const cellClass = (code: string, inactive: boolean) =>
    inactive ? 'is-out' : ({ x: 'is-x', J: 'is-j', H: 'is-h', W: 'is-w', AL: 'is-al', CL: 'is-cl', SL: 'is-sl', L: 'is-l' } as Record<string, string>)[code] || '';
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
          {onUpdate && <button type="button" aria-pressed={editMode} onClick={() => setEditMode(v => !v)} className="hr-btn ghost">{editMode ? 'Finish editing attendance' : 'Edit attendance'}</button>}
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
          <span><i className="att-cell is-h">H</i>Holiday</span>
          <span><i className="att-cell is-w">W</i>Weekend</span>
          <span><i className="att-cell is-j">J</i>Joined</span>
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
                    const isActionable = Boolean(onUpdate) && editMode && !off && status.code !== '' && status.code !== 'J';
                    const isToday = toLocalDateString(date) === todayStr;
                    return (
                      <td key={date.getDate()} className={`${off ? 'is-off' : ''} ${isToday ? 'is-today' : ''}`}>
                        {isActionable ? (
                          <button
                            type="button"
                            className={`att-cell ${cellClass(status.code, inactive)}`}
                            onClick={() => handleToggleStatus(emp, date)}
                            aria-label={`${emp.fullName}, ${toLocalDateString(date)}: ${status.code}. Cycle attendance`}
                            title="Click to cycle: present → AL → CL → SL → present"
                          >{status.code}</button>
                        ) : (
                          <span className={`att-cell ${cellClass(status.code, inactive)}`}>{status.code}</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="att-sum"><b>{stats.worked}</b></td>
                  <td className="att-sum">{stats.al || '–'}</td>
                  <td className="att-sum">{stats.cl || '–'}</td>
                  <td className="att-sum">{stats.sl || '–'}</td>
                  <td className="att-rate-col">
                    <span className={`att-rate ${stats.rate >= 95 ? 'ok' : stats.rate >= 80 ? 'warn' : 'bad'}`}>
                      <i style={{ width: `${stats.rate}%` }} />
                      <b>{stats.rate}%</b>
                    </span>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={daysInMonth + 6} className="att-empty">No one on the roster for this month.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="att-foot">Rate = (worked + AL + SL) ÷ scheduled working days during employment.{onUpdate && (editMode ? ' Click a weekday cell to cycle leave; each change is saved right away.' : ' Choose Edit attendance to change a weekday.')}</p>
      </div>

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
                    <td className="border border-slate-200 p-2 print:border-gray-400"></td>
                  </tr>
                );
              })}
              {filteredEmployees.length === 0 && (
                <tr>
                  <td colSpan={daysInMonth + 7} className="p-8 text-center text-slate-400 italic border border-slate-200 print:border-gray-400">
                    No employees found for this project.
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          <div className="hidden print:flex items-center justify-center gap-3 mt-3 mb-2 py-2 text-[9px] text-gray-600" style={{ borderTop: '1px solid #ccc', borderBottom: '1px solid #ccc' }}>
            <span>W=Weekend</span>
            <span className="text-gray-300">|</span>
            <span>H=Holiday</span>
            <span className="text-gray-300">|</span>
            <span>AL=Annual Leave</span>
            <span className="text-gray-300">|</span>
            <span>CL=Casual Leave</span>
            <span className="text-gray-300">|</span>
            <span>SL=Sick Leave</span>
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
            PG NB Workshop · HR
          </div>
        </div>
      </div>
    </div>
  );
};
