# Enquiry form

Enquiry form and Lead desk of The Excelist for Mutual Fund Distributors (AMG event stall).

| Address | Who uses it | What it is |
| --- | --- | --- |
| `/` or `/enquiry-form` | MFDs (public) | The enquiry form: ARN, MFD details, services (AMFI DDQ & Compliance; Incorporation of Corporate; Merger or Shifting of ARN; Other: Website, CRM, Social Media), enquiry box, preferred day and time, consent |
| `/reschedule?...` | An MFD, from the link in the confirmation email | Change the day or time of the call |
| `/admin` | The Excelist team | The admin portal (Lead desk), with the menus Today, Leads, Tasks, Slot calendar and Setting (Team, Email, Consent terms, My signature, Change PIN; an employee sees only My signature and Change PIN there): leads, call records, notes, tasks, lead transfer, slot calendar, team logins, consent terms, Excel export |

## How it is built

| Part | File | Job |
| --- | --- | --- |
| Page | `public/index.html` | The form and the Lead desk (one page, two views) |
| Page data | `public/site.js` | Sends changes to the server and fetches other people's changes every 12 seconds |
| Server | `src/backend.js` | Checks and saves enquiries, looks ARNs up on AMFI, checks team sign-in |
| Email | `src/mail.js` | The confirmation email: template, signature, calendar invite, sending |
| Database | `src/db.js` | Turso (libSQL). Tables are created by themselves on first use. All table names start with `ef_` |
| Hosting | `vercel.json`, `api/index.js` | Vercel, Mumbai region |

## Light and dark mode

Every page (the enquiry form, the reschedule page and the admin portal) has a switch at the top right for dark mode and light mode. The choice is kept on that phone or computer. Until someone uses the switch, the page follows the device's own light or dark setting.

## Adding a lead by hand

In the admin portal, Leads > "Add lead" opens the same form the MFD fills on the enquiry page (ARN lookup, MFD details, services, enquiry box, preferred day and time, consent), for an enquiry that came by phone, in person or by message. Admins and employees can both use it. The lead is saved with the same checks as the public form, records who added it and who noted the MFD's consent, and belongs to the person who added it. A tick box decides whether the confirmation email goes to the MFD; it carries that person's signature.

## What a visitor can and cannot get

- A visitor gets only: slot settings, consent terms, how many calls each slot holds, and for an ARN the name, city and the **masked** contact number and email from AMFI.
- The full contact number and email from AMFI stay on the server. When the MFD confirms them, the server fills them into the enquiry.
- The admin portal opens only at `/admin`. The enquiry form shows no link to it and never loads leads, even on a computer where staff are signed in.
- Leads, tasks and team names are sent only to a signed-in team member.
- Every admin and employee can change their own PIN under Setting > Change PIN; the present PIN is asked for first. An admin can still set a new PIN for anyone under Setting > Team.
- Team PINs are stored as a one-way hash. Five wrong PINs lock a login for 15 minutes. Changing a PIN or deactivating a login signs that person out at once.
- Only an admin can delete leads or tasks, change slot settings and consent terms, or manage logins.

## Putting it on the internet (one time)

1. **Database.** In [Turso](https://turso.tech) create a database (or reuse an existing one: this site only touches tables that start with `ef_`). Copy its URL and create a token.
2. **Vercel.** Add New > Project > import this repository. Framework preset: Other. No build command is needed.
3. **Settings > Environment Variables** in the Vercel project:

   | Name | Value |
   | --- | --- |
   | `TURSO_DATABASE_URL` | the database URL, starts with `libsql://` |
   | `TURSO_AUTH_TOKEN` | the database token |
   | `SECRET` | any long random text (40 characters or more). Signs the sign-in tokens. Changing it signs everyone out |
   | `SETUP_KEY` | a long password of your choice. Needed once to create the first admin login, and later to reset a forgotten admin PIN |

4. **Deploy**, then open `/admin`, enter your name, a PIN and the setup key. You are now the admin; add the employee logins under Setting > Team.
5. **Domain** (optional): Settings > Domains, for example `enquiry.theexcelist.com`.

Every push to the `main` branch goes live by itself. A push to any other branch gets its own preview address from Vercel and does not change the live site.

## Confirmation email

After each enquiry the MFD gets a short branded confirmation email: reference number, the call slot with "Google Calendar" and "Apple or Outlook" buttons, a calendar invite attached (with a reminder 15 minutes before the call), a "Change day or time" link, the enquiry in three lines, and the signature with social media links.

The "Change day or time" link is the MFD's own: it opens `/reschedule`, shows the present call time and the open slots, and saves a new time (or "no preference"). The team sees the change in the lead's trail, the old slot is freed, and the MFD gets a second email with an invite that replaces the earlier one. A call time can be changed three times through the link; a closed or converted lead cannot be changed.

The team can do the same from the lead page, tab "Reschedule call" (admins and employees): pick the new date and slot, add a note, and the MFD is emailed the new time. A change by the team does not use up the MFD's own three changes.

When a team member sets a next follow-up date (in a call record, or under "Status and follow-up"), the MFD gets a short email with that date and a whole-day calendar entry. Each save has a tick box to leave the email out, and Setting > Email has a switch for all follow-up emails.

Signatures: emails the site sends by itself (the confirmation, a change made by the MFD) carry the office signature from Setting > Email. Emails sent through a team member's action (a rescheduled call, a follow-up date) carry that person's own signature, which each admin and employee sets under Setting > My signature: name, designation and phone. Until someone sets one, their login name is used with the office phone. Replies always go to the office reply address (business@theexcelist.com unless changed under Setting > Email).

The icons in the email (`public/mail/`) are our own drawings, not the logos of Google, Apple or the social networks.

To switch sending on, add the details of the mailbox that sends the emails to the Vercel Environment Variables and redeploy:

| Name | Value |
| --- | --- |
| `SMTP_HOST` | the outgoing mail server of the mailbox, for example `smtp.gmail.com` or `smtp.zoho.in` |
| `SMTP_PORT` | `465` (or `587`) |
| `SMTP_USER` | the mailbox login, usually the email address |
| `SMTP_PASS` | the mailbox password, or an app password where the provider asks for one |
| `MAIL_FROM` | optional: the sender shown to the MFD, for example `The Excelist <info@theexcelist.com>` |

Everything else is in the admin portal under Setting > Email (admin only): switch the email on or off, the signature, the social media links, a hidden copy for the team mailbox, a preview, and "Send test email".

- No email is sent when the MFD gave no email address, when the switch is off, or while the mail service is not connected. The enquiry is saved in every case.
- Whether the email went out is written in the lead's trail.
- One address gets at most eight emails a day.
- No email goes to a lead whose consent to contact was withdrawn.
- The email shows the contact number masked, the same as the form.

## Running it on a computer

```
npm install
npm run local      # http://localhost:8788 , setup key: local-setup-key
npm test           # checks of the server on a throw-away database, with a test mailbox
```

On a computer the ARN lookup answers ARN 900101 to 900104 from made-up records, so AMFI is not needed. Set `LIVE_AMFI=1` to ask AMFI itself.

## Good to know

- The AMFI lookup works only from the server; AMFI does not allow a browser to call it. An answer is kept for 7 days.
- If AMFI holds a landline number for an ARN, the form asks the MFD to type a mobile number.
- Call slots are Indian dates and times (IST).
- "Load sample data" in the Lead desk (admin only) adds 18 sample leads and 11 tasks to understand the portal. Sample leads never take a real call slot. "Remove sample entries" deletes them.
- A PIN is 4 to 6 digits. It protects the Lead desk together with the lock after five wrong tries; keep `SETUP_KEY` long and private.
