import type { AppData, Ship } from '../types'
import { formatDate, inclusiveDays, todayIso } from './date'

// Builds a SpreadsheetML (Excel 2003 XML) workbook with no dependencies;
// opens directly in Excel and WPS, and supports Unicode sheet names and multiple sheets.

/** 过滤 XML 1.0 非法控制字符（保留制表符、换行符和回车符）。 */
const stripInvalidXmlControlChars = (value: string): string => {
  let result = ''
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    const isInvalidControl =
      (code <= 0x1f && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f
    if (!isInvalidControl) result += value[i]
  }
  return result
}

const escapeXml = (value: string): string =>
  stripInvalidXmlControlChars(value).replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&': return '&amp;'
      case '<': return '&lt;'
      case '>': return '&gt;'
      case '"': return '&quot;'
      default: return '&apos;'
    }
  })

const cell = (value: string | number, styleId?: string): string => {
  const style = styleId ? ` ss:StyleID="${styleId}"` : ''
  if (typeof value === 'number') {
    return `<Cell${style}><Data ss:Type="Number">${value}</Data></Cell>`
  }
  return `<Cell${style}><Data ss:Type="String">${escapeXml(value)}</Data></Cell>`
}

const headerRow = (labels: string[]): string =>
  `<Row>${labels.map((label) => cell(label, 'header')).join('')}</Row>`

const dataRow = (values: Array<string | number>): string =>
  `<Row>${values.map((value) => cell(value)).join('')}</Row>`

const shipStatus = (ship: Ship, today: string): string => {
  if (today < ship.startDate) return 'Not started'
  if (today < ship.dockInDate) return 'Under construction'
  if (today < ship.dockOutDate) return 'In dock'
  if (today < ship.deliveryDate) return 'Outfitting'
  return 'Delivered'
}

export const buildWorkbookXml = (data: AppData): string => {
  const projectById = new Map(data.projects.map((project) => [project.id, project]))
  const personById = new Map(data.people.map((person) => [person.id, person]))
  const today = todayIso()

  const shipRows = [...data.ships]
    .sort((a, b) => a.order - b.order)
    .map((ship) =>
      dataRow([
        projectById.get(ship.projectId)?.name ?? ship.projectId,
        ship.hullNumber,
        formatDate(ship.startDate),
        formatDate(ship.dockInDate),
        formatDate(ship.dockOutDate),
        formatDate(ship.deliveryDate),
        inclusiveDays(ship.startDate, ship.deliveryDate),
        shipStatus(ship, today),
      ]),
    )

  const projectOrder = new Map(data.projects.map((project) => [project.id, project.order]))
  const assignmentRows = [...data.assignments]
    .sort(
      (a, b) =>
        (projectOrder.get(a.projectId) ?? 0) - (projectOrder.get(b.projectId) ?? 0) ||
        (personById.get(a.personId)?.name ?? '').localeCompare(personById.get(b.personId)?.name ?? '', 'en') ||
        a.startDate.localeCompare(b.startDate),
    )
    .map((assignment) =>
      dataRow([
        projectById.get(assignment.projectId)?.name ?? assignment.projectId,
        personById.get(assignment.personId)?.name ?? assignment.personId,
        personById.get(assignment.personId)?.specialty ?? '',
        formatDate(assignment.startDate),
        formatDate(assignment.endDate),
        inclusiveDays(assignment.startDate, assignment.endDate),
        assignment.note,
      ]),
    )

  const worksheet = (name: string, widths: number[], rows: string[]): string => `
 <Worksheet ss:Name="${escapeXml(name)}">
  <Table>
   ${widths.map((width) => `<Column ss:Width="${width}"/>`).join('')}
   ${rows.join('\n   ')}
  </Table>
 </Worksheet>`

  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="header">
   <Font ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#18344A" ss:Pattern="Solid"/>
   <Alignment ss:Vertical="Center"/>
  </Style>
  <Style ss:ID="default">
   <Alignment ss:Vertical="Center"/>
  </Style>
 </Styles>${worksheet(
   'Ship Milestones',
   [110, 90, 95, 95, 95, 95, 80, 80],
   [headerRow(['Project', 'Hull No.', 'Start', 'Dock In', 'Dock Out', 'Delivery', 'Build Days', 'Status']), ...shipRows],
 )}${worksheet(
   'Assignments',
   [110, 90, 90, 95, 95, 70, 220],
   [headerRow(['Project', 'Person', 'Discipline', 'On Site', 'Off Site', 'Days', 'Note']), ...assignmentRows],
 )}
</Workbook>`
}

export const downloadExcelWorkbook = (data: AppData): void => {
  // The BOM makes Excel detect UTF-8 correctly (e.g. for non-ASCII names)
  const blob = new Blob(['\uFEFF', buildWorkbookXml(data)], { type: 'application/vnd.ms-excel;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `ships-and-assignments-${todayIso()}.xls`
  anchor.click()
  URL.revokeObjectURL(url)
}
