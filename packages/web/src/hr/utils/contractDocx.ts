// The browser half of HR2 utils/contractGenerator.ts: fills a Word template with docxtemplater + pizzip.
import Docxtemplater from 'docxtemplater'
import PizZip from 'pizzip'
import { mapContractDataToFields, validateContractData, validateTemplateName, type ContractData } from '@nbw/shared'
import { downloadBlob } from './download'

export function validateTemplateFile(file: File): { valid: boolean; error?: string } {
  const error = validateTemplateName(file.name, file.size)
  return error ? { valid: false, error } : { valid: true }
}

/** Reads a file; FileReader fallback for browsers without Blob.arrayBuffer (as in HR2). */
export const readBuffer = (file: Blob): Promise<ArrayBuffer> =>
  typeof file.arrayBuffer === 'function'
    ? file.arrayBuffer()
    : new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as ArrayBuffer)
        reader.onerror = () => reject(reader.error)
        reader.readAsArrayBuffer(file)
      })

/** Renders the template with the contract fields and returns the .docx. Unknown placeholders are an error, as in HR2. */
export async function renderContract(template: File, data: ContractData): Promise<Blob> {
  const issue = validateContractData(data) || validateTemplateFile(template).error
  if (issue) throw new Error(issue)
  const zip = new PizZip(await readBuffer(template))
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    errorLogging: false,
    nullGetter: (part) => {
      throw new Error('Unknown or missing template field: ' + part.value)
    },
    linebreaks: true,
    delimiters: { start: '{', end: '}' },
  })
  doc.render(mapContractDataToFields(data))
  return doc.getZip().generate({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }) as Blob
}

export async function generateContract(options: { template: File; data: ContractData; filename?: string; signal?: AbortSignal }): Promise<void> {
  try {
    const blob = await renderContract(options.template, options.data)
    if (options.signal?.aborted) return
    downloadBlob(blob, options.filename || `${options.data.employee.fullName}_${options.data.position}_合同_${options.data.startDate}.docx`)
  } catch (error) {
    throw new Error(`合同生成失败: ${error instanceof Error ? error.message : '未知错误'}`)
  }
}
