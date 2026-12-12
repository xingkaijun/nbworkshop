import { createReadStream, realpathSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import type { IncomingMessage } from 'node:http';
import { Hono, type Context } from 'hono';
import { can, FLEET_PARTICULARS_ID, isAdminKind, isRecordKind, isValidMonth, MAX_EMPLOYEE_FILE_BYTES, MAX_TEMPLATE_BYTES, ValidationError, type RecordKind } from '@nbw/shared';
import { getAuditEntry, listAudit, type Principal } from './audit';
import { createAuthenticator, type Authenticator } from './auth';
import { BoardConflictProblem, readBoard, writeBoard } from './board';
import { inside, type Config } from './config';
import { openDb, type Db } from './db';
import {
  createEmployee,
  deleteEmployee,
  getEmployee,
  listEmployees,
  readAllAdminRecords,
  readAllMemberRecords,
  readAllRecords,
  replaceRecords,
  updateEmployee,
} from './employees';
import { computePayroll, deleteEmployeeFile, deleteTemplate, insertFile, listFiles, readCalendar, readFile, resumeHref, writeCalendar } from './hr';
import { HttpProblem } from './errors';
import { readParticulars, readShipNames, writeParticulars } from './particulars';

export const MAX_BODY_BYTES = 8 * 1024 * 1024;

type Env = { Variables: { user: Principal } };

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

export function csp(config: Config): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "form-action 'self' " + new URL(config.logoutUrl).origin,
  ].join('; ');
}

/** Reads the request body of type `type`, refusing more than `max` bytes (by header and while streaming). */
async function readBody(c: Context, type: string, max: number, errors: { type: string; tooLarge: string; empty: string }): Promise<Buffer> {
  if (c.req.header('content-type')?.split(';')[0].trim().toLowerCase() !== type) throw new HttpProblem(415, errors.type);
  if (Number(c.req.header('content-length')) > max) throw new HttpProblem(413, errors.tooLarge);
  const body = c.req.raw.body;
  if (!body) throw new HttpProblem(400, errors.empty);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      throw new HttpProblem(413, errors.tooLarge);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, size);
}

async function readJson(c: Context, max = MAX_BODY_BYTES): Promise<unknown> {
  const bytes = await readBody(c, 'application/json', max, { type: 'json_required', tooLarge: 'body_too_large', empty: 'invalid_json' });
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new HttpProblem(400, 'invalid_json');
  }
}

/** Reads a raw file upload (application/octet-stream) of at most `max` bytes. */
async function readBytes(c: Context, max: number): Promise<Uint8Array> {
  return new Uint8Array(await readBody(c, 'application/octet-stream', max, { type: 'binary_required', tooLarge: 'file_too_large', empty: 'empty_file' }));
}

/** Types the browser may show in a tab instead of downloading (on request, with `?inline=1`). */
export const PREVIEW_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);

/**
 * For a previewed file: the browser's own PDF or image viewer needs object-src (Chrome renders PDFs as an embedded
 * viewer), nothing else is allowed, and the page still cannot be framed.
 */
export const PREVIEW_CSP = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; object-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const download = (name: string, type: string, data: Uint8Array, inline = false) => {
  const preview = inline && PREVIEW_TYPES.has(type);
  return new Response(Buffer.from(data), {
    headers: {
      'Content-Type': type,
      'Content-Disposition': `${preview ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
      ...(preview ? { 'Content-Security-Policy': PREVIEW_CSP } : {}),
    },
  });
};

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

function staticResponse(config: Config, method: string, path: string): Response {
  const isAsset = /^\/assets\/[A-Za-z0-9_.-]+$/.test(path);
  const isPublic = ['/pg-logo.jpg', '/favicon.ico'].includes(path);
  // Client-side routes (no file extension) are served index.html so deep links and reloads work.
  const isRoute = !path.includes('.') && !path.startsWith('/api/');
  const file = isAsset || isPublic ? path.slice(1) : isRoute || path === '/index.html' ? 'index.html' : '';
  const type = TYPES[extname(file)];
  if (!file || !type) throw new HttpProblem(404, 'not_found');
  let absolute: string;
  try {
    absolute = realpathSync(resolve(config.distDir, file));
    if (!inside(config.distDir, absolute) || !statSync(absolute).isFile()) throw Error();
  } catch {
    throw new HttpProblem(404, 'not_found');
  }
  const headers = { 'Content-Type': type, ...(isAsset ? { 'Cache-Control': 'private, max-age=31536000, immutable' } : {}) };
  if (method === 'HEAD') return new Response(null, { headers });
  return new Response(Readable.toWeb(createReadStream(absolute)) as ReadableStream, { headers });
}

export interface App {
  fetch: (request: Request, env?: unknown) => Response | Promise<Response>;
  db: Db;
  close(): void;
}

export function createApp(config: Config, deps: { db?: Db; authenticate?: Authenticator } = {}): App {
  const db = deps.db ?? openDb(config.dataDir);
  const authenticate = deps.authenticate ?? createAuthenticator(config);
  const app = new Hono<Env>();

  const policy = csp(config);
  // Set after the handler ran, so they also apply to raw Responses (static files) and to error responses.
  app.use('*', async (c, next) => {
    await next();
    const headers = c.res.headers;
    if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'private, no-store');
    headers.set('Vary', 'X-Auth-Token');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('X-Frame-Options', 'DENY');
    // A previewed file brings its own, equally strict policy (see PREVIEW_CSP).
    if (!headers.has('Content-Security-Policy')) headers.set('Content-Security-Policy', policy);
  });

  app.get('/health', (c) => c.json({ ok: true }));

  app.use('*', async (c, next) => {
    if (c.req.path === '/health') return next();
    const incoming = (c.env as { incoming?: IncomingMessage } | undefined)?.incoming;
    const tokens = incoming ? incoming.headersDistinct['x-auth-token'] : [c.req.header('x-auth-token')].filter((t): t is string => Boolean(t));
    const user = await authenticate(tokens);
    c.set('user', user);
    if (c.req.path.startsWith('/api/')) {
      const principal = c.req.header('x-nbw-principal');
      if (principal !== undefined && principal !== encodeURIComponent(user.id)) throw new HttpProblem(403, 'principal_changed');
      if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header('origin') !== config.origin) throw new HttpProblem(403, 'origin_required');
    }
    await next();
  });

  app.get('/api/session', (c) => {
    const user = c.get('user');
    return c.json({
      user: { id: user.id, name: user.name, role: user.role },
      logoutUrl: config.logoutUrl,
      canSeeSalary: can(user.role, 'salary.read'),
      canEditParticulars: can(user.role, 'particulars.write'),
    });
  });

  // ---- employees
  app.get('/api/employees', (c) => {
    if (!can(c.get('user').role, 'employee.read')) throw new HttpProblem(403, 'read_only');
    return c.json({ employees: listEmployees(db) });
  });

  app.post('/api/employees', async (c) => {
    const user = c.get('user');
    if (!can(user.role, 'employee.write')) throw new HttpProblem(403, 'read_only');
    const employee = createEmployee(db, user, asObject(await readJson(c)).employee);
    return c.json({ employee }, 201);
  });

  app.get('/api/employees/:id', (c) => {
    const user = c.get('user');
    if (!can(user.role, 'employee.read')) throw new HttpProblem(403, 'read_only');
    const employee = getEmployee(db, c.req.param('id'));
    return c.json({ employee, records: readAllRecords(db, user, employee.id) });
  });

  app.put('/api/employees/:id', async (c) => {
    const user = c.get('user');
    if (!can(user.role, 'employee.write')) throw new HttpProblem(403, 'read_only');
    const body = asObject(await readJson(c));
    return c.json({ employee: updateEmployee(db, user, c.req.param('id'), body.version, body.employee) });
  });

  app.put('/api/employees/:id/records/:kind', async (c) => {
    const user = c.get('user');
    const kind = c.req.param('kind');
    if (!isRecordKind(kind)) throw new HttpProblem(404, 'unknown_record_kind');
    // Salary and evaluations: refuse before touching the body or the database.
    if (isAdminKind(kind)) {
      if (!can(user.role, kind === 'salary' ? 'salary.write' : 'evaluation.write')) throw new HttpProblem(403, 'admin_required');
    } else if (!can(user.role, 'employee.write')) {
      throw new HttpProblem(403, 'read_only');
    }
    const body = asObject(await readJson(c));
    const result = replaceRecords(db, user, c.req.param('id'), kind as RecordKind, body.version, body.records);
    return c.json({ ...result, records: readAllRecords(db, user, c.req.param('id')) });
  });

  app.delete('/api/employees/:id', (c) => {
    const user = c.get('user');
    // Deleting also removes salary and evaluations, so only an admin may do it.
    if (!can(user.role, 'employee.delete')) throw new HttpProblem(403, 'admin_required');
    deleteEmployee(db, user, c.req.param('id'), Number(c.req.query('version')));
    return c.json({ ok: true });
  });

  // ---- HR phase 2: bulk records, holiday calendar, payroll, résumés and contract templates
  app.get('/api/hr/records', (c) => {
    if (!can(c.get('user').role, 'employee.read')) throw new HttpProblem(403, 'read_only');
    // Member kinds only (contracts, leave, overtime, project history, remarks); never reads the admin table.
    return c.json({ records: readAllMemberRecords(db) });
  });

  app.get('/api/hr/admin-records', (c) => {
    const user = c.get('user');
    if (!can(user.role, 'salary.read') || !can(user.role, 'evaluation.read')) throw new HttpProblem(403, 'admin_required');
    return c.json({ records: readAllAdminRecords(db) });
  });

  app.get('/api/hr/calendar', (c) => {
    if (!can(c.get('user').role, 'employee.read')) throw new HttpProblem(403, 'read_only');
    return c.json(readCalendar(db));
  });

  app.put('/api/hr/calendar', async (c) => {
    const user = c.get('user');
    if (!can(user.role, 'employee.write')) throw new HttpProblem(403, 'read_only');
    const body = asObject(await readJson(c, 1024 * 1024));
    return c.json(writeCalendar(db, user, body.revision, body));
  });

  app.get('/api/payroll', (c) => {
    const user = c.get('user');
    if (!can(user.role, 'payroll.read')) throw new HttpProblem(403, 'admin_required');
    const month = c.req.query('month');
    if (!isValidMonth(month)) throw new HttpProblem(400, 'invalid_month');
    return c.json({ month, rows: computePayroll(db, month) });
  });

  app.get('/api/employees/:id/files', (c) => {
    if (!can(c.get('user').role, 'employee.read')) throw new HttpProblem(403, 'read_only');
    const employee = getEmployee(db, c.req.param('id'));
    return c.json({ files: listFiles(db, 'resume', employee.id).map((f) => ({ ...f, url: resumeHref(employee.id, f.id) })) });
  });

  app.post('/api/employees/:id/files', async (c) => {
    const user = c.get('user');
    if (!can(user.role, 'employee.write')) throw new HttpProblem(403, 'read_only');
    const employee = getEmployee(db, c.req.param('id'));
    const file = insertFile(db, user, 'resume', c.req.query('name') ?? '', await readBytes(c, MAX_EMPLOYEE_FILE_BYTES), employee.id);
    return c.json({ file: { ...file, url: resumeHref(employee.id, file.id) } }, 201);
  });

  app.get('/api/employees/:id/files/:fileId', (c) => {
    if (!can(c.get('user').role, 'employee.read')) throw new HttpProblem(403, 'read_only');
    const { file, data } = readFile(db, 'resume', c.req.param('fileId'), c.req.param('id'));
    return download(file.name, file.contentType, data, c.req.query('inline') === '1');
  });

  app.delete('/api/employees/:id/files/:fileId', (c) => {
    const user = c.get('user');
    if (!can(user.role, 'employee.write')) throw new HttpProblem(403, 'read_only');
    deleteEmployeeFile(db, user, c.req.param('id'), c.req.param('fileId'));
    return c.json({ ok: true });
  });

  app.get('/api/contract-templates', (c) => {
    if (!can(c.get('user').role, 'employee.read')) throw new HttpProblem(403, 'read_only');
    return c.json({ templates: listFiles(db, 'template') });
  });

  app.post('/api/contract-templates', async (c) => {
    const user = c.get('user');
    // Templates are shared by everyone generating contracts: only an admin may replace them.
    if (!can(user.role, 'template.write')) throw new HttpProblem(403, 'admin_required');
    const file = insertFile(db, user, 'template', c.req.query('name') ?? '', await readBytes(c, MAX_TEMPLATE_BYTES));
    return c.json({ template: file }, 201);
  });

  app.get('/api/contract-templates/:id', (c) => {
    if (!can(c.get('user').role, 'employee.read')) throw new HttpProblem(403, 'read_only');
    const { file, data } = readFile(db, 'template', c.req.param('id'));
    return download(file.name, file.contentType, data);
  });

  app.delete('/api/contract-templates/:id', (c) => {
    const user = c.get('user');
    if (!can(user.role, 'template.write')) throw new HttpProblem(403, 'admin_required');
    deleteTemplate(db, user, c.req.param('id'));
    return c.json({ ok: true });
  });

  // ---- board
  app.get('/api/board', (c) => {
    if (!can(c.get('user').role, 'board.read')) throw new HttpProblem(403, 'read_only');
    const board = readBoard(db);
    c.header('ETag', board.tag);
    return c.json(board.data);
  });

  app.put('/api/board', async (c) => {
    const user = c.get('user');
    if (!can(user.role, 'board.write')) throw new HttpProblem(403, 'read_only');
    if (!c.req.header('if-match')) throw new HttpProblem(428, 'revision_required');
    // Either the board itself, or { board, base } where base is the board this tab started from: with a base, a
    // save made after someone else's is merged row by row instead of refused.
    const body = asObject(await readJson(c, MAX_BODY_BYTES * 2));
    const withBase = 'board' in body;
    const board = writeBoard(db, user, c.req.header('if-match'), withBase ? body.board : body, withBase ? body.base : undefined);
    c.header('ETag', board.tag);
    if (board.merged) c.header('X-NBW-Merged', '1');
    return c.json(board.data);
  });

  // ---- ship particulars. The fleet-wide record (Manager & DPA) has its own path; "*fleet*" is not a ship id.
  app.get('/api/fleet/particulars', (c) => c.json({ particulars: readParticulars(db, FLEET_PARTICULARS_ID) }));
  app.put('/api/fleet/particulars', async (c) => {
    const user = c.get('user');
    if (!can(user.role, 'particulars.write')) throw new HttpProblem(403, 'read_only');
    const body = asObject(await readJson(c, 1024 * 1024));
    return c.json({ particulars: writeParticulars(db, user, FLEET_PARTICULARS_ID, body.version, body.particulars) });
  });
  const shipParam = (id: string) => {
    if (id === FLEET_PARTICULARS_ID) throw new HttpProblem(404, 'ship_not_found');
    return id;
  };
  // Ship names for the Ships page, in one request instead of one per ship.
  app.get('/api/ship-names', (c) => c.json({ names: readShipNames(db) }));
  app.get('/api/ships/:id/particulars', (c) => c.json({ particulars: readParticulars(db, shipParam(c.req.param('id'))) }));

  app.put('/api/ships/:id/particulars', async (c) => {
    const user = c.get('user');
    if (!can(user.role, 'particulars.write')) throw new HttpProblem(403, 'read_only');
    const body = asObject(await readJson(c, 1024 * 1024));
    return c.json({ particulars: writeParticulars(db, user, shipParam(c.req.param('id')), body.version, body.particulars) });
  });

  // ---- audit
  app.get('/api/audit', (c) => {
    const user = c.get('user');
    if (!can(user.role, 'audit.read')) throw new HttpProblem(403, 'read_only');
    const limit = Math.min(Math.max(Number(c.req.query('limit')) || 100, 1), 500);
    const before = c.req.query('before') ? Number(c.req.query('before')) : undefined;
    if (before !== undefined && !Number.isSafeInteger(before)) throw new HttpProblem(400, 'invalid_before');
    return c.json({
      entries: listAudit(db, user.role, { limit, before, entity: c.req.query('entity') || undefined, entityId: c.req.query('entityId') || undefined }),
    });
  });

  app.get('/api/audit/:id', (c) => {
    const user = c.get('user');
    if (!can(user.role, 'audit.read')) throw new HttpProblem(403, 'read_only');
    const id = Number(c.req.param('id'));
    if (!Number.isSafeInteger(id)) throw new HttpProblem(404, 'not_found');
    const entry = getAuditEntry(db, user.role, id);
    if (!entry) throw new HttpProblem(404, 'not_found');
    return c.json({ entry });
  });

  // ---- web app
  app.all('*', (c) => {
    if (c.req.path.startsWith('/api/') || !['GET', 'HEAD'].includes(c.req.method)) throw new HttpProblem(404, 'not_found');
    return staticResponse(config, c.req.method, c.req.path);
  });

  app.onError((error, c) => {
    if (error instanceof BoardConflictProblem) return c.json({ error: error.code, code: error.code, conflicts: error.conflicts }, 412);
    if (error instanceof HttpProblem) return c.json({ error: error.code, code: error.code }, error.status as 400);
    if (error instanceof ValidationError) return c.json({ error: error.code, code: error.code }, 422);
    console.error(error);
    return c.json({ error: 'internal_error', code: 'internal_error' }, 500);
  });

  return { fetch: app.fetch, db, close: () => db.close() };
}
