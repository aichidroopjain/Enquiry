// Checks the server end to end on a throw-away database.   npm test
import { rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { SMTPServer } from 'smtp-server';
import { simpleParser } from 'mailparser';

// a mailbox on this computer that only collects what the site sends
const inbox = [];
const mailbox = new SMTPServer({
  authOptional: true, disabledCommands: ['STARTTLS'],
  onAuth(auth, session, done) { done(null, { user: auth.username }); },
  onData(stream, session, done) { simpleParser(stream).then(mail => { inbox.push({ mail, rcpt: session.envelope.rcptTo.map(r => r.address) }); done(); }, done); },
});
await new Promise(r => mailbox.listen(2526, '127.0.0.1', r));

const port = 8793, base = 'http://localhost:' + port;
for (const f of ['check.db', 'check.db-wal', 'check.db-shm']) await rm(f, { force: true });
const server = spawn(process.execPath, ['tools/local-server.mjs'], { env: { ...process.env, TURSO_DATABASE_URL: 'file:check.db', PORT: String(port), SETUP_KEY: 'key-for-check', SECRET: 'secret-for-check', SITE_URL: 'https://enq.example.test', SMTP_HOST: '127.0.0.1', SMTP_PORT: '2526', SMTP_USER: 'info@theexcelist.example', SMTP_PASS: 'x' }, stdio: 'ignore' });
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

  // ---- confirmation email
  const first = inbox.find(m => m.rcpt.includes('contact@aravaliwealth.example'));
  check('enquiry answers that the email went', e1.emailed === true);
  check('confirmation email reaches the MFD', !!first && first.mail.subject === 'Enquiry received: Aravali Wealth Services (' + e1.ref + ')' && first.mail.from.text.includes('The Excelist'), inbox.map(m => m.rcpt).join());
  check('email shows slot, masked number and reference', !!first && first.mail.subject.startsWith('Enquiry received: ') && first.mail.html.includes('Your call') && first.mail.html.includes('900***0101') && !first.mail.html.includes('9000000101') && first.mail.text.includes(e1.ref));
  check('email carries the calendar invite', !!first && first.mail.attachments.length === 1 && first.mail.attachments[0].contentType === 'text/calendar' && first.mail.attachments[0].content.toString().includes('DTSTART:' + date.replace(/-/g, '') + 'T' + String(hour - 6).padStart(2, '0') + '3000Z'), first && first.mail.attachments.map(a => a.contentType + a.content.toString()).join());
  check('email links point to the site and to Google Calendar', !!first && first.mail.html.includes('https://enq.example.test/api/public/calendar?d=' + date) && first.mail.attachments[0].content.toString().includes('SUMMARY:Aravali Wealth Services: call from The Excelist') && first.mail.html.includes('text=Aravali+Wealth+Services%3A+call+from+The+Excelist') && first.mail.html.includes('https://calendar.google.com/calendar/render?') && first.mail.html.includes('https://enq.example.test/logo.png'));
  const link = first && (first.mail.text.match(/Change day or time: (\S+)/) || [])[1];
  check('email has the MFD\'s own change link and our own icons', !!link && link.startsWith('https://enq.example.test/reschedule?ref=' + e1.ref + '&t=') && first.mail.html.includes(link.replace(/&/g, '&amp;')) && ['calendar-white', 'calendar-navy', 'clock-navy', 'work', 'video', 'photos', 'community'].every(f => first.mail.html.includes('https://enq.example.test/mail/' + f + '.png')));
  const key = link ? new URL(link).searchParams.get('t') : '';
  check('signature has no tagline line; office signature on the automatic email', !!first && !/Educate (&middot;|-) Elevate/.test(first.mail.html.split('border-left:4px solid #F59E0B')[1] || 'x Educate - Elevate') && !first.mail.text.includes('Educate') && first.mail.html.includes('Team The Excelist'));
  check('replies go to the team mailbox', !!first && first.mail.replyTo && first.mail.replyTo.text === 'business@theexcelist.com' && first.mail.html.includes('mailto:business@theexcelist.com'));
  check('no email when the MFD gave none', !inbox.some(m => m.mail.html.includes('Manual MFD')));
  check('one email for each saved enquiry, none for refused ones', inbox.filter(m => m.rcpt.includes('contact@aravaliwealth.example')).length === 2, inbox.length);
  check('signature has the company, contact details and social links', !!first && first.mail.html.includes('The Excelist Learning Solutions Private Limited') && first.mail.html.includes('+91 9414428749') && ['https://www.linkedin.com/in/chidrup-jain-21b353276/', 'https://youtube.com/@the.excelist?si=m6ShUbBy6aozCbWR', 'https://www.instagram.com/the.excelist/', 'https://www.facebook.com/profile.php?id=61588519837488'].every(u => first.mail.html.includes(u.replace(/&/g, '&amp;')) && first.mail.text.includes(u)));
  const icsUrl = first ? (first.mail.text.match(/Apple or Outlook: (\S+)/) || [])[1].replace('https://enq.example.test', base) : '';
  const ics = await fetch(icsUrl);
  const icsText = await ics.text();
  check('calendar link from the email carries the MFD name', icsText.includes('SUMMARY:Aravali Wealth Services: call from The Excelist'), icsText.slice(0, 400));
  const forged = await (await fetch(icsUrl.replace('Aravali', 'Forged'))).text();
  check('an edited calendar link loses the name', forged.includes('SUMMARY:Call from The Excelist') && !forged.includes('Forged'), forged.slice(0, 400));
  check('calendar link gives a calendar file', ics.status === 200 && ics.headers.get('content-type').startsWith('text/calendar') && icsText.includes('BEGIN:VEVENT') && icsText.includes('UID:' + e1.ref + '@') && icsText.includes('SEQUENCE:0') && icsText.includes('TRIGGER:-PT15M'), icsText.slice(0, 200));
  check('calendar link refuses junk', (await fetch(base + '/api/public/calendar?d=tomorrow&h=99')).status === 400);
  check('email preview needs sign-in', (await call('POST', '/api/mail/preview', {})).status === 401);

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

  check('lead records that the email was sent', lead.mail && lead.mail.status === 'sent' && lead.history.some(h => h.by === 'System' && h.text.includes('Confirmation email sent to contact@aravaliwealth.example, with the calendar invite')), JSON.stringify(lead.mail));
  check('admin gets the email settings', data.mail && data.mail.ready === true && data.mail.settings.enabled === true && data.mail.from.includes('info@theexcelist.example'), JSON.stringify(data.mail));
  const prev = await call('POST', '/api/mail/preview', { mail: { signName: 'Chidrup Jain', signRole: 'Founder <b>and</b> Director' }, noSlot: true }, A);
  check('preview uses the typed signature, safely', prev.ok && prev.html.includes('Chidrup Jain') && prev.html.includes('Founder &lt;b&gt;and&lt;/b&gt; Director') && !prev.html.includes('Google Calendar') && prev.html.includes('convenient time') && prev.html.includes('Choose a day and time for the call'));
  check('test email needs a valid address', (await call('POST', '/api/mail/test', { to: 'nobody' }, A)).code === 'EMAIL');
  const before = inbox.length;
  check('test email is sent', (await call('POST', '/api/mail/test', { to: 'owner@theexcelist.example', mail: { teamCopy: 'team@theexcelist.example' } }, A)).ok && inbox.length === before + 1 && inbox[before].mail.subject.startsWith('[Test] ') && inbox[before].rcpt.join() === 'owner@theexcelist.example', inbox.slice(before).map(m => m.rcpt.join()).join(' / '));
  check('admin saves email settings', (await call('PUT', '/api/docs/settings/mail', { enabled: true, signName: 'Chidrup Jain', signRole: 'Founder and Director', teamCopy: 'team@theexcelist.example', replyTo: 'not-an-email', instagram: '', facebook: 'javascript:alert(1)' }, A)).ok);
  data = await call('GET', '/api/sync', undefined, A);
  check('saved settings come back cleaned', data.mail.settings.instagram === '' && data.mail.settings.facebook.startsWith('https://www.facebook.com/') && data.mail.settings.signName === 'Chidrup Jain' && data.mail.settings.teamCopy === 'team@theexcelist.example' && data.mail.settings.replyTo === 'business@theexcelist.com' && data.mail.settings.phone === '+91 9414428749', JSON.stringify(data.mail.settings));
  const n1 = inbox.length;
  const e5 = await call('POST', '/api/public/enquiry', { source: 'manual', arn: '', name: 'Copy Tester', phone: '9811122233', email: 'copy@tester.example', city: 'Jaipur', svc: ['inc'], inc: { type: ['LLP'] }, message: '', consent: { given: true } });
  check('an emptied social link is left out', inbox.length === n1 + 1 && !inbox[n1].mail.html.includes('Instagram') && inbox[n1].mail.html.includes('LinkedIn'));
  check('team mailbox gets a hidden copy, new signature used, no invite without a slot', e5.emailed === true && inbox.length === n1 + 1 && inbox[n1].rcpt.sort().join() === 'copy@tester.example,team@theexcelist.example' && inbox[n1].mail.html.includes('Founder and Director') && inbox[n1].mail.attachments.length === 0 && !/team@/.test(inbox[n1].mail.headerLines.map(h => h.line).join('\n')), JSON.stringify(inbox[n1] && inbox[n1].rcpt));
  await call('PUT', '/api/docs/settings/mail', { enabled: false }, A);
  const n2 = inbox.length;
  const e6 = await call('POST', '/api/public/enquiry', { source: 'manual', arn: '', name: 'Off Tester', phone: '9811122233', email: 'off@tester.example', svc: [], message: 'x', consent: { given: true } });
  check('switched off: enquiry saved, no email', e6.ok && e6.emailed === false && inbox.length === n2);
  await call('PUT', '/api/docs/settings/mail', { enabled: true }, A);
  const sent = [];
  for (let i = 0; i < 9; i++) sent.push((await call('POST', '/api/public/enquiry', { source: 'manual', arn: '', name: 'Flood Tester', phone: '9811122233', email: 'Flood@tester.example', svc: [], message: 'x', consent: { given: true } })).emailed);
  check('at most eight emails a day to one address', sent.join() === 'true,true,true,true,true,true,true,true,false', sent.join());
  data = await call('GET', '/api/sync', undefined, A);
  check('a held-back email is noted on the lead', data.enquiries.filter(r => r.data.name === 'Flood Tester' && r.data.mail && r.data.mail.status === 'failed' && /already sent/.test(r.data.mail.error)).length === 1);

  check('admin adds an employee', (await call('PUT', '/api/docs/staff/semp1', { id: 'semp1', name: 'Bhavit', role: 'Employee', active: true, pin: '4321' }, A)).ok);
  check('same name twice refused', (await call('PUT', '/api/docs/staff/semp2', { id: 'semp2', name: ' bhavit ', role: 'Employee', pin: '4321' }, A)).code === 'EXISTS');
  check('wrong PIN', (await call('POST', '/api/auth/login', { name: 'Bhavit', pin: '0000' })).code === 'WRONG');
  const emp = await call('POST', '/api/auth/login', { name: 'bhavit', pin: '4321' });
  check('employee signs in', emp.ok);
  const E = emp.token;
  const empData = await call('GET', '/api/sync', undefined, E);
  check('employee sees all leads, but not the email settings', empData.enquiries.length === 14 && empData.mail === undefined);
  check('employee cannot change email settings or send tests', (await call('PUT', '/api/docs/settings/mail', { enabled: false }, E)).status === 403 && (await call('POST', '/api/mail/test', { to: 'a@b.example' }, E)).status === 403);
  check('employee updates a lead', (await call('PATCH', '/api/docs/enquiries/' + e1.ref, { status: 'Contacted', ownerId: 'semp1', assignedTo: 'Bhavit' }, E)).ok);
  check('employee adds a task', (await call('PUT', '/api/docs/tasks/t1', { id: 't1', title: 'Call back', status: 'Open' }, E)).ok);
  check('employee cannot delete a lead', (await call('DELETE', '/api/docs/enquiries/' + e1.ref, undefined, E)).status === 403);
  check('employee cannot delete a task', (await call('DELETE', '/api/docs/tasks/t1', undefined, E)).status === 403);
  check('employee cannot change settings', (await call('PUT', '/api/docs/settings/contact', { perSlot: 9 }, E)).status === 403);
  check('employee cannot add logins', (await call('PUT', '/api/docs/staff/semp3', { name: 'X', role: 'Admin', pin: '1111' }, E)).status === 403);
  check('employee cannot make himself admin', (await call('PATCH', '/api/docs/staff/semp1', { role: 'Admin' }, E)).status === 403);
  check('employee cannot load leads in bulk', (await call('PUT', '/api/docs/enquiries/TELS-ZZZZZ', { name: 'x' }, E)).status === 403);

  // ---- the MFD changes the call time through the link in the email
  check('change link: wrong key refused', (await call('GET', '/api/public/booking?ref=' + e1.ref + '&t=' + 'a'.repeat(32))).code === 'BAD_LINK' && (await call('POST', '/api/public/reschedule', { ref: e1.ref, t: 'nope', contactDate: date, contactHour: hour })).code === 'BAD_LINK');
  const bk = await call('GET', '/api/public/booking?ref=' + e1.ref + '&t=' + key);
  check('change link shows only the slot and name', bk.ok && bk.contactDate === date && bk.contactHour === hour && bk.canChange === true && bk.changesLeft === 3 && !JSON.stringify(bk).includes('9000000101') && !JSON.stringify(bk).includes('@'), JSON.stringify(bk));
  check('same slot is not a change', (await call('POST', '/api/public/reschedule', { ref: e1.ref, t: key, contactDate: date, contactHour: hour })).code === 'SAME_SLOT');
  check('closed day refused on a change', (await call('POST', '/api/public/reschedule', { ref: e1.ref, t: key, contactDate: '2020-01-01', contactHour: hour })).code === 'SLOT_CLOSED');
  const hour2 = cfg.settings.hours[2], nMail = inbox.length;
  const moved = await call('POST', '/api/public/reschedule', { ref: e1.ref, t: key, contactDate: date, contactHour: hour2 });
  check('call time changed', moved.ok && moved.contactHour === hour2 && moved.changesLeft === 2 && moved.emailed === true, JSON.stringify(moved));
  const upd = inbox[nMail];
  check('email about the change, with an invite that replaces the old one', inbox.length === nMail + 1 && upd.mail.subject === 'Call time changed: Aravali Wealth Services (' + e1.ref + ')' && upd.mail.html.includes('Aravali Wealth Services, your call time is updated') && upd.mail.attachments.length === 1 && upd.mail.attachments[0].content.toString().includes('UID:' + e1.ref + '@') && upd.mail.attachments[0].content.toString().includes('SEQUENCE:1') && upd.mail.attachments[0].content.toString().includes('T' + String(hour2 - 6).padStart(2, '0') + '3000Z'), upd && upd.mail.subject);
  cfg = await call('GET', '/api/public/config');
  check('old slot freed, new slot held', cfg.booked[date][hour] === 2 && cfg.booked[date][hour2] === 1, JSON.stringify(cfg.booked));
  data = await call('GET', '/api/sync', undefined, A);
  const movedLead = data.enquiries.find(r => r.id === e1.ref).data;
  check('lead trail shows who changed the time', movedLead.contactHour === hour2 && movedLead.reschedules === 1 && movedLead.history.some(h => h.by === 'MFD' && /^Call time changed by the MFD from .* to /.test(h.text)) && movedLead.history.some(h => /Email about the changed call time sent/.test(h.text)), JSON.stringify(movedLead.history));
  check('a full slot cannot be taken by a change', (await call('PUT', '/api/docs/settings/contact', { ...cfg.settings, perSlot: 2 }, A)).ok && (await call('POST', '/api/public/reschedule', { ref: e1.ref, t: key, contactDate: date, contactHour: hour })).code === 'SLOT_FULL');
  await call('PUT', '/api/docs/settings/contact', { ...cfg.settings, perSlot: 3 }, A);
  check('change to no preference', (await call('POST', '/api/public/reschedule', { ref: e1.ref, t: key, contactDate: '', contactHour: null })).contactDate === '');
  check('third change back to a slot', (await call('POST', '/api/public/reschedule', { ref: e1.ref, t: key, contactDate: date, contactHour: hour })).changesLeft === 0);
  check('a fourth change is refused', (await call('POST', '/api/public/reschedule', { ref: e1.ref, t: key, contactDate: date, contactHour: hour2 })).code === 'NO_CHANGES_LEFT');

  // ---- the fourth service: Other (Website, CRM, Social Media)
  const nO = inbox.length;
  const o1 = await call('POST', '/api/public/enquiry', { source: 'manual', arn: '', name: 'Other Needs', phone: '9811122233', email: 'other@tester.example', svc: ['other', 'ddq'], other: { needs: ['Social Media', 'Website', 'Rockets'] }, ddq: { aum: 5 }, message: '', consent: { given: true } });
  data = await call('GET', '/api/sync', undefined, A);
  const oLead = o1.ok ? data.enquiries.find(r => r.id === o1.ref).data : {};
  check('Other is saved with only the three allowed needs', o1.ok && oLead.svc.join() === 'ddq,other' && JSON.stringify(oLead.other) === '{"needs":["Website","Social Media"]}', JSON.stringify(oLead.other));
  check('Other without a tick is refused', (await call('POST', '/api/public/enquiry', { source: 'manual', arn: '', name: 'No Tick', phone: '9811122233', svc: ['other'], other: { needs: [] }, message: '', consent: { given: true } })).code === 'OTHER');
  check('email lists the needs under Services', inbox.length === nO + 1 && inbox[nO].mail.html.includes('AMFI DDQ &amp; Compliance, Other: Website, Social Media') && inbox[nO].mail.text.includes('Services: AMFI DDQ & Compliance, Other: Website, Social Media'));
  check('a team member can add a lead with Other too', (await call('POST', '/api/leads/add', { source: 'manual', arn: '', name: 'Team Other', phone: '9811122233', svc: ['other'], other: { needs: ['CRM'] }, message: '', consent: { given: true }, sendEmail: false }, E)).ok);

  // ---- the team reschedules from the lead page, and sets follow-up dates
  const e7 = await call('POST', '/api/public/enquiry', { source: 'manual', arn: '', name: 'Staff Moves', phone: '9811122233', email: 'staffmoves@tester.example', svc: ['inc'], message: '', consent: { given: true }, contactDate: date, contactHour: cfg.settings.hours[3] });
  check('rescheduling by the team needs sign-in', (await call('POST', '/api/leads/reschedule', { ref: e7.ref, contactDate: date, contactHour: hour2 })).status === 401);
  let nM = inbox.length;
  const sm = await call('POST', '/api/leads/reschedule', { ref: e7.ref, contactDate: date, contactHour: cfg.settings.hours[4], email: true, note: 'MFD asked on phone' }, E);
  check('employee reschedules a call and the MFD is emailed', sm.ok && sm.emailed === true && /sent to the MFD/.test(sm.mailNote) && inbox.length === nM + 1 && inbox[nM].mail.subject === 'Call time changed: Staff Moves (' + e7.ref + ')' && inbox[nM].rcpt.includes('staffmoves@tester.example'), JSON.stringify(sm));
  data = await call('GET', '/api/sync', undefined, A);
  let sl = data.enquiries.find(r => r.id === e7.ref).data;
  check('employee without a saved signature: email signed with the login name', inbox[nM].mail.html.includes('>Bhavit</p>') && !inbox[nM].mail.html.includes('Team The Excelist') && !inbox[nM].mail.html.includes('Founder and Director') && inbox[nM].mail.replyTo.text === 'business@theexcelist.com');
  check('signature needs sign-in', (await call('PUT', '/api/me/signature', { sign: { name: 'X' } })).status === 401);
  const sg = await call('PUT', '/api/me/signature', { sign: { name: 'Bhavit Sharma', role: 'Compliance Associate <i>', phone: '+91 90000 11111', admin: true } }, E);
  check('employee saves an own signature', sg.ok && sg.sign.name === 'Bhavit Sharma' && Object.keys(sg.sign).join() === 'name,role,phone');
  const sp = await call('POST', '/api/me/signature/preview', { sign: { name: 'Preview Name', role: 'Preview Role' } }, E);
  check('signature preview shows unsaved values on a sample email', sp.ok && sp.html.includes('Preview Name') && sp.html.includes('Preview Role') && sp.html.includes('+91 9414428749'));
  check('trail names the employee and the note; MFD keeps its own three changes', sl.contactHour === cfg.settings.hours[4] && sl.calSeq === 1 && sl.reschedules === undefined && sl.history.some(h => h.by === 'Bhavit' && /^Call time changed from .* to .*\. Note: MFD asked on phone$/.test(h.text)), JSON.stringify(sl.history));
  check('team cannot take a closed day either', (await call('POST', '/api/leads/reschedule', { ref: e7.ref, contactDate: '2020-01-01', contactHour: hour }, E)).code === 'SLOT_CLOSED');
  nM = inbox.length;
  const quiet = await call('POST', '/api/leads/reschedule', { ref: e7.ref, contactDate: '', contactHour: null, email: false }, E);
  check('reschedule without email when unticked', quiet.ok && quiet.emailed === false && inbox.length === nM, JSON.stringify(quiet));
  const fday = openDay(cfg);
  const fu = await call('PATCH', '/api/docs/enquiries/' + e7.ref, { followUp: fday, updatedAt: new Date().toISOString(), _email: 'followup' }, E);
  check('follow-up date emails the MFD', fu.ok && fu.emailed === true && inbox.length === nM + 1 && inbox[nM].mail.subject.startsWith('Next follow-up on ') && inbox[nM].mail.subject.endsWith(': Staff Moves (' + e7.ref + ')') && inbox[nM].mail.attachments[0].content.toString().includes('SUMMARY:Staff Moves: follow-up from The Excelist') && inbox[nM].mail.html.includes('Next follow-up') && inbox[nM].mail.attachments.length === 1 && inbox[nM].mail.attachments[0].filename === 'Follow-up from The Excelist.ics' && inbox[nM].mail.attachments[0].content.toString().includes('DTSTART;VALUE=DATE:' + fday.replace(/-/g, '')), JSON.stringify(fu) + (inbox[nM] ? inbox[nM].mail.subject : ''));
  data = await call('GET', '/api/sync', undefined, A);
  sl = data.enquiries.find(r => r.id === e7.ref).data;
  check('follow-up email carries the employee signature', inbox[nM].mail.html.includes('>Bhavit Sharma</p>') && inbox[nM].mail.html.includes('Compliance Associate &lt;i&gt;') && inbox[nM].mail.html.includes('+91 90000 11111') && !inbox[nM].mail.html.includes('+91 9414428749') && inbox[nM].mail.text.includes('Bhavit Sharma\nCompliance Associate <i>') && inbox[nM].mail.replyTo.text === 'business@theexcelist.com');
  const stf = (await call('GET', '/api/sync', undefined, A)).staff.find(p => p.id === 'semp1').data;
  check('saving a signature keeps the login as it was', stf.role === 'Employee' && stf.active === true && stf.name === 'Bhavit' && stf.sign.name === 'Bhavit Sharma' && stf.admin === undefined, JSON.stringify(stf));
  check('the wish is not stored on the lead; trail notes the email', sl._email === undefined && sl.followUp === fday && sl.history.some(h => /Email about the follow-up date sent to staffmoves@tester.example, with the calendar entry/.test(h.text)), JSON.stringify(sl.history.slice(-2)));
  check('same follow-up date again: no second email', (await call('PATCH', '/api/docs/enquiries/' + e7.ref, { followUp: fday, _email: 'followup' }, E)).emailed === undefined && inbox.length === nM + 1);
  check('follow-up date without the wish: no email', (await call('PATCH', '/api/docs/enquiries/' + e7.ref, { followUp: day(9) }, E)).emailed === undefined && inbox.length === nM + 1);
  const fics = await fetch(base + '/api/public/calendar?d=' + fday + '&f=1&ref=' + e7.ref);
  check('calendar link for a follow-up is a whole-day entry', fics.status === 200 && /DTSTART;VALUE=DATE:/.test(await fics.text()));
  await call('PUT', '/api/docs/settings/mail', { enabled: true, followUp: false }, A);
  const off = await call('PATCH', '/api/docs/enquiries/' + e7.ref, { followUp: day(12), _email: 'followup' }, E);
  check('follow-up emails can be switched off', off.ok && off.emailed === false && /switched off/.test(off.mailNote) && inbox.length === nM + 1, JSON.stringify(off));
  await call('PUT', '/api/docs/settings/mail', { enabled: true, followUp: true }, A);
  const noMail = await call('POST', '/api/leads/reschedule', { ref: (await call('POST', '/api/public/enquiry', { source: 'manual', arn: '', name: 'No Email Lead', phone: '9811122233', email: '', svc: [], message: 'x', consent: { given: true } })).ref, contactDate: date, contactHour: cfg.settings.hours[5], email: true }, E);
  check('lead without email: saved, with a clear note', noMail.ok && noMail.emailed === false && /no email address/.test(noMail.mailNote), JSON.stringify(noMail));
  const fprev = await call('POST', '/api/mail/preview', { followUp: true }, A);
  check('preview of the follow-up email', fprev.ok && fprev.subject.startsWith('Next follow-up on ') && fprev.html.includes('Thank you for your time'));

  // ---- a team member adds a lead by hand
  const hand = { source: 'manual', arn: '', name: 'Phone Caller', phone: '98290 12345', email: 'caller@tester.example', city: 'Kota', svc: ['ddq'], ddq: { aum: 40 }, message: 'Called the office', consent: { given: true, updates: false }, contactDate: date, contactHour: cfg.settings.hours[6], status: 'Converted', ownerId: 'someone-else' };
  check('adding a lead needs sign-in', (await call('POST', '/api/leads/add', hand)).status === 401);
  check('same rules as the form: consent and a valid mobile are needed', (await call('POST', '/api/leads/add', { ...hand, consent: { given: false } }, E)).code === 'CONSENT' && (await call('POST', '/api/leads/add', { ...hand, phone: '123' }, E)).code === 'PHONE' && (await call('POST', '/api/leads/add', { ...hand, contactDate: '2020-01-01' }, E)).code === 'SLOT_CLOSED');
  nM = inbox.length;
  const added = await call('POST', '/api/leads/add', hand, E);
  check('employee adds a lead; the MFD gets the confirmation', added.ok && /^TELS-[A-Z2-9]{5}$/.test(added.ref) && added.emailed === true && inbox.length === nM + 1 && inbox[nM].mail.subject === 'Enquiry received: Phone Caller (' + added.ref + ')' && inbox[nM].mail.html.includes('>Bhavit Sharma</p>'), JSON.stringify(added));
  data = await call('GET', '/api/sync', undefined, A);
  const hl = data.enquiries.find(r => r.id === added.ref).data;
  check('the lead records who added it, belongs to that person, and who noted the consent', hl.addedBy === 'Bhavit' && hl.ownerId === 'semp1' && hl.assignedTo === 'Bhavit' && hl.status === 'New' && hl.consent.given === true && hl.consent.recordedBy === 'Bhavit' && hl.consent.terms.length > 0 && hl.phone === '9829012345' && hl.ddq.aum === 40 && hl.contactHour === cfg.settings.hours[6], JSON.stringify({ a: hl.addedBy, o: hl.ownerId, s: hl.status, c: hl.consent.recordedBy }));
  check('it holds its call slot like any enquiry', (await call('GET', '/api/public/config')).booked[date][cfg.settings.hours[6]] === 1);
  const viaArn = await call('POST', '/api/public/arn', { arn: '900102' });
  const added2 = await call('POST', '/api/leads/add', { source: 'amfi', arn: '900102', name: viaArn.name, city: viaArn.city, phone: '', email: '', phoneFromAmfi: true, emailFromAmfi: true, lookupToken: viaArn.token, svc: [], message: 'Walk-in', consent: { given: true }, sendEmail: false }, A);
  data = await call('GET', '/api/sync', undefined, A);
  const hl2 = data.enquiries.find(r => r.id === added2.ref).data;
  check('admin adds a lead from the ARN lookup, without email when unticked', added2.ok && added2.emailed === false && /as chosen/.test(added2.mailNote) && hl2.phone === '9000000102' && hl2.detailsSource === 'AMFI data, confirmed' && hl2.addedBy === 'Chidrup' && !(hl2.history || []).length, JSON.stringify(added2));

  // ---- slots follow the lead
  await call('PATCH', '/api/docs/enquiries/' + e1.ref, { status: 'Closed' }, A);
  cfg = await call('GET', '/api/public/config');
  check('closing a lead frees its slot', cfg.booked[date][hour] === 2, JSON.stringify(cfg.booked));
  check('a closed lead cannot be rescheduled', (await call('GET', '/api/public/booking?ref=' + e1.ref + '&t=' + key)).closed === true);
  check('sample leads take no slot', (await call('PUT', '/api/docs/enquiries/TELS-S0001', { ref: 'TELS-S0001', sample: true, name: 'Sample', contactDate: date, contactHour: hour, status: 'New' }, A)).ok
    && (await call('GET', '/api/public/config')).booked[date][hour] === 2);
  check('admin saves settings', (await call('PUT', '/api/docs/settings/contact', { ...cfg.settings, perSlot: 2, blocked: [date, 'junk'] }, A)).ok);
  cfg = await call('GET', '/api/public/config');
  check('settings reach the form, cleaned', cfg.settings.perSlot === 2 && cfg.settings.blocked.join() === date);
  check('blocked day refused', (await call('POST', '/api/public/enquiry', { ...good })).code === 'SLOT_CLOSED');

  // ---- a team member changes their own PIN
  await call('PATCH', '/api/docs/staff/semp1', { pin: '4321' }, A);
  const p1 = await call('POST', '/api/auth/login', { name: 'Bhavit', pin: '4321' });
  const p2 = await call('POST', '/api/auth/login', { name: 'Bhavit', pin: '4321' });   // the same person on a second device
  check('changing a PIN needs sign-in', (await call('POST', '/api/me/pin', { current: '4321', pin: '8642' })).status === 401);
  const wrongPin = await call('POST', '/api/me/pin', { current: '0000', pin: '8642' }, p1.token);
  check('the present PIN must be right, and a wrong one does not sign out', wrongPin.code === 'WRONG_PIN' && wrongPin.status === 403 && (await call('GET', '/api/sync', undefined, p1.token)).ok);
  check('new PIN must be 4 to 6 digits and different', (await call('POST', '/api/me/pin', { current: '4321', pin: '12' }, p1.token)).code === 'PIN' && (await call('POST', '/api/me/pin', { current: '4321', pin: 'abcd' }, p1.token)).code === 'PIN' && (await call('POST', '/api/me/pin', { current: '4321', pin: '4321' }, p1.token)).code === 'SAME_PIN');
  const changed = await call('POST', '/api/me/pin', { current: '4321', pin: '8642' }, p1.token);
  check('employee changes the own PIN and stays signed in here', changed.ok && !!changed.token && (await call('GET', '/api/sync', undefined, changed.token)).ok);
  check('the earlier sign-ins end, also on the other device', (await call('GET', '/api/sync', undefined, p1.token)).status === 401 && (await call('GET', '/api/sync', undefined, p2.token)).status === 401);
  check('old PIN refused, new PIN accepted', (await call('POST', '/api/auth/login', { name: 'Bhavit', pin: '4321' })).code === 'WRONG' && (await call('POST', '/api/auth/login', { name: 'Bhavit', pin: '8642' })).ok);
  const stillEmp = (await call('GET', '/api/sync', undefined, A)).staff.find(p => p.id === 'semp1').data;
  check('changing a PIN changes nothing else on the login', stillEmp.role === 'Employee' && stillEmp.sign.name === 'Bhavit Sharma' && !/pin|hash/i.test(JSON.stringify(stillEmp)));
  for (let i = 0; i < 5; i++) await call('POST', '/api/me/pin', { current: '0000', pin: '1357' }, changed.token);
  check('five wrong present PINs lock the login', (await call('POST', '/api/me/pin', { current: '8642', pin: '1357' }, changed.token)).code === 'LOCKED');
  await call('PATCH', '/api/docs/staff/semp1', { pin: '4321' }, A);     // an admin reset also clears the lock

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
server.kill(); mailbox.close();
for (const f of ['check.db', 'check.db-wal', 'check.db-shm']) await rm(f, { force: true });
console.log(`${passed} checks passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
