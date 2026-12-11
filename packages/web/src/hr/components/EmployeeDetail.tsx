// Ported from HR2 components/EmployeeDetail.tsx: the same side drawer (dossier rail + tabs), saving through the NB Workshop API.
import React, { useState, useEffect, type ComponentType } from 'react';
import {
  type Employee,
  Role,
  type ContractRecord,
  type SalaryRecord,
  type LeaveRecord,
  type OvertimeRecord,
  type EvaluationRecord,
  EmployeeStatus,
  type RemarkRecord,
  type ProjectHistoryRecord,
  DEPARTMENT_OPTIONS,
  POSITION_OPTIONS,
} from '../types';
import { Mail, Phone, MapPin, IdCard, Eye, EyeOff, Copy, X, DollarSign, Briefcase, FileText, User, Star, Clock, AlertTriangle, Trash2, Plus, Edit2, Save, TrendingUp, Check, Upload, Globe, RefreshCw, UserPlus, UserMinus } from 'lucide-react';
import { employmentRangeIsActive, toLocalDateString } from '@nbw/shared';
interface EmployeeDetailProps {
  employee: Employee;
  role: Role;
  onClose: () => void;
  /** Saves the employee. Resolves true when the server accepted it; problems are shown above the page. */
  onUpdate: (updatedEmployee: Employee) => Promise<boolean>;
  /** Only passed for admins (deleting also removes salary and evaluations). */
  onDelete?: () => void;
  onUploadResume?: (file: File) => Promise<string>;
  onDownloadResume?: (url: string) => Promise<void>;
  onScanFiles?: (id: string) => Promise<string[]>;
  onResign?: (id: string, date?: string) => void;
  onReactivate?: (id: string, date?: string) => void;
  lastChanged?: string;
  leaveBalance?: number;
  onDirtyChange?: (dirty: boolean) => void;
}
  const normalize = (e: Employee): Employee => ({
    ...e,
    contracts: e.contracts ?? [],
    salaryHistory: e.salaryHistory ?? [],
    evaluations: e.evaluations ?? [],
    leaves: e.leaves ?? [],
    overtime: e.overtime ?? [],
    projectHistory: e.projectHistory ?? [],
    remarks: e.remarks ?? [],
  });
  // Helper for rendering section headers
  const SectionHeader = ({ title, icon: Icon, action }: { title: string, icon: ComponentType<{ className?: string }>, action?: React.ReactNode }) => (
    <div className="sectionHeading">
      <div className="sectionHeadingTitle">
        <Icon className="w-5 h-5" />
        <span>{title}</span>
      </div>
      {action}
    </div>
  );
  const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div className="dx-fact"><span>{label}</span><strong>{children || '—'}</strong></div>
  );
const confirmDiscard = () => window.confirm('Discard the unsubmitted changes in this form?');
function useUnloadGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);
}
// Component identities must survive draft updates. A component declared inside
// EmployeeDetail remounts its input, restarts the overlay animation and breaks IME.
type DialogProps = { onClose: () => void; title: string; children: React.ReactNode };
const SubModal = ({ show, ...props }: DialogProps & { show: boolean }) => show ? <OpenSubModal {...props} /> : null;
const OpenSubModal = ({ onClose, title, children }: DialogProps) => {
  const card = React.useRef<HTMLDivElement>(null);
  const titleId = React.useId();
  const [edited, setEdited] = useState(false);
  useUnloadGuard(edited);
  const dismiss = () => { if (!edited || confirmDiscard()) onClose(); };
  useEffect(() => {
    const opener = document.activeElement;
    const first = card.current?.querySelector<HTMLElement>('input, select, textarea') ?? card.current;
    first?.focus({ preventScroll: true });
    return () => { if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true }); };
  }, []);
  return (
    <div className="modalOverlay" onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) dismiss(); }}>
      <div ref={card} className="modalCard compact" style={{ maxHeight: 'calc(100dvh - 32px)', overflowY: 'auto' }} role="dialog" onChangeCapture={() => setEdited(true)} aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          if (event.key === 'Escape') { event.stopPropagation(); dismiss(); }
          if (event.key !== 'Tab') return;
          const elements = card.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]');
          if (!elements?.length) return;
          const first = elements[0], last = elements[elements.length - 1];
          if (event.shiftKey && [first, card.current].includes(document.activeElement as HTMLElement)) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }}>
        <div className="modalHeader"><h3 id={titleId}>{title}</h3>
          <button type="button" aria-label={`Close ${title}`} onClick={dismiss} className="iconGhost"><X className="w-4 h-4" /></button>
        </div>
        <div className="modalFields">{children}</div>
      </div>
    </div>
  );
};
const safeAvatar = (path?: string) => path?.startsWith('/') && !path.startsWith('//') && !path.includes('\\') && !Array.from(path).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) ? path : undefined;
export const EmployeeDetail: React.FC<EmployeeDetailProps> = ({ employee, role, onClose, onUpdate, onDelete, onUploadResume, onDownloadResume, onScanFiles, onResign, onReactivate, leaveBalance, onDirtyChange, lastChanged }) => {
  const formId = React.useId();
  type DetailTab = 'basic' | 'contract' | 'salary' | 'hr' | 'leave' | 'projects';
  const [activeTab, setActiveTab] = useState<DetailTab>('basic');
  const [basicChanges, setBasicChanges] = useState<Partial<Employee> | null>(null);
  const isEditingBasic = basicChanges !== null;
  const formData = React.useMemo(() => normalize(employee), [employee]);
  // Async CV requests may finish after another record/role is selected.
  const live = React.useRef<{ id: string, role: Role, data: Employee } | null>(null);
  useEffect(() => { live.current = { id: employee.id, role, data: formData }; return () => { live.current = null; }; }, [employee.id, role, formData]);
  const downloadResume = async (url: string) => {
    try { await onDownloadResume?.(url); }
    catch { alert("Could not download the document. Check the connection and try again."); }
  };
  // -- MODAL STATES --
  const [showAddLeaveModal, setShowAddLeaveModal] = useState(false);
  const [newLeave, setNewLeave] = useState<Partial<LeaveRecord>>({ type: 'Annual', status: 'Approved' });
  const [showAddOTModal, setShowAddOTModal] = useState(false);
  const [newOT, setNewOT] = useState<Partial<OvertimeRecord>>({ days: 0.5, status: 'Approved' });
  const [showAddContractModal, setShowAddContractModal] = useState(false);
  const [newContract, setNewContract] = useState<Partial<ContractRecord>>({ type: 'Local' });
  const [showAddSalaryModal, setShowAddSalaryModal] = useState(false);
  const [newSalary, setNewSalary] = useState<Partial<SalaryRecord>>({ currency: 'RMB', changeReason: 'Annual Adjustment' });
  const [showAddEvaluationModal, setShowAddEvaluationModal] = useState(false);
  const [newEvaluation, setNewEvaluation] = useState<Partial<EvaluationRecord>>({ score: 80, year: new Date().getFullYear() });
  // -- STATUS MODALS --
  const [showResignModal, setShowResignModal] = useState(false);
  const [resignDate, setResignDate] = useState(toLocalDateString());
  const [returnDate, setReturnDate] = useState('');
  const [showReactivateModal, setShowReactivateModal] = useState(false);
  // -- REMARKS STATE --
  const [newRemarkText, setNewRemarkText] = useState('');
  const [editingRemarkId, setEditingRemarkId] = useState<string | null>(null);
  const [editingRemarkText, setEditingRemarkText] = useState('');
  // -- SERVER FILES STATE --
  const [serverFiles, setServerFiles] = useState<string[]>([]);
  const [showServerFilesModal, setShowServerFilesModal] = useState(false);
  // -- PROJECT HISTORY STATE --
  const [showAddProjectHistoryModal, setShowAddProjectHistoryModal] = useState(false);
  const [newProjectHistory, setNewProjectHistory] = useState<Partial<ProjectHistoryRecord>>({});
  const profileDirty = !!basicChanges && Object.entries(basicChanges).some(([key, value]) => formData[key as keyof Employee] !== value);
  const remarkDirty = !!newRemarkText || (editingRemarkId !== null && editingRemarkText !== formData.remarks.find(r => r.id === editingRemarkId)?.content);
  const detailDirty = profileDirty || remarkDirty || showAddLeaveModal || showAddOTModal || showAddContractModal ||
    showAddSalaryModal || showAddEvaluationModal || showResignModal || showReactivateModal || showAddProjectHistoryModal;
  useEffect(() => {
    onDirtyChange?.(detailDirty);
    return () => onDirtyChange?.(false);
  }, [detailDirty, onDirtyChange]);
  useUnloadGuard(profileDirty || remarkDirty);
  const closeDrawer = () => { if ((!profileDirty && !remarkDirty) || confirmDiscard()) onClose(); };
  const isAdmin = role === Role.ADMIN;
  const isReadOnly = role === Role.VIEWER;
  const handleSaveBasic = () => {
    if (isReadOnly || !basicChanges) return;
    const next = { ...formData, ...basicChanges };
    if (!next.fullName.trim()) { alert("Please enter the employee’s full name."); return; }
    if (!Number.isFinite(next.annualLeaveEntitlement) || next.annualLeaveEntitlement < 0) { alert("Enter a non-negative annual leave entitlement."); return; }
    if (next.status === EmployeeStatus.RESIGNED && (!next.resignationDate || (next.joiningDate && next.resignationDate < next.joiningDate))) { alert("Resignation date must be on or after joining date."); return; }
    if (next.status === EmployeeStatus.ACTIVE) next.resignationDate = '';
    void onUpdate(next).then(ok => { if (ok) setBasicChanges(null); });
  };
  const handleChange = <F extends keyof Employee>(field: F, value: Employee[F]) => {
    setBasicChanges(previous => ({ ...previous, [field]: value }));
  };
  const draft = { ...formData, ...basicChanges };
  const getCurrentSalary = () => {
    if (formData.salaryHistory.length === 0) return null;
    // Later list entries win ties for legacy imports that already contain duplicate dates.
    return formData.salaryHistory.reduce<SalaryRecord | null>((current, item) =>
      item.effectiveDate <= toLocalDateString() && (!current || item.effectiveDate >= current.effectiveDate) ? item : current, null);
  };
  // --- Handlers for Sub-records ---
  const handleDeleteItem = (arrayField: keyof Employee, id: string) => {
    if (isReadOnly || (!isAdmin && (arrayField === 'salaryHistory' || arrayField === 'evaluations'))) return;
    if (!window.confirm("Are you sure you want to delete this record?")) return;
    const updatedList = (formData[arrayField] as Array<{ id: string }>).filter(item => item.id !== id);
    const updatedEmployee = { ...formData, [arrayField]: updatedList };
    void onUpdate(updatedEmployee);
  };
  // Remarks Logic
  const handleAddRemark = () => {
    if (isReadOnly) return;
    if (!newRemarkText.trim()) return;
    const newRemark: RemarkRecord = {
      id: Date.now().toString(),
      date: toLocalDateString(),
      content: newRemarkText,
      updatedAt: ''
    };
    const updatedEmployee = { ...formData, remarks: [newRemark, ...formData.remarks] };
    void onUpdate(updatedEmployee).then(ok => { if (ok) setNewRemarkText(''); });
  };
  const handleEditRemark = (id: string) => {
    if (isReadOnly) return;
    const remark = formData.remarks.find(r => r.id === id);
    if (remark) {
      setEditingRemarkId(id);
      setEditingRemarkText(remark.content);
    }
  };
  const handleSaveEditedRemark = (id: string) => {
    if (isReadOnly) return;
    const updatedRemarks = formData.remarks.map(r =>
      r.id === id ? { ...r, content: editingRemarkText, updatedAt: toLocalDateString() } : r
    );
    const updatedEmployee = { ...formData, remarks: updatedRemarks };
    void onUpdate(updatedEmployee).then(ok => { if (ok) setEditingRemarkId(null); });
  };
  const handleDeleteRemark = (id: string) => {
    if (isReadOnly) return;
    if (!window.confirm("Delete this remark?")) return;
    const updatedRemarks = formData.remarks.filter(r => r.id !== id);
    const updatedEmployee = { ...formData, remarks: updatedRemarks };
    void onUpdate(updatedEmployee);
  };
  // Contract Logic
  const handleAddContract = () => {
    if (isReadOnly) return;
    if (!newContract.startDate || !newContract.endDate || newContract.endDate < newContract.startDate || !newContract.type?.trim()) {
      alert("Enter a contract type and a date range with the end on or after the start.");
      return;
    }
    const record: ContractRecord = {
      id: Date.now().toString(),
      startDate: newContract.startDate,
      endDate: newContract.endDate,
      type: newContract.type,
      documentUrl: ''
    };
    const updatedEmployee = { ...formData, contracts: [...formData.contracts, record] };
    void onUpdate(updatedEmployee).then(ok => { if (!ok) return; setShowAddContractModal(false); setNewContract({ type: 'Local' }); });
  };
  // Salary Logic
  const handleAddSalary = () => {
    if (!isAdmin) return;
    if (!newSalary.effectiveDate || newSalary.amount === undefined || !Number.isFinite(newSalary.amount) || newSalary.amount < 0 || !newSalary.currency?.trim()) {
      alert("Enter an effective date, currency and non-negative salary amount.");
      return;
    }
    if (formData.salaryHistory.some(item => item.effectiveDate === newSalary.effectiveDate)) { alert("A salary record already exists on that date."); return; }
    const record: SalaryRecord = {
      id: Date.now().toString(),
      effectiveDate: newSalary.effectiveDate,
      amount: Number(newSalary.amount),
      currency: newSalary.currency.trim(),
      changeReason: newSalary.changeReason || ''
    };
    const updatedEmployee = { ...formData, salaryHistory: [...formData.salaryHistory, record] };
    void onUpdate(updatedEmployee).then(ok => { if (!ok) return; setShowAddSalaryModal(false); setNewSalary({ currency: 'RMB', changeReason: 'Annual Adjustment' }); });
  };
  // Evaluation Logic
  const handleAddEvaluation = () => {
    if (!isAdmin) return;
    if (!newEvaluation.year || newEvaluation.score === undefined || !Number.isFinite(newEvaluation.score) || newEvaluation.score < 0 || newEvaluation.score > 100 || !Number.isInteger(newEvaluation.year) || newEvaluation.year < 1 || newEvaluation.year > 9999 || !newEvaluation.evaluator?.trim()) {
      alert("Enter a year, a score from 0 to 100 and an evaluator name.");
      return;
    }
    const record: EvaluationRecord = {
      id: Date.now().toString(),
      year: Number(newEvaluation.year),
      score: Number(newEvaluation.score),
      evaluator: newEvaluation.evaluator!,
      comments: newEvaluation.comments || ''
    };
    const updatedEmployee = { ...formData, evaluations: [...formData.evaluations, record] };
    void onUpdate(updatedEmployee).then(ok => { if (!ok) return; setShowAddEvaluationModal(false); setNewEvaluation({ score: 80, year: new Date().getFullYear() }); });
  };
  // Leave Logic
  const handleAddLeave = () => {
    if (isReadOnly) return;
    if (!newLeave.startDate || !newLeave.endDate || newLeave.endDate < newLeave.startDate || !newLeave.type) {
      alert("Enter a leave type and an end date on or after the start.");
      return;
    }
    if (!employmentRangeIsActive(formData, newLeave.startDate, newLeave.endDate)) { alert("Leave must be within the employment period."); return; }
    if (formData.leaves.some(leave => leave.status === 'Approved' && leave.startDate <= newLeave.endDate! && newLeave.startDate! <= leave.endDate)) { alert("There is already approved leave in this period."); return; }
    const start = new Date(newLeave.startDate);
    const end = new Date(newLeave.endDate);
    const diffTime = end.getTime() - start.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
    const record: LeaveRecord = {
      id: Date.now().toString(),
      type: newLeave.type ?? 'Annual',
      startDate: newLeave.startDate,
      endDate: newLeave.endDate,
      days: diffDays,
      status: 'Approved'
    };
    const updatedEmployee = { ...formData, leaves: [...formData.leaves, record] };
    void onUpdate(updatedEmployee).then(ok => { if (!ok) return; setShowAddLeaveModal(false); setNewLeave({ type: 'Annual', status: 'Approved' }); });
  };
  // OT Logic
  const handleAddOT = () => {
    if (isReadOnly) return;
    if (!newOT.date || newOT.days === undefined || isNaN(newOT.days)) {
      alert("Please fill in Date and Duration for the Overtime.");
      return;
    }
    if (!employmentRangeIsActive(formData, newOT.date, newOT.date)) { alert("Overtime must be within the employment period."); return; }
    if (formData.overtime.filter(item => item.date === newOT.date && item.status === 'Approved').reduce((sum, item) => sum + item.days, 0) + newOT.days > 1) { alert("Approved overtime cannot exceed one day per date."); return; }
    const record: OvertimeRecord = {
      id: Date.now().toString(),
      date: newOT.date,
      days: Number(newOT.days),
      reason: newOT.reason || '',
      status: 'Approved'
    };
    const updatedEmployee = { ...formData, overtime: [...formData.overtime, record] };
    void onUpdate(updatedEmployee).then(ok => { if (!ok) return; setShowAddOTModal(false); setNewOT({ days: 0.5, status: 'Approved' }); });
  };
  // Project History Logic
  const handleAddProjectHistory = () => {
    if (isReadOnly) return;
    if (!newProjectHistory.projectId?.trim() || !newProjectHistory.startDate || (newProjectHistory.endDate && newProjectHistory.endDate < newProjectHistory.startDate)) {
      alert("Enter the project ID and dates in chronological order.");
      return;
    }
    const record: ProjectHistoryRecord = {
      id: Date.now().toString(),
      projectId: newProjectHistory.projectId,
      startDate: newProjectHistory.startDate,
      endDate: newProjectHistory.endDate || '',
      notes: newProjectHistory.notes || '',
    };
    const updatedEmployee = { ...formData, projectHistory: [...formData.projectHistory, record] };
    void onUpdate(updatedEmployee).then(ok => { if (!ok) return; setShowAddProjectHistoryModal(false); setNewProjectHistory({}); });
  };
  // ---- dossier helpers -------------------------------------------------
  const [revealIds, setRevealIds] = useState(false);
  const today = toLocalDateString();
  const initials = (formData.fullName || '?').split(' ').map(n => n[0]).slice(0, 2).join('');
  const lastContract = formData.contracts.length > 0
    ? [...formData.contracts].sort((a, b) => a.endDate.localeCompare(b.endDate))[formData.contracts.length - 1]
    : null;
  const daysBetween = (a: string, b: string) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000);
  const contractDaysLeft = lastContract ? daysBetween(today, lastContract.endDate) : null;
  const contractTone = contractDaysLeft === null ? 'warn' : contractDaysLeft < 0 ? 'bad' : contractDaysLeft <= 60 ? 'warn' : 'ok';
  const tenure = (() => {
    const start = formData.employmentBreaks?.at(-1)?.returnDate || formData.joiningDate;
    if (!start) return '—';
    const end = formData.status === EmployeeStatus.RESIGNED && formData.resignationDate ? formData.resignationDate : today;
    const months = Math.max(0, (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12
      + Number(end.slice(5, 7)) - Number(start.slice(5, 7)) - Number(end.slice(8) < start.slice(8)));
    const y = Math.floor(months / 12), m = months % 12;
    return y > 0 ? `${y}y ${m}m` : `${m}m`;
  })();
  const age = formData.birthday && formData.birthday <= today
    ? Number(today.slice(0, 4)) - Number(formData.birthday.slice(0, 4)) - Number(today.slice(5) < formData.birthday.slice(5)) : null;
  const entitlement = formData.annualLeaveEntitlement ?? 12;
  const balance = leaveBalance ?? entitlement;
  const usedRatio = entitlement > 0 ? Math.min(1, Math.max(0, (entitlement - balance) / entitlement)) : 0;
  const mask = (v?: string) => !v ? '—' : (revealIds && !isReadOnly) ? v : v.length <= 4 ? '••••' : `${'•'.repeat(Math.max(4, v.length - 4))}${v.slice(-4)}`;
  const copy = (v?: string) => { if (v) navigator.clipboard?.writeText(v).catch(() => undefined); };
  const timeline = [
    ...(formData.employmentBreaks ?? []).flatMap(b => [{ date: b.lastDay, title: 'Resigned', meta: '', tone: 'bad' }, { date: b.returnDate, title: 'Re-employed', meta: '', tone: 'ok' }]),
    ...(formData.joiningDate ? [{ date: formData.joiningDate, title: 'Joined', meta: formData.projectId, tone: 'ok' }] : []),
    ...formData.contracts.map(c => ({ date: c.startDate, title: `${c.type} contract`, meta: `${c.startDate} → ${c.endDate}`, tone: 'info' })),
    ...formData.projectHistory.map(h => ({ date: h.startDate, title: h.projectId, meta: h.endDate ? `until ${h.endDate}` : 'current project', tone: 'plain' })),
    ...(formData.resignationDate ? [{ date: formData.resignationDate, title: 'Resigned', meta: '', tone: 'bad' }] : []),
  ].sort((a, b) => b.date.localeCompare(a.date));
  return (
    <div className="drawerOverlay" onClick={closeDrawer}>
      <div
        className="detailSheet dx-sheet"
        onClick={e => e.stopPropagation()}
      >
        <button onClick={closeDrawer} className="dx-close" aria-label="Close employee detail"><X /></button>
        {/* Profile rail */}
        <aside className="dx-rail">
          <p className="hr-kicker">Employee dossier</p>
          <div className="dx-id">
            <span className="dx-avatar">
              {initials}
              {safeAvatar(formData.photoUrl) && <img src={safeAvatar(formData.photoUrl)} alt="" onError={(e) => { e.currentTarget.hidden = true; }} />}
            </span>
            <div style={{ minWidth: 0 }}>
              <h2 className="dx-name">{formData.fullName}</h2>
              <p className="dx-role">{formData.position}</p>
            </div>
          </div>
          <div className="hr-tags">
            <span className={`hr-tag ${formData.status === EmployeeStatus.ACTIVE ? 'ok' : 'bad'}`}><i className="dx-dot" />{formData.status}</span>
            <span className="hr-tag" style={{ fontFamily: 'var(--hr-mono)' }}>{formData.id}</span>
            {formData.projectId && <span className="hr-tag info"><Briefcase />{formData.projectId}</span>}
          </div>
          <div className="dx-stats">
            <div className="dx-stat">
              <span>{formData.employmentBreaks?.length ? 'Current stint' : 'Tenure'}</span>
              <strong>{tenure}</strong>
            </div>
            <div className="dx-stat">
              <span>Contract</span>
              <strong className={`tone-${contractTone}`}>
                {contractDaysLeft === null ? 'None' : contractDaysLeft < 0 ? 'Expired' : `${contractDaysLeft}d`}
              </strong>
              <em>{lastContract ? lastContract.endDate : 'no record'}</em>
            </div>
            <div className="dx-stat dx-leave">
              <span>Annual leave</span>
              <div className="dx-ring" style={{ ['--p' as string]: usedRatio } as React.CSSProperties}>
                <svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15.5" /><circle cx="18" cy="18" r="15.5" className="arc" /></svg>
                <b>{balance}</b>
              </div>
              <em>of {entitlement} days left</em>
            </div>
            {isAdmin && (
              <div className="dx-stat">
                <span>Salary</span>
                <strong className="dx-blur" tabIndex={0}>{getCurrentSalary() ? `${getCurrentSalary()!.currency} ${getCurrentSalary()!.amount.toLocaleString()}` : '—'}</strong>
                <em>hover to show</em>
              </div>
            )}
          </div>
          <div className="dx-contact">
            {formData.email && <button type="button" onClick={() => copy(formData.email)} title="Copy"><Mail /><span>{formData.email}</span><Copy className="dx-copy" /></button>}
            {formData.phone && <button type="button" onClick={() => copy(formData.phone)} title="Copy"><Phone /><span>{formData.phone}</span><Copy className="dx-copy" /></button>}
            {formData.address && <div><MapPin /><span>{formData.address}</span></div>}
          </div>
          {lastChanged && <p className="hr-kpi-empty">Last changed {lastChanged}</p>}
          {!isReadOnly && (
            <div className="dx-rail-actions">
              {formData.status === EmployeeStatus.RESIGNED && onReactivate && (
                <button onClick={() => { setReturnDate(''); setShowReactivateModal(true); }} className="hr-btn ghost"><UserPlus /> Re-employ</button>
              )}
              {formData.status === EmployeeStatus.ACTIVE && onResign && (
                <button onClick={() => { setResignDate(toLocalDateString()); setShowResignModal(true); }} className="hr-btn ghost"><UserMinus /> Resign</button>
              )}
              {onDelete && <button
                onClick={() => { if (window.confirm('Are you sure you want to DELETE this employee? This cannot be undone.')) onDelete(); }}
                className="dx-danger"
              >
                <Trash2 /> Delete record
              </button>}
            </div>
          )}
        </aside>
        <section className="dx-main">
        {/* Tab Navigation */}
        <nav className="dx-tabs">
          {([
            { id: 'basic', label: 'Overview', icon: User },
            { id: 'contract', label: 'Contracts', icon: FileText },
            { id: 'salary', label: 'Salary', icon: DollarSign, restricted: !isAdmin },
            { id: 'hr', label: 'Performance', icon: Star, restricted: !isAdmin },
            { id: 'leave', label: 'Attendance', icon: Clock },
            { id: 'projects', label: 'Projects', icon: Briefcase },
          ] satisfies Array<{ id: DetailTab; label: string; icon: ComponentType; restricted?: boolean }>).map(tab => (
            !tab.restricted && (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                aria-current={activeTab === tab.id ? 'page' : undefined}
              >
                <tab.icon />
                {tab.label}
              </button>
            )
          ))}
        </nav>
        {/* Content Area */}
        <div className="dx-body custom-scrollbar">
          {/* BASIC INFO */}
          {activeTab === 'basic' && (
            <div className="dx-pane" key="basic">
              <div className="dx-pane-head">
                <h3>Profile</h3>
                {!isReadOnly && (
                  !isEditingBasic ? (
                    <button onClick={() => setBasicChanges({})} className="hr-btn ghost dx-sm"><Edit2 /> Edit profile</button>
                  ) : (
                    <div className="flex gap-2">
                      <button onClick={() => setBasicChanges(null)} className="hr-btn ghost dx-sm">Cancel</button>
                      <button onClick={handleSaveBasic} className="hr-btn dx-sm"><Save /> Save</button>
                    </div>
                  )
                )}
              </div>
              {isEditingBasic ? (
                <div className="hr-card dx-block">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
                      <>
                        <div className="col-span-1">
                          <label className="fieldLabel" htmlFor={`${formId}-1-fullname`}>Full Name</label>
                          <input id={`${formId}-1-fullname`} type="text" className="nbins-input" value={draft.fullName} onChange={e => handleChange('fullName', e.target.value)} />
                        </div>
                        <div className="col-span-1">
                          <label className="fieldLabel" htmlFor={`${formId}-2-companyemail`}>Company Email</label>
                          <input id={`${formId}-2-companyemail`} type="email" className="nbins-input" value={draft.email} onChange={e => handleChange('email', e.target.value)} placeholder="username@pgnewbuilding.com" />
                        </div>
                        <div className="col-span-1">
                          <label className="fieldLabel" htmlFor={`${formId}-3-personalemail`}>Personal Email</label>
                          <input id={`${formId}-3-personalemail`} type="email" className="nbins-input" value={draft.personalEmail || ''} onChange={e => handleChange('personalEmail', e.target.value)} placeholder="example@gmail.com" />
                        </div>
                        <div className="col-span-1">
                          <label className="fieldLabel" htmlFor={`${formId}-4-phone`}>Phone</label>
                          <input id={`${formId}-4-phone`} type="text" className="nbins-input" value={draft.phone} onChange={e => handleChange('phone', e.target.value)} />
                        </div>
                        <div className="col-span-1">
                          <label className="fieldLabel" htmlFor={`${formId}-5-birthday`}>Birthday</label>
                          <input id={`${formId}-5-birthday`} type="date" className="nbins-input" value={draft.birthday} onChange={e => handleChange('birthday', e.target.value)} />
                        </div>
                        <div className="col-span-1">
                          <label className="fieldLabel" htmlFor={`${formId}-6-department`}>Department</label>
                          <select id={`${formId}-6-department`} className="nbins-select" value={draft.department} onChange={e => handleChange('department', e.target.value)}>
                            {[...new Set([draft.department, ...DEPARTMENT_OPTIONS].filter(Boolean))].map(d => <option key={d} value={d}>{d}</option>)}
                          </select>
                        </div>
                        <div className="col-span-1">
                          <label className="fieldLabel" htmlFor={`${formId}-7-position`}>Position</label>
                          <select id={`${formId}-7-position`} className="nbins-select" value={draft.position} onChange={e => handleChange('position', e.target.value)}>
                            {[...new Set([draft.position, ...POSITION_OPTIONS].filter(Boolean))].map(p => <option key={p} value={p}>{p}</option>)}
                          </select>
                        </div>
                        <div className="col-span-1">
                          <label className="fieldLabel" htmlFor={`${formId}-8-project`}>Project</label>
                          <input id={`${formId}-8-project`} type="text" className="nbins-input" value={draft.projectId} onChange={e => handleChange('projectId', e.target.value)} />
                        </div>
                        <div className="col-span-1">
                          <label className="fieldLabel" htmlFor={`${formId}-9-status`}>Status</label>
                          <select id={`${formId}-9-status`} className="nbins-select" value={draft.status} disabled={formData.status === EmployeeStatus.RESIGNED} title={formData.status === EmployeeStatus.RESIGNED ? 'Use Re-employ to record the return date or correct a resignation.' : undefined} onChange={e => handleChange('status', e.target.value as Employee['status'])}>
                            {Object.values(EmployeeStatus).map(s => <option key={s} value={s}>{s}</option>)}
                          </select>
                        </div>
                        <div className="col-span-1">
                          <label className="fieldLabel" htmlFor={`${formId}-10-joiningdate`}>Joining Date</label>
                          <input id={`${formId}-10-joiningdate`} type="date" className="nbins-input" value={draft.joiningDate || '2022-01-01'} onChange={e => handleChange('joiningDate', e.target.value)} />
                        </div>
                        {isEditingBasic && draft.status === EmployeeStatus.RESIGNED && (
                          <div className="col-span-1">
                            <label className="fieldLabel" htmlFor={`${formId}-11-resignationdate`}>Resignation Date</label>
                            <input id={`${formId}-11-resignationdate`} type="date" className="nbins-input" value={draft.resignationDate || ''} onChange={e => handleChange('resignationDate', e.target.value)} />
                          </div>
                        )}
                        <div className="col-span-1">
                          <label className="fieldLabel" htmlFor={`${formId}-12-nationalidnumber`}>National ID Number</label>
                          <input id={`${formId}-12-nationalidnumber`} type="text" className="nbins-input" value={draft.idNumber || ''} onChange={e => handleChange('idNumber', e.target.value)} placeholder="National ID Number" />
                        </div>
                        <div className="col-span-1">
                          <label className="fieldLabel" htmlFor={`${formId}-13-passportnumber`}>Passport Number</label>
                          <input id={`${formId}-13-passportnumber`} type="text" className="nbins-input" value={draft.passport || ''} onChange={e => handleChange('passport', e.target.value)} placeholder="Passport Number" />
                        </div>
                        <div className="col-span-1">
                          <label className="fieldLabel" htmlFor={`${formId}-14-address`}>Address</label>
                          <input id={`${formId}-14-address`} type="text" className="nbins-input" value={draft.address || ''} onChange={e => handleChange('address', e.target.value)} placeholder="Home address" />
                        </div>
                        <div className="col-span-1">
                          <label className="fieldLabel" htmlFor={`${formId}-15-doorcardnumber`}>Door Card Number</label>
                          <input id={`${formId}-15-doorcardnumber`} type="text" className="nbins-input" value={draft.doorCardNumber || ''} onChange={e => handleChange('doorCardNumber', e.target.value)} placeholder="Card ID" />
                        </div>
                          <div className="col-span-1">
                            <label className="fieldLabel" htmlFor={`${formId}-16-annualleaveentitlementdays`}>Annual Leave Entitlement (Days)</label>
                            <input id={`${formId}-16-annualleaveentitlementdays`} type="number" className="nbins-input" value={Number.isFinite(draft.annualLeaveEntitlement) ? draft.annualLeaveEntitlement : ''} onChange={e => handleChange('annualLeaveEntitlement', e.target.valueAsNumber)} />
                          </div>
                          <div className="col-span-1">
                            <label className="fieldLabel" htmlFor={`${formId}-38-photourl`}>Photo URL</label>
                            <input id={`${formId}-38-photourl`} type="text" className="nbins-input" value={draft.photoUrl || ''} onChange={e => handleChange('photoUrl', e.target.value)} placeholder="/photos/name.jpg" />
                          </div>
                          <div className="col-span-1">
                            <label className="fieldLabel" htmlFor={`${formId}-39-resumeurl`}>Résumé link</label>
                            <input id={`${formId}-39-resumeurl`} type="text" className="nbins-input" value={draft.resumeUrl || ''} onChange={e => handleChange('resumeUrl', e.target.value)} placeholder="Upload below, or paste an https:// link" />
                          </div>
                      </>
                  </div>
                </div>
              ) : (
                <div className="dx-grid">
                  <article className="hr-card hr-lift dx-block" style={{ ['--i' as string]: 0 } as React.CSSProperties}>
                    <header><Briefcase /><h4>Work</h4></header>
                    <Fact label="Department">{formData.department}</Fact>
                    <Fact label="Position">{formData.position}</Fact>
                    <Fact label="Project">{formData.projectId}</Fact>
                    <Fact label="Joined">{formData.joiningDate}</Fact>
                    <Fact label="Door card"><span style={{ fontFamily: 'var(--hr-mono)' }}>{formData.doorCardNumber}</span></Fact>
                    {formData.status === EmployeeStatus.RESIGNED && <Fact label="Resigned">{formData.resignationDate}</Fact>}
                  </article>
                  <article className="hr-card hr-lift dx-block" style={{ ['--i' as string]: 1 } as React.CSSProperties}>
                    <header><User /><h4>Personal</h4></header>
                    <Fact label="Birthday">{formData.birthday}{age !== null && <em className="dx-sub">{age} yrs</em>}</Fact>
                    <Fact label="Personal email">{formData.personalEmail}</Fact>
                    <Fact label="Phone">{formData.phone}</Fact>
                    <Fact label="Address">{formData.address}</Fact>
                  </article>
                  <article className="hr-card hr-lift dx-block" style={{ ['--i' as string]: 2 } as React.CSSProperties}>
                    <header>
                      <IdCard /><h4>Identity</h4>
                      {!isReadOnly && <button type="button" className="dx-reveal" onClick={() => setRevealIds(v => !v)}>
                        {revealIds ? <EyeOff /> : <Eye />}{revealIds ? 'Hide' : 'Reveal'}
                      </button>}
                    </header>
                    <Fact label="National ID"><span style={{ fontFamily: 'var(--hr-mono)' }}>{mask(formData.idNumber)}</span></Fact>
                    <Fact label="Passport"><span style={{ fontFamily: 'var(--hr-mono)' }}>{mask(formData.passport)}</span></Fact>
                    <Fact label="Leave entitlement">{entitlement} days / year</Fact>
                  </article>
                  <article className="hr-card hr-lift dx-block" style={{ ['--i' as string]: 3 } as React.CSSProperties}>
                    <header><TrendingUp /><h4>Timeline</h4></header>
                    {timeline.length === 0 ? <p className="hr-kpi-empty">No history yet.</p> : (
                      <ol className="dx-timeline">
                        {timeline.slice(0, 6).map((t, i) => (
                          <li key={i} className={`tone-${t.tone}`}>
                            <time>{t.date}</time>
                            <strong>{t.title}</strong>
                            {t.meta && <span>{t.meta}</span>}
                          </li>
                        ))}
                      </ol>
                    )}
                  </article>
                </div>
              )}
              <div className="dx-pane-head" style={{ marginTop: 28 }}><h3>Notes</h3></div>
              <div className="hr-card dx-block dx-notes">
              {/* Remarks Section */}
              <div className="noteStream">

                <div className="space-y-3 mb-4 max-h-60 overflow-y-auto pr-1">
                  {formData.remarks.length === 0 && <p className="text-sm text-slate-400 italic">No notes added.</p>}
                  {formData.remarks.map(remark => (
                    <div key={remark.id} className="noteCard group relative">
                      <div className="flex justify-between items-start mb-1">
                        <span className="text-xs font-bold text-slate-500">{remark.date} {remark.updatedAt ? '(edited)' : ''}</span>
                        {!isReadOnly && (
                          <div className="hidden group-hover:flex gap-2">
                            <button onClick={() => handleEditRemark(remark.id)} className="text-slate-400 hover:text-teal-600 transition-colors"><Edit2 className="w-3 h-3" /></button>
                            <button onClick={() => handleDeleteRemark(remark.id)} className="text-slate-400 hover:text-red-600 transition-colors"><Trash2 className="w-3 h-3" /></button>
                          </div>
                        )}
                      </div>
                      {editingRemarkId === remark.id ? (
                        <div className="flex gap-2 items-start mt-2">
                          <textarea
                            className="nbins-textarea flex-1"
                            rows={3}
                            value={editingRemarkText}
                            onChange={(e) => setEditingRemarkText(e.target.value)}
                          />
                          <button onClick={() => handleSaveEditedRemark(remark.id)} className="p-2 bg-teal-600 text-white rounded-full hover:bg-teal-700 transition-colors"><Check className="w-4 h-4" /></button>
                          <button onClick={() => setEditingRemarkId(null)} className="p-2 bg-slate-200 text-slate-600 rounded-full hover:bg-slate-300 transition-colors"><X className="w-4 h-4" /></button>
                        </div>
                      ) : (
                        <p className="text-sm text-slate-700 whitespace-pre-wrap">{remark.content}</p>
                      )}
                    </div>
                  ))}
                </div>
                {!isReadOnly && (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Add a new remark..."
                      className="nbins-input flex-1"
                      value={newRemarkText}
                      onChange={e => setNewRemarkText(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) handleAddRemark() }}
                    />
                    <button onClick={handleAddRemark} className="nbins-button">Add</button>
                  </div>
                )}
              </div>
              </div>
              <div className="dx-pane-head" style={{ marginTop: 28 }}><h3>Résumé</h3></div>
              <div className="dx-resume">
              {/* RESUME SECTION */}
              <div className="">
                <div className="softPanel flex items-center gap-4 rounded-2xl">
                  {formData.resumeUrl ? (
                    <div className="flex items-center gap-4 flex-1">
                      <div className="p-3 bg-teal-50 rounded-2xl text-teal-600">
                        <FileText className="w-6 h-6" />
                      </div>
                      <div>
                        <p className="text-sm font-bold text-slate-800">Resume Validated</p>
                        <button type="button" disabled={!onDownloadResume} onClick={() => downloadResume(formData.resumeUrl!)}
                          className="text-xs text-teal-600 hover:underline flex items-center gap-1 mt-1">
                          Download document <Globe className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="text-sm text-slate-400 italic flex-1">No resume uploaded.</div>
                  )}
                  {onUploadResume && !isReadOnly && (
                    <div className="flex items-center gap-2">
                      {onScanFiles && (
                        <button
                          onClick={async () => {
                            if (!onScanFiles) return;
                            let files: string[];
                            try { files = await onScanFiles(formData.id); }
                            catch { alert("Could not check the server. Check the connection and try again."); return; }
                            if (live.current?.id !== formData.id || live.current.role !== role) return;
                            if (files.length > 0) {
                              setServerFiles(files);
                              setShowServerFilesModal(true);
                            } else {
                              alert("No files found on server for this ID.");
                            }
                          }}
                          className="nbins-button ghost text-sm"
                          title="Search server for files with this ID"
                        >
                          <RefreshCw className="w-4 h-4" /> Check Server
                        </button>
                      )}
                      <div className="relative">
                        <input
                          type="file"
                          id="resume-upload"
                          className="hidden"
                          accept=".pdf,.doc,.docx"
                          onChange={async (e) => {
                            const input = e.currentTarget;
                            const file = input.files?.[0];
                            input.value = '';
                            if (file) {
                              try {
                                const url = await onUploadResume(file);
                                if (live.current?.id !== formData.id || live.current.role !== role) return;
                                const updated = { ...live.current.data, resumeUrl: url };
                                if (await onUpdate(updated)) alert("Resume uploaded successfully!");
                              } catch {
                                alert("Could not upload the résumé. Check the connection and try again.");
                              }
                            }
                          }}
                        />
                        <label
                          htmlFor="resume-upload"
                          className="nbins-button cursor-pointer text-sm"
                        >
                          <Upload className="w-4 h-4" /> Upload CV
                        </label>
                      </div>
                    </div>
                  )}
                </div>
              </div>
              </div>
            </div>
          )}
          {/* CONTRACTS */}
          {activeTab === 'contract' && (
            <div className="space-y-6">
              <SectionHeader title="Contract History" icon={Briefcase} action={!isReadOnly && <button onClick={() => { setNewContract({ type: 'Local', startDate: toLocalDateString(), endDate: toLocalDateString() }); setShowAddContractModal(true); }} className="textAction"><Plus className="w-3 h-3" /> Add</button>} />
              {formData.contracts.length === 0 && <div className="emptyState compact"><p>No contract records found.</p></div>}
              <div className="recordList">
                {formData.contracts.map((contract) => (
                  <div key={contract.id} className="recordCard group relative">
                    <div className="flex justify-between items-start mb-2">
                      <span className="font-bold text-slate-800">{contract.type} Contract</span>
                      <div className="flex gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                        {!isReadOnly && <button onClick={() => handleDeleteItem('contracts', contract.id)} className="text-slate-400 hover:text-red-600 transition-colors"><Trash2 className="w-3 h-3" /></button>}
                      </div>
                    </div>
                    <div className="flex gap-8 text-sm text-slate-600">
                      <div>
                        <span className="block text-xs text-slate-400">Start Date</span>
                        {contract.startDate}
                      </div>
                      <div>
                        <span className="block text-xs text-slate-400">End Date</span>
                        {contract.endDate}
                      </div>
                      <div>
                        <span className="block text-xs text-slate-400">Duration</span>
                        {daysBetween(contract.startDate, contract.endDate) + 1} calendar day(s)
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {/* SALARY - ADMIN ONLY */}
          {activeTab === 'salary' && isAdmin && (
            <div className="space-y-6">
              <div className="alertBanner danger mb-4">
                <AlertTriangle className="w-4 h-4" />
                <span>Confidential Area: Validated Access Only</span>
              </div>
              {/* Current Salary Card */}
              {getCurrentSalary() && (
                <div className="metricHero">
                  <h3 style={{ color: 'rgba(240,253,250,0.82)' }} className="text-sm font-medium mb-1 uppercase tracking-wider">Current Monthly Salary</h3>
                  <div className="metricHeroValue">
                    <strong>{getCurrentSalary()?.currency}</strong>
                    <strong>{getCurrentSalary()?.amount.toLocaleString()}</strong>
                  </div>
                  <div className="mt-4 flex items-center gap-2 text-sm" style={{ color: 'rgba(240,253,250,0.8)' }}>
                    <TrendingUp className="w-4 h-4" />
                    <span>Effective from {getCurrentSalary()?.effectiveDate}</span>
                  </div>
                </div>
              )}
              <SectionHeader title="Salary History" icon={DollarSign} action={<button onClick={() => { setNewSalary({ currency: 'RMB', changeReason: 'Annual Adjustment', effectiveDate: toLocalDateString() }); setShowAddSalaryModal(true); }} className="textAction"><Plus className="w-3 h-3" /> Add Record</button>} />
              <div className="tableWrap">
                <table className="w-full text-left modern-table">
                  <thead>
                    <tr>
                      <th className="p-3">Effective Date</th>
                      <th className="p-3">Amount</th>
                      <th className="p-3">Reason</th>
                      <th className="p-3 text-right"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...formData.salaryHistory].sort((a, b) => new Date(b.effectiveDate).getTime() - new Date(a.effectiveDate).getTime()).map(salary => (
                      <tr key={salary.id}>
                        <td className="p-3 text-sm text-slate-700">{salary.effectiveDate}</td>
                        <td className="p-3 text-sm font-bold text-slate-800">{salary.currency} {salary.amount.toLocaleString()}</td>
                        <td className="p-3 text-sm text-slate-500">{salary.changeReason}</td>
                        <td className="p-3 text-right text-sm">
                          <button onClick={() => handleDeleteItem('salaryHistory', salary.id)} className="text-slate-400 hover:text-red-600 transition-colors"><Trash2 className="w-4 h-4" /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {/* HR / EVALUATIONS - ADMIN ONLY */}
          {activeTab === 'hr' && isAdmin && (
            <div className="space-y-6">
              <SectionHeader title="Annual Evaluations" icon={Star} action={<button onClick={() => { setNewEvaluation({ score: 80, year: new Date().getFullYear() }); setShowAddEvaluationModal(true); }} className="textAction"><Plus className="w-3 h-3" /> Add Evaluation</button>} />
              <div className="recordList">
                {formData.evaluations.map(ev => (
                  <div key={ev.id} className="recordCard group relative">
                    <div className="absolute top-4 right-4 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button onClick={() => handleDeleteItem('evaluations', ev.id)} className="text-slate-400 hover:text-red-600 transition-colors"><Trash2 className="w-4 h-4" /></button>
                    </div>
                    <div className="flex items-center gap-4 mb-2">
                      <div className={`w-12 h-12 rounded-full flex items-center justify-center text-white font-bold text-lg ${ev.score >= 90 ? 'bg-teal-600' : ev.score >= 70 ? 'bg-teal-500' : 'bg-orange-500'}`}>
                        {ev.score}
                      </div>
                      <div>
                        <h4 className="font-bold text-slate-800">{ev.year} Annual Review</h4>
                        <p className="text-xs text-slate-500">Evaluator: {ev.evaluator}</p>
                      </div>
                    </div>
                    <p className="text-sm text-slate-600 italic bg-slate-50 p-3 rounded-xl">{ev.comments}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
          {/* ATTENDANCE / LEAVE */}
          {activeTab === 'leave' && (
            <div className="space-y-8 animate-fade-in">
              {/* Leaves */}
              <div>
                <SectionHeader title="Leave History" icon={Clock} action={!isReadOnly && <button onClick={() => { setNewLeave({ type: 'Annual', status: 'Approved', startDate: toLocalDateString(), endDate: toLocalDateString() }); setShowAddLeaveModal(true); }} className="textAction"><Plus className="w-3 h-3" /> Apply Leave</button>} />
                <div className="recordList">
                  {formData.leaves.map(l => (
                    <div key={l.id} className="recordCard flex items-center justify-between">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-800">{l.type}</span>
                          <span className={`text-[10px] px-2 py-0.5 rounded-full ${l.status === 'Approved' ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'}`}>
                            {l.status}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-1">{l.startDate} to {l.endDate} ({l.days} days)</p>
                      </div>
                      {!isReadOnly && <button onClick={() => handleDeleteItem('leaves', l.id)} aria-label="Delete leave record" className="text-slate-400 hover:text-red-500"><Trash2 className="w-4 h-4" /></button>}
                    </div>
                  ))}
                  {formData.leaves.length === 0 && <div className="emptyState compact"><p>No leave records.</p></div>}
                </div>
              </div>
              {/* Overtime */}
              <div>
                <SectionHeader title="Overtime Records" icon={Clock} action={!isReadOnly && <button onClick={() => { setNewOT({ days: 0.5, status: 'Approved', date: toLocalDateString() }); setShowAddOTModal(true); }} className="textAction"><Plus className="w-3 h-3" /> Report OT</button>} />
                <div className="recordList">
                  {formData.overtime.map(ot => (
                    <div key={ot.id} className="recordCard flex items-center justify-between">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-800">{ot.days} {ot.days === 1 ? 'Day' : 'Days'}</span>
                          <span className="text-slate-500 text-xs">on {ot.date}</span>
                        </div>
                        {ot.reason && <p className="text-xs text-slate-500 mt-1">{ot.reason}</p>}
                      </div>
                      {!isReadOnly && <button onClick={() => handleDeleteItem('overtime', ot.id)} aria-label="Delete overtime record" className="text-slate-400 hover:text-red-500"><Trash2 className="w-4 h-4" /></button>}
                    </div>
                  ))}
                  {formData.overtime.length === 0 && <div className="emptyState compact"><p>No overtime records.</p></div>}
                </div>
              </div>
            </div>
          )}
          {/* PROJECT HISTORY */}
          {activeTab === 'projects' && (
            <div className="space-y-6 animate-fade-in">
              <SectionHeader
                title="Project History"
                icon={Briefcase}
                action={
                  !isReadOnly && (
                    <button
                      onClick={() => { setNewProjectHistory({}); setShowAddProjectHistoryModal(true); }}
                      className="textAction"
                    >
                      <Plus className="w-3 h-3" /> Add Record
                    </button>
                  )
                }
              />
              <div className="recordList">
              {formData.projectHistory && [...formData.projectHistory]
                .sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime())
                  .map(proj => (
                    <div key={proj.id} className="recordCard group relative">
                      <div className="flex justify-between items-start mb-2">
                        <div>
                          <span className="font-bold text-slate-800 text-lg">{proj.projectId}</span>
                          {!proj.endDate && (
                            <span className="ml-2 text-xs px-2 py-0.5 rounded-full bg-teal-100 text-teal-700 font-medium">
                              Current
                            </span>
                          )}
                        </div>
                        <div className="flex gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                          {!isReadOnly && (
                            <button aria-label="Delete project history"
                              onClick={() => handleDeleteItem('projectHistory', proj.id)}
                              className="text-slate-400 hover:text-red-600 transition-colors"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="flex gap-8 text-sm text-slate-600 mb-2">
                        <div>
                          <span className="block text-xs text-slate-400">Start Date</span>
                          {proj.startDate}
                        </div>
                        <div>
                          <span className="block text-xs text-slate-400">End Date</span>
                          {proj.endDate || 'Present'}
                        </div>
                        <div>
                          <span className="block text-xs text-slate-400">Duration</span>
                          {proj.endDate
                            ? `${Math.ceil((new Date(proj.endDate).getTime() - new Date(proj.startDate).getTime()) / (1000 * 60 * 60 * 24 * 30))} months`
                            : `${Math.ceil((new Date().getTime() - new Date(proj.startDate).getTime()) / (1000 * 60 * 60 * 24 * 30))} months (ongoing)`
                          }
                        </div>
                      </div>
                      {proj.notes && (
                        <p className="text-xs text-slate-500 italic bg-slate-50 p-2 rounded-xl">{proj.notes}</p>
                      )}
                    </div>
                  ))}
                {(!formData.projectHistory || formData.projectHistory.length === 0) && (
                  <div className="emptyState compact"><p>No project history records found.</p></div>
                )}
              </div>
            </div>
          )}
        </div>
        </section>
      </div >
      {/* --- ADD MODALS using design system --- */}
      <SubModal show={!isReadOnly && showAddContractModal} onClose={() => setShowAddContractModal(false)} title="New Contract">
        <label className="fieldLabel" htmlFor={`${formId}-17-type`}>Type</label>
        <input id={`${formId}-17-type`} type="text" placeholder="e.g. Local" className="nbins-input" value={newContract.type || ''} onChange={e => setNewContract({ ...newContract, type: e.target.value })} />
        <label className="fieldLabel" htmlFor={`${formId}-18-startdate`}>Start Date</label>
    <input id={`${formId}-18-startdate`} type="date" className="nbins-input" value={newContract.startDate || ''} onChange={e => setNewContract({ ...newContract, startDate: e.target.value })} />
    <label className="fieldLabel" htmlFor={`${formId}-19-enddate`}>End Date</label>
    <input id={`${formId}-19-enddate`} type="date" className="nbins-input" value={newContract.endDate || ''} onChange={e => setNewContract({ ...newContract, endDate: e.target.value })} />
        <div className="modalActions">
          <button onClick={() => setShowAddContractModal(false)} className="nbins-button secondary">Cancel</button>
          <button onClick={handleAddContract} className="nbins-button">Save</button>
        </div>
      </SubModal>
      <SubModal show={isAdmin && showAddSalaryModal} onClose={() => setShowAddSalaryModal(false)} title="New Salary Record">
        <label className="fieldLabel" htmlFor={`${formId}-20-effectivedate`}>Effective Date</label>
        <input id={`${formId}-20-effectivedate`} type="date" className="nbins-input" value={newSalary.effectiveDate || ''} onChange={e => setNewSalary({ ...newSalary, effectiveDate: e.target.value })} />
        <div className="inlineFieldGrid">
          <div>
            <label className="fieldLabel" htmlFor={`${formId}-21-currency`}>Currency</label>
            <input id={`${formId}-21-currency`} type="text" placeholder="RMB" className="nbins-input" value={newSalary.currency || ''} onChange={e => setNewSalary({ ...newSalary, currency: e.target.value })} />
          </div>
          <div>
            <label className="fieldLabel" htmlFor={`${formId}-22-amount`}>Amount</label>
            <input id={`${formId}-22-amount`} type="number" placeholder="Amount" className="nbins-input" min="0" step="any" value={newSalary.amount ?? ''} onChange={e => setNewSalary({ ...newSalary, amount: e.target.value === '' ? undefined : e.target.valueAsNumber })} />
          </div>
        </div>
        <label className="fieldLabel" htmlFor={`${formId}-23-reason`}>Reason</label>
        <input id={`${formId}-23-reason`} type="text" placeholder="e.g. Promotion" className="nbins-input" value={newSalary.changeReason || ''} onChange={e => setNewSalary({ ...newSalary, changeReason: e.target.value })} />
        <div className="modalActions">
          <button onClick={() => setShowAddSalaryModal(false)} className="nbins-button secondary">Cancel</button>
          <button onClick={handleAddSalary} className="nbins-button">Save</button>
        </div>
      </SubModal>
      <SubModal show={isAdmin && showAddEvaluationModal} onClose={() => setShowAddEvaluationModal(false)} title="New Evaluation">
        <label className="fieldLabel" htmlFor={`${formId}-24-year`}>Year</label>
        <input id={`${formId}-24-year`} type="number" placeholder="Year" className="nbins-input" value={newEvaluation.year} onChange={e => setNewEvaluation({ ...newEvaluation, year: Number(e.target.value) })} />
        <label className="fieldLabel" htmlFor={`${formId}-25-score0100`}>Score (0-100)</label>
        <input id={`${formId}-25-score0100`} type="number" placeholder="Score" className="nbins-input" min="0" max="100" value={newEvaluation.score ?? ''} onChange={e => setNewEvaluation({ ...newEvaluation, score: e.target.value === '' ? undefined : e.target.valueAsNumber })} />
        <label className="fieldLabel" htmlFor={`${formId}-26-evaluatorname`}>Evaluator Name</label>
        <input id={`${formId}-26-evaluatorname`} type="text" placeholder="Evaluator" className="nbins-input" value={newEvaluation.evaluator || ''} onChange={e => setNewEvaluation({ ...newEvaluation, evaluator: e.target.value })} />
        <label className="fieldLabel" htmlFor={`${formId}-27-comments`}>Comments</label>
        <textarea id={`${formId}-27-comments`} placeholder="Comments..." className="nbins-textarea" value={newEvaluation.comments || ''} onChange={e => setNewEvaluation({ ...newEvaluation, comments: e.target.value })} />
        <div className="modalActions">
          <button onClick={() => setShowAddEvaluationModal(false)} className="nbins-button secondary">Cancel</button>
          <button onClick={handleAddEvaluation} className="nbins-button">Save</button>
        </div>
      </SubModal>
      <SubModal show={!isReadOnly && showAddLeaveModal} onClose={() => setShowAddLeaveModal(false)} title="Request Leave">
        <label className="fieldLabel" htmlFor={`${formId}-28-leavetype`}>Leave Type</label>
        <select id={`${formId}-28-leavetype`} className="nbins-select" value={newLeave.type} onChange={e => setNewLeave({ ...newLeave, type: e.target.value as LeaveRecord['type'] })}>
          <option value="Annual">Annual Leave</option>
          <option value="Sick">Sick Leave</option>
          <option value="Unpaid">Unpaid Leave</option>
          <option value="Other">Other</option>
        </select>
        <div className="inlineFieldGrid">
          <div>
            <label className="fieldLabel" htmlFor={`${formId}-29-startdate`}>Start Date</label>
    <input id={`${formId}-29-startdate`} type="date" className="nbins-input" value={newLeave.startDate || ''} onChange={e => setNewLeave({ ...newLeave, startDate: e.target.value })} />
    </div>
    <div>
      <label className="fieldLabel" htmlFor={`${formId}-30-enddate`}>End Date</label>
      <input id={`${formId}-30-enddate`} type="date" className="nbins-input" value={newLeave.endDate || ''} onChange={e => setNewLeave({ ...newLeave, endDate: e.target.value })} />
          </div>
        </div>
        <div className="modalActions">
          <button onClick={() => setShowAddLeaveModal(false)} className="nbins-button secondary">Cancel</button>
          <button onClick={handleAddLeave} className="nbins-button">Submit</button>
        </div>
      </SubModal>
      <SubModal show={!isReadOnly && showAddOTModal} onClose={() => setShowAddOTModal(false)} title="Report Overtime">
        <label className="fieldLabel" htmlFor={`${formId}-31-date`}>Date</label>
        <input id={`${formId}-31-date`} type="date" className="nbins-input" value={newOT.date || ''} onChange={e => setNewOT({ ...newOT, date: e.target.value })} />
        <label className="fieldLabel">Duration</label>
        <div className="flex gap-2">
          <button
            onClick={() => setNewOT({ ...newOT, days: 0.5 })}
            className={`flex-1 py-3 px-4 rounded-full border-2 font-semibold text-sm transition ${newOT.days === 0.5
              ? 'border-teal-600 bg-teal-50 text-teal-700'
              : 'border-slate-200 hover:border-slate-300 text-slate-600'
              }`}
          >
            Half Day
            <div className="text-xs opacity-70 mt-0.5">0.5 day</div>
          </button>
          <button
            onClick={() => setNewOT({ ...newOT, days: 1 })}
            className={`flex-1 py-3 px-4 rounded-full border-2 font-semibold text-sm transition ${newOT.days === 1
              ? 'border-teal-600 bg-teal-50 text-teal-700'
              : 'border-slate-200 hover:border-slate-300 text-slate-600'
              }`}
          >
            Full Day
            <div className="text-xs opacity-70 mt-0.5">1 day</div>
          </button>
        </div>
        <label className="fieldLabel" htmlFor={`${formId}-32-reasontask`}>Reason / Task</label>
        <input id={`${formId}-32-reasontask`} type="text" placeholder="e.g. Emergency inspection" className="nbins-input" value={newOT.reason || ''} onChange={e => setNewOT({ ...newOT, reason: e.target.value })} />
        <div className="modalActions">
          <button onClick={() => setShowAddOTModal(false)} className="nbins-button secondary">Cancel</button>
          <button onClick={handleAddOT} className="nbins-button">Submit</button>
        </div>
      </SubModal>
      {/* Resign Modal */}
      <SubModal show={!isReadOnly && showResignModal} onClose={() => setShowResignModal(false)} title="Confirm Resignation">
        <div className="alertBanner warning mb-2">
          <AlertTriangle className="w-4 h-4" />
          <span>Marking employee as Resigned.</span>
        </div>
        <label className="fieldLabel" htmlFor={`${formId}-33-resignationdate`}>Resignation Date</label>
        <input id={`${formId}-33-resignationdate`} type="date" className="nbins-input" value={resignDate} onChange={e => setResignDate(e.target.value)} />
        <div className="modalActions">
          <button onClick={() => setShowResignModal(false)} className="nbins-button secondary">Cancel</button>
          <button
            onClick={() => {
              if (!resignDate || (formData.joiningDate && resignDate < formData.joiningDate)) { alert("Resignation date must be on or after joining date."); return; }
              if (onResign) onResign(formData.id, resignDate);
              setShowResignModal(false);
            }}
            className="nbins-button danger"
            style={{ background: '#ea580c', color: '#fff', border: 'none' }}
          >
            Confirm Resignation
          </button>
        </div>
      </SubModal>
      {/* Reactivate Modal */}
      <SubModal show={!isReadOnly && showReactivateModal} onClose={() => setShowReactivateModal(false)} title="Re-employ Employee">
        <p>Select the first day back to keep the period away out of attendance and payroll.</p>
        <label className="fieldLabel" htmlFor={formId + '-return'}>Return date</label>
        <input className="nbins-input" id={formId + '-return'} type="date" value={returnDate} onChange={e => setReturnDate(e.target.value)} />
        <div className="modalActions">
          <button onClick={() => setShowReactivateModal(false)} className="nbins-button secondary">Cancel</button>
          <button onClick={() => {
            if (!window.confirm('Undo a mistaken resignation? The employee will be treated as continuously employed.')) return;
            try { onReactivate?.(formData.id); setShowReactivateModal(false); } catch (e) { alert(e instanceof Error ? e.message : 'Could not undo resignation.'); }
          }} className="nbins-button secondary">Undo mistaken resignation</button>
          <button disabled={!returnDate} onClick={() => {
            try { onReactivate?.(formData.id, returnDate); setShowReactivateModal(false); } catch (e) { alert(e instanceof Error ? e.message : 'Could not record re-employment.'); }
          }} className="nbins-button">Confirm Re-employment</button>
        </div>
      </SubModal>
      {/* Server Files Modal */}
      <SubModal show={!isReadOnly && showServerFilesModal} onClose={() => setShowServerFilesModal(false)} title="Server Files">
        <p className="text-xs text-slate-500 mb-2">Found {serverFiles.length} file(s) for this employee ID.</p>
        <div className="space-y-2 max-h-60 overflow-y-auto mb-2">
          {serverFiles.map((url, idx) => {
            const filename = url.split('/').pop() || url;
            return (
              <div key={idx} className="flex flex-col gap-1 p-2 bg-slate-50 border border-slate-200 rounded-xl">
                <div className="text-sm font-medium text-slate-800 break-all">{filename}</div>
                <div className="flex gap-2 mt-1">
                  <button type="button" disabled={!onDownloadResume} onClick={() => downloadResume(url)} className="text-xs text-teal-600 hover:underline flex items-center gap-1">
                    <Globe className="w-3 h-3" /> Download
                  </button>
                  <button
                    onClick={() => {
                      const updated = { ...formData, resumeUrl: url };
                      void onUpdate(updated).then(ok => { if (!ok) return; setShowServerFilesModal(false); alert("Set as Resume/CV link."); });
                    }}
                    className="text-xs text-green-600 hover:text-green-800 flex items-center gap-1 border-l border-slate-200 pl-2 ml-1"
                  >
                    <Check className="w-3 h-3" /> Set as CV
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <div className="modalActions">
          <button onClick={() => setShowServerFilesModal(false)} className="nbins-button secondary">Close</button>
        </div>
      </SubModal>
      {/* Project History Modal */}
      <SubModal show={!isReadOnly && showAddProjectHistoryModal} onClose={() => setShowAddProjectHistoryModal(false)} title="Add Project History">
        <label className="fieldLabel" htmlFor={`${formId}-34-projectid`}>Project ID</label>
        <input id={`${formId}-34-projectid`} type="text" placeholder="e.g. H1024-Vessel" className="nbins-input" value={newProjectHistory.projectId || ''} onChange={e => setNewProjectHistory({ ...newProjectHistory, projectId: e.target.value })} />
        <div className="inlineFieldGrid">
          <div>
            <label className="fieldLabel" htmlFor={`${formId}-35-startdate`}>Start Date</label>
            <input id={`${formId}-35-startdate`} type="date" className="nbins-input" value={newProjectHistory.startDate || ''} onChange={e => setNewProjectHistory({ ...newProjectHistory, startDate: e.target.value })} />
          </div>
          <div>
            <label className="fieldLabel" htmlFor={`${formId}-36-enddateoptional`}>End Date (Optional)</label>
            <input id={`${formId}-36-enddateoptional`} type="date" className="nbins-input" value={newProjectHistory.endDate || ''} onChange={e => setNewProjectHistory({ ...newProjectHistory, endDate: e.target.value })} />
          </div>
        </div>
        <label className="fieldLabel" htmlFor={`${formId}-37-notesoptional`}>Notes (Optional)</label>
        <textarea id={`${formId}-37-notesoptional`} placeholder="Additional notes..." className="nbins-textarea" rows={3} value={newProjectHistory.notes || ''} onChange={e => setNewProjectHistory({ ...newProjectHistory, notes: e.target.value })} />
        <div className="modalActions">
          <button onClick={() => setShowAddProjectHistoryModal(false)} className="nbins-button secondary">Cancel</button>
          <button onClick={handleAddProjectHistory} className="nbins-button">Save</button>
        </div>
      </SubModal>
    </div >
  );
};
