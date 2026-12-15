// Holidays and make-up working days, ported from the calendar part of HR2's Settings view (App.tsx).
// HR2's WebDAV sync and encryption settings are not needed: NB Workbench keeps its data on the server. HR2's
// "Export Data to JSON" stays, for admins; restoring goes through `cli.mjs import-hr2 --force` on the server.
import { useState } from 'react'
import { Calendar, Database, Download, Filter, Globe, Plus, Trash2, X } from 'lucide-react'
import { CALENDAR_PRESETS, can } from '@nbw/shared'
import { api } from '../../api'
import { useSession } from '../../auth-context'
import { HrPage, SaveBanner } from '../components/HrPage'
import { useHr } from '../hr-data'
import { Role, type Holiday, type WorkingDay } from '../types'
import { downloadBlob } from '../utils/download'

export default function HrSettingsPage() {
  const hr = useHr()
  const session = useSession()
  const canExport = can(session.user.role, 'hr.export')
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  const { holidays, workingDays } = hr
  const currentUserRole = Role.OPERATOR as Role
  const canEdit = !hr.saving
  const [settingsYear, setSettingsYear] = useState<number>(new Date().getFullYear())
  const [showSettingsModal, setShowSettingsModal] = useState(false)
  const [settingsModalType, setSettingsModalType] = useState<'Holiday' | 'WorkingDay'>('Holiday')
  const [settingsForm, setSettingsForm] = useState({ name: '', startDate: '', endDate: '' })
  const save = (h: Holiday[], w: WorkingDay[]) => hr.saveCalendar(h, w).then(() => true, () => false)

  const handleOpenSettingsModal = (type: 'Holiday' | 'WorkingDay') => {
    setSettingsModalType(type)
    setSettingsForm({ name: '', startDate: '', endDate: '' })
    setShowSettingsModal(true)
  }

  const handleSaveSettings = () => {
    if (!canEdit) return
    if (!settingsForm.name.trim() || !settingsForm.startDate) {
      alert('Please fill in required fields')
      return
    }
    if (settingsModalType === 'Holiday') {
      if (settingsForm.endDate && settingsForm.endDate < settingsForm.startDate) {
        alert('End date must not precede the start date.')
        return
      }
      const newHoliday: Holiday = { id: Date.now().toString(), name: settingsForm.name, startDate: settingsForm.startDate, endDate: settingsForm.endDate || settingsForm.startDate }
      void save([...holidays, newHoliday], workingDays).then((ok) => ok && setShowSettingsModal(false))
    } else {
      const newWorkingDay: WorkingDay = { id: Date.now().toString(), name: settingsForm.name, date: settingsForm.startDate }
      void save(holidays, [...workingDays, newWorkingDay]).then((ok) => ok && setShowSettingsModal(false))
    }
  }

  const handleDeleteHoliday = (id: string) => {
    if (canEdit) void save(holidays.filter((h) => h.id !== id), workingDays)
  }
  const handleDeleteWorkingDay = (id: string) => {
    if (canEdit) void save(holidays, workingDays.filter((w) => w.id !== id))
  }

  const handleImportPreset = (presetYear: number) => {
    if (!canEdit) return
    if (!window.confirm(`Are you sure you want to import official CN holidays for ${presetYear}? This will add to your existing list.`)) return
    const presetData = CALENDAR_PRESETS[presetYear]
    if (presetData) {
      const newHolidays = presetData.holidays.filter((nh) => !holidays.some((h) => h.id === nh.id))
      const newWorkingDays = presetData.workingDays.filter((nw) => !workingDays.some((w) => w.id === nw.id))
      void save([...holidays, ...newHolidays], [...workingDays, ...newWorkingDays]).then((ok) => {
        if (!ok) return
        setSettingsYear(presetYear)
        alert(`Successfully imported ${newHolidays.length} holidays and ${newWorkingDays.length} working days.`)
      })
    }
  }

  const handleExport = async () => {
    setExporting(true)
    setExportError('')
    try {
      const { blob, filename } = await api.hrExport()
      downloadBlob(blob, filename)
    } catch (error) {
      setExportError(`Export failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setExporting(false)
    }
  }

  const filteredHolidays = holidays.filter((h) => h.startDate <= `${settingsYear}-12-31` && h.endDate >= `${settingsYear}-01-01`)
  const filteredWorkingDays = workingDays.filter((w) => w.date.startsWith(String(settingsYear)))

  return (
    <HrPage view="settings" banner={<SaveBanner saving={hr.saving} message={hr.message} onDismiss={hr.clearMessage} />}>
      {hr.error && <p role="alert" className="alertBanner danger">{hr.error}</p>}
      <div className="space-y-6 st-view">
          {canExport && (
            <div className="sectionCard rounded-3xl p-6">
              <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2 mb-2">
                <Database className="w-5 h-5 text-orange-600" /> Export HR data
              </h2>
              <p className="text-sm text-slate-500 mb-4">
                Downloads every employee with contracts, leave, overtime, project history, remarks, salary and evaluations, plus holidays and
                make-up working days, as one JSON file in HR2's backup format. The file is not encrypted and includes salaries: keep it private.
                Stored files (résumés, templates) are not in it; the daily server backup has them. To restore, run{' '}
                <code>cli.mjs import-hr2 &lt;file&gt; --force</code> on the server.
              </p>
              {exportError && <p role="alert" className="alertBanner danger">{exportError}</p>}
              <button type="button" onClick={() => void handleExport()} disabled={exporting} className="nbins-button secondary">
                <Download className="w-4 h-4" /> {exporting ? 'Exporting…' : 'Export Data to JSON'}
              </button>
            </div>
          )}

          {/* Calendar Settings Title */}
          <div className="flex flex-wrap justify-between items-center gap-3 sectionCard p-4 rounded-3xl mt-8">
            <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
              <Calendar className="w-5 h-5 text-teal-600" /> Calendar Settings
            </h2>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {/* Import Presets Button */}
              <div className="flex flex-wrap items-center gap-2 sm:mr-4 sm:border-r sm:border-slate-200 sm:pr-4">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Import Official:</span>
                <button
                  onClick={() => handleImportPreset(2024)}
                  className="text-xs bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-600 px-3 py-1 rounded-full flex gap-1 items-center transition-colors"
                >
                  <Globe className="w-3 h-3" /> 2024 CN
                </button>
                <button
                  onClick={() => handleImportPreset(2025)}
                  className="text-xs bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-600 px-3 py-1 rounded-full flex gap-1 items-center transition-colors"
                >
                  <Globe className="w-3 h-3" /> 2025 CN
                </button>
                <button
                  onClick={() => handleImportPreset(2026)}
                  className="text-xs bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-600 px-3 py-1 rounded-full flex gap-1 items-center transition-colors"
                >
                  <Globe className="w-3 h-3" /> 2026 CN
                </button>
              </div>

              <Filter className="w-4 h-4 text-slate-400" />
              <select
                aria-label="Calendar settings year"
                value={settingsYear}
                onChange={(e) => setSettingsYear(Number(e.target.value))}
                className="nbins-select w-auto"
              >
                {Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - 2 + i).map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Holidays */}
            <div className="sectionCard rounded-3xl overflow-hidden flex flex-col">
              <div className="p-4 border-b border-slate-200 flex justify-between items-center bg-purple-50">
                <div>
                  <h3 className="font-bold text-purple-700">Holidays ({settingsYear})</h3>
                  <p className="text-xs text-purple-500">Public holidays and non-working days.</p>
                </div>
                {currentUserRole !== Role.VIEWER && (
                  <button
                    onClick={() => handleOpenSettingsModal('Holiday')}
                    className="bg-purple-600 text-white px-3 py-1.5 rounded-full text-xs font-medium hover:bg-purple-700 flex items-center gap-1 transition-colors"
                  >
                    <Plus className="w-3 h-3" /> Add
                  </button>
                )}
              </div>
              <div className="flex-1 overflow-auto max-h-[500px]">
                <table className="w-full text-left modern-table">
                  <thead>
                    <tr>
                      <th className="p-3 font-semibold">Date / Period</th>
                      <th className="p-3 font-semibold">Name</th>
                      <th className="p-3 text-right"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredHolidays
                      .sort((a, b) => a.startDate.localeCompare(b.startDate))
                      .map((h) => (
                        <tr key={h.id} className="hover:bg-slate-50 transition-colors">
                          <td className="p-3 text-slate-700">
                            {h.startDate === h.endDate ? h.startDate : `${h.startDate} to ${h.endDate}`}
                          </td>
                          <td className="p-3 font-medium text-slate-800">{h.name}</td>
                          <td className="p-3 text-right">
                            {currentUserRole !== Role.VIEWER && (
                              <button
                                onClick={() => handleDeleteHoliday(h.id)}
                                className="text-slate-400 hover:text-red-600 transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    {filteredHolidays.length === 0 && (
                      <tr>
                        <td colSpan={3} className="p-6 text-center text-slate-400 text-xs">
                          No holidays set for {settingsYear}.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Working Days */}
            <div className="sectionCard rounded-3xl overflow-hidden flex flex-col">
              <div className="p-4 border-b border-slate-200 flex justify-between items-center bg-green-50">
                <div>
                  <h3 className="font-bold text-green-700">Special Working Days ({settingsYear})</h3>
                  <p className="text-xs text-green-600">Make-up days on weekends.</p>
                </div>
                {currentUserRole !== Role.VIEWER && (
                  <button
                    onClick={() => handleOpenSettingsModal('WorkingDay')}
                    className="bg-green-600 text-white px-3 py-1.5 rounded-full text-xs font-medium hover:bg-green-700 flex items-center gap-1 transition-colors"
                  >
                    <Plus className="w-3 h-3" /> Add
                  </button>
                )}
              </div>
              <div className="flex-1 overflow-auto max-h-[500px]">
                <table className="w-full text-left modern-table">
                  <thead>
                    <tr>
                      <th className="p-3 font-semibold">Date</th>
                      <th className="p-3 font-semibold">Description</th>
                      <th className="p-3 text-right"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredWorkingDays
                      .sort((a, b) => a.date.localeCompare(b.date))
                      .map((w) => (
                        <tr key={w.id} className="hover:bg-slate-50 transition-colors">
                          <td className="p-3 text-slate-700">{w.date}</td>
                          <td className="p-3 font-medium text-slate-800">{w.name}</td>
                          <td className="p-3 text-right">
                            {currentUserRole !== Role.VIEWER && (
                              <button
                                onClick={() => handleDeleteWorkingDay(w.id)}
                                className="text-slate-400 hover:text-red-600 transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    {filteredWorkingDays.length === 0 && (
                      <tr>
                        <td colSpan={3} className="p-6 text-center text-slate-400 text-xs">
                          No special working days set for {settingsYear}.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
      </div>
      {/* SETTINGS ADD MODAL */}
      {showSettingsModal && canEdit && (
        <div className="modalOverlay">
          <div
            className="modalCard compact"
            role="dialog"
            aria-modal="true"
            aria-labelledby="calendar-settings-title"
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !e.nativeEvent.isComposing) setShowSettingsModal(false);
            }}
          >
            <div className="modalHeader">
              <div>
                <p className="eyebrow" style={{ color: 'var(--nb-accent-strong)' }}>
                  CALENDAR ENTRY
                </p>
                <h3 id="calendar-settings-title">
                  Add {settingsModalType === 'Holiday' ? 'Holiday' : 'Special Working Day'}
                </h3>
              </div>
              <button type="button" onClick={() => setShowSettingsModal(false)} className="nbins-button ghost">
                <X className="w-4 h-4" /> Close
              </button>
            </div>

            <div className="modalFields">
              <div>
                <label className="fieldLabel">Name / Description</label>
                <input
                  type="text"
                  className="nbins-input"
                  placeholder={settingsModalType === 'Holiday' ? 'e.g. Lunar New Year' : 'e.g. Make-up Shift'}
                  value={settingsForm.name}
                  onChange={(e) => setSettingsForm({ ...settingsForm, name: e.target.value })}
                />
              </div>
              <div>
                <label className="fieldLabel">Start Date</label>
                <input
                  type="date"
                  className="nbins-input"
                  value={settingsForm.startDate}
                  onChange={(e) => setSettingsForm({ ...settingsForm, startDate: e.target.value })}
                />
              </div>
              {settingsModalType === 'Holiday' && (
                <div>
                  <label className="fieldLabel">End Date (Optional)</label>
                  <input
                    type="date"
                    className="nbins-input"
                    value={settingsForm.endDate}
                    min={settingsForm.startDate}
                    onChange={(e) => setSettingsForm({ ...settingsForm, endDate: e.target.value })}
                  />
                  <p className="helperText">Leave blank for a single-day holiday.</p>
                </div>
              )}
            </div>

            <div className="modalActions">
              <button onClick={() => setShowSettingsModal(false)} className="nbins-button secondary">
                Cancel
              </button>
              <button onClick={handleSaveSettings} className="nbins-button">
                Save Entry
              </button>
            </div>
          </div>
        </div>
      )}
    </HrPage>
  )
}
