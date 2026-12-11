// Ported from HR2 components/PayrollView.tsx. Same sheet and print-out; the figures come from the server
// (GET /api/payroll, admin only) instead of being computed in the browser, so salary records never reach members.
import React, { useState, useMemo, useEffect } from 'react';
import { Printer } from 'lucide-react';
import { MonthToolbar } from './MonthToolbar';
import { monthLabel } from '../utils/monthLabel';
import { APP_LOGO_URL } from '../types';
import { toLocalMonthString } from '@nbw/shared';
import { api, type PayrollRow } from '../../api';
import { printA3Landscape } from '../utils/print';

interface PayrollViewProps {
    /** Loads the payroll rows of a month; defaults to the API. */
    load?: (month: string, signal: AbortSignal) => Promise<PayrollRow[]>;
}

export const PayrollView: React.FC<PayrollViewProps> = ({ load = api.payroll }) => {

    const [selectedMonth, setSelectedMonth] = useState<string>(() => toLocalMonthString());
    const [selectedProject, setSelectedProject] = useState<string>('All');
    const [data, setData] = useState<{ month: string; rows: PayrollRow[] } | null>(null);
    const [failure, setFailure] = useState<{ month: string; message: string } | null>(null);

    useEffect(() => {
        const ctrl = new AbortController();
        load(selectedMonth, ctrl.signal)
            .then(rows => setData({ month: selectedMonth, rows }))
            .catch(e => { if (!ctrl.signal.aborted) setFailure({ month: selectedMonth, message: e instanceof Error ? e.message : 'Could not load the payroll.' }); });
        return () => ctrl.abort();
    }, [selectedMonth, load]);

    const error = failure?.month === selectedMonth ? failure.message : '';
    const monthRows = useMemo(() => (data?.month === selectedMonth ? data.rows : []), [data, selectedMonth]);

    // Extract unique projects for filter
    const projects = useMemo(() => {
        const projects = new Set(monthRows.map(r => r.projectId).filter(Boolean));
        return ['All', ...Array.from(projects)];
    }, [monthRows]);

    const handlePrint = () => {
        printA3Landscape();
    };

    const money = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const rows = useMemo(() => monthRows.filter(r => selectedProject === 'All' || r.projectId === selectedProject).map(r => {
        const p = r.payroll;
        const emp = { id: r.employeeId, fullName: r.fullName, projectId: r.projectId, joiningDate: r.joiningDate };
        return { emp, p, partial: p.partial, joinedThisMonth: emp.joiningDate?.startsWith(selectedMonth),
            full: !p.partial && p.missingDays === 0 };
    }), [monthRows, selectedProject, selectedMonth]);
    const currencies = [...new Set(['CNY', 'USD', ...rows.filter(r => !r.p.review).map(r => r.p.currency)])];
    const sum = (cur: string, key: 'netCents' | 'deductionCents') =>
        rows.reduce((t, {p}) => t + (!p.review && p.currency === cur ? p[key] : 0), 0) / 100;
    const reviewCount = rows.filter(r => r.p.review).length;
    const totalLabel = reviewCount ? 'Verified subtotal' : 'Total payable';
    const totals = {
        full: rows.filter(r => r.full).length,
        withDeduction: rows.filter(r => !r.p.review && r.p.deductionCents > 0).length,
    };
    const initialsOf = (n: string) => n.split(' ').map(w => w[0]).slice(0, 2).join('');

    return (
        <div className="att-view">
            <MonthToolbar
                kicker="Payroll · admin"
                month={selectedMonth}
                onMonth={setSelectedMonth}
                projects={projects}
                project={selectedProject}
                onProject={setSelectedProject}
                actions={<button onClick={handlePrint} className="hr-btn"><Printer /> Print payroll</button>}
            />

            <div className="hr-kpis print-hidden" key={`k-${selectedMonth}-${selectedProject}`}>
                <div className="hr-card hr-lift hr-rise hr-kpi" style={{ ['--i' as string]: 0, ['--tone' as string]: 'var(--hr-accent)' } as React.CSSProperties}>
                    <div className="hr-kpi-top"><span className="hr-kpi-label">On payroll</span><span className="hr-kpi-dot" /></div>
                    <div className="hr-kpi-value">{rows.length}<small>people</small></div>
                    <span className="hr-kpi-empty">{totals.full} with full attendance</span>
                </div>
                {currencies.map(cur => <div key={cur} className="hr-card hr-lift hr-rise hr-kpi" style={{ ['--i' as string]: 1, ['--tone' as string]: 'var(--hr-ok)' } as React.CSSProperties}>
                    <div className="hr-kpi-top"><span className="hr-kpi-label">Net pay · {cur}</span><span className="hr-kpi-dot" /></div>
                    <div className="hr-kpi-value pay-big">{money(sum(cur, 'netCents'))}</div>
                    <span className="hr-kpi-empty">{reviewCount ? 'verified subtotal only' : 'payable this month'}</span>
                </div>)}
                <div className="hr-card hr-lift hr-rise hr-kpi" style={{ ['--i' as string]: 3, ['--tone' as string]: 'var(--hr-bad)' } as React.CSSProperties}>
                    <div className="hr-kpi-top"><span className="hr-kpi-label">Deductions</span><span className="hr-kpi-dot" /></div>
                    <div className="hr-kpi-value">{totals.withDeduction}<small>people</small></div>
                    <span className="hr-kpi-empty">
                        {currencies.filter(cur => sum(cur, 'deductionCents') > 0).map(cur => <span key={cur}>{cur} −{money(sum(cur, 'deductionCents'))} </span>)}
                        {!totals.withDeduction && (reviewCount ? 'none in verified rows' : 'none this month')}
                    </span>
                </div>
            </div>

            {error && <p role="alert" className="alertBanner danger">{error}</p>}
            {data?.month !== selectedMonth && !error && <p role="status" className="p-6">Loading payroll…</p>}
            {reviewCount > 0 && <p role="status" className="my-3 font-semibold">{reviewCount} payroll {reviewCount === 1 ? 'row needs' : 'rows need'} review. Marked rows are excluded from all monetary totals.</p>}

            <div className="hr-section-head print-hidden">
                <h3>Payroll sheet</h3>
                <span>Current project filter · Daily rate = monthly ÷ 21.75 · partial months paid by days</span>
            </div>

            <div className="hr-card pay-board print-hidden hr-rise" style={{ ['--i' as string]: 4 } as React.CSSProperties} key={`b-${selectedMonth}-${selectedProject}`}>
                <div className="att-scroll custom-scrollbar">
                    <table className="pay-table">
                        <thead>
                            <tr>
                                <th className="pay-no">#</th>
                                <th className="pay-name">Employee</th>
                                <th>Attendance</th>
                                <th className="num">Contract salary</th>
                                <th className="num">Allowance</th>
                                <th className="num">Deduction / proration</th>
                                <th className="num pay-net-col">Net pay</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map(({ emp, p, full, partial, joinedThisMonth }, i) => {
                                const ratio = p.requiredWorkingDays > 0 ? Math.min(1, p.actualPaidDays / p.requiredWorkingDays) : 0;
                                const cur = p.currency;
                                return (
                                    <tr key={emp.id}>
                                        <td className="pay-no">{String(i + 1).padStart(2, '0')}</td>
                                        <td className="pay-name"><div className="pay-who">
                                            <span className="att-avatar">{initialsOf(emp.fullName)}</span>
                                            <span className="att-who">
                                                <strong>{emp.fullName}</strong>
                                                <em>{emp.projectId}{joinedThisMonth ? ` · joined ${emp.joiningDate}` : ''}</em>
                                            </span>
                                        </div></td>
                                        <td>
                                            <span className="pay-att">
                                                <span className={`hr-tag ${full ? 'ok' : partial ? 'info' : 'warn'}`}>
                                                    {full ? 'Full' : partial ? 'Partial month' : `${p.missingDays} day${p.missingDays === 1 ? '' : 's'} short`}
                                                </span>
                                                <span className="pay-days">{p.actualPaidDays}/{p.requiredWorkingDays}</span>
                                                <span className="att-meter"><i style={{ width: `${ratio * 100}%` }} /></span>
                                            </span>
                                        </td>
                                        <td className="num">{p.review ? <span className="hr-tag warn">Review</span> : <>{money(p.monthlySalary)}<sup>{cur}</sup></>}</td>
                                        <td className="num pay-dim">—</td>
                                        <td className="num">{p.deduction > 0.005 ? <span className="pay-neg">−{money(p.deduction)}<sup>{cur}</sup></span> : <span className="pay-dim">—</span>}</td>
                                        <td className="num pay-net-col">{p.review ? <span className="text-xs whitespace-normal">{p.review}</span> : <><span className="pay-net">{money(p.netPay)}</span><sup>{cur}</sup></>}</td>
                                    </tr>
                                );
                            })}
                            {rows.length === 0 && <tr><td colSpan={7} className="att-empty">No one on payroll for this month.</td></tr>}
                        </tbody>
                        {rows.length > 0 && (
                            <tfoot>
                                <tr>
                                    <td colSpan={5} className="pay-total-label">{totalLabel}</td>
                                    <td className="num">{currencies.filter(cur => sum(cur, 'deductionCents') > 0).map(cur =>
                                        <div key={cur} className="pay-neg">−{money(sum(cur, 'deductionCents'))}<sup>{cur}</sup></div>)}</td>
                                    <td className="num pay-net-col">{currencies.map(cur =>
                                        <div key={cur}><span className="pay-net">{money(sum(cur, 'netCents'))}</span><sup>{cur}</sup></div>)}</td>
                                </tr>
                            </tfoot>
                        )}
                    </table>
                </div>
            </div>

            {/* Main Content */}
            <div className="hidden print:block text-black">
                <div className="print:w-full min-w-max">
                    {/* Print Header */}
                    <div className="hidden print:flex justify-between items-center mb-3 border-b-2 border-black pb-3">
                        <div>
                            <h1 className="text-2xl font-black text-black uppercase tracking-tight">Payroll Sheet</h1>
                            <div className="text-sm font-bold text-black mt-1">
                                {monthLabel(selectedMonth)} &nbsp;|&nbsp; Project: {selectedProject}
                            </div>
                        </div>
                        <img
                            src={APP_LOGO_URL}
                            alt="Logo"
                            className="h-12 object-contain"
                        />
                    </div>

                    <table className="w-full border-collapse border border-black text-xs font-medium">
                        <thead>
                            <tr className="bg-gray-100">
                                {['No.', 'Name', 'Current project', 'Service start date', 'Status (paid days)'].map(label =>
                                    <th rowSpan={2} className="border border-black p-2" key={label}>{label}</th>)}
                                {['Monthly contract salary', 'Allowance', 'Deduction / proration', 'Net pay this month'].map(label =>
                                    <th colSpan={currencies.length} className="border border-black p-2" key={label}>{label}</th>)}
                            </tr>
                            <tr>{[0,1,2,3].flatMap(group => currencies.map(cur =>
                                <th key={group + cur} className="border border-black p-1">{cur}</th>))}</tr>
                        </thead>
                        <tbody>{rows.map(({emp, p, full, joinedThisMonth}, i) => <tr key={emp.id}>
                            {[i+1, emp.fullName, emp.projectId, joinedThisMonth ? emp.joiningDate : '', p.review ? 'Review: ' + p.review : full ? 'Full attendance' : p.actualPaidDays + (p.actualPaidDays === 1 ? ' day' : ' days')].map((cell, index) =>
                                <td key={index} className="border border-black p-1.5">{cell}</td>)}
                            {[0,1,2,3].flatMap(group => currencies.map(cur => <td key={group + cur} className="border border-black p-1.5 text-right">
                                {cur !== p.currency || group === 1 || p.review ? '—' : group === 0 ? money(p.monthlySalary) : group === 2 ? (p.deductionCents ? '−' + money(p.deduction) : '—') : money(p.netPay)}
                            </td>))}
                        </tr>)}</tbody>
                        <tfoot><tr className="font-bold">
                            <td colSpan={5 + 2 * currencies.length} className="border border-black p-2">{totalLabel}</td>
                            {(['deductionCents','netCents'] as const).flatMap(key => currencies.map(cur =>
                                <td key={key + cur} className="border border-black p-2 text-right">{money(sum(cur, key))}</td>))}
                        </tr></tfoot>
                    </table>

                </div>
            </div>
        </div>
    );
};
