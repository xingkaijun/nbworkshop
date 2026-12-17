import { describe, expect, it } from 'vitest'
import type { Project, Ship } from '@nbw/shared'
import { formatDate } from '../board/utils/date'
import { dateFill, EXPIRED_FILL, milestoneTable, THIS_MONTH_FILL } from '../pages/ShipsPage'

const project: Project = { id: 'p1', name: 'VLEC', color: '#2A78D6', order: 0, active: true }
const ship: Ship = {
  id: 's1', projectId: 'p1', hullNumber: 'H1', order: 0,
  startDate: '2026-01-10', dockInDate: '2026-05-10', dockOutDate: '2026-06-20', trialDate: '2026-06-25', deliveryDate: '2026-09-01',
}

describe('milestone fills', () => {
  it('greys past dates, highlights later dates in the current month, leaves the rest', () => {
    expect(dateFill('2026-06-10', '2026-06-15')).toBe(EXPIRED_FILL)
    expect(dateFill('2026-06-15', '2026-06-15')).toBe(THIS_MONTH_FILL)
    expect(dateFill('2026-06-25', '2026-06-15')).toBe(THIS_MONTH_FILL)
    expect(dateFill('2026-07-01', '2026-06-15')).toBeUndefined()
    expect(dateFill('', '2026-06-15')).toBeUndefined()
  })
  it('carries the fills into the copied HTML table and includes both delivery dates', () => {
    const { html, text } = milestoneTable(project, [{ ...ship, contractDeliveryDate: '2026-08-15' }], { s1: 'Alpha' }, '2026-06-15')
    expect(text.split('\n')[0]).toBe('Hull no.\tShip name\tStart\tDock in\tDock out\tTrial\tDelivery\tCont. Deliv.')
    expect(text.split('\n')[1].split('\t').slice(-2)).toEqual([formatDate('2026-09-01'), formatDate('2026-08-15')])
    expect(html.match(new RegExp(EXPIRED_FILL, 'gi'))?.length).toBe(4) // two cells, bgcolor + style each
    expect(html.match(new RegExp(THIS_MONTH_FILL, 'gi'))?.length).toBe(4)
  })
})
