import type { EmployeeRow } from '@nbw/shared'
import type { Person } from '../types'

/** Board people straight from the employee list. The department is shown as the discipline, the position as the note. */
export const peopleFromEmployees = (employees: EmployeeRow[]): Person[] =>
  employees.map((employee) => ({
    id: employee.id,
    name: employee.fullName,
    specialty: employee.department || employee.position,
    note: employee.position,
    active: employee.status !== 'Resigned',
  }))
