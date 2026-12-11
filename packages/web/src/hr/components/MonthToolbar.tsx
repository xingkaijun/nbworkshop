// Copied from HR2 components/ui/MonthToolbar.tsx.
import React from 'react';
import { monthLabel } from '../utils/monthLabel';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const shiftMonth = (ym: string, delta: number) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

interface Props {
  kicker: string;
  month: string;
  onMonth: (m: string) => void;
  projects: string[];
  project: string;
  onProject: (p: string) => void;
  actions?: React.ReactNode;
}

/** Month stepper + project chips + actions, shared by Attendance and Payroll. */
export const MonthToolbar: React.FC<Props> = ({ kicker, month, onMonth, projects, project, onProject, actions }) => (
  <div className="mt-bar print-hidden">
    <div className="mt-month">
      <p className="hr-kicker">{kicker}</p>
      <div className="mt-month-row">
        <button type="button" className="mt-step" aria-label="Previous month" disabled={month <= '0100-01'} onClick={() => onMonth(shiftMonth(month, -1))}><ChevronLeft /></button>
        <label className="mt-month-label">
          {monthLabel(month)}
          <input type="month" value={month} min="0100-01" max="9999-12" onChange={e => /^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value) && e.target.value >= '0100-01' && onMonth(e.target.value)} aria-label="Pick month" />
        </label>
        <button type="button" className="mt-step" aria-label="Next month" disabled={month >= '9999-12'} onClick={() => onMonth(shiftMonth(month, 1))}><ChevronRight /></button>
      </div>
    </div>
    <div className="mt-chips" role="tablist" aria-label="Project">
      {projects.map(p => (
        <button key={p} type="button" role="tab" aria-selected={project === p} onClick={() => onProject(p)}>
          {p === 'All' ? 'All projects' : p}
        </button>
      ))}
    </div>
    {actions && <div className="mt-actions">{actions}</div>}
  </div>
);
