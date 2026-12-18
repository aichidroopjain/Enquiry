// Server for the Enquiry form and the Lead desk of The Excelist.
//
// Open to everyone (the enquiry form):
//   GET  /api/public/config    slot settings, consent terms and how many calls each slot already holds
//   POST /api/public/arn       looks an ARN up on AMFI; contact number and email are returned masked
//   POST /api/public/enquiry   saves a new enquiry and emails a confirmation to the MFD
//   GET  /api/public/calendar  the calendar file (.ics) for a call slot, linked from that email
//   GET  /api/public/booking   the call slot of one enquiry, for the MFD who holds its link from the email
//   POST /api/public/reschedule  the MFD changes the day or time of the call
// Team only (the Lead desk; every request carries the sign-in token):
//   POST /api/auth/setup       creates the first admin login, or resets an admin PIN (needs SETUP_KEY)
//   POST /api/auth/login       name + PIN
//   GET  /api/sync             all leads, tasks, team and settings
//   POST /api/leads/add        a team member adds a lead by hand, with the same details as the enquiry form
//   POST /api/leads/reschedule a team member changes the day or time of a lead's call
//   POST /api/mail/preview | /api/mail/test   the emails with a sample enquiry (admin)
//   POST /api/me/pin           a team member changes their own PIN (the present PIN is asked for)
//   PUT  /api/me/signature     a team member's own email signature;  POST /api/me/signature/preview shows it on a sample email
//   PUT | PATCH | DELETE /api/docs/<enquiries|tasks|staff|settings>/<id>
//
// Nothing about a lead ever goes to a browser that is not signed in.
import { scryptSync, randomBytes, timingSafeEqual, createHmac } from 'node:crypto';
import { normSign, withSignature, normMail, confirmationEmail, sendConfirmation, mailReady, mailFrom, calendarFile, validSlot, validDay, sampleLead, niceDate, niceHour } from './mail.js';

const AMFI_URL = 'https://www.amfiindia.com/api/distributor-agent?strOpt=ALL&search=';
const AMFI_PAGE = '&page=1&pageSize=10';
const AMFI_CACHE_MS = 7 * 864e5;
const SESSION_MS = 24 * 3600e3;
const LOOKUP_MS = 3 * 3600e3;
const MAX_BODY = 300 * 1024;
const SERVICES = ['ddq', 'inc', 'merger', 'other'];
const OTHER_NEEDS = ['Website', 'CRM', 'Social Media'];     // the tick boxes under the service "Other"
const ROLES = ['Admin', 'Employee'];
const COLS = ['enquiries', 'tasks', 'staff', 'settings'];
const PAGES = ['/', '/admin', '/enquiry-form', '/reschedule'];   // all three show the same page file; the page decides what to show

const DEFAULT_SETTINGS = {
  days: [1, 2, 3, 4, 5, 6], hours: [10, 11, 12, 14, 15, 16, 17, 18], perSlot: 3, daysAhead: 21, blocked: [], closed: {},
  terms: [
    'The Excelist Learning Solutions Private Limited (The Excelist) and its team may contact you about this enquiry and the services you selected.',
    'Contact may be by phone call, WhatsApp, SMS or email, using the phone number and email given in this form, in your preferred time slot where possible.',
    'You agree to receive these calls and messages even if your number is registered for Do Not Disturb (DND).',
    'Your ARN, name, phone, email, city and answers are used only to respond to this enquiry. They are not sold or shared with third parties for their marketing.',
    'You can withdraw this consent at any time by telling our team at the stall, on a call, or in reply to any message. We will then stop contacting you.',
    'This consent is not an agreement to buy any service.',
  ],
  termsVersion: 'Draft 1',
};

class Fail extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let path = url.pathname.replace(/\/+$/, '') || '/';
    // The page also sends the address it asked for in a header. It is used only if the host hands over a
    // changed address (some hosts replace it with the function's own address, /api).
    const asked = request.headers.get('x-ef-path') || '';
    if (!path.startsWith('/api/') && /^\/api\/[a-z0-9/_-]+$/i.test(asked)) path = asked;
    try {
      if (!path.startsWith('/api/')) {
        if (PAGES.includes(path) && (request.method === 'GET' || request.method === 'HEAD') && env.PAGE) return env.PAGE(request);
        throw new Fail('NOT_FOUND', 'Unknown address.', 404);
      }
      if (!env.DB) throw new Fail('NO_DATABASE', 'The database is not connected yet. Add TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in the hosting settings.', 503);
      if (!secretOf(env)) throw new Fail('NOT_CONFIGURED', 'SECRET is not set in the hosting settings.', 503);
      const m = request.method;
      if (m === 'GET' && path === '/api/public/config') return json(await publicConfig(env));
      if (m === 'POST' && path === '/api/public/arn') return json(await publicArn(env, request, await body(request)));
      if (m === 'POST' && path === '/api/public/enquiry') return json(await publicEnquiry(env, request, await body(request)));
      if (m === 'GET' && path === '/api/public/calendar') return await publicCalendar(env, url);
      if (m === 'GET' && path === '/api/public/booking') return json(await publicBooking(env, request, url));
      if (m === 'POST' && path === '/api/public/reschedule') return json(await publicReschedule(env, request, await body(request)));
      if (m === 'POST' && path === '/api/leads/add') return json(await saveEnquiry(env, request, await body(request), await staffOf(env, request)));
      if (m === 'POST' && path === '/api/leads/reschedule') return json(await staffReschedule(env, request, await staffOf(env, request), await body(request)));
      if (m === 'POST' && (path === '/api/mail/preview' || path === '/api/mail/test')) return json(await mailSample(env, request, await staffOf(env, request), await body(request), path.endsWith('/test')));
      if (m === 'POST' && path === '/api/auth/setup') return json(await authSetup(env, request, await body(request)));
      if (m === 'POST' && path === '/api/auth/login') return json(await authLogin(env, request, await body(request)));
      if (m === 'POST' && path === '/api/me/pin') return json(await myPin(env, await staffOf(env, request), await body(request)));
      if ((m === 'PUT' && path === '/api/me/signature') || (m === 'POST' && path === '/api/me/signature/preview')) return json(await mySignature(env, request, await staffOf(env, request), await body(request), m === 'PUT'));
      if (m === 'GET' && path === '/api/sync') return json(await sync(env, await staffOf(env, request), url.searchParams.get('v')));
      const doc = path.match(/^\/api\/docs\/([a-z]+)\/([A-Za-z0-9_-]{1,64})$/);
      if (doc && COLS.includes(doc[1]) && ['PUT', 'PATCH', 'DELETE'].includes(m)) {
        const me = await staffOf(env, request);
        return json(await writeDoc(env, request, me, m, doc[1], doc[2], m === 'DELETE' ? null : await body(request)));
      }
      throw new Fail('NOT_FOUND', 'Unknown request.', 404);
    } catch (err) {
      if (err instanceof Fail) return json({ ok: false, code: err.code, message: err.message }, err.status);
      console.error(err && err.stack || err);
      return json({ ok: false, code: 'SERVER', message: 'Something went wrong. Please try again.' }, 500);
    }
  },
};

/* ------------------------------------------------------------------ helpers */

async function body(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new Fail('TOO_LARGE', 'That is too much data in one request.', 413);
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch (e) { throw new Fail('BAD_REQUEST', 'The request could not be read.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Fail('BAD_REQUEST', 'The request could not be read.');
  return data;
}
const secretOf = env => env.SECRET || env.SETUP_KEY || env.TURSO_AUTH_TOKEN || '';
const hmac = (env, text) => createHmac('sha256', secretOf(env)).update(text).digest('hex');
const sameText = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
const nowIso = () => new Date().toISOString();
const pad = n => String(n).padStart(2, '0');
// dates of call slots are Indian dates, whatever clock the server runs on
function istDay(offsetDays = 0) {
  const d = new Date(Date.now() + 5.5 * 3600e3 + offsetDays * 864e5);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
const isYmd = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + 'T00:00:00Z'));
const weekday = ymd => new Date(ymd + 'T00:00:00Z').getUTCDay();
const cleanArn = v => String(v ?? '').replace(/\D/g, '').replace(/^0+/, '').slice(0, 9);
const str = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
function mobile(v) {
  let t = String(v ?? '').replace(/\D/g, '');
  if (t.length === 12 && t.startsWith('91')) t = t.slice(2);
  if (t.length === 11 && t.startsWith('0')) t = t.slice(1);
  return /^[6-9]\d{9}$/.test(t) ? t : '';
}
// AMFI also holds landline numbers. "0744-2400103" (STD code, then the number) must not be read as a mobile number,
// so a number written with a zero and a separator in front is left out and the MFD types the mobile number.
const amfiMobile = v => (/^\s*\(?0\d{2,4}\)?[\s\-\/]/.test(String(v ?? '')) ? '' : mobile(v));
const validEmail = e => /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[A-Za-z]{2,}$/.test(e) && e.length <= 120;
// the middle three digits of a mobile number are hidden; an email keeps its first two letters and its domain
const maskPhone = t => (t.length < 5 ? t.replace(/./g, '*') : t.slice(0, Math.floor((t.length - 3) / 2)) + '***' + t.slice(Math.floor((t.length - 3) / 2) + 3));
function maskEmail(t) {
  const at = t.indexOf('@');
  if (at < 1) return t ? t.slice(0, 1) + '*****' : '';
  return t.slice(0, Math.min(2, at)) + '*****@' + t.slice(at + 1);
}
function visitor(env, request) {
  const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || request.headers.get('x-real-ip') || 'unknown';
  return hmac(env, 'visitor.' + ip).slice(0, 24);   // the address itself is not stored
}
// At most "max" requests of one kind from one visitor in "seconds".
async function limit(env, kind, who, max, seconds) {
  const now = Date.now(), key = `${kind}.${who}`;
  const row = await env.DB.first(
    `INSERT INTO ef_rate (k, n, until) VALUES (?1, 1, ?2)
     ON CONFLICT(k) DO UPDATE SET n = CASE WHEN until < ?3 THEN 1 ELSE n + 1 END, until = CASE WHEN until < ?3 THEN ?2 ELSE until END
     RETURNING n`, [key, now + seconds * 1000, now]);
  if (Math.random() < 0.02) await env.DB.run('DELETE FROM ef_rate WHERE until < ?', [now - 3600e3]);
  if (row && Number(row.n) > max) throw new Fail('TOO_MANY', 'Too many requests from this connection. Please wait a few minutes and try again.', 429);
}
const bump = () => [`INSERT INTO ef_meta (k, v) VALUES ('version', '1') ON CONFLICT(k) DO UPDATE SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT)`];
const putRow = (col, id, data) => [
  `INSERT INTO ef_docs (col, id, data, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(col, id) DO UPDATE SET data = ?3, updated_at = ?4`,
  [col, id, JSON.stringify(data), nowIso()]];
async function getDoc(env, col, id) {
  const row = await env.DB.first('SELECT data FROM ef_docs WHERE col = ? AND id = ?', [col, id]);
  return row ? JSON.parse(row.data) : null;
}

/* ------------------------------------------------------------------ settings and slots */

const ints = (v, lo, hi) => [...new Set((Array.isArray(v) ? v : []).map(Number).filter(n => Number.isInteger(n) && n >= lo && n <= hi))].sort((a, b) => a - b);
function normSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}, d = DEFAULT_SETTINGS;
  const days = ints(s.days, 0, 6), hours = ints(s.hours, 0, 23);
  const closed = {};
  if (s.closed && typeof s.closed === 'object') for (const k of Object.keys(s.closed).slice(0, 400)) {
    const list = ints(s.closed[k], 0, 23);
    if (isYmd(k) && list.length) closed[k] = list;
  }
  const terms = (Array.isArray(s.terms) ? s.terms : []).map(t => str(t, 600)).filter(Boolean).slice(0, 12);
  const whole = (v, lo, hi, dflt) => (Number.isInteger(Number(v)) && Number(v) >= lo && Number(v) <= hi ? Number(v) : dflt);
  return {
    days: Array.isArray(s.days) ? days : d.days, hours: hours.length ? hours : d.hours,
    perSlot: whole(s.perSlot, 1, 20, d.perSlot), daysAhead: whole(s.daysAhead, 1, 90, d.daysAhead),
    blocked: (Array.isArray(s.blocked) ? s.blocked : []).filter(isYmd).sort().slice(0, 400), closed,
    terms: terms.length ? terms : d.terms, termsVersion: str(s.termsVersion, 20) || d.termsVersion,
    updatedAt: str(s.updatedAt, 40),
  };
}
const readSettings = async env => normSettings(await getDoc(env, 'settings', 'contact'));
// a lead holds its slot while it is open and consent has not been withdrawn; sample leads never take a real slot
const holdsSlot = r => !r.sample && isYmd(r.contactDate) && typeof r.contactHour === 'number' && !(r.consent && r.consent.withdrawnAt) && (r.status || 'New') !== 'Closed';
const slotRow = (ref, r) => (holdsSlot(r)
  ? ['INSERT INTO ef_slots (ref, date, hour) VALUES (?1, ?2, ?3) ON CONFLICT(ref) DO UPDATE SET date = ?2, hour = ?3', [ref, r.contactDate, r.contactHour]]
  : ['DELETE FROM ef_slots WHERE ref = ?', [ref]]);

let configCache = { at: 0, value: null };
async function publicConfig(env) {
  if (configCache.value && Date.now() - configCache.at < 4000) return configCache.value;
  const settings = await readSettings(env);
  const rows = await env.DB.all('SELECT date, hour, COUNT(*) AS n FROM ef_slots WHERE date >= ? GROUP BY date, hour', [istDay()]);
  const booked = {};
  for (const r of rows) (booked[r.date] ||= {})[r.hour] = Number(r.n);
  const admin = await env.DB.first('SELECT COUNT(*) AS n FROM ef_staff_auth');
  const value = { ok: true, settings, booked, setupDone: Number(admin.n) > 0 };
  configCache = { at: Date.now(), value };
  return value;
}

/* ------------------------------------------------------------------ AMFI lookup */

// One search on AMFI's link. AMFI refuses requests for a while when too many arrive together (HTTP 429): one more try after a pause.
async function amfiSearch(text) {
  for (let attempt = 0; ; attempt++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 6000);
    try {
      const res = await fetch(AMFI_URL + encodeURIComponent(text) + AMFI_PAGE, {
        signal: ctl.signal,
        headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (Enquiry form; The Excelist)' },
      });
      if (res.status === 429 && attempt === 0) { await new Promise(r => setTimeout(r, 1500)); continue; }
      if (!res.ok) throw new Error('AMFI HTTP ' + res.status);
      const data = await res.json();
      if (!data || !Array.isArray(data.data)) throw new Error('AMFI unexpected reply');
      return data.data;
    } finally {
      clearTimeout(timer);
    }
  }
}
// AMFI writes small ARN numbers as they are ("10", "99") or filled to four digits ("0005", "0123"), so both
// spellings are searched; a search for one single digit is refused. Only the exact ARN is accepted.
async function amfiLookup(digits) {
  const spellings = digits.length >= 4 ? [digits] : digits.length >= 2 ? [digits, digits.padStart(4, '0')] : [digits.padStart(4, '0')];
  let problem = null;
  for (const text of spellings) {
    try {
      const hit = (await amfiSearch(text)).find(r => cleanArn(r.ARN) === digits);
      if (hit) return hit;
    } catch (err) { problem = err; }
  }
  if (problem) throw problem;   // "not found" is said only when AMFI answered every spelling
  return null;
}
async function distributor(env, digits) {
  const row = await env.DB.first('SELECT data, fetched_at FROM ef_amfi WHERE arn = ?', [digits]);
  if (row && Date.now() - Number(row.fetched_at) < AMFI_CACHE_MS) return JSON.parse(row.data);
  let rec;
  try { rec = await amfiLookup(digits); } catch (err) {
    console.error('AMFI lookup failed:', err && err.message);
    if (row) return JSON.parse(row.data);       // an older answer is better than none
    throw new Fail('AMFI_DOWN', 'AMFI did not answer just now.', 503);
  }
  if (!rec) return null;
  const email = str(rec.Email, 120);
  const data = {
    name: str(rec.ARNHolderName, 120), city: str(rec.City, 80),
    phone: amfiMobile(rec.TelephoneNumber_O) || amfiMobile(rec.TelephoneNumber_R), email: validEmail(email) ? email : '',
  };
  await env.DB.run('INSERT INTO ef_amfi (arn, data, fetched_at) VALUES (?1, ?2, ?3) ON CONFLICT(arn) DO UPDATE SET data = ?2, fetched_at = ?3',
    [digits, JSON.stringify(data), Date.now()]);
  return data;
}
const lookupToken = (env, arn, exp = Date.now() + LOOKUP_MS) => `${exp}.${hmac(env, `lookup.${arn}.${exp}`).slice(0, 32)}`;
function lookupOk(env, arn, token) {
  const [exp, sig] = String(token || '').split('.');
  return !!arn && Number(exp) > Date.now() && !!sig && sameText(sig, hmac(env, `lookup.${arn}.${exp}`).slice(0, 32));
}

async function publicArn(env, request, b) {
  const arn = cleanArn(b.arn);
  if (!arn) throw new Fail('BAD_ARN', 'Enter the ARN number, digits only.');
  await limit(env, 'arn', visitor(env, request), 150, 600);
  const d = await distributor(env, arn);
  if (!d) return { ok: true, found: false };
  // the full contact number and email stay on the server; the form gets them masked, with a pass to use them
  return { ok: true, found: true, arn, name: d.name, city: d.city, phoneMasked: d.phone ? maskPhone(d.phone) : '', emailMasked: d.email ? maskEmail(d.email) : '', token: lookupToken(env, arn) };
}

/* ------------------------------------------------------------------ new enquiry */

// Keeps only plain values of a sensible size from what the form sent.
function tidy(v, depth = 0) {
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') return v.trim().slice(0, 600);
  if (depth >= 2) return null;
  if (Array.isArray(v)) return v.slice(0, 30).map(x => tidy(x, depth + 1)).filter(x => x !== null && typeof x !== 'object');
  if (typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).slice(0, 20)) if (/^[A-Za-z][A-Za-z0-9]{0,30}$/.test(k)) out[k] = tidy(v[k], depth + 1);
    return out;
  }
  return null;
}
function newRef() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = randomBytes(5);
  let s = '';
  for (const x of b) s += a[x % a.length];
  return 'TELS-' + s;
}

// Refuses a day or hour that is not open, or a slot that is full. "ownRef" is the enquiry that is moving, which does not count against the slot.
async function slotMustBeOpen(env, settings, date, hour, ownRef) {
  const okDay = isYmd(date) && date > istDay(-1) && date <= istDay(settings.daysAhead + 1)
    && settings.days.includes(weekday(date)) && !settings.blocked.includes(date);
  const okHour = settings.hours.includes(hour) && !(settings.closed[date] || []).includes(hour);
  if (!okDay || !okHour) throw new Fail('SLOT_CLOSED', 'That day or time is not open for calls any more. Choose another slot.', 409);
  const held = await env.DB.first('SELECT COUNT(*) AS n FROM ef_slots WHERE date = ? AND hour = ? AND ref <> ?', [date, hour, ownRef]);
  if (Number(held.n) >= settings.perSlot) throw new Fail('SLOT_FULL', 'That slot has just filled. Choose another slot.', 409);
}

const publicEnquiry = (env, request, b) => saveEnquiry(env, request, b, null);

// Checks and saves an enquiry. It comes from the public form ("by" is null), or from a team member who adds a lead by hand in the
// admin portal with the same form; the same rules apply to both. A lead added by a team member records who added it and who noted
// the MFD's consent, belongs to that person, and its confirmation email carries that person's signature.
async function saveEnquiry(env, request, b, by) {
  if (!by) await limit(env, 'enquiry', visitor(env, request), 80, 600);
  const arn = cleanArn(b.arn), manual = b.source === 'manual';
  const name = str(b.name, 120), city = str(b.city, 80);
  if (!name) throw new Fail('NAME', 'Enter the name.');
  if (!arn && !manual) throw new Fail('BAD_ARN', 'Enter the ARN number, or choose to enter the details manually.');

  // contact details: either typed in the form, or the ones AMFI holds (which the browser never saw in full)
  let amfi = null;
  if (b.phoneFromAmfi || b.emailFromAmfi) {
    if (!lookupOk(env, arn, b.lookupToken)) throw new Fail('LOOKUP_EXPIRED', 'The ARN details were fetched too long ago. Go back, tap Fetch details again and submit.');
    amfi = await distributor(env, arn).catch(() => null);
    if (!amfi) throw new Fail('LOOKUP_EXPIRED', 'The ARN details could not be read again. Go back, tap Fetch details again and submit.');
  }
  const phone = b.phoneFromAmfi ? amfi.phone : mobile(b.phone);
  if (!phone) throw new Fail('PHONE', 'Enter a valid 10-digit mobile number.');
  const email = b.emailFromAmfi ? amfi.email : str(b.email, 120);
  if (email && !validEmail(email)) throw new Fail('EMAIL', 'Enter a valid email address, with @ and a domain.');

  const svc = SERVICES.filter(s => Array.isArray(b.svc) && b.svc.includes(s));
  const needs = OTHER_NEEDS.filter(n => b.other && Array.isArray(b.other.needs) && b.other.needs.includes(n));
  if (svc.includes('other') && !needs.length) throw new Fail('OTHER', 'Tick Website, CRM or Social Media under Other.');
  const message = String(b.message ?? '').trim().slice(0, 4000);
  if (!svc.length && !message) throw new Fail('EMPTY', 'Choose at least one service, or write your enquiry in the enquiry box.');
  if (!(b.consent && b.consent.given === true)) throw new Fail('CONSENT', by ? 'Tick the box to confirm that the MFD has agreed to be contacted.' : 'Tick the consent box so that our team may contact you.');

  const settings = await readSettings(env);
  let contactDate = '', contactHour = null;
  if (b.contactDate) {
    contactDate = String(b.contactDate); contactHour = Number(b.contactHour);
    await slotMustBeOpen(env, settings, contactDate, contactHour, '');
  }

  const now = nowIso();
  const edited = !manual && !!arn && !!b.edited;
  const doc = {
    ref: '', createdAt: now, updatedAt: now, arn, name, phone, email, city,
    detailsSource: manual ? 'Manual entry' : edited || !b.phoneFromAmfi ? 'AMFI data, edited by MFD' : 'AMFI data, confirmed',
    svc, message, contactDate, contactHour,
    consent: { given: true, at: now, updates: !!b.consent.updates, termsVersion: settings.termsVersion, terms: settings.terms.slice(), withdrawnAt: '', ...(by ? { recordedBy: by.name } : {}) },
    status: 'New', assignedTo: '', followUp: '', adminNotes: '',
  };
  if (by) {
    Object.assign(doc, { addedBy: by.name, ownerId: by.id, assignedTo: by.name });
    if (!manual) doc.detailsSource = edited || !b.phoneFromAmfi ? 'AMFI data, edited by the team' : 'AMFI data, confirmed';
  }
  for (const s of svc) if (b[s] && typeof b[s] === 'object' && !Array.isArray(b[s])) doc[s] = tidy(b[s]);
  if (svc.includes('other')) doc.other = { needs };

  for (let attempt = 0; ; attempt++) {
    doc.ref = newRef();
    try {
      await env.DB.batch([
        ['INSERT INTO ef_docs (col, id, data, updated_at) VALUES (?, ?, ?, ?)', ['enquiries', doc.ref, JSON.stringify(doc), now]],
        slotRow(doc.ref, doc), bump(),
      ]);
      break;
    } catch (err) {
      if (attempt >= 3) throw err;     // the same reference number twice is very unlikely; try a new one
    }
  }
  configCache.at = 0;
  if (!by) return { ok: true, ref: doc.ref, emailed: (await emailLead(env, request, doc, {})).sent };
  const mail = b.sendEmail === false ? { sent: false, note: 'No email was sent, as chosen.' } : await emailLead(env, request, doc, {}, by);
  return { ok: true, ref: doc.ref, emailed: mail.sent, mailNote: mail.note };
}

/* ------------------------------------------------------------------ confirmation email */

const MAILS_PER_DAY = 8;       // the confirmation, and the emails that follow changes of the call time or a new follow-up date
const MAX_CHANGES = 3;         // how often an MFD may change the call time through the link
// The MFD's own link in the email. Its last part can only be made by this server, so nobody can open another enquiry by guessing.
// the seal on a calendar link; with it the server knows the name in the link is the one it wrote
const calendarSeal = env => text => hmac(env, 'calendar.' + text).slice(0, 24);
const manageKey = (env, ref) => hmac(env, 'manage.' + ref).slice(0, 32);
const manageUrl = (env, request, ref) => `${siteOf(env, request)}/reschedule?ref=${encodeURIComponent(ref)}&t=${manageKey(env, ref)}`;
const siteOf = (env, request) => str(env.SITE_URL, 200).replace(/\/+$/, '') || new URL(request.url).origin;
const readMail = async env => normMail(await getDoc(env, 'settings', 'mail'));

// Emails the MFD about a lead and notes the result in the lead's trail. "kind" says which email:
//   {}                  the confirmation after a new enquiry
//   { changed: true }   the call time was changed (by the MFD or by the team)
//   { followUp: date }  the team set a next follow-up date
// "by" is the team member whose action sends the email: it then carries that person's signature. Emails the site sends by itself
// (the confirmation, a change made by the MFD) carry the office signature.
// The lead is already saved: whatever happens here, that stands. Answers { sent, note } - the note is for the team member's screen.
async function emailLead(env, request, doc, kind, by = null) {
  const what = kind.followUp ? 'Email about the follow-up date' : kind.changed ? 'Email about the changed call time' : 'Confirmation email';
  const none = why => ({ sent: false, note: `No email was sent: ${why}.` });
  try {
    if (!doc.email) return none('this lead has no email address');
    if (doc.consent && doc.consent.withdrawnAt) return none('consent to contact was withdrawn');
    if (!mailReady(env)) return none('the mail service is not connected');
    const mail = await readMail(env);
    if (!mail.enabled) return none('emails are switched off under Setting > Email');
    if (kind.followUp && !mail.followUp) return none('follow-up emails are switched off under Setting > Email');
    let result;
    // one address gets only a few emails a day, so the form cannot be used to flood someone's inbox
    try { await limit(env, 'mailto', hmac(env, 'mailto.' + doc.email.toLowerCase()).slice(0, 24), MAILS_PER_DAY, 86400); }
    catch (err) { result = { ok: false, error: `${MAILS_PER_DAY} emails were already sent to this address today` }; }
    const open = !['Closed', 'Converted'].includes(doc.status || 'New');
    if (!result) result = await sendConfirmation(env, { to: doc.email, email: confirmationEmail({ lead: doc, mail: withSignature(mail, by), site: siteOf(env, request), manageUrl: open ? manageUrl(env, request, doc.ref) : '', sign: calendarSeal(env), ...kind }) });
    const now = nowIso(), invite = kind.followUp ? ', with the calendar entry' : validSlot(doc.contactDate, doc.contactHour) ? ', with the calendar invite' : '';
    const latest = (await getDoc(env, 'enquiries', doc.ref)) || doc;
    latest.mail = { status: result.ok ? 'sent' : 'failed', at: now, to: doc.email, error: result.ok ? '' : result.error };
    latest.history = [...(Array.isArray(latest.history) ? latest.history : []), { at: now, by: 'System',
      text: result.ok ? `${what} sent to ${doc.email}${invite}` : `${what} could not be sent: ${result.error}` }];
    await env.DB.batch([putRow('enquiries', doc.ref, latest), bump()]);
    if (!result.ok) console.error(what + ' failed:', result.error);
    return result.ok ? { sent: true, note: `${what} sent to the MFD.` } : { sent: false, note: `The email could not be sent: ${result.error}.` };
  } catch (err) {
    console.error(what + ' step failed:', err && err.message);
    return { sent: false, note: 'The email could not be sent.' };
  }
}

// The calendar file behind the "Apple or Outlook calendar" button of the email. It holds only the slot, nothing about the lead.
async function publicCalendar(env, url) {
  const ymd = String(url.searchParams.get('d') || ''), hour = Number(url.searchParams.get('h'));
  const ref = /^TELS-[A-Z0-9]{5}$/.test(url.searchParams.get('ref') || '') ? url.searchParams.get('ref') : '';
  const allDay = url.searchParams.get('f') === '1';
  if (allDay ? !validDay(ymd) : !validSlot(ymd, hour)) throw new Fail('BAD_SLOT', 'This calendar link is not complete.', 400);
  const change = Math.min(99, Math.max(0, Number(url.searchParams.get('n')) || 0));
  // the MFD's name goes in the title only when the link carries this server's seal, so an edited link gets the plain title
  const raw = url.search.slice(1), cut = raw.lastIndexOf('&s=');
  const sealed = cut > 0 && sameText(raw.slice(cut + 3), calendarSeal(env)(raw.slice(0, cut)));
  const name = sealed ? str(url.searchParams.get('nm'), 120) : '';
  return new Response(calendarFile({ ymd, hour, allDay, ref, name, host: url.host, mail: await readMail(env), change }), {
    headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': `attachment; filename="${allDay ? 'Follow-up from' : 'Call with'} The Excelist.ics"`, 'cache-control': 'no-store' },
  });
}

/* ------------------------------------------------------------------ the MFD changes the call time */

// Finds the enquiry behind a link from the email, or refuses. A closed or converted lead, or one whose consent was withdrawn, cannot be changed.
async function leadOfLink(env, ref, key) {
  const gone = new Fail('BAD_LINK', 'This link is not valid any more. Please reply to our email or call us to change the time.', 404);
  if (!/^TELS-[A-Z0-9]{5}$/.test(String(ref)) || !sameText(String(key || ''), manageKey(env, ref))) throw gone;
  const lead = await getDoc(env, 'enquiries', ref);
  if (!lead) throw gone;
  return lead;
}
const bookingView = lead => {
  const open = !['Closed', 'Converted'].includes(lead.status || 'New') && !(lead.consent && lead.consent.withdrawnAt);
  const left = Math.max(0, MAX_CHANGES - (Number(lead.reschedules) || 0));
  return { name: lead.name, ref: lead.ref, contactDate: lead.contactDate || '', contactHour: typeof lead.contactHour === 'number' ? lead.contactHour : null, canChange: open && left > 0, changesLeft: left, closed: !open };
};
async function publicBooking(env, request, url) {
  await limit(env, 'booking', visitor(env, request), 120, 600);
  return { ok: true, ...bookingView(await leadOfLink(env, url.searchParams.get('ref'), url.searchParams.get('t'))) };
}
const slotWords = (date, hour) => (date ? `${niceDate(date)}, ${niceHour(hour)} to ${niceHour(hour + 1)} IST` : 'no preferred time');
async function publicReschedule(env, request, b) {
  await limit(env, 'resched', visitor(env, request), 30, 600);
  const lead = await leadOfLink(env, b.ref, b.t), view = bookingView(lead);
  if (view.closed) throw new Fail('LEAD_CLOSED', 'This enquiry is closed, so the call time cannot be changed here. Please reply to our email or call us.', 409);
  if (!view.canChange) throw new Fail('NO_CHANGES_LEFT', `The call time was already changed ${MAX_CHANGES} times. Please reply to our email or call us to change it again.`, 409);
  let date = '', hour = null;
  if (b.contactDate) {
    date = String(b.contactDate); hour = Number(b.contactHour);
    if (date === view.contactDate && hour === view.contactHour) throw new Fail('SAME_SLOT', 'This is already your call time. Choose a different day or time.', 409);
    await slotMustBeOpen(env, await readSettings(env), date, hour, lead.ref);
  } else if (!view.contactDate) throw new Fail('SAME_SLOT', 'No call time is set yet. Choose a day and time.', 409);
  const now = nowIso();
  const next = { ...lead, contactDate: date, contactHour: hour, updatedAt: now, reschedules: (Number(lead.reschedules) || 0) + 1, calSeq: (Number(lead.calSeq ?? lead.reschedules) || 0) + 1,
    history: [...(Array.isArray(lead.history) ? lead.history : []), { at: now, by: 'MFD', text: `Call time changed by the MFD from ${slotWords(view.contactDate, view.contactHour)} to ${slotWords(date, hour)}` }] };
  await env.DB.batch([putRow('enquiries', lead.ref, next), slotRow(lead.ref, next), bump()]);
  configCache.at = 0;
  const emailed = (await emailLead(env, request, next, { changed: true })).sent;
  return { ok: true, emailed, ...bookingView(next) };
}

// A team member changes the call time from the lead page, for example after the MFD asked for it on a call.
// The same slot rules apply as on the form; the change does not use up the MFD's own three changes.
async function staffReschedule(env, request, me, b) {
  const lead = /^[A-Za-z0-9_-]{1,64}$/.test(String(b.ref)) ? await getDoc(env, 'enquiries', b.ref) : null;
  if (!lead) throw new Fail('GONE', 'This lead no longer exists. It may have been removed by an admin.', 404);
  const was = { date: lead.contactDate || '', hour: typeof lead.contactHour === 'number' ? lead.contactHour : null };
  let date = '', hour = null;
  if (b.contactDate) {
    date = String(b.contactDate); hour = Number(b.contactHour);
    if (date === was.date && hour === was.hour) throw new Fail('SAME_SLOT', 'This is already the call time. Choose a different day or time.', 409);
    await slotMustBeOpen(env, await readSettings(env), date, hour, lead.ref);
  } else if (!was.date) throw new Fail('SAME_SLOT', 'No call time is set on this lead. Choose a day and time.', 409);
  const now = nowIso(), note = str(b.note, 300);
  const next = { ...lead, ref: lead.ref || b.ref, contactDate: date, contactHour: hour, updatedAt: now, calSeq: (Number(lead.calSeq ?? lead.reschedules) || 0) + 1,
    history: [...(Array.isArray(lead.history) ? lead.history : []), { at: now, by: me.name, text: `Call time changed from ${slotWords(was.date, was.hour)} to ${slotWords(date, hour)}${note ? '. Note: ' + note : ''}` }] };
  await env.DB.batch([putRow('enquiries', next.ref, next), slotRow(next.ref, next), bump()]);
  configCache.at = 0;
  const mail = b.email === false ? { sent: false, note: 'No email was sent, as chosen.' } : await emailLead(env, request, next, { changed: true }, me);
  return { ok: true, emailed: mail.sent, mailNote: mail.note };
}

// A team member saves their own signature, or looks at it on a sample email before saving.
async function mySignature(env, request, me, b, save) {
  const sign = normSign(b.sign);
  if (save) {
    await env.DB.batch([putRow('staff', me.id, { ...me, sign }), bump()]);
    return { ok: true, sign };
  }
  const lead = sampleLead(); lead.calSeq = 1;
  const email = confirmationEmail({ lead, mail: withSignature(await readMail(env), { ...me, sign }), site: siteOf(env, request), manageUrl: `${siteOf(env, request)}/reschedule?ref=${lead.ref}&t=sample`, changed: true, sign: calendarSeal(env) });
  return { ok: true, subject: email.subject, html: email.html };
}

// Admin: see the email with a sample enquiry, or send that sample to an address, using the signature as typed (saved or not).
async function mailSample(env, request, me, b, send) {
  adminOnly(me);
  const mail = normMail(b.mail && typeof b.mail === 'object' ? { ...b.mail, v: 2 } : await getDoc(env, 'settings', 'mail'));
  const lead = sampleLead();
  if (b.noSlot) { lead.contactDate = ''; lead.contactHour = null; }
  if (b.changed) lead.calSeq = 1;
  const followUp = b.followUp ? istDay(5) : '';
  const email = confirmationEmail({ lead, mail, site: siteOf(env, request), manageUrl: `${siteOf(env, request)}/reschedule?ref=${lead.ref}&t=sample`, changed: !!b.changed, followUp, sign: calendarSeal(env) });
  if (!send) return { ok: true, subject: email.subject, html: email.html };
  const to = str(b.to, 120);
  if (!validEmail(to)) throw new Fail('EMAIL', 'Enter a valid email address to send the test to.');
  if (!mailReady(env)) throw new Fail('MAIL_OFF', 'The mail service is not connected yet. Add SMTP_HOST, SMTP_USER and SMTP_PASS in the hosting settings, then redeploy.', 503);
  await limit(env, 'mailtest', me.id, 10, 600);
  email.mail = { ...email.mail, teamCopy: '' };     // a test goes only to the address typed
  const result = await sendConfirmation(env, { to, email: { ...email, subject: '[Test] ' + email.subject } });
  if (!result.ok) throw new Fail('MAIL_FAILED', 'The test email could not be sent: ' + result.error, 502);
  return { ok: true };
}

/* ------------------------------------------------------------------ team sign-in */

const validPin = p => typeof p === 'string' && /^\d{4,6}$/.test(p);
const nameKey = n => str(n, 60).toLowerCase();
function hashPin(pin) {
  const salt = randomBytes(16);
  return salt.toString('hex') + ':' + scryptSync(pin, salt, 32).toString('hex');
}
function pinMatches(pin, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  return sameText(scryptSync(String(pin), Buffer.from(salt, 'hex'), 32).toString('hex'), hash);
}
const newStamp = () => randomBytes(8).toString('hex');
const newId = p => p + Date.now().toString(36) + randomBytes(3).toString('hex');
// The token ends on its own after a day, and at once when the PIN changes or the login is deactivated.
const sessionToken = (env, id, stamp, exp = Date.now() + SESSION_MS) => `${id}.${exp}.${hmac(env, `staff.${id}.${exp}.${stamp}`).slice(0, 40)}`;

async function staffOf(env, request) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const [id, exp, sig] = token.split('.');
  const out = new Fail('SIGN_IN', 'Sign in to continue.', 401);
  if (!id || !sig || !(Number(exp) > Date.now())) throw out;
  const row = await env.DB.first(`SELECT a.stamp, d.data FROM ef_staff_auth a JOIN ef_docs d ON d.col = 'staff' AND d.id = a.id WHERE a.id = ?`, [id]);
  if (!row || !sameText(sig, hmac(env, `staff.${id}.${exp}.${row.stamp}`).slice(0, 40))) throw out;
  const me = JSON.parse(row.data);
  if (me.active === false) throw out;
  return me;
}
const adminOnly = me => { if (me.role !== 'Admin') throw new Fail('ADMIN_ONLY', 'Only an admin can do this.', 403); };

// Creates the first admin login. Later, with the same setup key, it resets the PIN of an admin who forgot it.
async function authSetup(env, request, b) {
  await limit(env, 'setup', visitor(env, request), 10, 900);
  if (!env.SETUP_KEY) throw new Fail('NOT_CONFIGURED', 'SETUP_KEY is not set in the hosting settings, so logins cannot be created yet.', 503);
  if (!sameText(String(b.key ?? ''), env.SETUP_KEY)) throw new Fail('BAD_KEY', 'The setup key is not right.', 403);
  const name = str(b.name, 60);
  if (!name) throw new Fail('NAME', 'Enter your name.');
  if (!validPin(b.pin)) throw new Fail('PIN', 'The PIN must be 4 to 6 digits.');
  const existing = await env.DB.first('SELECT id FROM ef_staff_auth WHERE name_key = ?', [nameKey(name)]);
  const any = await env.DB.first('SELECT COUNT(*) AS n FROM ef_staff_auth');
  let id, stamp = newStamp();
  if (existing) {
    const p = await getDoc(env, 'staff', existing.id);
    if (!p || p.role !== 'Admin') throw new Fail('NOT_ADMIN', 'This name is not an admin login. An admin can reset it under Setting > Team.', 403);
    id = existing.id;
    await env.DB.batch([
      ['UPDATE ef_staff_auth SET pin_hash = ?, stamp = ?, fails = 0, locked_until = 0 WHERE id = ?', [hashPin(b.pin), stamp, id]],
      putRow('staff', id, { ...p, active: true }), bump(),
    ]);
  } else {
    if (Number(any.n) > 0) throw new Fail('EXISTS', 'An admin login already exists. To reset a forgotten PIN, type the admin name exactly as it was created.', 409);
    id = newId('s');
    await env.DB.batch([
      ['INSERT INTO ef_staff_auth (id, name_key, pin_hash, stamp) VALUES (?, ?, ?, ?)', [id, nameKey(name), hashPin(b.pin), stamp]],
      putRow('staff', id, { id, name, role: 'Admin', active: true, createdAt: nowIso() }), bump(),
    ]);
  }
  configCache.at = 0;
  return { ok: true, id, token: sessionToken(env, id, stamp) };
}

// A signed-in team member changes their own PIN. The present PIN is checked first, with the same lock after five wrong tries,
// so a computer left signed in is not enough to take over the login. Every other sign-in of this person ends; this one continues.
async function myPin(env, me, b) {
  if (!validPin(b.pin)) throw new Fail('PIN', 'The new PIN must be 4 to 6 digits.');
  const row = await env.DB.first('SELECT * FROM ef_staff_auth WHERE id = ?', [me.id]);
  if (!row) throw new Fail('SIGN_IN', 'Sign in to continue.', 401);
  if (Number(row.locked_until) > Date.now()) throw new Fail('LOCKED', 'Too many wrong PINs. This login is locked for 15 minutes.', 429);
  if (!pinMatches(b.current, row.pin_hash)) {
    const fails = Number(row.fails) + 1;
    await env.DB.run('UPDATE ef_staff_auth SET fails = ?, locked_until = ? WHERE id = ?', [fails >= 5 ? 0 : fails, fails >= 5 ? Date.now() + 15 * 60e3 : 0, me.id]);
    throw new Fail('WRONG_PIN', 'The present PIN is not right.', 403);
  }
  if (String(b.pin) === String(b.current)) throw new Fail('SAME_PIN', 'The new PIN is the same as the present one. Choose a different PIN.');
  const stamp = newStamp();
  await env.DB.run('UPDATE ef_staff_auth SET pin_hash = ?, stamp = ?, fails = 0, locked_until = 0 WHERE id = ?', [hashPin(b.pin), stamp, me.id]);
  return { ok: true, id: me.id, token: sessionToken(env, me.id, stamp) };
}

async function authLogin(env, request, b) {
  await limit(env, 'login', visitor(env, request), 40, 600);
  const wrong = new Fail('WRONG', 'Wrong name or PIN. Try again, or ask the admin to reset it.', 401);
  const row = await env.DB.first('SELECT * FROM ef_staff_auth WHERE name_key = ?', [nameKey(b.name)]);
  if (!row) throw wrong;
  if (Number(row.locked_until) > Date.now()) throw new Fail('LOCKED', 'Too many wrong PINs. This login is locked for 15 minutes.', 429);
  const p = await getDoc(env, 'staff', row.id);
  if (!p || p.active === false) throw wrong;
  if (!pinMatches(b.pin, row.pin_hash)) {
    const fails = Number(row.fails) + 1;
    await env.DB.run('UPDATE ef_staff_auth SET fails = ?, locked_until = ? WHERE id = ?', [fails >= 5 ? 0 : fails, fails >= 5 ? Date.now() + 15 * 60e3 : 0, row.id]);
    throw wrong;
  }
  if (Number(row.fails)) await env.DB.run('UPDATE ef_staff_auth SET fails = 0, locked_until = 0 WHERE id = ?', [row.id]);
  return { ok: true, id: row.id, token: sessionToken(env, row.id, row.stamp) };
}

/* ------------------------------------------------------------------ Lead desk data */

async function sync(env, me, have) {
  const ver = await env.DB.first(`SELECT v FROM ef_meta WHERE k = 'version'`);
  const v = ver ? String(ver.v) : '0';
  if (have !== null && have === v) return { ok: true, v, same: true, me: me.id };
  const out = { ok: true, v, me: me.id, enquiries: [], tasks: [], staff: [], settings: null };
  let mailDoc = null;
  for (const row of await env.DB.all('SELECT col, id, data FROM ef_docs')) {
    const data = JSON.parse(row.data);
    if (row.col === 'settings') { if (row.id === 'contact') out.settings = normSettings(data); else if (row.id === 'mail') mailDoc = data; } else if (out[row.col]) out[row.col].push({ id: row.id, data });
  }
  if (me.role === 'Admin') out.mail = { settings: normMail(mailDoc), ready: mailReady(env), from: mailReady(env) ? mailFrom(env) : '' };
  return out;
}

async function activeAdminsWithout(env, id) {
  const rows = await env.DB.all(`SELECT id, data FROM ef_docs WHERE col = 'staff'`);
  return rows.filter(r => r.id !== id).map(r => JSON.parse(r.data)).filter(p => p.role === 'Admin' && p.active !== false).length;
}

async function writeDoc(env, request, me, method, col, id, data) {
  if (col === 'settings') {
    adminOnly(me);
    if (!['contact', 'mail'].includes(id) || method === 'DELETE') throw new Fail('NOT_FOUND', 'Unknown request.', 404);
    await env.DB.batch([putRow('settings', id, id === 'mail' ? { ...normMail({ ...data, v: 2 }), updatedAt: nowIso() } : normSettings(data)), bump()]);
    configCache.at = 0;
    return { ok: true };
  }
  if (col === 'staff') return writeStaff(env, me, method, id, data);

  const old = await getDoc(env, col, id);
  if (method === 'DELETE') {
    adminOnly(me);
    await env.DB.batch([['DELETE FROM ef_docs WHERE col = ? AND id = ?', [col, id]], ['DELETE FROM ef_slots WHERE ref = ?', [id]], bump()]);
    configCache.at = 0;
    return { ok: true };
  }
  let next;
  // "_email" is a wish that travels with an update of a lead, not a part of the lead: "followup" asks to email the MFD the new follow-up date
  const wish = col === 'enquiries' && data ? data._email : undefined;
  if (data) delete data._email;
  if (method === 'PATCH') {
    if (!old) throw new Fail('GONE', 'This record no longer exists. It may have been removed by an admin.', 404);
    next = { ...old, ...data };
    if (wish === 'followup' && validDay(next.followUp) && next.followUp !== old.followUp) next.followSeq = (Number(old.followSeq) || 0) + (old.followUp ? 1 : 0);
  } else {
    if (col === 'enquiries') adminOnly(me);     // leads come from the public form; only an admin loads them in bulk
    next = data;
  }
  if (col === 'enquiries') next.ref = id; else next.id = id;
  const list = [putRow(col, id, next), bump()];
  if (col === 'enquiries') { list.push(slotRow(id, next)); configCache.at = 0; }
  await env.DB.batch(list);
  if (wish === 'followup' && method === 'PATCH' && validDay(next.followUp) && next.followUp !== old.followUp) {
    const mail = await emailLead(env, request, next, { followUp: next.followUp }, me);
    return { ok: true, emailed: mail.sent, mailNote: mail.note };
  }
  return { ok: true };
}

// Team logins. The PIN arrives over the encrypted connection and only its hash is kept.
async function writeStaff(env, me, method, id, data) {
  adminOnly(me);
  if (method === 'DELETE') throw new Fail('NOT_ALLOWED', 'Logins are deactivated, not deleted, so that old records keep their names.', 405);
  const old = await getDoc(env, 'staff', id);
  const list = [];
  let next;
  if (!old) {
    if (method === 'PATCH') throw new Fail('GONE', 'This login no longer exists.', 404);
    const name = str(data.name, 60);
    if (!name) throw new Fail('NAME', 'Enter the name.');
    if (!ROLES.includes(data.role)) throw new Fail('ROLE', 'Choose a role.');
    if (!validPin(data.pin)) throw new Fail('PIN', 'The PIN must be 4 to 6 digits.');
    if (await env.DB.first('SELECT id FROM ef_staff_auth WHERE name_key = ?', [nameKey(name)])) throw new Fail('EXISTS', 'A login with this name already exists.', 409);
    next = { id, name, role: data.role, active: true, createdAt: nowIso() };
    list.push(['INSERT INTO ef_staff_auth (id, name_key, pin_hash, stamp) VALUES (?, ?, ?, ?)', [id, nameKey(name), hashPin(data.pin), newStamp()]]);
  } else {
    next = { ...old };
    if (data.role !== undefined) { if (!ROLES.includes(data.role)) throw new Fail('ROLE', 'Choose a role.'); next.role = data.role; }
    if (data.active !== undefined) next.active = data.active !== false;
    const wasAdmin = old.role === 'Admin' && old.active !== false, staysAdmin = next.role === 'Admin' && next.active !== false;
    if (wasAdmin && !staysAdmin && !(await activeAdminsWithout(env, id))) throw new Fail('LAST_ADMIN', 'Keep at least one active admin login.', 409);
    if (data.pin !== undefined) {
      if (!validPin(data.pin)) throw new Fail('PIN', 'The PIN must be 4 to 6 digits.');
      list.push(['UPDATE ef_staff_auth SET pin_hash = ?, stamp = ?, fails = 0, locked_until = 0 WHERE id = ?', [hashPin(data.pin), newStamp(), id]]);
    }
  }
  list.push(putRow('staff', id, next), bump());
  await env.DB.batch(list);
  return { ok: true };
}
