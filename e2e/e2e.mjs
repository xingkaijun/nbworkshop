// Browser end-to-end check against the harness (`pnpm e2e:server` in another shell, after `pnpm build`).
// CHROME_PATH points at a Chromium or headless-shell binary; SHOTS is where screenshots go.
import { chromium } from 'playwright-core';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8790);
const base = 'http://127.0.0.1:' + PORT;
const tokens = JSON.parse(readFileSync(resolve(here, '.tokens.json'), 'utf8'));
const shots = process.env.SHOTS || resolve(here, '.shots');
mkdirSync(shots, { recursive: true });

let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures += 1;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
};
const api = async (token, path, init = {}) => {
  const res = await fetch(base + path, { ...init, headers: { 'x-auth-token': token, ...(init.headers || {}) } });
  return { status: res.status, tag: res.headers.get('etag'), text: await res.text() };
};
const json = async (token, path) => JSON.parse((await api(token, path)).text);

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--no-sandbox', '--disable-crash-reporter', '--disable-crashpad-for-testing'],
});

async function open(role) {
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-auth-token': tokens[role] }, viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  page.on('dialog', (d) => void d.accept());
  return { page, problems, context };
}
const saved = (page) => page.locator('.sync-pill', { hasText: /^Saved$/ }).first().waitFor({ timeout: 15000 });
/** Polls until `fn` returns something truthy (the autosave runs 1.2 s after the last edit). */
const until = async (fn, timeout = 12000) => {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 200));
  }
};

// ------------------------------------------------------------------ admin: ships
{
  const { page, problems, context } = await open('admin');
  await page.goto(base + '/');
  await page.waitForURL('**/board/schedule');
  check('lands on the board', await page.getByRole('link', { name: 'Board' }).first().isVisible());
  check('banner shows name and role', await page.getByText('Alice Admin · Admin').isVisible());

  await page.getByRole('link', { name: 'Ships' }).click();
  await page.getByRole('heading', { name: /No projects yet/ }).waitFor();
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByPlaceholder('e.g. VLEC').fill('VLEC');
  await page.getByRole('button', { name: 'Save project' }).click();
  await page.getByRole('heading', { name: 'VLEC' }).waitFor();

  await page.getByRole('button', { name: 'Ship', exact: true }).first().click();
  await page.getByPlaceholder('e.g. H9101').fill('H9101');
  const dates = page.locator('.modal-panel input[type=date]');
  await dates.nth(0).fill('2027-01-01');
  await dates.nth(1).fill('2027-02-01');
  await dates.nth(2).fill('2027-03-01');
  await dates.nth(3).fill('2027-02-15'); // wrong order on purpose
  await page.getByRole('button', { name: 'Save ship' }).click();
  check('rejects dates out of order', await page.getByText('Dates must be in order').isVisible());
  await dates.nth(3).fill('2027-04-01');
  await page.getByRole('button', { name: 'Save ship' }).click();
  await page.getByRole('cell', { name: 'H9101', exact: true }).waitFor();

  await page.getByRole('button', { name: 'Paste from Excel' }).first().click();
  await page.locator('.modal-panel textarea').fill(
    'Project\tHull no.\tStart\tDock in\tDock out\tDelivery\nLNG\tH9201\t2025/2/10\t2026-04-03\t2026-06-20\t2027-01-08\nLNG\tH9202\t2025-05-12\t2026-08-10\t2026-11-15\t2027-04-20\nVLEC\tBAD\t2026-01-01\t2025-01-01\t2026-03-01\t2026-04-01',
  );
  await page.getByRole('button', { name: 'Preview' }).click();
  check('paste preview counts', (await page.locator('.hr-preview-summary').innerText()).includes('2 to add') && (await page.locator('.hr-preview-summary').innerText()).includes('1 skipped'));
  await page.screenshot({ path: `${shots}/ships-paste.png` });
  await page.getByRole('button', { name: 'Apply import' }).click();
  await page.getByRole('heading', { name: 'LNG' }).waitFor();
  await saved(page);
  let board = await json(tokens.admin, '/api/board');
  check('ships saved on the server', board.projects.length === 2 && board.ships.length === 3, `projects=${board.projects.length} ships=${board.ships.length}`);
  await page.screenshot({ path: `${shots}/ships.png` });

  // Delete a ship, then undo it.
  await page.getByRole('button', { name: 'Delete H9202' }).click();
  check('ship deleted on the server', await until(async () => (await json(tokens.admin, '/api/board')).ships.length === 2));
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  check('undo restores it and saves', await until(async () => (await json(tokens.admin, '/api/board')).ships.length === 3));
  await saved(page);

  // Board shows the ships; import an old standalone board export to create assignments.
  await page.getByRole('link', { name: 'Board' }).first().click();
  await page.locator('.board-topbar').waitFor();
  await page.getByText(/2 ships/).first().waitFor({ timeout: 10000 });
  board = await json(tokens.admin, '/api/board');
  const vlec = board.projects.find((p) => p.name === 'VLEC');
  const legacy = {
    version: 2,
    projects: board.projects,
    ships: board.ships,
    people: [
      { id: 'a', name: 'Old Name For E1', specialty: 'Machinery', note: '', active: true, hrEmployeeId: 'E1' },
      { id: 'b', name: 'Li Si', specialty: 'Hull', note: '', active: true },
      { id: 'c', name: 'Nobody In HR', specialty: 'Hull', note: '', active: true },
    ],
    assignments: [
      { id: 'as-1', personId: 'a', projectId: vlec.id, startDate: '2027-01-05', endDate: '2027-02-20', note: 'commissioning' },
      { id: 'as-2', personId: 'b', projectId: vlec.id, startDate: '2027-01-10', endDate: '2027-03-30', note: '' },
      { id: 'as-3', personId: 'c', projectId: vlec.id, startDate: '2027-03-01', endDate: '2027-05-31', note: '' },
    ],
  };
  const file = resolve(here, '.legacy.json');
  writeFileSync(file, JSON.stringify(legacy));
  await page.locator('input[type=file]').setInputFiles(file);
  await until(async () => (await json(tokens.admin, '/api/board')).assignments.length === 2);
  board = await json(tokens.admin, '/api/board');
  check('old board file re-linked to employees, unmatched dropped', JSON.stringify(board.assignments.map((a) => a.personId).sort()) === '["E1","E2"]', JSON.stringify(board.assignments.map((a) => a.personId)));
  await page.getByRole('button', { name: 'People timeline' }).click();
  await page.getByText('Zhang San').first().waitFor();
  await page.screenshot({ path: `${shots}/board-people-timeline.png` });

  // A second admin saves first; this tab's next save conflicts.
  const other = JSON.parse((await api(tokens.admin2, '/api/board')).text);
  const current = await api(tokens.admin2, '/api/board');
  other.assignments = other.assignments.map((a) => ({ ...a, note: 'changed elsewhere' }));
  const put = await fetch(base + '/api/board', { method: 'PUT', headers: { 'x-auth-token': tokens.admin2, 'content-type': 'application/json', 'if-match': current.tag, origin: base }, body: JSON.stringify(other) });
  check('second admin saved', put.status === 200, String(put.status));
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+z');
  await page.locator('.board-alert.is-conflict').waitFor({ timeout: 15000 });
  await page.screenshot({ path: `${shots}/board-conflict.png` });
  await page.getByRole('button', { name: 'Load server version (discard mine)' }).click();
  await saved(page);
  check('kept the other admin’s version', (await json(tokens.admin, '/api/board')).assignments.every((a) => a.note === 'changed elsewhere'));
  // The 412 is the conflict this scenario provokes on purpose.
  const unexpected = problems.filter((m) => !m.includes('412'));
  check('no console errors (ships and board)', unexpected.length === 0, unexpected.join(' | ').slice(0, 300));
  await context.close();
}

// ------------------------------------------------------------------ ship particulars
{
  const { page, problems, context } = await open('member');
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  await page.goto(base + '/ships');
  await page.getByRole('link', { name: /H9101/ }).first().click();
  await page.waitForURL(/\/ships\/ship-/);
  await page.getByRole('heading', { name: 'H9101' }).waitFor();
  check('hull number opens the particulars page', true);
  check('member sees the Edit button', await page.locator('.page-heading').getByRole('button', { name: 'Edit', exact: true }).isVisible());
  await page.screenshot({ path: `${shots}/particulars-empty.png`, fullPage: true });

  await page.locator('.page-heading').getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Ship Name', { exact: true }).fill('Ocean Star');
  await page.getByLabel('IMO No.', { exact: true }).fill('9074728');
  check('wrong IMO check digit is flagged while typing', await page.getByText('the IMO check digit does not match').isVisible());
  await page.getByLabel('IMO No.', { exact: true }).fill('9074729');
  check('correct IMO number clears the warning', (await page.getByText('the IMO check digit does not match').count()) === 0);
  await page.getByLabel('Length-LOA', { exact: true }).fill('230');
  await page.getByLabel('Breadth*', { exact: true }).fill('36.5');
  await page.getByRole('button', { name: 'Item', exact: true }).click();
  await page.getByLabel('Item 1 name').fill('Yard hull no.');
  await page.getByLabel('Yard hull no. value').fill('S-1001');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Saved. Changed items').waitFor();
  check('title shows the ship name after saving', await page.getByRole('heading', { name: 'H9101 Ocean Star' }).isVisible());
  const imoRow = page.locator('.particular-row', { hasText: 'IMO No.' }).first();
  check('saved item shows editor and timestamp', /Mia Member/.test(await imoRow.innerText()) && (await imoRow.locator('time').count()) === 1);
  check('empty item says not recorded', /Not recorded/.test(await page.locator('.particular-row', { hasText: 'Post Code' }).innerText()));

  await page.getByRole('button', { name: 'Copy Length-LOA' }).click();
  check('copy puts the value and unit on the clipboard', (await page.evaluate(() => navigator.clipboard.readText())) === '230 m');
  check('copy button confirms', (await page.getByRole('button', { name: 'Copy Length-LOA' }).getAttribute('title')) === 'Copied');
  await page.getByRole('button', { name: 'Copy Yard hull no.' }).click();
  check('custom item copies', (await page.evaluate(() => navigator.clipboard.readText())) === 'S-1001');
  await page.getByRole('button', { name: 'Copy the whole sheet' }).click();
  const all = await page.evaluate(() => navigator.clipboard.readText());
  check('copy whole sheet', all.includes('Hull No.: H9101') && all.includes('IMO No.: 9074729') && all.includes('Yard hull no.: S-1001'));
  check('empty item copy is disabled', await page.getByRole('button', { name: 'Copy Post Code' }).isDisabled());
  await page.screenshot({ path: `${shots}/particulars.png`, fullPage: true });

  // Unsaved edits block leaving the page.
  await page.locator('.page-heading').getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('DWT SSW', { exact: true }).fill('50000.5');
  await page.screenshot({ path: `${shots}/particulars-edit.png`, fullPage: true });
  page.removeAllListeners('dialog');
  page.once('dialog', (d) => void d.dismiss());
  await page.getByRole('link', { name: 'Directory' }).click();
  await page.waitForTimeout(300);
  check('unsaved edits keep you on the page', page.url().includes('/ships/'));
  page.on('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  // Someone else saved in between: the save is refused, nothing is overwritten.
  const shipId = page.url().split('/ships/')[1];
  const current = JSON.parse((await api(tokens.admin, `/api/ships/${shipId}/particulars`)).text).particulars;
  const other = await fetch(`${base}/api/ships/${shipId}/particulars`, { method: 'PUT', headers: { 'x-auth-token': tokens.admin, 'content-type': 'application/json', origin: base }, body: JSON.stringify({ version: current.version, particulars: { values: { classSociety: 'ABS' }, custom: current.custom.map(({ id, label, value }) => ({ id, label, value })) } }) });
  check('admin saved in another tab', other.status === 200);
  await page.locator('.page-heading').getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('DWT SSW', { exact: true }).fill('1');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText(/Someone else changed this record/).waitFor();
  check('stale save is refused with a clear message', true);
  const after = JSON.parse((await api(tokens.admin, `/api/ships/${shipId}/particulars`)).text).particulars;
  check('other admin\u2019s change kept', after.fields.classSociety.value === 'ABS' && !after.fields.dwtSsw);

  // Manager & DPA is one record for all ships.
  page.removeAllListeners('dialog');
  page.on('dialog', (d) => void d.accept());
  await page.reload();
  await page.getByRole('heading', { name: 'H9101 Ocean Star' }).waitFor();
  const fleetCard = page.locator('.particulars-section.is-fleet');
  await fleetCard.getByRole('button', { name: 'Edit' }).click();
  check('fleet edit warns that it applies to every ship', await page.getByText('Changes here apply to every ship.').isVisible());
  check('ship Edit is hidden while the fleet card is edited', (await page.locator('.page-heading').getByRole('button', { name: 'Edit', exact: true }).count()) === 0);
  await page.getByLabel("DPA's Name", { exact: true }).fill('Alex Tan');
  await page.getByLabel('Post Code', { exact: true }).fill('012345');
  await page.screenshot({ path: `${shots}/particulars-fleet-edit.png`, fullPage: true });
  await fleetCard.getByRole('button', { name: 'Save for all ships' }).click();
  await page.getByText('Saved for all ships.').waitFor();
  check('fleet stamp shows the editor', /Mia Member/.test(await page.locator('.particular-row', { hasText: "DPA's Name" }).innerText()));
  await page.getByRole('button', { name: 'Copy Post Code' }).click();
  check('fleet item copies with its leading zero', (await page.evaluate(() => navigator.clipboard.readText())) === '012345');
  const lng = JSON.parse((await api(tokens.member, '/api/board')).text).ships.find((x) => x.hullNumber === 'H9201');
  await page.goto(`${base}/ships/${lng.id}`);
  await page.getByRole('heading', { name: 'H9201' }).waitFor();
  check('another ship shows the same Manager & DPA', /Alex Tan/.test(await page.locator('.particulars-section.is-fleet').innerText()));
  check('fleet change is in the activity log', (await api(tokens.member, '/api/audit?entity=fleet')).text.includes("All ships particulars: DPA's Name, Post Code"));

  // From the board: the hull number in the ship row opens the same page.
  page.removeAllListeners('dialog');
  page.on('dialog', (d) => void d.accept());
  await page.goto(base + '/board/schedule');
  // Ships under construction today are links in the stats strip.
  await page.locator('a.cycle-stat-chip', { hasText: 'H9201' }).click();
  await page.waitForURL(/\/ships\/ship-/);
  check('stats strip hull number opens particulars', await page.getByRole('heading', { name: 'H9201' }).waitFor({ timeout: 8000 }).then(() => true, () => false));
  await page.goBack();
  await page.getByRole('button', { name: 'Expand all' }).click();
  await page.locator('a.ship-lane-bar', { hasText: 'H9101' }).first().click();
  await page.waitForURL(/\/ships\/ship-/);
  check('board ship bar opens particulars', await page.getByRole('heading', { name: 'H9101 Ocean Star' }).waitFor({ timeout: 8000 }).then(() => true, () => false));
  // A drag that starts on a ship bar pans the chart and must not open the ship.
  await page.goBack();
  const bar = page.locator('a.ship-lane-bar', { hasText: 'H9101' }).first();
  await bar.waitFor();
  const box = await bar.boundingBox();
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 120, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  check('dragging a ship bar does not open it', page.url().includes('/board/schedule'));
  await page.screenshot({ path: `${shots}/board-ship-links.png` });
  const audit = (await api(tokens.member, '/api/audit?entity=ship')).text;
  check('particulars change is in the activity log', audit.includes('Ship H9101 particulars: Ship Name, IMO No., Length-LOA, Breadth*, Yard hull no.'));
  check('no console errors (particulars)', problems.filter((m) => !m.includes('409')).length === 0, problems.join(' | ').slice(0, 300));
  await context.close();
}

// ------------------------------------------------------------------ admin: directory with salary
{
  const { page, problems, context } = await open('admin');
  await page.goto(base + '/directory');
  await page.getByText('Zhang San').first().waitFor();
  check('active filter hides resigned', (await page.getByText('Zhao Liu').count()) === 0);
  await page.getByRole('row', { name: /Zhang San/ }).click();
  await page.waitForURL('**/directory/E1');
  await page.getByRole('dialog').waitFor();
  check('deep link opens the employee', await page.getByRole('heading', { name: 'Zhang San' }).isVisible());
  await page.getByLabel('Phone').fill('+65 1234');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForFunction(async () => (await (await fetch('/api/employees/E1')).json()).employee.phone === '+65 1234');
  await page.getByRole('button', { name: 'Salary' }).click();
  const amount = page.getByLabel('Amount');
  check('admin sees the salary amount', (await amount.inputValue()) === '98765');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('Amount').nth(1).fill('111222');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForFunction(async () => (await (await fetch('/api/employees/E1')).json()).records.salary.length === 2);
  await page.screenshot({ path: `${shots}/directory-salary.png` });
  await page.getByRole('button', { name: 'Evaluations' }).click();
  check('admin sees evaluations', (await page.getByLabel('Comments').inputValue()) === 'secret review text');
  await page.getByRole('button', { name: 'Close' }).first().click();
  check('no console errors (directory)', problems.length === 0, problems.join(' | ').slice(0, 300));
  await context.close();
}

// ------------------------------------------------------------------ member: no salary anywhere
{
  const { page, problems, context } = await open('member');
  await page.goto(base + '/directory/E1');
  await page.getByRole('dialog').waitFor();
  const tabs = await page.locator('.nbw-tabs button').allInnerTexts();
  check('member has no Salary or Evaluations tab', !tabs.some((t) => /salary|evaluation/i.test(t)) && tabs.length === 4, tabs.join(','));
  await page.getByLabel('Phone').fill('+65 9999');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForFunction(async () => (await (await fetch('/api/employees/E1')).json()).employee.phone === '+65 9999');
  check('member can edit other fields', true);
  await page.getByRole('button', { name: 'Remarks' }).click();
  check('member sees remarks', (await page.getByLabel('Remark').first().inputValue()).includes('yard team'));
  const html = await page.content();
  check('no salary figure or review text in the member page', !html.includes('98765') && !html.includes('111222') && !html.includes('secret review text'));
  await page.screenshot({ path: `${shots}/directory-member.png` });
  await page.goto(base + '/activity');
  await page.getByText('Updated').first().waitFor();
  const activity = await page.locator('.activity-page').innerText();
  check('member sees activity without salary entries', activity.includes('Updated Zhang San') && !/salary/i.test(activity) && !activity.includes('111222'));
  await page.screenshot({ path: `${shots}/activity-member.png` });
  check('no console errors (member)', problems.length === 0, problems.join(' | ').slice(0, 300));
  await context.close();
}

// ------------------------------------------------------------------ admin activity includes salary entries, without amounts
{
  const { page, context } = await open('admin');
  await page.goto(base + '/activity');
  await page.getByText('salary records changed').first().waitFor();
  const text = await page.locator('.activity-page').innerText();
  check('admin activity lists salary changes without the amount', text.includes('salary records changed (1 → 2)') && !text.includes('111222'));
  await context.close();
}

await browser.close();
console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
