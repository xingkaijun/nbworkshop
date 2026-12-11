import '../styles/hr2-tailwind.css'
import '../styles/hr2-index.css'
import '../styles/hr2-theme.css'
import '../styles/hr2-yearly-print.css'
import '../styles/hr2-host.css'
import type { ReactNode } from 'react'
import { useHeroMeta } from '../../components/PageMeta'

export type HrView = 'active' | 'resigned' | 'attendance' | 'yearly' | 'payroll' | 'contract' | 'settings'

// HR2 components/Layout.tsx: the page hero of each view (the banner itself is NB Workbench's).
const viewMeta: Record<HrView, { eyebrow: string; title: string; accent: string; description: string }> = {
  active: { eyebrow: 'WORKFORCE DIRECTORY', title: 'People on site,', accent: 'at a glance.', description: 'Review active staff, project allocation, contract status, and key alerts in one place.' },
  attendance: { eyebrow: 'ATTENDANCE CONTROL', title: 'Attendance,', accent: 'month by month.', description: 'Track attendance, time off, makeup shifts, and special working days by month.' },
  yearly: { eyebrow: 'YEARLY RECORDS', title: 'The year,', accent: 'in records.', description: 'Aggregate leave, overtime, and work distribution across the full year.' },
  payroll: { eyebrow: 'PAYROLL DESK', title: 'Payroll,', accent: 'reconciled.', description: 'Give administrators a focused monthly workspace for payroll, exchange rates, and payable amounts.' },
  contract: { eyebrow: 'CONTRACT CENTER', title: 'Contracts,', accent: 'generated.', description: 'Generate standard contract files quickly from employee master data and document templates.' },
  resigned: { eyebrow: 'ALUMNI ARCHIVE', title: 'Alumni', accent: 'archive.', description: 'Manage resignation records, project history, and traceable personnel archives.' },
  settings: { eyebrow: 'SYSTEM SETTINGS', title: 'Calendar', accent: '& holidays.', description: 'Manage public holidays and make-up working days used by attendance, yearly records and payroll.' },
}

/**
 * The frame of every HR page, ported from HR2's Layout (hero with kicker, serif title and role/date meta).
 * `.hr2` scopes HR2's stylesheets (see postcss.config.js); everything inside looks like HR2.
 */
export function HrPage({ view, children, banner }: { view: HrView; children: ReactNode; banner?: ReactNode }) {
  const meta = viewMeta[view]
  const { role, today } = useHeroMeta()
  return (
    <div className="hr2">
      <div className="nbins-hr">
        <section className="hr-page">
          <div className="hr-hero print-hidden" key={view}>
            <div>
              <p className="hr-kicker">{meta.eyebrow}</p>
              <h1 className="hr-title">
                {meta.title} <em>{meta.accent}</em>
              </h1>
              <p className="hr-lede">{meta.description}</p>
            </div>
            <div className="hr-hero-meta">
              <div className="hr-meta">
                <span>Role</span>
                <strong>{role}</strong>
              </div>
              <div className="hr-meta">
                <span>Today</span>
                <strong>{today}</strong>
              </div>
            </div>
          </div>
          {banner}
          {/* A div: the shell already has the page's <main> landmark. */}
          <div className="nbins-main print:overflow-visible print:p-0">{children}</div>
        </section>
      </div>
    </div>
  )
}

/** HR2's save banner: saving state and the last refusal from the server. */
export function SaveBanner({ saving, message, onDismiss }: { saving: boolean; message: string; onDismiss: () => void }) {
  return (
    <>
      {saving && (
        <aside className="p-3 m-3 print-hidden" aria-label="Saving HR edits">
          <strong>Saving to HR server…</strong>
        </aside>
      )}
      {message && (
        <p role="alert" className="p-3 m-3 rounded-lg bg-amber-50 text-amber-900 print-hidden">
          {message}{' '}
          <button type="button" className="textAction" onClick={onDismiss}>Dismiss</button>
        </p>
      )}
    </>
  )
}
