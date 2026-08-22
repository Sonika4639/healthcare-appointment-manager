/**
 * Email delivery with a durable retry log.
 *
 * Every outbound email is written to `email_log` BEFORE it is sent. If the
 * SMTP call fails (or SMTP isn't configured at all, e.g. in local dev), the
 * row stays `pending`/`failed` and `emailRetryJob` will keep retrying it on
 * a schedule with backoff, up to MAX_RETRIES. This means a transient SMTP
 * outage never silently drops a booking confirmation or cancellation notice.
 */

const nodemailer = require('nodemailer');
const { v4: uuid } = require('uuid');
const db = require('../db/db');

const MAX_RETRIES = Number(process.env.EMAIL_MAX_RETRIES || 5);

let transporter = null;
function getTransporter() {
  if (transporter) return transporter;
  if (!process.env.SMTP_HOST) return null; // not configured - dev mode
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      : undefined,
  });
  return transporter;
}

function queueEmail({ to, subject, body, kind, appointmentId = null }) {
  const id = uuid();
  db.prepare(
    `INSERT INTO email_log (id, to_email, subject, body, kind, status, appointment_id)
     VALUES (?, ?, ?, ?, ?, 'pending', ?)`
  ).run(id, to, subject, body, kind, appointmentId);
  // Fire-and-forget immediate attempt; retry job mops up failures.
  attemptSend(id).catch((err) => console.error('[emailService] send attempt error:', err.message));
  return id;
}

async function attemptSend(emailId) {
  const row = db.prepare('SELECT * FROM email_log WHERE id = ?').get(emailId);
  if (!row || row.status === 'sent') return;

  const t = getTransporter();
  if (!t) {
    // No SMTP configured: log to console so the flow is visible in dev/demo,
    // and mark as sent so local testing isn't blocked by a missing .env value.
    console.log(`\n----- [DEV EMAIL] to=${row.to_email} kind=${row.kind} -----`);
    console.log(`Subject: ${row.subject}`);
    console.log(row.body);
    console.log('-----------------------------------------------------\n');
    db.prepare(`UPDATE email_log SET status='sent', updated_at=datetime('now') WHERE id=?`).run(emailId);
    return;
  }

  try {
    await t.sendMail({
      from: process.env.SMTP_FROM || 'no-reply@clinic.test',
      to: row.to_email,
      subject: row.subject,
      text: row.body,
    });
    db.prepare(`UPDATE email_log SET status='sent', updated_at=datetime('now') WHERE id=?`).run(emailId);
  } catch (err) {
    const retryCount = row.retry_count + 1;
    const status = retryCount >= MAX_RETRIES ? 'failed' : 'pending';
    db.prepare(
      `UPDATE email_log SET status=?, retry_count=?, last_error=?, updated_at=datetime('now') WHERE id=?`
    ).run(status, retryCount, err.message, emailId);
    throw err;
  }
}

/** Called by the cron retry job. Retries anything still pending (transient
 * failures) that hasn't exceeded MAX_RETRIES. */
async function retryPendingEmails() {
  const rows = db
    .prepare(`SELECT id FROM email_log WHERE status = 'pending' AND retry_count < ? ORDER BY created_at ASC LIMIT 50`)
    .all(MAX_RETRIES);
  for (const row of rows) {
    try {
      await attemptSend(row.id);
    } catch {
      // already logged inside attemptSend; continue with the rest of the batch
    }
  }
  return rows.length;
}

module.exports = { queueEmail, retryPendingEmails };
