import { describe, expect, it } from 'vitest'
import type { Project, Ship } from '../types'
import { buildShipImportPlan, normalizeDate, parseShipTable } from '../utils/shipImport'

const project: Project = { id: 'p1', name: 'VLEC', color: '#2A78D6', order: 0, active: true }
const ship: Ship = { id: 's1', projectId: 'p1', hullNumber: 'H9101', startDate: '2026-01-01', dockInDate: '2026-02-01', dockOutDate: '2026-03-01', deliveryDate: '2026-04-01', order: 0 }

describe('parseShipTable', () => {
  it('reads tab separated rows in the default column order', () => {
    const rows = parseShipTable('VLEC\tH9101\t2026-01-01\t2026-02-01\t2026-03-01\t2026-04-01\n')
    expect(rows).toEqual([{ project: 'VLEC', hullNumber: 'H9101', startDate: '2026-01-01', dockInDate: '2026-02-01', dockOutDate: '2026-03-01', deliveryDate: '2026-04-01', trialDate: '' }])
  })
  it('reads an optional trial column, by position or by header', () => {
    expect(parseShipTable('VLEC\tH1\t2026-01-01\t2026-02-01\t2026-03-01\t2026-04-01\t2026-03-20')[0].trialDate).toBe('2026-03-20')
    expect(parseShipTable('Project\tHull no.\tStart\tDock in\tDock out\tDelivery\tTrial\nVLEC\tH1\t2026-01-01\t2026-02-01\t2026-03-01\t2026-04-01\t2026/3/20')[0].trialDate).toBe('2026-03-20')
  })
  it('finds columns by header name, in any order, English or Chinese', () => {
    const rows = parseShipTable('船号\t项目\t交船\t开工\t进坞\t出坞\nH1\tLNG\t2027/1/5\t2025/2/13\t2026/4/1\t2026/6/26')
    expect(rows[0]).toMatchObject({ hullNumber: 'H1', project: 'LNG', startDate: '2025-02-13', dockInDate: '2026-04-01', dockOutDate: '2026-06-26', deliveryDate: '2027-01-05' })
  })
  it('reads CSV with quoted cells', () => {
    const rows = parseShipTable('Project,Hull no.,Start,Dock in,Dock out,Delivery\n"Big, Series",H9,2026-01-01,2026-02-01,2026-03-01,2026-04-01')
    expect(rows[0].project).toBe('Big, Series')
  })
  it('ignores blank lines and pads dates', () => {
    expect(parseShipTable('\n\n')).toEqual([])
    expect(normalizeDate('2026.3.7')).toBe('2026-03-07')
    expect(normalizeDate('07/03/2026')).toBe('07/03/2026') // ambiguous: left alone, rejected later
  })
})

describe('buildShipImportPlan trial date', () => {
  const base = { project: 'VLEC', hullNumber: 'H9101', startDate: '2026-01-01', dockInDate: '2026-02-01', dockOutDate: '2026-03-01', deliveryDate: '2026-04-01' }
  it('sets the trial date, skips one outside dock out and delivery, and keeps an existing one when the column is empty', () => {
    expect(buildShipImportPlan([ship], [project], [{ ...base, trialDate: '2026-03-20' }]).updated[0].trialDate).toBe('2026-03-20')
    expect(buildShipImportPlan([ship], [project], [{ ...base, trialDate: '2026-05-01' }]).skipped).toHaveLength(1)
    const withTrial = { ...ship, trialDate: '2026-03-20' }
    expect(buildShipImportPlan([withTrial], [project], [{ ...base, trialDate: '' }]).updated).toHaveLength(0)
  })
})

describe('buildShipImportPlan', () => {
  const record = { project: 'VLEC', hullNumber: 'H3000', startDate: '2026-05-01', dockInDate: '2026-06-01', dockOutDate: '2026-07-01', deliveryDate: '2026-08-01' }
  it('reads Cont. Deliv. separately and keeps it when older imports omit it', () => {
    const rows = parseShipTable('Project, Hull no., Start, Dock in, Dock out, Cont. Deliv., Delivery\nVLEC,H9101,2026-01-01,2026-02-01,2026-03-01,2026/3/25,2026-04-01')
    const { mergedShips, skipped } = buildShipImportPlan([ship], [project], rows)
    expect(skipped).toEqual([])
    expect(mergedShips[0]).toMatchObject({ deliveryDate: '2026-04-01', contractDeliveryDate: '2026-03-25' })
    expect(buildShipImportPlan(mergedShips, [project], [{ ...rows[0], contractDeliveryDate: '' }]).updated).toHaveLength(0)
    expect(buildShipImportPlan(mergedShips, [project], [{ ...rows[0], contractDeliveryDate: '2026-02-30' }]).skipped).toHaveLength(1)
  })
  it('adds new ships and creates unknown projects with a colour', () => {
    const plan = buildShipImportPlan([ship], [project], [record, { ...record, project: 'LNG', hullNumber: 'H3001' }])
    expect(plan.added.map((s) => s.hullNumber)).toEqual(['H3000', 'H3001'])
    expect(plan.newProjects).toEqual(['LNG'])
    expect(plan.projectsAfter).toHaveLength(2)
    expect(plan.projectsAfter[1].color).toMatch(/^#[0-9A-F]{6}$/)
    expect(plan.mergedShips).toHaveLength(3)
  })
  it('updates a ship matched by hull number, case-insensitively, and leaves others alone', () => {
    const plan = buildShipImportPlan([ship], [project], [{ ...record, hullNumber: 'h9101', deliveryDate: '2026-09-01' }])
    expect(plan.added).toHaveLength(0)
    expect(plan.updated).toHaveLength(1)
    expect(plan.mergedShips[0]).toMatchObject({ id: 's1', hullNumber: 'h9101', deliveryDate: '2026-09-01' })
  })
  it('does not report an unchanged ship as updated', () => {
    const plan = buildShipImportPlan([ship], [project], [{ project: 'VLEC', hullNumber: 'H9101', startDate: ship.startDate, dockInDate: ship.dockInDate, dockOutDate: ship.dockOutDate, deliveryDate: ship.deliveryDate }])
    expect(plan.updated).toHaveLength(0)
  })
  it('skips bad lines with a reason', () => {
    const plan = buildShipImportPlan([ship], [project], [
      { ...record, hullNumber: '' },
      { ...record, deliveryDate: '2025-01-01' },
      { ...record, startDate: '31/01/2026' },
      { ...record, project: '', hullNumber: 'NEW' },
      record,
      record,
    ])
    expect(plan.skipped.map((s) => s.reason)).toEqual([
      'No hull no.',
      expect.stringContaining('in order'),
      expect.stringContaining('YYYY-MM-DD'),
      expect.stringContaining('No project'),
      'Hull no. appears twice in the pasted data',
    ])
    expect(plan.added).toHaveLength(1)
  })
  it('skips hull numbers over 100 chars and project names over 200 chars, while allowing boundary lengths', () => {
    // 超过长度上限的船号和项目名应在预览阶段被拦截
    const plan = buildShipImportPlan([ship], [project], [
      { ...record, hullNumber: 'H'.repeat(101) },
      { ...record, hullNumber: 'H3002', project: 'P'.repeat(201) },
      { ...record, hullNumber: 'H'.repeat(100), project: 'P'.repeat(200) },
    ])
    expect(plan.skipped.map((s) => s.reason)).toEqual([
      'Hull no. is too long (100 characters max)',
      'Project name is too long (200 characters max)',
    ])
    expect(plan.added).toHaveLength(1)
    expect(plan.added[0].hullNumber).toBe('H'.repeat(100))
  })
})
