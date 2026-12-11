/** Stored files: résumés (per employee) and contract templates. */
export const FILE_KINDS = ['resume', 'template'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export const MAX_RESUME_BYTES = 25 * 1024 * 1024;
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

/** A plain file name (no path) of a PDF, DOC or DOCX résumé, like HR2's WebDAV attachment rule. */
export const isResumeName = (name: string) =>
  typeof name === 'string' && name.length <= 200 && !!name.trim() && !controls(name) && !/[/\\]/.test(name) && name !== '.' && name !== '..' && /\.(pdf|docx?)$/i.test(name);

export const isTemplateName = (name: string) =>
  typeof name === 'string' && name.length <= 200 && !!name.trim() && !controls(name) && !/[/\\]/.test(name) && /\.docx$/i.test(name);

export const documentContentType = (name: string) =>
  /\.pdf$/i.test(name)
    ? 'application/pdf'
    : /\.docx$/i.test(name)
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : /\.doc$/i.test(name)
        ? 'application/msword'
        : 'application/octet-stream';
