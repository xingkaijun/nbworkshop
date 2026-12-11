import type { AppData, Project, Ship } from '../../types'

// Fictional series, hull numbers and dates for tests. Never put a real ship schedule in this repository.
export const seedProjects: Project[] = [
  { id: 'a', name: 'Series A', color: '#2A78D6', order: 0, active: true },
  { id: 'b', name: 'Series B', color: '#EB6834', order: 1, active: true },
  { id: 'c', name: 'Series C', color: '#1BAF7A', order: 2, active: true },
  { id: 'd', name: 'Series D', color: '#EDA100', order: 3, active: true },
  { id: 'e', name: 'Series E', color: '#E87BA4', order: 4, active: true },
  { id: 'x', name: 'Series X (TBC)', color: '#4A3AA7', order: 5, active: true },
]

const ships: Array<[string, string, string, string, string, string]> = [
  ['a', 'H9101', '2025-03-03', '2025-09-29', '2025-12-28', '2026-04-27'],
  ['a', 'H9102', '2025-05-03', '2025-11-29', '2026-02-27', '2026-06-27'],
  ['a', 'H9103', '2025-07-03', '2026-01-29', '2026-04-29', '2026-08-27'],
  ['a', 'H9104', '2025-09-02', '2026-03-31', '2026-06-29', '2026-10-27'],
  ['a', 'H9105', '2025-11-02', '2026-05-31', '2026-08-29', '2026-12-27'],
  ['a', 'H9106', '2026-01-02', '2026-07-31', '2026-10-29', '2027-02-26'],
  ['b', 'H9201', '2026-03-04', '2026-09-30', '2026-12-29', '2027-04-28'],
  ['b', 'H9202', '2026-05-04', '2026-11-30', '2027-02-28', '2027-06-28'],
  ['c', 'H9301', '2026-07-04', '2027-01-30', '2027-04-30', '2027-08-28'],
  ['c', 'H9302', '2026-09-03', '2027-04-01', '2027-06-30', '2027-10-28'],
  ['c', 'H9303', '2026-11-03', '2027-06-01', '2027-08-30', '2027-12-28'],
  ['d', 'H9401', '2027-01-03', '2027-08-01', '2027-10-30', '2028-02-27'],
  ['d', 'H9402', '2027-03-05', '2027-10-01', '2027-12-30', '2028-04-28'],
  ['d', 'H9403', '2027-05-05', '2027-12-01', '2028-02-29', '2028-06-28'],
  ['d', 'H9404', '2027-07-05', '2028-01-31', '2028-04-30', '2028-08-28'],
  ['e', 'H9501', '2027-09-04', '2028-04-01', '2028-06-30', '2028-10-28'],
  ['e', 'H9502', '2027-11-04', '2028-06-01', '2028-08-30', '2028-12-28'],
  ['e', 'H9503', '2028-01-04', '2028-08-01', '2028-10-30', '2029-02-27'],
  ['x', 'TX1', '2028-03-05', '2028-10-01', '2028-12-30', '2029-04-29'],
  ['x', 'TX2', '2028-05-05', '2028-12-01', '2029-03-01', '2029-06-29'],
  ['x', 'TX3', '2028-07-05', '2029-01-31', '2029-05-01', '2029-08-29'],
  ['x', 'TX4', '2028-09-04', '2029-04-02', '2029-07-01', '2029-10-29'],
]

export const seedShips: Ship[] = ships.map(
  ([projectId, hullNumber, startDate, dockInDate, dockOutDate, deliveryDate], order) => ({
    id: `${projectId}-${hullNumber.toLowerCase()}`,
    projectId,
    hullNumber,
    startDate,
    dockInDate,
    dockOutDate,
    deliveryDate,
    order,
  }),
)

export const createSeedData = (): AppData => ({
  version: 3,
  projects: seedProjects.map((project) => ({ ...project })),
  ships: seedShips.map((ship) => ({ ...ship })),
  people: [],
  assignments: [],
})
