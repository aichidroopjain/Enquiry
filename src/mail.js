// The confirmation email an MFD gets after submitting the enquiry form:
// the template (branding, enquiry summary, signature), the calendar entry for the chosen call slot,
// and the sending itself through any mailbox that offers SMTP.
//
// Hosting settings needed for sending:  SMTP_HOST, SMTP_PORT (465 or 587), SMTP_USER, SMTP_PASS,
// and optionally MAIL_FROM, for example  The Excelist <info@theexcelist.com>
import nodemailer from 'nodemailer';

export const COMPANY = 'The Excelist Learning Solutions Private Limited';
const NAVY = '#004AAD', SKY = '#51ADE5', GOLD = '#F59E0B', INK = '#14233D', MUTED = '#5B6B84', LINE = '#DCE4F0', WASH = '#F4F7FC';
const FONT = "Arial, 'Helvetica Neue', Helvetica, sans-serif";
const SERVICE_NAMES = { ddq: 'AMFI DDQ & Compliance', inc: 'Incorporation of Corporate', merger: 'Merger or Shifting of ARN' };

// What the admin can change in the Email tab of the admin portal.
export const DEFAULT_MAIL = {
  enabled: true,
  signName: 'Team The Excelist', signRole: '',
  phone: '+91 9414428749', replyTo: 'info@theexcelist.com', website: 'www.theexcelist.com', address: '',
  teamCopy: '',
  linkedin: 'https://www.linkedin.com/in/chidrup-jain-21b353276/',
  youtube: 'https://youtube.com/@the.excelist?si=m6ShUbBy6aozCbWR',
  instagram: 'https://www.instagram.com/the.excelist/',
  facebook: 'https://www.facebook.com/profile.php?id=61588519837488',
};
// social media links of the signature, in the order they are shown
export const SOCIAL = [['linkedin', 'LinkedIn'], ['youtube', 'YouTube'], ['instagram', 'Instagram'], ['facebook', 'Facebook']];
const linkOk = u => /^https:\/\/[^\s"<>]+\.[^\s"<>]+$/i.test(u) && u.length <= 200;
const one = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const emailOk = e => /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[A-Za-z]{2,}$/.test(e) && e.length <= 120;
export function normMail(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}, d = DEFAULT_MAIL;
  const text = (k, max) => (s[k] === undefined ? d[k] : one(s[k], max));
  const mail = k => { const v = text(k, 120); return !v || emailOk(v) ? v : d[k]; };
  return {
    enabled: s.enabled === undefined ? d.enabled : s.enabled !== false,
    signName: text('signName', 80) || d.signName, signRole: text('signRole', 80),
    phone: text('phone', 40), replyTo: mail('replyTo'), website: text('website', 80).replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
    address: text('address', 200), teamCopy: mail('teamCopy'),
    ...Object.fromEntries(SOCIAL.map(([k]) => { const v = s[k] === undefined ? d[k] : String(s[k] ?? '').trim(); return [k, !v || linkOk(v) ? v : d[k]]; })),
    updatedAt: one(s.updatedAt, 40),
  };
}

/* ------------------------------------------------------------------ dates and the calendar entry */

const pad = n => String(n).padStart(2, '0');
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function niceDate(ymd) {
  const d = new Date(ymd + 'T00:00:00Z');
  return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
export const niceHour = h => `${((h + 11) % 12) + 1}:00 ${h < 12 || h === 24 ? 'AM' : 'PM'}`;
// A slot is an Indian date and hour; calendars are given the same moment in world time (UTC), so it shows right everywhere.
function stamp(ymd, hour) {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d, hour, 0, 0) - 5.5 * 3600e3);
  return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}T${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}00Z`;
}
export const validSlot = (ymd, hour) => /^\d{4}-\d{2}-\d{2}$/.test(String(ymd)) && !isNaN(Date.parse(ymd + 'T00:00:00Z')) && Number.isInteger(hour) && hour >= 0 && hour <= 23;

const EVENT_TITLE = 'Call with The Excelist team';
function eventNotes(mail, ref) {
  return [
    'The Excelist team will call you on your contact number in this one-hour slot (Indian time).',
    ref ? 'Enquiry reference: ' + ref : '',
    mail.phone || mail.replyTo ? 'To change the time: ' + [mail.phone, mail.replyTo].filter(Boolean).join(' or ') : '',
  ].filter(Boolean);
}
const icsText = t => String(t).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// long lines are folded, as the calendar format asks
const fold = line => line.match(/.{1,73}/gu).join('\r\n ');
// The calendar file (.ics): opens in Apple Calendar, Outlook, Google Calendar and most phones.
export function calendarFile({ ymd, hour, ref = '', host = 'theexcelist.com', mail = DEFAULT_MAIL }) {
  const now = new Date();
  const made = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`;
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//The Excelist//Enquiry form//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${ref || 'call'}-${ymd}-${hour}@${host}`,
    `DTSTAMP:${made}`,
    `DTSTART:${stamp(ymd, hour)}`,
    `DTEND:${stamp(ymd, hour + 1)}`,
    `SUMMARY:${icsText(EVENT_TITLE)}`,
    `DESCRIPTION:${icsText(eventNotes(mail, ref).join('\n'))}`,
    'LOCATION:Phone call',
    'STATUS:CONFIRMED',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Call with The Excelist team in 15 minutes', 'TRIGGER:-PT15M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].map(fold).join('\r\n') + '\r\n';
}
function googleLink({ ymd, hour, ref, mail }) {
  const q = new URLSearchParams({ action: 'TEMPLATE', text: EVENT_TITLE, dates: `${stamp(ymd, hour)}/${stamp(ymd, hour + 1)}`, details: eventNotes(mail, ref).join('\n'), location: 'Phone call' });
  return 'https://calendar.google.com/calendar/render?' + q;
}

/* ------------------------------------------------------------------ the template */

const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const maskPhone = t => (t.length < 5 ? t.replace(/./g, '*') : t.slice(0, Math.floor((t.length - 3) / 2)) + '***' + t.slice(Math.floor((t.length - 3) / 2) + 3));
const button = (href, label, solid) => `<a href="${esc(href)}" target="_blank" style="display:inline-block;margin:0 8px 8px 0;padding:12px 20px;border-radius:8px;font-family:${FONT};font-size:15px;font-weight:bold;text-decoration:none;${solid ? `background:${NAVY};color:#ffffff;border:2px solid ${NAVY}` : `background:#ffffff;color:${NAVY};border:2px solid ${NAVY}`}">${esc(label)}</a>`;
const row = (label, value) => `<tr><td style="padding:9px 14px;border-bottom:1px solid ${LINE};font-family:${FONT};font-size:13px;color:${MUTED};width:38%;vertical-align:top">${esc(label)}</td><td style="padding:9px 14px;border-bottom:1px solid ${LINE};font-family:${FONT};font-size:14px;color:${INK};font-weight:bold;vertical-align:top">${value}</td></tr>`;

// Builds the email for one enquiry. "site" is the address of the form, for example https://enq.theexcelist.com
export function confirmationEmail({ lead, mail: rawMail, site }) {
  const mail = normMail(rawMail), base = String(site || '').replace(/\/+$/, ''), host = base.replace(/^https?:\/\//, '') || 'theexcelist.com';
  const slot = validSlot(lead.contactDate, lead.contactHour) ? { ymd: lead.contactDate, hour: lead.contactHour, ref: lead.ref, mail } : null;
  const when = slot ? `${niceDate(slot.ymd)}, between ${niceHour(slot.hour)} and ${niceHour(slot.hour + 1)} (IST)` : '';
  const phoneShown = maskPhone(String(lead.phone || ''));
  const services = (lead.svc || []).map(s => SERVICE_NAMES[s]).filter(Boolean);
  const message = String(lead.message || '').trim();
  const icsLink = slot ? `${base}/api/public/calendar?d=${slot.ymd}&h=${slot.hour}&ref=${encodeURIComponent(lead.ref)}` : '';
  const subject = `We have received your enquiry (${lead.ref}) | The Excelist`;
  const callLine = slot
    ? `Our team will call you on <strong>${esc(when)}</strong>, on your contact number ${esc(phoneShown)}.`
    : `Our team will call you at a convenient time on your contact number ${esc(phoneShown)}.`;
  const contactBits = [mail.phone && `<a href="tel:${esc(mail.phone.replace(/[^\d+]/g, ''))}" style="color:${NAVY};text-decoration:none">${esc(mail.phone)}</a>`,
    mail.replyTo && `<a href="mailto:${esc(mail.replyTo)}" style="color:${NAVY};text-decoration:none">${esc(mail.replyTo)}</a>`,
    mail.website && `<a href="https://${esc(mail.website)}" style="color:${NAVY};text-decoration:none">${esc(mail.website)}</a>`].filter(Boolean);
  const social = SOCIAL.filter(([k]) => mail[k]);
  const reach = [mail.replyTo && 'reply to this email', mail.phone && `call ${esc(mail.phone)}`].filter(Boolean).join(' or ') || 'reply to this email';

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${WASH}">
<div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:${WASH}">Reference ${esc(lead.ref)}. ${slot ? 'Your call is on ' + esc(when) + '.' : 'Our team will call you at a convenient time.'}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${WASH}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid ${LINE};border-radius:12px;overflow:hidden">

  <tr><td style="padding:22px 28px 18px;border-bottom:4px solid ${GOLD}"><img src="${esc(base)}/logo.png" width="230" alt="The Excelist | Educate - Elevate - Excel" style="display:block;width:230px;max-width:70%;height:auto;border:0;font-family:${FONT};font-size:20px;font-weight:bold;color:${NAVY}"></td></tr>

  <tr><td style="padding:28px 28px 6px">
    <p style="margin:0 0 6px;font-family:${FONT};font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:${SKY}">Enquiry received</p>
    <h1 style="margin:0 0 16px;font-family:${FONT};font-size:24px;line-height:1.25;color:${NAVY}">Thank you, ${esc(lead.name)}</h1>
    <p style="margin:0 0 12px;font-family:${FONT};font-size:15px;line-height:1.6;color:${INK}">We have received your enquiry. Your reference number is <strong>${esc(lead.ref)}</strong>.</p>
    <p style="margin:0 0 4px;font-family:${FONT};font-size:15px;line-height:1.6;color:${INK}">${callLine}</p>
  </td></tr>
${slot ? `
  <tr><td style="padding:14px 28px 6px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${WASH};border:1px solid ${LINE};border-left:5px solid ${NAVY};border-radius:10px"><tr><td style="padding:18px 20px">
      <p style="margin:0 0 4px;font-family:${FONT};font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:${MUTED}">Your call slot</p>
      <p style="margin:0;font-family:${FONT};font-size:19px;font-weight:bold;line-height:1.35;color:${INK}">${esc(niceDate(slot.ymd))}</p>
      <p style="margin:2px 0 14px;font-family:${FONT};font-size:16px;line-height:1.4;color:${INK}">${esc(niceHour(slot.hour))} to ${esc(niceHour(slot.hour + 1))} <span style="color:${MUTED}">(Indian time)</span></p>
      <div>${button(googleLink(slot), 'Add to Google Calendar', true)}${button(icsLink, 'Apple or Outlook calendar', false)}</div>
      <p style="margin:0;font-family:${FONT};font-size:12px;line-height:1.5;color:${MUTED}">A calendar invite is also attached to this email. It reminds you 15 minutes before the call.</p>
    </td></tr></table>
  </td></tr>` : ''}
  <tr><td style="padding:18px 28px 4px">
    <p style="margin:0 0 8px;font-family:${FONT};font-size:16px;font-weight:bold;color:${INK}">Your enquiry</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-bottom:0;border-radius:8px">
      ${row('Reference number', esc(lead.ref))}
      ${lead.arn ? row('ARN', 'ARN-' + esc(lead.arn)) : ''}
      ${row('Name', esc(lead.name))}
      ${lead.city ? row('City', esc(lead.city)) : ''}
      ${row('Services', services.length ? services.map(esc).join('<br>') : 'As written in your enquiry')}
      ${row('Preferred call time', slot ? esc(when) : 'No preference, call anytime')}
      ${message ? row('Your message', `<span style="font-weight:normal;white-space:pre-line">${esc(message.length > 600 ? message.slice(0, 600) + '…' : message)}</span>`) : ''}
    </table>
  </td></tr>

  <tr><td style="padding:18px 28px 4px">
    <p style="margin:0;font-family:${FONT};font-size:14px;line-height:1.6;color:${INK}">Want to change the time or add something? Just ${reach}.</p>
  </td></tr>

  <tr><td style="padding:18px 28px 6px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${NAVY};border-radius:10px"><tr><td style="padding:18px 20px">
      <p style="margin:0 0 4px;font-family:${FONT};font-size:16px;font-weight:bold;color:#ffffff">Learn while you play with FinPlay</p>
      <p style="margin:0 0 12px;font-family:${FONT};font-size:13px;line-height:1.5;color:#DCE9FB">Our new game for Mutual Fund Distributors: financial crosswords and word search.</p>
      <a href="https://finplay.theexcelist.com/" target="_blank" style="display:inline-block;padding:10px 18px;border-radius:8px;background:${GOLD};color:${INK};font-family:${FONT};font-size:14px;font-weight:bold;text-decoration:none">Play FinPlay</a>
    </td></tr></table>
  </td></tr>

  <tr><td style="padding:22px 28px 24px">
    <p style="margin:0 0 10px;font-family:${FONT};font-size:15px;color:${INK}">Warm regards,</p>
    <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-left:4px solid ${GOLD};padding:2px 0 2px 14px">
      <p style="margin:0;font-family:${FONT};font-size:16px;font-weight:bold;color:${NAVY}">${esc(mail.signName)}</p>
      ${mail.signRole ? `<p style="margin:2px 0 0;font-family:${FONT};font-size:13px;color:${MUTED}">${esc(mail.signRole)}</p>` : ''}
      <p style="margin:6px 0 0;font-family:${FONT};font-size:13px;font-weight:bold;color:${INK}">${esc(COMPANY)}</p>
      <p style="margin:2px 0 0;font-family:${FONT};font-size:11px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:${SKY}">Educate &middot; Elevate &middot; Excel</p>
      ${contactBits.length ? `<p style="margin:8px 0 0;font-family:${FONT};font-size:13px;line-height:1.7;color:${INK}">${contactBits.join(` <span style="color:${LINE}">|</span> `)}</p>` : ''}
      ${mail.address ? `<p style="margin:2px 0 0;font-family:${FONT};font-size:12px;line-height:1.5;color:${MUTED}">${esc(mail.address)}</p>` : ''}
      ${social.length ? `<p style="margin:12px 0 0;font-family:${FONT};font-size:11px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:${MUTED}">Follow us</p>
      <div style="margin:6px 0 0">${social.map(([k, label]) => `<a href="${esc(mail[k])}" target="_blank" style="display:inline-block;margin:0 6px 6px 0;padding:6px 12px;border:1px solid ${NAVY};border-radius:999px;font-family:${FONT};font-size:12px;font-weight:bold;color:${NAVY};text-decoration:none">${label}</a>`).join('')}</div>` : ''}
    </td></tr></table>
  </td></tr>

  <tr><td style="padding:16px 28px 20px;background:${WASH};border-top:1px solid ${LINE}">
    <p style="margin:0 0 6px;font-family:${FONT};font-size:11px;line-height:1.6;color:${MUTED}">You are receiving this email because an enquiry was submitted on ${esc(host)} with consent to be contacted about it. If you did not submit it, or you wish to withdraw your consent, ${reach} and we will stop contacting you.</p>
    <p style="margin:0;font-family:${FONT};font-size:11px;line-height:1.6;color:${MUTED}">${esc(COMPANY)} &middot; CIN U85499RJ2025PTC107931</p>
  </td></tr>

</table>
</td></tr></table>
</body></html>`;

  const text = [
    `Thank you, ${lead.name}`, '',
    `We have received your enquiry. Your reference number is ${lead.ref}.`,
    slot ? `Our team will call you on ${when}, on your contact number ${phoneShown}.` : `Our team will call you at a convenient time on your contact number ${phoneShown}.`, '',
    ...(slot ? ['Add the call to your calendar:', 'Google Calendar: ' + googleLink(slot), 'Apple or Outlook: ' + icsLink, 'A calendar invite is also attached to this email.', ''] : []),
    'YOUR ENQUIRY', `Reference number: ${lead.ref}`, lead.arn ? `ARN: ARN-${lead.arn}` : '', `Name: ${lead.name}`, lead.city ? `City: ${lead.city}` : '',
    `Services: ${services.length ? services.join(', ') : 'As written in your enquiry'}`, `Preferred call time: ${slot ? when : 'No preference, call anytime'}`,
    message ? `Your message: ${message.length > 600 ? message.slice(0, 600) + '…' : message}` : '', '',
    `Want to change the time or add something? Just ${reach.replace(/<[^>]+>/g, '')}.`, '',
    'Learn while you play with FinPlay: https://finplay.theexcelist.com/', '',
    'Warm regards,', mail.signName, mail.signRole, COMPANY, 'Educate - Elevate - Excel', [mail.phone, mail.replyTo, mail.website].filter(Boolean).join(' | '), mail.address,
    ...social.map(([k, label]) => `${label}: ${mail[k]}`), '',
    `You are receiving this email because an enquiry was submitted on ${host} with consent to be contacted about it. If you did not submit it, or you wish to withdraw your consent, ${reach.replace(/<[^>]+>/g, '')} and we will stop contacting you.`,
    `${COMPANY} - CIN U85499RJ2025PTC107931`,
  ].filter((line, i, all) => line !== '' || all[i - 1] !== '').join('\n');

  return { subject, html, text, ics: slot ? calendarFile({ ...slot, host }) : null, mail };
}

// A made-up enquiry for the preview and the test email in the admin portal.
export function sampleLead() {
  const d = new Date(Date.now() + 5.5 * 3600e3 + 3 * 864e5);
  if (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  return {
    ref: 'TELS-SAMPL', arn: '900101', name: 'Aravali Wealth Services', city: 'KOTA', phone: '9000000101',
    svc: ['ddq', 'merger'], message: 'We want to complete the AMFI DDQ and move a family ARN into the main ARN before March.',
    contactDate: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, contactHour: 11,
  };
}

/* ------------------------------------------------------------------ sending */

export const mailReady = env => !!(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
export function mailFrom(env) {
  const from = one(env.MAIL_FROM, 200) || env.SMTP_USER || '';
  return /</.test(from) ? from : `The Excelist <${from}>`;
}
let transport = null, transportKey = '';
function transporter(env) {
  const port = Number(env.SMTP_PORT) || 465, key = [env.SMTP_HOST, port, env.SMTP_USER].join('|');
  if (!transport || transportKey !== key) {
    transport = nodemailer.createTransport({
      host: env.SMTP_HOST, port, secure: port === 465, auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
      connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 7000,
      tls: env.SMTP_ALLOW_SELF_SIGNED === '1' ? { rejectUnauthorized: false } : undefined,   // only for testing on a computer
    });
    transportKey = key;
  }
  return transport;
}
// Sends one confirmation. Never throws: answers { ok } or { ok:false, error } so that an enquiry is saved even if the mailbox is down.
export async function sendConfirmation(env, { to, email }) {
  if (!mailReady(env)) return { ok: false, error: 'Mail service is not connected' };
  const { subject, html, text, ics, mail } = email;
  const message = {
    from: mailFrom(env), to, subject, html, text,
    replyTo: mail.replyTo || undefined, bcc: mail.teamCopy || undefined,
    attachments: ics ? [{ filename: 'Call with The Excelist.ics', content: ics, contentType: 'text/calendar; charset=utf-8; method=PUBLISH' }] : [],
  };
  let timer;
  try {
    await Promise.race([
      transporter(env).sendMail(message),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The mail service took too long to answer')), 8500); }),
    ]);
    return { ok: true };
  } catch (err) {
    transport = null;
    return { ok: false, error: one(err && err.message, 200) || 'Sending failed' };
  } finally {
    clearTimeout(timer);
  }
}
