/**
 * Stored files: an employee's files (résumé, certificates, scans…) and contract templates.
 * The kind of an employee file is 'resume' in the database for historical reasons (HR2 only kept a résumé).
 */
export type FileKind = 'resume' | 'template';

export const MAX_EMPLOYEE_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_TEMPLATE_BYTES = 10 * 1024 * 1024;

export interface StoredFile {
  id: string;
  kind: FileKind;
  employeeId: string;
  name: string;
  contentType: string;
  size: number;
  createdAt: string;
  createdBy: string;
}

const controls = (s: string) => Array.from(s).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

const CONTENT_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
};
const extension = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '';

/** File types an employee file may have (documents, spreadsheets, slides, text and photos). */
export const EMPLOYEE_FILE_EXTENSIONS = Object.keys(CONTENT_TYPES);

/** A plain file name (no path) with one of EMPLOYEE_FILE_EXTENSIONS. */
export const isEmployeeFileName = (name: string) =>
  typeof name === 'string' && name.length <= 200 && !!name.trim() && !controls(name) && !/[/\\]/.test(name) && name !== '.' && name !== '..' && Object.hasOwn(CONTENT_TYPES, extension(name));

export const isTemplateName = (name: string) =>
  typeof name === 'string' && name.length <= 200 && !!name.trim() && !controls(name) && !/[/\\]/.test(name) && /\.docx$/i.test(name);

export const documentContentType = (name: string) =>
  Object.hasOwn(CONTENT_TYPES, extension(name)) ? CONTENT_TYPES[extension(name)] : 'application/octet-stream';
