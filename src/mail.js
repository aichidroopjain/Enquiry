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
const SERVICE_NAMES = { ddq: 'AMFI DDQ & Compliance', inc: 'Incorporation of Corporate', merger: 'Merger or Shifting of ARN', other: 'Other' };

// What the admin can change in the Email tab of the admin portal.
export const DEFAULT_MAIL = {
  enabled: true,        // the confirmation after an enquiry, and the email after a change of the call time
  followUp: true,       // the email when the team sets a next follow-up date
  signName: 'Team The Excelist', signRole: '',
  phone: '+91 9414428749', replyTo: 'business@theexcelist.com', website: 'www.theexcelist.com', address: '',
  teamCopy: '',
  linkedin: 'https://www.linkedin.com/in/chidrup-jain-21b353276/',
  youtube: 'https://youtube.com/@the.excelist?si=m6ShUbBy6aozCbWR',
  instagram: 'https://www.instagram.com/the.excelist/',
  facebook: 'https://www.facebook.com/profile.php?id=61588519837488',
};
// social media links of the signature, in the order they are shown
export const SOCIAL = [['linkedin', 'LinkedIn', 'work'], ['youtube', 'YouTube', 'video'], ['instagram', 'Instagram', 'photos'], ['facebook', 'Facebook', 'community']];   // key, name, icon file in public/mail/
const linkOk = u => /^https:\/\/[^\s"<>]+\.[^\s"<>]+$/i.test(u) && u.length <= 200;
const one = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const emailOk = e => /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[A-Za-z]{2,}$/.test(e) && e.length <= 120;
export function normMail(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}, d = DEFAULT_MAIL;
  const text = (k, max) => (s[k] === undefined ? d[k] : one(s[k], max));
  const mail = k => { const v = text(k, 120); return !v || emailOk(v) ? v : d[k]; };
  // settings saved before the reply address became business@theexcelist.com still hold the earlier one: they move to the new address
  const early = !(Number(s.v) >= 2);
  return {
    enabled: s.enabled === undefined ? d.enabled : s.enabled !== false,
    followUp: s.followUp === undefined ? d.followUp : s.followUp !== false,
    signName: text('signName', 80) || d.signName, signRole: text('signRole', 80),
    phone: text('phone', 40), replyTo: early && mail('replyTo') === 'info@theexcelist.com' ? d.replyTo : mail('replyTo'), website: text('website', 80).replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
    address: text('address', 200), teamCopy: mail('teamCopy'),
    ...Object.fromEntries(SOCIAL.map(([k]) => { const v = s[k] === undefined ? d[k] : String(s[k] ?? '').trim(); return [k, !v || linkOk(v) ? v : d[k]]; })),
    updatedAt: one(s.updatedAt, 40), v: 2,
  };
}

// A team member's own signature: name, designation and phone. What is left empty comes from the login name and the office settings.
export function normSign(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return { name: one(s.name, 80), role: one(s.role, 80), phone: one(s.phone, 40) };
}
// The settings for an email sent through a team member: the office settings, signed with that person's name.
export function withSignature(mail, staff) {
  if (!staff) return mail;
  const own = normSign(staff.sign);
  return { ...mail, signName: own.name || one(staff.name, 80) || mail.signName, signRole: own.role, phone: own.phone || mail.phone };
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

// The calendar entry is titled with the MFD's name, so it reads right in the MFD's calendar and in the team's copy alike.
const eventTitle = (name, allDay) => { const who = one(name, 120), what = allDay ? 'follow-up from The Excelist' : 'call from The Excelist'; return who ? `${who}: ${what}` : what[0].toUpperCase() + what.slice(1); };
const dayStamp = (ymd, plus = 0) => { const d = new Date(Date.parse(ymd + 'T00:00:00Z') + plus * 864e5); return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`; };
export const validDay = ymd => /^\d{4}-\d{2}-\d{2}$/.test(String(ymd)) && !isNaN(Date.parse(ymd + 'T00:00:00Z'));
function eventNotes(mail, ref, allDay) {
  return [
    allDay ? 'The Excelist team plans to follow up with you by phone on this day.' : 'The Excelist team will call you on your contact number in this one-hour slot (Indian time).',
    ref ? 'Enquiry reference: ' + ref : '',
    mail.phone || mail.replyTo ? (allDay ? 'To reach us: ' : 'To change the time: ') + [mail.phone, mail.replyTo].filter(Boolean).join(' or ') : '',
  ].filter(Boolean);
}
const icsText = t => String(t).replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// long lines are folded, as the calendar format asks
const fold = line => line.match(/.{1,73}/gu).join('\r\n ');
// The calendar file (.ics): opens in Apple Calendar, Outlook, Google Calendar and most phones.
// One enquiry has one call entry and one follow-up entry; a later file with a higher "change" number replaces the earlier entry.
export function calendarFile({ ymd, hour, allDay = false, ref = '', name = '', host = 'theexcelist.com', mail = DEFAULT_MAIL, change = 0 }) {
  const now = new Date();
  const made = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`;
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//The Excelist//Enquiry form//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${ref || `call-${ymd}-${hour}`}${allDay ? '-followup' : ''}@${host}`,
    `SEQUENCE:${Number(change) || 0}`,
    `DTSTAMP:${made}`,
    ...(allDay ? [`DTSTART;VALUE=DATE:${dayStamp(ymd)}`, `DTEND;VALUE=DATE:${dayStamp(ymd, 1)}`] : [`DTSTART:${stamp(ymd, hour)}`, `DTEND:${stamp(ymd, hour + 1)}`]),
    `SUMMARY:${icsText(eventTitle(name, allDay))}`,
    `DESCRIPTION:${icsText(eventNotes(mail, ref, allDay).join('\n'))}`,
    'LOCATION:Phone call',
    'STATUS:CONFIRMED',
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(eventTitle(name, allDay))}${allDay ? ' today' : ' in 15 minutes'}`, `TRIGGER:${allDay ? 'PT9H' : '-PT15M'}`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].map(fold).join('\r\n') + '\r\n';
}
function googleLink({ ymd, hour, allDay, ref, name, mail }) {
  const q = new URLSearchParams({ action: 'TEMPLATE', text: eventTitle(name, allDay),
    dates: allDay ? `${dayStamp(ymd)}/${dayStamp(ymd, 1)}` : `${stamp(ymd, hour)}/${stamp(ymd, hour + 1)}`, details: eventNotes(mail, ref, allDay).join('\n'), location: 'Phone call' });
  return 'https://calendar.google.com/calendar/render?' + q;
}

/* ------------------------------------------------------------------ the template */

const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const maskPhone = t => (t.length < 5 ? t.replace(/./g, '*') : t.slice(0, Math.floor((t.length - 3) / 2)) + '***' + t.slice(Math.floor((t.length - 3) / 2) + 3));
// The icons are our own drawings (public/mail/), not the logos of Google, Apple or the social networks.
const icon = (base, file, size) => `<img src="${esc(base)}/mail/${file}.png" width="${size}" height="${size}" alt="" style="display:inline-block;width:${size}px;height:${size}px;border:0;vertical-align:middle;margin:-2px 7px 0 0">`;
const button = (href, label, solid, pic) => `<a href="${esc(href)}" target="_blank" style="display:inline-block;margin:0 8px 8px 0;padding:10px 16px;border-radius:8px;font-family:${FONT};font-size:14px;font-weight:bold;text-decoration:none;${solid ? `background:${NAVY};color:#ffffff;border:2px solid ${NAVY}` : `background:#ffffff;color:${NAVY};border:2px solid ${NAVY}`}">${pic}${esc(label)}</a>`;
const row = (label, value) => `<tr><td style="padding:8px 14px;border-bottom:1px solid ${LINE};font-family:${FONT};font-size:13px;color:${MUTED};width:30%;vertical-align:top">${esc(label)}</td><td style="padding:8px 14px;border-bottom:1px solid ${LINE};font-family:${FONT};font-size:14px;color:${INK};vertical-align:top">${value}</td></tr>`;

// The link behind the "Apple or Outlook" button: the calendar file for this slot or follow-up day.
function calendarLink(base, { ymd, hour, allDay, ref, name, change }, sign) {
  const q = new URLSearchParams({ d: ymd });
  if (allDay) q.set('f', '1'); else q.set('h', String(hour));
  q.set('ref', ref);
  if (change) q.set('n', String(change));
  if (name && sign) q.set('nm', one(name, 120));
  const text = q.toString();
  return `${base}/api/public/calendar?${text}${sign ? '&s=' + sign(text) : ''}`;
}

// Builds the email for one enquiry.
//   site       the address of the form, for example https://enq.theexcelist.com
//   manageUrl  the MFD's own link to change the day or time of the call
//   changed    true for the email that follows a change of the call time
//   followUp   a date (YYYY-MM-DD): the email that tells the MFD the next follow-up date set by the team
//   sign       makes the seal for the calendar link, so the name in it cannot be altered (given by the server)
export function confirmationEmail({ lead, mail: rawMail, site, manageUrl = '', changed = false, followUp = '', sign = null }) {
  if (followUp) return followUpEmail({ lead, mail: rawMail, site, manageUrl, followUp, sign });
  const mail = normMail(rawMail), base = String(site || '').replace(/\/+$/, ''), host = base.replace(/^https?:\/\//, '') || 'theexcelist.com';
  const change = Number(lead.calSeq ?? lead.reschedules) || 0;
  const slot = validSlot(lead.contactDate, lead.contactHour) ? { ymd: lead.contactDate, hour: lead.contactHour, ref: lead.ref, name: lead.name, mail, change } : null;
  const time = slot ? `${niceHour(slot.hour)} to ${niceHour(slot.hour + 1)} IST` : '';
  const phoneShown = maskPhone(String(lead.phone || ''));
  const needs = lead.other && Array.isArray(lead.other.needs) ? lead.other.needs.map(n => one(n, 40)).filter(Boolean) : [];
  const services = (lead.svc || []).map(s => (s === 'other' && needs.length ? 'Other: ' + needs.join(', ') : SERVICE_NAMES[s])).filter(Boolean);
  const message = String(lead.message || '').trim(), shortMessage = message.length > 300 ? message.slice(0, 300) + '…' : message;
  const icsLink = slot ? calendarLink(base, slot, sign) : '';
  const subject = `${changed ? 'Call time changed' : 'Enquiry received'}: ${one(lead.name, 80)} (${lead.ref})`;
  const social = SOCIAL.filter(([k]) => mail[k]);
  const contactBits = [mail.phone && `<a href="tel:${esc(mail.phone.replace(/[^\d+]/g, ''))}" style="color:${NAVY};text-decoration:none">${esc(mail.phone)}</a>`,
    mail.replyTo && `<a href="mailto:${esc(mail.replyTo)}" style="color:${NAVY};text-decoration:none">${esc(mail.replyTo)}</a>`,
    mail.website && `<a href="https://${esc(mail.website)}" style="color:${NAVY};text-decoration:none">${esc(mail.website)}</a>`].filter(Boolean);
  const lead1 = changed
    ? (slot ? `Your call with our team has been moved to the time below. Reference: <strong>${esc(lead.ref)}</strong>.` : `Your call slot has been removed. Reference: <strong>${esc(lead.ref)}</strong>.`)
    : `Your enquiry is with our team. Reference: <strong>${esc(lead.ref)}</strong>.`;
  const details = [lead.arn && row('ARN', 'ARN-' + esc(lead.arn)), services.length && row('Services', services.map(esc).join(', ')),
    shortMessage && row('Your message', `<span style="white-space:pre-line">${esc(shortMessage)}</span>`)].filter(Boolean);

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${WASH}">
<div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:${WASH}">${slot ? 'Call on ' + esc(niceDate(slot.ymd)) + ', ' + esc(time) + '.' : 'Our team will call you at a convenient time.'} Reference ${esc(lead.ref)}.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${WASH}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid ${LINE};border-radius:12px;overflow:hidden">

  <tr><td style="padding:20px 28px 16px;border-bottom:4px solid ${GOLD}"><img src="${esc(base)}/logo.png" width="210" alt="The Excelist | Educate - Elevate - Excel" style="display:block;width:210px;max-width:70%;height:auto;border:0;font-family:${FONT};font-size:20px;font-weight:bold;color:${NAVY}"></td></tr>

  <tr><td style="padding:24px 28px 0">
    <p style="margin:0 0 6px;font-family:${FONT};font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:${SKY}">${changed ? 'Call time changed' : 'Enquiry received'}</p>
    <h1 style="margin:0 0 10px;font-family:${FONT};font-size:23px;line-height:1.25;color:${NAVY}">${changed ? esc(lead.name) + ', your call time is updated' : 'Thank you, ' + esc(lead.name)}</h1>
    <p style="margin:0;font-family:${FONT};font-size:15px;line-height:1.55;color:${INK}">${lead1}</p>
  </td></tr>

  <tr><td style="padding:16px 28px 0">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${WASH};border:1px solid ${LINE};border-left:5px solid ${NAVY};border-radius:10px"><tr><td style="padding:16px 18px 10px">
      <p style="margin:0 0 4px;font-family:${FONT};font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:${MUTED}">Your call</p>
${slot ? `      <p style="margin:0;font-family:${FONT};font-size:19px;font-weight:bold;line-height:1.3;color:${INK}">${esc(niceDate(slot.ymd))}</p>
      <p style="margin:2px 0 12px;font-family:${FONT};font-size:15px;line-height:1.4;color:${INK}">${esc(time)} <span style="color:${MUTED}">&middot; on your number ${esc(phoneShown)}</span></p>
      <div>${button(googleLink(slot), 'Google Calendar', true, icon(base, 'calendar-white', 18))}${button(icsLink, 'Apple or Outlook', false, icon(base, 'calendar-navy', 18))}</div>
      <p style="margin:0 0 8px;font-family:${FONT};font-size:12px;line-height:1.5;color:${MUTED}">Calendar invite attached, with a reminder 15 minutes before${changed ? '. It replaces the earlier time in your calendar; if the old entry stays, please delete it' : ''}.</p>`
    : `      <p style="margin:0 0 12px;font-family:${FONT};font-size:16px;line-height:1.45;color:${INK}">We will call you at a convenient time <span style="color:${MUTED}">&middot; on your number ${esc(phoneShown)}</span></p>`}
${manageUrl ? `      <p style="margin:0 0 8px;font-family:${FONT};font-size:14px;line-height:1.5"><a href="${esc(manageUrl)}" target="_blank" style="color:${NAVY};font-weight:bold;text-decoration:underline">${icon(base, 'clock-navy', 16)}${slot ? 'Change day or time' : 'Choose a day and time for the call'}</a></p>` : ''}
    </td></tr></table>
  </td></tr>
${details.length ? `
  <tr><td style="padding:16px 28px 0">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-bottom:0;border-radius:8px">
      ${details.join('\n      ')}
    </table>
  </td></tr>` : ''}

  <tr><td style="padding:16px 28px 0">
    <p style="margin:0;font-family:${FONT};font-size:13px;line-height:1.5;color:${MUTED}">While you wait: <a href="https://finplay.theexcelist.com/" target="_blank" style="color:${NAVY};font-weight:bold">play FinPlay</a>, our learning game for Mutual Fund Distributors.</p>
  </td></tr>

  <tr><td style="padding:20px 28px 22px">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-left:4px solid ${GOLD};padding:2px 0 2px 14px">
      <p style="margin:0;font-family:${FONT};font-size:16px;font-weight:bold;color:${NAVY}">${esc(mail.signName)}</p>
      ${mail.signRole ? `<p style="margin:2px 0 0;font-family:${FONT};font-size:13px;color:${MUTED}">${esc(mail.signRole)}</p>` : ''}
      <p style="margin:5px 0 0;font-family:${FONT};font-size:13px;font-weight:bold;color:${INK}">${esc(COMPANY)}</p>
      ${contactBits.length ? `<p style="margin:7px 0 0;font-family:${FONT};font-size:13px;line-height:1.7;color:${INK}">${contactBits.join(` <span style="color:${LINE}">|</span> `)}</p>` : ''}
      ${mail.address ? `<p style="margin:2px 0 0;font-family:${FONT};font-size:12px;line-height:1.5;color:${MUTED}">${esc(mail.address)}</p>` : ''}
      ${social.length ? `<div style="margin:10px 0 0">${social.map(([k, label, file]) => `<a href="${esc(mail[k])}" target="_blank" style="display:inline-block;margin:0 14px 6px 0;font-family:${FONT};font-size:12px;font-weight:bold;color:${NAVY};text-decoration:none;white-space:nowrap">${icon(base, file, 24)}${label}</a>`).join('')}</div>` : ''}
    </td></tr></table>
  </td></tr>

  <tr><td style="padding:14px 28px 16px;background:${WASH};border-top:1px solid ${LINE}">
    <p style="margin:0;font-family:${FONT};font-size:11px;line-height:1.6;color:${MUTED}">Sent because an enquiry was submitted on ${esc(host)} with consent to be contacted. Not you, or want us to stop? Reply to this email.<br>${esc(COMPANY)} &middot; CIN U85499RJ2025PTC107931</p>
  </td></tr>

</table>
</td></tr></table>
</body></html>`;

  const part = lines => lines.filter(Boolean).join('\n');
  const text = [
    part([changed ? `${lead.name}, your call time is updated` : `Thank you, ${lead.name}`,
      (changed ? (slot ? 'Your call with our team has been moved to the time below.' : 'Your call slot has been removed.') : 'Your enquiry is with our team.') + ` Reference: ${lead.ref}.`]),
    part(['YOUR CALL',
      slot ? `${niceDate(slot.ymd)}, ${time}, on your number ${phoneShown}` : `We will call you at a convenient time, on your number ${phoneShown}`,
      slot && 'Google Calendar: ' + googleLink(slot), slot && 'Apple or Outlook: ' + icsLink, slot && 'Calendar invite attached, with a reminder 15 minutes before.',
      manageUrl && `${slot ? 'Change day or time' : 'Choose a day and time for the call'}: ${manageUrl}`]),
    part([lead.arn && `ARN: ARN-${lead.arn}`, services.length && `Services: ${services.join(', ')}`, shortMessage && `Your message: ${shortMessage}`]),
    'While you wait, play FinPlay: https://finplay.theexcelist.com/',
    part([mail.signName, mail.signRole, COMPANY, [mail.phone, mail.replyTo, mail.website].filter(Boolean).join(' | '), mail.address,
      ...social.map(([k, label]) => `${label}: ${mail[k]}`)]),
    part([`Sent because an enquiry was submitted on ${host} with consent to be contacted. Not you, or want us to stop? Reply to this email.`, `${COMPANY} - CIN U85499RJ2025PTC107931`]),
  ].filter(Boolean).join('\n\n');

  return { subject, html, text, ics: slot ? calendarFile({ ...slot, host }) : null, mail };
}

// The frame every email shares: logo, body, signature, footer.
function frame({ base, host, subject, preheader, body, mail }) {
  const social = SOCIAL.filter(([k]) => mail[k]);
  const contactBits = [mail.phone && `<a href="tel:${esc(mail.phone.replace(/[^\d+]/g, ''))}" style="color:${NAVY};text-decoration:none">${esc(mail.phone)}</a>`,
    mail.replyTo && `<a href="mailto:${esc(mail.replyTo)}" style="color:${NAVY};text-decoration:none">${esc(mail.replyTo)}</a>`,
    mail.website && `<a href="https://${esc(mail.website)}" style="color:${NAVY};text-decoration:none">${esc(mail.website)}</a>`].filter(Boolean);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${WASH}">
<div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:${WASH}">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${WASH}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid ${LINE};border-radius:12px;overflow:hidden">

  <tr><td style="padding:20px 28px 16px;border-bottom:4px solid ${GOLD}"><img src="${esc(base)}/logo.png" width="210" alt="The Excelist | Educate - Elevate - Excel" style="display:block;width:210px;max-width:70%;height:auto;border:0;font-family:${FONT};font-size:20px;font-weight:bold;color:${NAVY}"></td></tr>
${body}
  <tr><td style="padding:20px 28px 22px">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-left:4px solid ${GOLD};padding:2px 0 2px 14px">
      <p style="margin:0;font-family:${FONT};font-size:16px;font-weight:bold;color:${NAVY}">${esc(mail.signName)}</p>
      ${mail.signRole ? `<p style="margin:2px 0 0;font-family:${FONT};font-size:13px;color:${MUTED}">${esc(mail.signRole)}</p>` : ''}
      <p style="margin:5px 0 0;font-family:${FONT};font-size:13px;font-weight:bold;color:${INK}">${esc(COMPANY)}</p>
      ${contactBits.length ? `<p style="margin:7px 0 0;font-family:${FONT};font-size:13px;line-height:1.7;color:${INK}">${contactBits.join(` <span style="color:${LINE}">|</span> `)}</p>` : ''}
      ${mail.address ? `<p style="margin:2px 0 0;font-family:${FONT};font-size:12px;line-height:1.5;color:${MUTED}">${esc(mail.address)}</p>` : ''}
      ${social.length ? `<div style="margin:10px 0 0">${social.map(([k, label, file]) => `<a href="${esc(mail[k])}" target="_blank" style="display:inline-block;margin:0 14px 6px 0;font-family:${FONT};font-size:12px;font-weight:bold;color:${NAVY};text-decoration:none;white-space:nowrap">${icon(base, file, 24)}${label}</a>`).join('')}</div>` : ''}
    </td></tr></table>
  </td></tr>

  <tr><td style="padding:14px 28px 16px;background:${WASH};border-top:1px solid ${LINE}">
    <p style="margin:0;font-family:${FONT};font-size:11px;line-height:1.6;color:${MUTED}">Sent because an enquiry was submitted on ${esc(host)} with consent to be contacted. Not you, or want us to stop? Reply to this email.<br>${esc(COMPANY)} &middot; CIN U85499RJ2025PTC107931</p>
  </td></tr>

</table>
</td></tr></table>
</body></html>`;
}
const signText = mail => [mail.signName, mail.signRole, COMPANY, [mail.phone, mail.replyTo, mail.website].filter(Boolean).join(' | '), mail.address,
  ...SOCIAL.filter(([k]) => mail[k]).map(([k, label]) => `${label}: ${mail[k]}`)].filter(Boolean).join('\n');
const footText = host => `Sent because an enquiry was submitted on ${host} with consent to be contacted. Not you, or want us to stop? Reply to this email.\n${COMPANY} - CIN U85499RJ2025PTC107931`;

// The email that tells the MFD the next follow-up date the team has set.
function followUpEmail({ lead, mail: rawMail, site, manageUrl, followUp, sign }) {
  const mail = normMail(rawMail), base = String(site || '').replace(/\/+$/, ''), host = base.replace(/^https?:\/\//, '') || 'theexcelist.com';
  const day = { ymd: followUp, allDay: true, ref: lead.ref, name: lead.name, mail, change: Number(lead.followSeq) || 0 };
  const phoneShown = maskPhone(String(lead.phone || ''));
  const icsLink = calendarLink(base, day, sign);
  const subject = `Next follow-up on ${niceDate(followUp).replace(/^\w+, /, '').replace(/ \d{4}$/, '')}: ${one(lead.name, 80)} (${lead.ref})`;
  const body = `
  <tr><td style="padding:24px 28px 0">
    <p style="margin:0 0 6px;font-family:${FONT};font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:${SKY}">Follow-up planned</p>
    <h1 style="margin:0 0 10px;font-family:${FONT};font-size:23px;line-height:1.25;color:${NAVY}">Thank you for your time, ${esc(lead.name)}</h1>
    <p style="margin:0;font-family:${FONT};font-size:15px;line-height:1.55;color:${INK}">Our team will follow up with you on the date below. Reference: <strong>${esc(lead.ref)}</strong>.</p>
  </td></tr>

  <tr><td style="padding:16px 28px 0">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${WASH};border:1px solid ${LINE};border-left:5px solid ${NAVY};border-radius:10px"><tr><td style="padding:16px 18px 10px">
      <p style="margin:0 0 4px;font-family:${FONT};font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:${MUTED}">Next follow-up</p>
      <p style="margin:0;font-family:${FONT};font-size:19px;font-weight:bold;line-height:1.3;color:${INK}">${esc(niceDate(followUp))}</p>
      <p style="margin:2px 0 12px;font-family:${FONT};font-size:15px;line-height:1.4;color:${INK}">By phone <span style="color:${MUTED}">&middot; on your number ${esc(phoneShown)}</span></p>
      <div>${button(googleLink(day), 'Google Calendar', true, icon(base, 'calendar-white', 18))}${button(icsLink, 'Apple or Outlook', false, icon(base, 'calendar-navy', 18))}</div>
      <p style="margin:0 0 8px;font-family:${FONT};font-size:12px;line-height:1.5;color:${MUTED}">Calendar entry attached, with a reminder at 9 AM that day.</p>
${manageUrl ? `      <p style="margin:0 0 8px;font-family:${FONT};font-size:14px;line-height:1.5"><a href="${esc(manageUrl)}" target="_blank" style="color:${NAVY};font-weight:bold;text-decoration:underline">${icon(base, 'clock-navy', 16)}Prefer a fixed time? Choose a day and time</a></p>` : ''}
    </td></tr></table>
  </td></tr>
`;
  const html = frame({ base, host, subject, preheader: `We will follow up with you on ${niceDate(followUp)}. Reference ${lead.ref}.`, body, mail });
  const text = [
    `Thank you for your time, ${lead.name}\nOur team will follow up with you on the date below. Reference: ${lead.ref}.`,
    ['NEXT FOLLOW-UP', `${niceDate(followUp)}, by phone, on your number ${phoneShown}`, 'Google Calendar: ' + googleLink(day), 'Apple or Outlook: ' + icsLink, 'Calendar entry attached, with a reminder at 9 AM that day.',
      manageUrl && `Prefer a fixed time? Choose a day and time: ${manageUrl}`].filter(Boolean).join('\n'),
    signText(mail), footText(host),
  ].join('\n\n');
  return { subject, html, text, ics: calendarFile({ ...day, host }), icsName: 'Follow-up from The Excelist.ics', mail };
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
    attachments: ics ? [{ filename: email.icsName || 'Call with The Excelist.ics', content: ics, contentType: 'text/calendar; charset=utf-8; method=PUBLISH' }] : [],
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
