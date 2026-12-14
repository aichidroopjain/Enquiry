// Checks the server end to end on a throw-away database.   npm test
import { rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';

const port = 8793, base = 'http://localhost:' + port;
for (const f of ['check.db', 'check.db-wal', 'check.db-shm']) await rm(f, { force: true });
const server = spawn(process.execPath, ['tools/local-server.mjs'], { env: { ...process.env, TURSO_DATABASE_URL: 'file:check.db', PORT: String(port), SETUP_KEY: 'key-for-check', SECRET: 'secret-for-check' }, stdio: 'ignore' });
let failed = 0, passed = 0;
const check = (name, ok, detail = '') => { if (ok) passed++; else { failed++; console.log('FAILED: ' + name, detail); } };
const call = async (method, path, body, token) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, ...(await res.json()) };
};
for (let i = 0; i < 40; i++) { try { await fetch(base + '/api/public/config'); break; } catch (e) { await new Promise(r => setTimeout(r, 150)); } }
const day = n => { const d = new Date(Date.now() + 5.5 * 3600e3 + n * 864e5); return d.toISOString().slice(0, 10); };
const openDay = cfg => { for (let n = 2; n < 20; n++) if (cfg.settings.days.includes(new Date(day(n) + 'T00:00:00Z').getUTCDay())) return day(n); };

try {
  // ---- nobody signed in
  let cfg = await call('GET', '/api/public/config');
  check('config is public', cfg.ok && cfg.setupDone === false && cfg.settings.hours.length > 0);
  check('leads need sign-in', (await call('GET', '/api/sync')).status === 401);
  check('writes need sign-in', (await call('PATCH', '/api/docs/enquiries/TELS-AAAAA', { status: 'Closed' })).status === 401);
  check('settings need sign-in', (await call('PUT', '/api/docs/settings/contact', { perSlot: 1 })).status === 401);
  check('a made-up token is refused', (await call('GET', '/api/sync', undefined, 'sabc.9999999999999.' + 'a'.repeat(40))).status === 401);

  // ---- ARN lookup
  const a1 = await call('POST', '/api/public/arn', { arn: 'ARN-900101' });
  check('lookup masks contact details', a1.found && a1.phoneMasked === '900***0101' && a1.emailMasked === 'co*****@aravaliwealth.example' && !JSON.stringify(a1).includes('9000000101'), JSON.stringify(a1));
  const a3 = await call('POST', '/api/public/arn', { arn: '900103' });
  check('landline is not offered as a mobile number', a3.found && a3.phoneMasked === '', JSON.stringify(a3));
  check('unknown ARN', (await call('POST', '/api/public/arn', { arn: '123456' })).found === false);
  check('AMFI not answering', (await call('POST', '/api/public/arn', { arn: '900199' })).code === 'AMFI_DOWN');

  // ---- enquiries
  const date = openDay(cfg), hour = cfg.settings.hours[0];
  const good = { source: 'amfi', arn: '900101', name: 'Aravali Wealth Services', city: 'KOTA', phone: '', email: '', phoneFromAmfi: true, emailFromAmfi: true, lookupToken: a1.token,
    svc: ['ddq', 'hack'], ddq: { aum: 12, platforms: ['NSE', 'BSE'], evil: { deep: { deeper: 1 } } }, message: 'Call me', contactDate: date, contactHour: hour, consent: { given: true, updates: true }, status: 'Converted', ownerId: 'x' };
  const e1 = await call('POST', '/api/public/enquiry', good);
  check('enquiry saved with a TELS number', e1.ok && /^TELS-[A-Z2-9]{5}$/.test(e1.ref), JSON.stringify(e1));
  check('no consent, no enquiry', (await call('POST', '/api/public/enquiry', { ...good, consent: { given: false } })).code === 'CONSENT');
  check('bad mobile refused', (await call('POST', '/api/public/enquiry', { ...good, phoneFromAmfi: false, phone: '12345' })).code === 'PHONE');
  check('bad email refused', (await call('POST', '/api/public/enquiry', { ...good, emailFromAmfi: false, email: 'a@b' })).code === 'EMAIL');
  check('forged lookup pass refused', (await call('POST', '/api/public/enquiry', { ...good, arn: '900102' })).code === 'LOOKUP_EXPIRED');
  check('closed weekday refused', (await call('POST', '/api/public/enquiry', { ...good, contactDate: '2020-01-01' })).code === 'SLOT_CLOSED');
  check('manual entry without ARN', (await call('POST', '/api/public/enquiry', { source: 'manual', arn: '', name: 'Manual MFD', phone: '+91 98765 43210', email: '', city: 'Kota', svc: [], message: 'Hello', consent: { given: true }, contactDate: date, contactHour: hour })).ok);
  check('third call fills the slot', (await call('POST', '/api/public/enquiry', { ...good })).ok);
  check('fourth call in the slot refused', (await call('POST', '/api/public/enquiry', { ...good })).code === 'SLOT_FULL');
  cfg = await call('GET', '/api/public/config');
  check('public sees only the count', cfg.booked[date] && cfg.booked[date][hour] === 3 && !JSON.stringify(cfg).includes('Aravali'), JSON.stringify(cfg.booked));

  // ---- logins
  check('setup needs the key', (await call('POST', '/api/auth/setup', { name: 'Chidrup', pin: '1234', key: 'guess' })).code === 'BAD_KEY');
  const admin = await call('POST', '/api/auth/setup', { name: 'Chidrup', pin: '1234', key: 'key-for-check' });
  check('first admin created', admin.ok && !!admin.token);
  check('a second admin cannot be made with the key', (await call('POST', '/api/auth/setup', { name: 'Intruder', pin: '1234', key: 'key-for-check' })).code === 'EXISTS');
  const A = admin.token;
  let data = await call('GET', '/api/sync', undefined, A);
  const lead = data.enquiries.find(r => r.id === e1.ref).data;
  check('admin sees the leads', data.enquiries.length === 3 && lead.phone === '9000000101' && lead.email === 'contact@aravaliwealth.example');
  check('form cannot set status, owner or extra services', lead.status === 'New' && lead.ownerId === undefined && lead.svc.join() === 'ddq' && lead.detailsSource === 'AMFI data, confirmed');
  check('deep junk is dropped', lead.ddq.aum === 12 && lead.ddq.platforms.join() === 'NSE,BSE' && JSON.stringify(lead.ddq.evil) === '{"deep":null}', JSON.stringify(lead.ddq));
  check('terms are stamped by the server', lead.consent.termsVersion === cfg.settings.termsVersion && lead.consent.terms.length === cfg.settings.terms.length && lead.consent.updates === true);
  check('no PIN or hash goes to the browser', !/pin|hash/i.test(JSON.stringify(data.staff)));
  check('nothing new, nothing sent', (await call('GET', '/api/sync?v=' + data.v, undefined, A)).same === true);

  check('admin adds an employee', (await call('PUT', '/api/docs/staff/semp1', { id: 'semp1', name: 'Bhavit', role: 'Employee', active: true, pin: '4321' }, A)).ok);
  check('same name twice refused', (await call('PUT', '/api/docs/staff/semp2', { id: 'semp2', name: ' bhavit ', role: 'Employee', pin: '4321' }, A)).code === 'EXISTS');
  check('wrong PIN', (await call('POST', '/api/auth/login', { name: 'Bhavit', pin: '0000' })).code === 'WRONG');
  const emp = await call('POST', '/api/auth/login', { name: 'bhavit', pin: '4321' });
  check('employee signs in', emp.ok);
  const E = emp.token;
  check('employee sees all leads', (await call('GET', '/api/sync', undefined, E)).enquiries.length === 3);
  check('employee updates a lead', (await call('PATCH', '/api/docs/enquiries/' + e1.ref, { status: 'Contacted', ownerId: 'semp1', assignedTo: 'Bhavit' }, E)).ok);
  check('employee adds a task', (await call('PUT', '/api/docs/tasks/t1', { id: 't1', title: 'Call back', status: 'Open' }, E)).ok);
  check('employee cannot delete a lead', (await call('DELETE', '/api/docs/enquiries/' + e1.ref, undefined, E)).status === 403);
  check('employee cannot delete a task', (await call('DELETE', '/api/docs/tasks/t1', undefined, E)).status === 403);
  check('employee cannot change settings', (await call('PUT', '/api/docs/settings/contact', { perSlot: 9 }, E)).status === 403);
  check('employee cannot add logins', (await call('PUT', '/api/docs/staff/semp3', { name: 'X', role: 'Admin', pin: '1111' }, E)).status === 403);
  check('employee cannot make himself admin', (await call('PATCH', '/api/docs/staff/semp1', { role: 'Admin' }, E)).status === 403);
  check('employee cannot load leads in bulk', (await call('PUT', '/api/docs/enquiries/TELS-ZZZZZ', { name: 'x' }, E)).status === 403);

  // ---- slots follow the lead
  await call('PATCH', '/api/docs/enquiries/' + e1.ref, { status: 'Closed' }, A);
  cfg = await call('GET', '/api/public/config');
  check('closing a lead frees its slot', cfg.booked[date][hour] === 2, JSON.stringify(cfg.booked));
  check('sample leads take no slot', (await call('PUT', '/api/docs/enquiries/TELS-S0001', { ref: 'TELS-S0001', sample: true, name: 'Sample', contactDate: date, contactHour: hour, status: 'New' }, A)).ok
    && (await call('GET', '/api/public/config')).booked[date][hour] === 2);
  check('admin saves settings', (await call('PUT', '/api/docs/settings/contact', { ...cfg.settings, perSlot: 2, blocked: [date, 'junk'] }, A)).ok);
  cfg = await call('GET', '/api/public/config');
  check('settings reach the form, cleaned', cfg.settings.perSlot === 2 && cfg.settings.blocked.join() === date);
  check('blocked day refused', (await call('POST', '/api/public/enquiry', { ...good })).code === 'SLOT_CLOSED');

  // ---- keeping logins safe
  check('last admin cannot be deactivated', (await call('PATCH', '/api/docs/staff/' + admin.id, { active: false }, A)).code === 'LAST_ADMIN');
  check('last admin cannot be demoted', (await call('PATCH', '/api/docs/staff/' + admin.id, { role: 'Employee' }, A)).code === 'LAST_ADMIN');
  check('PIN change', (await call('PATCH', '/api/docs/staff/semp1', { pin: '5555' }, A)).ok);
  check('old sign-in ends when the PIN changes', (await call('GET', '/api/sync', undefined, E)).status === 401);
  check('old PIN no longer works', (await call('POST', '/api/auth/login', { name: 'Bhavit', pin: '4321' })).code === 'WRONG');
  const emp2 = await call('POST', '/api/auth/login', { name: 'Bhavit', pin: '5555' });
  check('new PIN works', emp2.ok);
  await call('PATCH', '/api/docs/staff/semp1', { active: false }, A);
  check('deactivated login is signed out', (await call('GET', '/api/sync', undefined, emp2.token)).status === 401);
  check('deactivated login cannot sign in', (await call('POST', '/api/auth/login', { name: 'Bhavit', pin: '5555' })).code === 'WRONG');
  await call('PATCH', '/api/docs/staff/semp1', { active: true }, A);
  for (let i = 0; i < 5; i++) await call('POST', '/api/auth/login', { name: 'Bhavit', pin: '0000' });
  check('five wrong PINs lock the login', (await call('POST', '/api/auth/login', { name: 'Bhavit', pin: '5555' })).code === 'LOCKED');
  check('employee PIN cannot be reset with the setup key', (await call('POST', '/api/auth/setup', { name: 'Bhavit', pin: '9999', key: 'key-for-check' })).code === 'NOT_ADMIN');
  const reset = await call('POST', '/api/auth/setup', { name: 'chidrup', pin: '7777', key: 'key-for-check' });
  check('admin PIN reset with the setup key', reset.ok && (await call('GET', '/api/sync', undefined, A)).status === 401 && (await call('POST', '/api/auth/login', { name: 'Chidrup', pin: '7777' })).ok);
  check('admin deletes a lead', (await call('DELETE', '/api/docs/enquiries/' + e1.ref, undefined, reset.token)).ok && (await call('GET', '/api/sync', undefined, reset.token)).enquiries.every(r => r.id !== e1.ref));
} catch (err) { failed++; console.log('STOPPED:', err); }
server.kill();
for (const f of ['check.db', 'check.db-wal', 'check.db-shm']) await rm(f, { force: true });
console.log(`${passed} checks passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
