// Ported from HR2 components/YearlyRecordView.tsx (yearly-print.css is in ../styles).
import React, { useMemo, useState } from 'react';
import type { Employee, Holiday, WorkingDay } from '../types';
import { Calculator, ChevronLeft, ChevronRight, Printer, Search } from 'lucide-react';
import { APP_LOGO_URL } from '../types';
import { employmentIntersects, isEffectiveOffDay, isEmployeeActiveOnDate, isHoliday, leaveHalvesOnDate, leaveShareOnDate, toLocalDateString, type LeaveRecord } from '@nbw/shared';
import { printA4Portrait } from '../utils/print';

interface YearlyRecordViewProps {
   employees: Employee[];
   holidays: Holiday[];
   workingDays: WorkingDay[];
}

   // --- Logic Helpers ---

const getDayStatus = (emp: Employee, date: Date, holidays: Holiday[], workingDays: WorkingDay[]) => {
      const dateStr = toLocalDateString(date);

      if (!isEmployeeActiveOnDate(emp, dateStr)) {
         return { type: '', color: 'bg-slate-50 text-slate-300', text: 'text-slate-300', ot: undefined };
      }

      const overtime = (emp.overtime || []).find(o => o.date === dateStr && o.status === 'Approved');
      const offDay = isEffectiveOffDay(date, holidays, workingDays);
      const halves = leaveHalvesOnDate(emp, dateStr);
      const leave = halves.AM ?? halves.PM;

      if (leave && !offDay) {
         // Only part of the day is this leave: a half day, or two halves of different kinds (shown by the morning's).
         const half = halves.AM !== halves.PM;
         if (leave.type === 'Annual') return { type: 'AL', half, color: 'bg-green-50 print:bg-green-100', text: 'text-green-700 font-bold', ot: overtime };
         if (leave.type === 'Casual') return { type: 'CL', half, color: 'bg-yellow-50 print:bg-yellow-100', text: 'text-yellow-700 font-bold', ot: overtime };
         if (leave.type === 'Sick') return { type: 'SL', half, color: 'bg-red-50 print:bg-red-100', text: 'text-red-700 font-bold', ot: overtime };
         return { type: 'L', half, color: 'bg-slate-100', text: 'text-slate-700', ot: overtime };
      }

      if (offDay) {
         if (isHoliday(date, holidays)) return { type: 'H', color: 'bg-purple-50 text-purple-600 print:bg-purple-50', text: 'text-purple-600', ot: overtime };
         return { type: 'W', color: 'bg-slate-50 text-slate-400', text: 'text-slate-400', ot: overtime };
      }

      return { type: 'Work', color: 'bg-transparent', text: 'text-slate-700', ot: overtime };
   };


export const YearlyRecordView: React.FC<YearlyRecordViewProps> = ({ employees, holidays, workingDays }) => {
   const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>(employees.length > 0 ? employees[0].id : '');
   const [year, setYear] = useState<number>(new Date().getFullYear());
   const [searchQuery, setSearchQuery] = useState('');

   const yearEmployees = useMemo(() =>
      employees.filter(employee =>
         employmentIntersects(employee, `${year}-01-01`, `${year}-12-31`)),
      [employees, year]);

   const filteredEmployees = useMemo(() => {
      const keyword = searchQuery.trim().toLowerCase();
      return yearEmployees.filter(employee =>
         !keyword ||
         employee.fullName.toLowerCase().includes(keyword) ||
         employee.projectId.toLowerCase().includes(keyword) ||
         employee.department.toLowerCase().includes(keyword)
      );
   }, [yearEmployees, searchQuery]);

   const selectedEmployee = filteredEmployees.find(e => e.id === selectedEmployeeId) ?? filteredEmployees[0];
   const displayedId = selectedEmployee?.id ?? '';

   // --- Calculate Yearly Stats ---
   const stats = useMemo(() => {
      if (!selectedEmployee) return { al: 0, cl: 0, sl: 0, otDays: 0 };

      let al = 0;
      let cl = 0;
      let sl = 0;
      let otDays = 0;

      const startOfYear = new Date(year, 0, 1);
      const endOfYear = new Date(year, 11, 31);

      const share = (iso: string, type: LeaveRecord['type']) => leaveShareOnDate(selectedEmployee, iso, l => l.type === type);
      for (let d = new Date(startOfYear); d <= endOfYear; d.setDate(d.getDate() + 1)) {
         const iso = toLocalDateString(d);
         // Working days in employment only; a half day counts 0.5.
         if (!isEmployeeActiveOnDate(selectedEmployee, iso) || isEffectiveOffDay(d, holidays, workingDays)) continue;
         al += share(iso, 'Annual');
         cl += share(iso, 'Casual');
         sl += share(iso, 'Sick');
      }

      (selectedEmployee.overtime || []).forEach(o => {
         if (o.status === 'Approved' && o.date.startsWith(`${year}-`) && isEmployeeActiveOnDate(selectedEmployee, o.date)) {
            otDays += o.days || 0;
         }
      });

      return { al, cl, sl, otDays };
   }, [selectedEmployee, year, holidays, workingDays]);

   const months = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
   ];

   const getDaysInMonth = (monthIndex: number, year: number) => {
      return new Date(year, monthIndex + 1, 0).getDate();
   };

   return (
      <div className="att-view yr-view">
         {/* Toolbar */}
         <div className="mt-bar print-hidden">
            <div className="mt-month">
               <p className="hr-kicker">Yearly record</p>
               <div className="mt-month-row">
                  <button type="button" className="mt-step" aria-label="Previous year" onClick={() => setYear(year - 1)}><ChevronLeft /></button>
                  <span className="mt-month-label" key={year} style={{ minWidth: 90 }}>{year}</span>
                  <button type="button" className="mt-step" aria-label="Next year" onClick={() => setYear(year + 1)}><ChevronRight /></button>
               </div>
            </div>
            <div className="hr-search" style={{ maxWidth: 260 }}>
               <Search />
               <input type="text" placeholder="Search name, project, dept…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
            </div>
            <div className="yr-people">
               {filteredEmployees.slice(0, 12).map(e => (
                  <button key={e.id} type="button" aria-pressed={e.id === displayedId} onClick={() => setSelectedEmployeeId(e.id)}>
                     <span className="att-avatar">{e.fullName.split(' ').map(w => w[0]).slice(0, 2).join('')}</span>
                     {e.fullName}
                  </button>
               ))}
               {filteredEmployees.length > 12 && (
                  <select className="yr-more" value={displayedId} onChange={e => setSelectedEmployeeId(e.target.value)} aria-label="More people">
                     {filteredEmployees.map(e => <option key={e.id} value={e.id}>{e.fullName}</option>)}
                  </select>
               )}
               {filteredEmployees.length === 0 && <span className="hr-kpi-empty">No match.</span>}
            </div>
            <div className="mt-actions">
               <button disabled={!selectedEmployee} onClick={() => printA4Portrait()} className="hr-btn"><Printer /> Print calendar</button>
            </div>
         </div>

         {/* Content */}
         <div className="print:p-0">
            {selectedEmployee ? (
               <div className="print:max-w-none print:w-full" key={`${selectedEmployee.id}-${year}`}>
                  {/* Print Header */}
                  <div className="hidden print:flex justify-between items-center mb-3 border-b-2 border-black pb-3">
                     <div>
                        <h1 className="text-2xl font-black text-black uppercase tracking-tight">Yearly Attendance Record</h1>
                        <div className="text-sm font-bold text-black mt-1 whitespace-nowrap">
                           {selectedEmployee.fullName} &nbsp;|&nbsp; {year} &nbsp;|&nbsp; {selectedEmployee.department}
                        </div>
                     </div>
                     <img
                        src={APP_LOGO_URL}
                        alt="Logo"
                        className="h-12 object-contain"
                     />
                  </div>

                  <p className="yr-calendar-key">AL: annual leave · CL: casual leave · SL: sick leave · L: other leave · H: holiday · W: weekend · Underline: approved overtime</p>
                  {/* Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 print:grid-cols-3 print:gap-x-2 print:gap-y-4">
                     {months.map((month, idx) => {
                        const daysCount = getDaysInMonth(idx, year);
                        const days = Array.from({ length: daysCount }, (_, i) => new Date(year, idx, i + 1));

                        return (
                           <div key={month} className="hr-card hr-lift hr-rise yr-month overflow-hidden break-inside-avoid print:border-slate-300 print:rounded-sm" style={{ ['--i' as string]: idx } as React.CSSProperties}>
                              <div className="yr-month-name text-center py-1.5 border-b border-slate-200 print:bg-slate-100 print:text-slate-800 print:border-slate-200">
                                 {month}
                              </div>
                              <div className="grid grid-cols-7 text-[9px] border-b border-slate-200 bg-slate-50/50 text-slate-500 font-medium text-center py-0.5 print:bg-slate-50 print:text-slate-500 print:border-slate-200">
                                 <div>Su</div><div>Mo</div><div>Tu</div><div>We</div><div>Th</div><div>Fr</div><div>Sa</div>
                              </div>
                              <div className="grid grid-cols-7 text-[10px] text-center bg-transparent">
                                 {/* Empty cells */}
                                 {Array.from({ length: days[0].getDay() }).map((_, i) => (
                                    <div key={`empty-${i}`} className="h-6 border-b border-r border-slate-100 print:border-slate-100 print:bg-transparent"></div>
                                 ))}

                                 {days.map(date => {
                                    const status = getDayStatus(selectedEmployee, date, holidays, workingDays);
                                    let printClass = 'print:bg-transparent print:text-slate-700';
                                    if (status.type === 'AL') printClass = 'print:bg-green-100 print:text-green-800 print:font-bold';
                                    else if (status.type === 'CL') printClass = 'print:bg-yellow-100 print:text-yellow-800 print:font-bold';
                                    else if (status.type === 'SL') printClass = 'print:bg-red-100 print:text-red-800 print:font-bold';
                                    else if (status.type === 'H') printClass = 'print:bg-purple-100 print:text-purple-800';
                                    else if (status.type === 'W') printClass = 'print:bg-slate-100 print:text-slate-400';

                                    return (
                                       <div
                                          key={date.getDate()}
                                          title={`${toLocalDateString(date)}: ${'half' in status && status.half ? 'half day ' : ''}${status.type || 'Outside employment'}${status.ot ? ', approved overtime' : ''}`}
                                          className={`h-6 border-b border-r border-slate-100 flex items-center justify-center relative ${status.color} ${printClass} print:border-slate-200`}
                                       >
                                          <span className={`z-10 ${status.text} ${status.ot ? 'font-bold underline decoration-teal-600 decoration-2' : ''} print:text-inherit`}>
                                             {date.getDate()}
                                             {['AL', 'CL', 'SL', 'L', 'H'].includes(status.type) && <small className="yr-date-code">{'half' in status && status.half ? '½' : ''}{status.type}</small>}
                                          </span>
                                          {status.ot && <div className="absolute top-0.5 right-0.5 w-1 h-1 bg-teal-600 rounded-full print:bg-teal-600"></div>}
                                       </div>
                                    );
                                 })}
                              </div>
                           </div>
                        );
                     })}
                  </div>

                  {/* Yearly Stats Summary */}
                  <div className="mt-4 hr-card yr-summary !p-3 print:mt-4 print:border-slate-300 print:bg-white">
                     <h3 className="text-xs font-bold text-slate-800 mb-2 flex items-center gap-2 uppercase tracking-wide print:text-slate-800">
                        <Calculator className="w-3 h-3 text-slate-500 print:text-slate-500" /> Yearly Summary ({year})
                     </h3>
                     <div className="grid grid-cols-4 gap-2">
                        {/* AL */}
                        <div className="flex items-center gap-2 bg-green-50 p-1.5 rounded-xl border border-green-200 print:bg-green-50 print:border-green-200">
                           <div className="w-6 h-6 rounded-full bg-green-100 flex items-center justify-center text-green-700 font-bold text-[10px] print:bg-green-200 print:text-green-800">AL</div>
                           <div>
                              <p className="text-[10px] text-green-600 font-medium uppercase print:text-green-700">Annual</p>
                              <p className="text-sm font-bold text-slate-800 print:text-green-900">{stats.al}</p>
                           </div>
                        </div>
                        {/* CL */}
                        <div className="flex items-center gap-2 bg-yellow-50 p-1.5 rounded-xl border border-yellow-200 print:bg-yellow-50 print:border-yellow-200">
                           <div className="w-6 h-6 rounded-full bg-yellow-100 flex items-center justify-center text-yellow-700 font-bold text-[10px] print:bg-yellow-200 print:text-yellow-800">CL</div>
                           <div>
                              <p className="text-[10px] text-yellow-600 font-medium uppercase print:text-yellow-700">Casual</p>
                              <p className="text-sm font-bold text-slate-800 print:text-yellow-900">{stats.cl}</p>
                           </div>
                        </div>
                        {/* SL */}
                        <div className="flex items-center gap-2 bg-red-50 p-1.5 rounded-xl border border-red-200 print:bg-red-50 print:border-red-200">
                           <div className="w-6 h-6 rounded-full bg-red-100 flex items-center justify-center text-red-700 font-bold text-[10px] print:bg-red-200 print:text-red-800">SL</div>
                           <div>
                              <p className="text-[10px] text-red-600 font-medium uppercase print:text-red-700">Sick</p>
                              <p className="text-sm font-bold text-slate-800 print:text-red-900">{stats.sl}</p>
                           </div>
                        </div>
                        {/* OT */}
                        <div className="flex items-center gap-2 bg-teal-50 p-1.5 rounded-xl border border-teal-200 print:bg-teal-50 print:border-teal-200">
                           <div className="w-6 h-6 rounded-full bg-teal-100 flex items-center justify-center text-teal-700 font-bold text-[10px] relative print:bg-teal-200 print:text-teal-800">
                              OT
                              <span className="absolute top-0.5 right-0.5 w-1 h-1 bg-teal-600 rounded-full print:bg-teal-600"></span>
                           </div>
                           <div>
                              <p className="text-[10px] text-teal-600 font-medium uppercase print:text-teal-700">Overtime</p>
                              <p className="text-sm font-bold text-slate-800 print:text-teal-900">{stats.otDays}</p>
                           </div>
                        </div>
                     </div>
                  </div>

                  {/* Signatures - Hidden on Print */}
                  <div className="yr-signatures hidden print:flex justify-between items-end mt-8 pt-8 gap-8">
                     <div className="text-center">
                        <div className="w-32 border-b-2 border-black mb-2"></div>
                        <p className="text-[10px] font-bold text-black uppercase">Prepared By</p>
                     </div>
                     <div className="text-center">
                        <div className="w-32 border-b-2 border-black mb-2"></div>
                        <p className="text-[10px] font-bold text-black uppercase">Approved By</p>
                     </div>
                  </div>

               </div>
            ) : (
               <div className="emptyState">
                  <Search className="w-12 h-12" />
                  <p>Select an employee to generate the yearly record.</p>
               </div>
            )}
         </div>
      </div>
   );
};
