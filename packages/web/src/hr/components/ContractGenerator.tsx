// Ported from HR2 components/ContractGenerator.tsx. Templates that HR2 read from its WebDAV folder are stored in
// NB Workbench (Contracts › templates); a local .docx template works as before.
import React, { useState, useEffect, useRef } from 'react';
import type { Employee } from '../types';
import type { ContractData } from '@nbw/shared';
import { validateContractData } from '@nbw/shared';
import { api } from '../../api';
import { generateContract, validateTemplateFile } from '../utils/contractDocx';

interface ContractTemplate { id: string; name: string; file: File | null; url?: string }

interface ContractGeneratorProps {
    employees: Employee[];
    /** Members can upload and remove shared templates; everyone signed in can generate. */
    canEdit?: boolean;
}

const blankContract = (): Partial<ContractData> => {
    const d = new Date();
    return {
        signingDate: [d.getFullYear(), String(d.getMonth()+1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'),
        currency: 'RMB', projectLocation: 'Shanghai, China', shipyard: 'Jiangnan', nationality: 'China', holiday: 12,
    };
};

function salaryAt(employee: Employee, date: string) {
    const rate = [...(employee.salaryHistory || [])].filter(record => record.effectiveDate <= date)
        .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate))[0];
    return { salary: rate?.amount, currency: rate?.currency || 'RMB' };
}

export const ContractGenerator: React.FC<ContractGeneratorProps> = ({ employees, canEdit = true }) => {
    const [templates, setTemplates] = useState<ContractTemplate[]>([]);
    const [selectedTemplateId, setSelectedTemplateId] = useState('');
    const [localTemplate, setLocalTemplate] = useState<File | null>(null);
    const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
    const [contractData, setContractData] = useState<Partial<ContractData>>(blankContract);
    const salaryEdited = useRef(false);
    const generating = useRef<AbortController | null>(null);
    const [refresh, setRefresh] = useState(0);
    const [loading, setLoading] = useState(false);
    const [loadingTemplates, setLoadingTemplates] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState<string | null>(null);

    const [uploading, setUploading] = useState(false);
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        void (async () => {
            await Promise.resolve();
            if (signal.aborted) return;
            setLoading(false);
            setTemplates([]);
            setSelectedTemplateId('');
            setLoadingTemplates(true);
            setError(null);
            setSuccess(null);
            try {
                const list = await api.templates(signal);
                if (!signal.aborted) setTemplates(list.map(item => ({ id: item.id, name: item.name, url: item.id, file: null })));
            } catch (err) {
                if (!signal.aborted) setError('Failed to load templates: ' + (err instanceof Error ? err.message : 'Unknown error'));
            } finally {
                if (!signal.aborted) setLoadingTemplates(false);
            }
        })();
        return () => { controller.abort(); generating.current?.abort(); generating.current = null; };
    }, [refresh]);

    const downloadTemplate = async (id: string, signal: AbortSignal): Promise<File> => {
        const name = templates.find(t => t.id === id)?.name || 'template.docx';
        const { blob } = await api.download(`/api/contract-templates/${encodeURIComponent(id)}`, name, signal);
        if (blob.size > 10 * 1024 * 1024) throw new Error('Template exceeds 10 MB');
        return new File([blob], name, { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    };

    const uploadTemplate = async (file: File) => {
        const check = validateTemplateFile(file);
        if (!check.valid) { setError(check.error || 'Invalid template'); return; }
        setUploading(true); setError(null); setSuccess(null);
        try {
            const saved = await api.uploadTemplate(file);
            setTemplates(list => [...list, { id: saved.id, name: saved.name, url: saved.id, file: null }].sort((a, b) => a.name.localeCompare(b.name)));
            setSelectedTemplateId(saved.id);
            setLocalTemplate(null);
            setSuccess(`Template ${saved.name} saved for everyone.`);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not save the template.');
        } finally { setUploading(false); }
    };

    const removeTemplate = async () => {
        const tpl = templates.find(t => t.id === selectedTemplateId);
        if (!tpl || !window.confirm(`Remove the template ${tpl.name} for everyone?`)) return;
        try { await api.deleteTemplate(tpl.id); setRefresh(n => n + 1); }
        catch (err) { setError(err instanceof Error ? err.message : 'Could not remove the template.'); }
    };

    const handleEmployeeSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const employee = employees.find(emp => emp.id === e.target.value) || null;
        const draft = blankContract();
        setSelectedEmployee(employee);
        salaryEdited.current = false;
        setContractData(employee ? {
            ...draft, ...salaryAt(employee, draft.signingDate!), department: employee.department,
            position: employee.position, project: employee.projectId, passportNumber: employee.passport || '',
            holiday: employee.annualLeaveEntitlement ?? 12,
        } : draft);
        setError(null);
        setSuccess(null);
    };

    const handleInputChange = <K extends keyof ContractData>(field: K, value: ContractData[K] | undefined) => {
        if (field === 'salary' || field === 'currency') salaryEdited.current = true;
        const rate = field === 'startDate' && value && selectedEmployee && !salaryEdited.current
            ? salaryAt(selectedEmployee, String(value)) : {};
        setContractData(prev => ({ ...prev, ...rate, [field]: value }));
        setSuccess(null);
        setError(null);
    };

    const handleGenerateContract = async () => {
        setError(null);
        setSuccess(null);

        if (!localTemplate && !selectedTemplateId) {
            setError('Please select a template');
            return;
        }

        if (!selectedEmployee) {
            setError('Please select an employee');
            return;
        }

        const issue = validateContractData(contractData);
        if (issue) { setError(issue); return; }

        if (generating.current) return;
        const controller = new AbortController();
        generating.current = controller;
        setLoading(true);

        try {
            const templateFile = localTemplate || await downloadTemplate(selectedTemplateId, controller.signal);

            const fullContractData: ContractData = {
                employee: selectedEmployee,
                startDate: contractData.startDate!,
                endDate: contractData.endDate,
                position: contractData.position!,
                department: contractData.department || selectedEmployee.department || '',
                passportNumber: contractData.passportNumber,
                signingDate: contractData.signingDate,
                salary: contractData.salary!,
                currency: contractData.currency || 'RMB',
                allowance: contractData.allowance,
                bonus: contractData.bonus,
                project: contractData.project!,
                projectLocation: contractData.projectLocation,
                shipyard: contractData.shipyard,
                nationality: contractData.nationality,
                workingHours: contractData.workingHours,
                probationPeriod: contractData.probationPeriod,
                notes: contractData.notes,
                holiday: contractData.holiday,
                hullNumber: contractData.hullNumber,
            };

            await generateContract({
                template: templateFile,
                signal: controller.signal,
                data: fullContractData,
                filename: `${selectedEmployee.fullName}_${contractData.position}_Contract.docx`
            });

            if (!controller.signal.aborted) setSuccess(`Contract generated successfully! Filename: ${selectedEmployee.fullName}_${contractData.position}_Contract.docx`);
        } catch (err) {
            if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Error generating contract');
        } finally {
            if (generating.current === controller) { generating.current = null; setLoading(false); }
        }
    };

    return (
        <div className="cg-view">

            {/* Error Message */}
            {error && (
                <div role="alert" className="alertBanner danger mb-5">
                    {error}
                </div>
            )}

            {/* Success Message */}
            {success && (
                <div role="status" className="alertBanner success mb-5">
                    {success}
                </div>
            )}

            <fieldset disabled={loading} className="formSectionGrid border-0 p-0 m-0 min-w-0">
                {/* Step 1: Select Template */}
                <div className="sectionCard cg-step hr-rise" style={{ ['--i' as string]: 0 } as React.CSSProperties}>
                    <h2 className="sectionHeadingTitle mb-4"><span className="cg-num">01</span> Select Contract Template</h2>

                    {loadingTemplates ? (
                        <p className="text-slate-500">Loading templates from server...</p>
                    ) : templates.length > 0 ? (
                        <>
                            <select
                                aria-label="Stored contract template"
                                value={selectedTemplateId}
                                onChange={(e) => { setSelectedTemplateId(e.target.value); setLocalTemplate(null); setSuccess(null); setError(null); }}
                                className="nbins-select"
                            >
                                <option value="">-- Select Template --</option>
                                {templates.map(tpl => (
                                    <option key={tpl.id} value={tpl.id}>
                                        {tpl.name}
                                    </option>
                                ))}
                            </select>
                            <p className="helperText">
                                Found {templates.length} templates (stored in NB Workbench)
                            </p>
                            {canEdit && selectedTemplateId && <button type="button" className="nbins-button ghost text-xs mt-3" onClick={() => void removeTemplate()}>Remove this template</button>}
                        </>
                    ) : (
                        <div className="emptyState compact">
                            <p>No templates found</p>
                            <p className="text-xs text-slate-400 mt-1">
                                Save a .docx template below to share it with everyone, or use a local template.
                            </p>
                            <button
                                onClick={() => setRefresh(n => n + 1)}
                                className="nbins-button ghost text-xs mt-3"
                            >
                                Reload
                            </button>
                        </div>
                    )}
                    <label className="fieldLabel mt-3">Or choose a local Word template (.docx, max 10 MB)
                        <input type="file" accept=".docx" className="nbins-input" onChange={e => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const result = validateTemplateFile(file);
                            setLocalTemplate(result.valid ? file : null); setSelectedTemplateId('');
                            setError(result.error || null); setSuccess(null); e.target.value = '';
                        }} />
                    </label>
                    {localTemplate && <p className="helperText">Selected: {localTemplate.name} (local only)</p>}
                    {canEdit && localTemplate && (
                        <button type="button" className="nbins-button ghost text-xs mt-3" disabled={uploading} onClick={() => void uploadTemplate(localTemplate)}>
                            {uploading ? 'Saving template…' : 'Save this template for everyone'}
                        </button>
                    )}
                </div>

                {/* Step 2: Select Employee */}
                <div className="sectionCard cg-step hr-rise" style={{ ['--i' as string]: 1 } as React.CSSProperties}>
                    <h2 className="sectionHeadingTitle mb-4"><span className="cg-num">02</span> Select Employee</h2>
                    <select
                        aria-label="Contract employee"
                        value={selectedEmployee?.id || ''}
                        onChange={handleEmployeeSelect}
                        className="nbins-select"
                    >
                        <option value="">-- Select Employee --</option>
                        {employees.map(emp => (
                            <option key={emp.id} value={emp.id}>
                                {emp.fullName} - {emp.department || 'No Dept'}
                            </option>
                        ))}
                    </select>

                    {selectedEmployee && (
                        <div className="alertBanner info mt-4">
                            <div className="w-full">
                                <h3 className="font-bold text-sm mb-2">Employee Info</h3>
                                <div className="grid grid-cols-2 gap-2 text-sm">
                                    <p><strong>Name:</strong> {selectedEmployee.fullName}</p>
                                    <p><strong>Dept:</strong> {selectedEmployee.department || 'N/A'}</p>
                                    <p><strong>Phone:</strong> {selectedEmployee.phone || 'N/A'}</p>
                                    <p><strong>Email:</strong> {selectedEmployee.email || 'N/A'}</p>
                                    <p><strong>Passport:</strong> {selectedEmployee.passport || 'N/A'}</p>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {/* Step 3: Fill Details */}
                <div className="sectionCard cg-step hr-rise" style={{ ['--i' as string]: 2 } as React.CSSProperties}>
                    <h2 className="sectionHeadingTitle mb-6"><span className="cg-num">03</span> Contract Details</h2>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        {/* Dates */}
                        <div>
                            <label className="fieldLabel" htmlFor="contract-start-date">Start Date <span className="text-red-500">*</span></label>
                            <input id="contract-start-date"
                                type="date"
                                value={contractData.startDate || ''}
                                onChange={(e) => handleInputChange('startDate', e.target.value)}
                                className="nbins-input"
                            />
                        </div>

                        <div>
                            <label className="fieldLabel" htmlFor="contract-end-date">End Date <span>(optional)</span></label>
                            <input id="contract-end-date"
                                type="date"
                                value={contractData.endDate || ''}
                                onChange={(e) => handleInputChange('endDate', e.target.value)}
                                className="nbins-input"
                            />
                        </div>

                        {/* Signing Date */}
                        <div>
                            <label className="fieldLabel" htmlFor="contract-signing-date">Signing Date</label>
                            <input id="contract-signing-date"
                                type="date"
                                value={contractData.signingDate || ''}
                                onChange={(e) => handleInputChange('signingDate', e.target.value)}
                                className="nbins-input"
                            />
                        </div>

                        {/* Position & Dept */}
                        <div>
                            <label className="fieldLabel" htmlFor="contract-position">Position <span className="text-red-500">*</span></label>
                            <input id="contract-position"
                                type="text"
                                value={contractData.position || ''}
                                onChange={(e) => handleInputChange('position', e.target.value)}
                                placeholder="e.g. Site Manager"
                                className="nbins-input"
                            />
                        </div>

                        <div>
                            <label className="fieldLabel" htmlFor="contract-department">Department</label>
                            <input id="contract-department"
                                type="text"
                                value={contractData.department || ''}
                                onChange={(e) => handleInputChange('department', e.target.value)}
                                placeholder="e.g. Hull"
                                className="nbins-input"
                            />
                        </div>

                        {/* Salary */}
                        <div className="md:col-span-2 formHighlight">
                            <div className="grid grid-cols-2 gap-6">
                                <div>
                                    <label className="fieldLabel" htmlFor="contract-basic-salary">Basic Salary <span className="text-red-500">*</span> <span className="text-slate-400">(Auto-filled)</span></label>
                                    <input id="contract-basic-salary"
                                        type="number"
                                        min="0" step="any" value={contractData.salary ?? ''}
                                        onChange={(e) => handleInputChange('salary', e.target.value === '' ? undefined : e.target.valueAsNumber)}
                                        className="nbins-input"
                                    />
                                </div>
                                <div>
                                    <label className="fieldLabel" htmlFor="contract-currency">Currency <span className="text-red-500">*</span></label>
                                    <select id="contract-currency"
                                        value={contractData.currency || 'RMB'}
                                        onChange={(e) => handleInputChange('currency', e.target.value)}
                                        className="nbins-select"
                                    >
                                        {contractData.currency && !['RMB', 'USD', 'EUR'].includes(contractData.currency) && <option value={contractData.currency}>{contractData.currency}</option>}
                                        <option value="RMB">RMB (CNY)</option>
                                        <option value="USD">USD ($)</option>
                                        <option value="EUR">EUR (€)</option>
                                    </select>
                                </div>
                            </div>
                        </div>

                        {/* New Settings */}
                        <div>
                            <label className="fieldLabel" htmlFor="contract-nationality">Nationality</label>
                            <input id="contract-nationality"
                                type="text"
                                value={contractData.nationality || 'China'}
                                onChange={(e) => handleInputChange('nationality', e.target.value)}
                                placeholder="e.g. China"
                                className="nbins-input"
                            />
                        </div>

                        <div>
                            <label className="fieldLabel" htmlFor="contract-project-location">Project Location</label>
                            <input id="contract-project-location"
                                type="text"
                                value={contractData.projectLocation || 'Shanghai, China'}
                                onChange={(e) => handleInputChange('projectLocation', e.target.value)}
                                placeholder="e.g. Shanghai, China"
                                className="nbins-input"
                            />
                        </div>

                        <div>
                            <label className="fieldLabel" htmlFor="contract-shipyard">Shipyard</label>
                            <input id="contract-shipyard"
                                type="text"
                                value={contractData.shipyard || 'Jiangnan'}
                                onChange={(e) => handleInputChange('shipyard', e.target.value)}
                                placeholder="e.g. Jiangnan"
                                className="nbins-input"
                            />
                        </div>

                        <div>
                            <label className="fieldLabel" htmlFor="contract-project-name">Project Name <span className="text-red-500">*</span></label>
                            <input id="contract-project-name"
                                type="text"
                                value={contractData.project || ''}
                                onChange={(e) => handleInputChange('project', e.target.value)}
                                placeholder="e.g. PG SHIPMANAGEMENT PTE. LTD. Project"
                                className="nbins-input"
                            />
                        </div>

                        {/* Others */}
                        <div>
                            <label className="fieldLabel" htmlFor="contract-allowance">Allowance</label>
                            <input id="contract-allowance"
                                type="number"
                                value={contractData.allowance || ''}
                                onChange={(e) => handleInputChange('allowance', Number(e.target.value))}
                                placeholder="0"
                                className="nbins-input"
                            />
                        </div>

                        <div>
                            <label className="fieldLabel" htmlFor="contract-bonus">Bonus</label>
                            <input id="contract-bonus"
                                type="number"
                                value={contractData.bonus || ''}
                                onChange={(e) => handleInputChange('bonus', Number(e.target.value))}
                                placeholder="0"
                                className="nbins-input"
                            />
                        </div>

                        <div>
                            <label className="fieldLabel" htmlFor="contract-annual-leave-days">Annual Leave (Days)</label>
                            <input id="contract-annual-leave-days"
                                type="number"
                                value={contractData.holiday ?? 12}
                                onChange={(e) => handleInputChange('holiday', Number(e.target.value))}
                                placeholder="12"
                                className="nbins-input"
                            />
                        </div>

                        <div>
                            <label className="fieldLabel" htmlFor="contract-hull-number">Hull Number</label>
                            <input id="contract-hull-number"
                                type="text"
                                value={contractData.hullNumber || ''}
                                onChange={(e) => handleInputChange('hullNumber', e.target.value)}
                                placeholder="e.g. H2601"
                                className="nbins-input"
                            />
                        </div>

                        <div className="col-span-1 md:col-span-2">
                            <label className="fieldLabel" htmlFor="contract-working-hours">Working Hours</label>
                            <input id="contract-working-hours"
                                type="text"
                                value={contractData.workingHours || ''}
                                onChange={(e) => handleInputChange('workingHours', e.target.value)}
                                placeholder="e.g. Monday to Friday, 9:00 - 18:00"
                                className="nbins-input"
                            />
                        </div>

                        <div className="col-span-1 md:col-span-2">
                            <label className="fieldLabel" htmlFor="contract-notes">Notes</label>
                            <textarea id="contract-notes"
                                value={contractData.notes || ''}
                                onChange={(e) => handleInputChange('notes', e.target.value)}
                                placeholder="Additional Information"
                                rows={3}
                                className="nbins-textarea"
                            />
                        </div>
                    </div>
                </div>

                {/* Generate Button */}
                <div className="text-center py-4">
                    <button
                        onClick={handleGenerateContract}
                        disabled={loading}
                        className={`nbins-button text-base min-h-[52px] px-10 ${loading ? 'opacity-50 cursor-not-allowed' : ''}`}
                    >
                        {loading ? 'Generating...' : 'Generate Contract'}
                    </button>
                </div>
            </fieldset>

            {loading && <button type="button" className="nbins-button ghost" onClick={() => {
                generating.current?.abort(); generating.current = null; setLoading(false);
                setSuccess('Generation cancelled. The form is unchanged.');
            }}>Cancel generation</button>}

            {/* Help */}
            <details className="sectionCard mt-10">
                <summary className="cursor-pointer font-bold text-lg text-slate-800">
                    Instructions
                </summary>
                <div className="mt-4 leading-relaxed text-slate-600">
                    <h3 className="font-bold text-slate-800">Template Placeholders:</h3>
                    <p>Use <code className="bg-slate-100 px-1.5 py-0.5 rounded text-sm">{`{PlaceholderName}`}</code> in your Word template. The system will auto-replace them.</p>

                    <h4 className="mt-4 font-semibold text-slate-800">Available Placeholders:</h4>
                    <ul className="ml-5 list-disc mt-2 space-y-1">
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{name}`}</code> - Full Name</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{idNumber}`}</code> - ID Number / Passport</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{passportNumber}`}</code> - Passport Number</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{nationality}`}</code> - Nationality</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{phone}`}</code> - Phone</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{position}`}</code> - Position</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{department}`}</code> - Department</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{salary}`}</code> - Basic Salary</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{currency}`}</code> - Currency (RMB/USD)</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{totalSalary}`}</code> - Total Salary (Base + Allowance + Bonus)</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{project}`}</code> - Project Name</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{projectLocation}`}</code> - Project Location</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{shipyard}`}</code> - Shipyard</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{startDate}`}</code> - Start Date</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{endDate}`}</code> - End Date (optional; blank when not entered)</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{signingDate}`}</code> - Signing Date</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{today}`}</code> - Generation Date</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{holiday}`}</code> - Annual Leave Days</li>
                        <li><code className="bg-slate-100 px-1 rounded text-sm">{`{hullNumber}`}</code> - Hull Number</li>
                    </ul>
                </div>
            </details>
        </div>
    );
};
