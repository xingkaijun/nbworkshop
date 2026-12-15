/** Roles of the `nbworkshop` app in kjx-auth, highest first. */
export const APP_ROLES = ['admin', 'member'] as const;
export type AppRole = (typeof APP_ROLES)[number];

export type Action =
  | 'employee.read'
  | 'employee.write'
  | 'salary.read'
  | 'salary.write'
  | 'evaluation.read'
  | 'evaluation.write'
  | 'employee.delete'
  | 'payroll.read'
  /** Upload and delete the shared contract templates. */
  | 'template.write'
  /** Download the whole HR dataset (with salary and evaluations) as HR2-style JSON. */
  | 'hr.export'
  | 'board.read'
  | 'board.write'
  | 'particulars.write'
  | 'audit.read';

const MEMBER: ReadonlySet<Action> = new Set<Action>(['employee.read', 'employee.write', 'board.read', 'board.write', 'particulars.write', 'audit.read']);
const ADMIN: ReadonlySet<Action> = new Set<Action>([...MEMBER, 'salary.read', 'salary.write', 'evaluation.read', 'evaluation.write', 'employee.delete', 'payroll.read', 'template.write', 'hr.export']);

/** Two levels: admin also sees and edits salary and evaluations; member edits everything else. */
export const can = (role: AppRole, action: Action): boolean => (role === 'admin' ? ADMIN : MEMBER).has(action);

export const isAppRole = (value: unknown): value is AppRole => value === 'admin' || value === 'member';
