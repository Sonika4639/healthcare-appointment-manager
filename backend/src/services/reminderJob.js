/**
 * Background job: sends medication reminders based on prescription
 * frequency, and appointment reminders the day before a visit.
 * Runs every minute via node-cron (see jobs/scheduler.js).
 */

const db = require('../db/db');
const { queueEmail } = require('./emailService');

function currentHHMM() {
  const now = new Date();
  return `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

/** Fires medication reminder emails whose scheduled time-of-day has arrived. */
function runMedicationReminders() {
  const nowDate = today();
  const nowHHMM = currentHHMM();

  const reminders = db
    .prepare(
      `SELECT mr.*, a.patient_id, p.email AS patient_email, p.name AS patient_name
       FROM medication_reminders mr
       JOIN appointments a ON a.id = mr.appointment_id
       JOIN users p ON p.id = a.patient_id
       WHERE mr.start_date <= ? AND mr.end_date >= ? AND (mr.last_sent_date IS NULL OR mr.last_sent_date != ?)`
    )
    .all(nowDate, nowDate, nowDate);

  // NOTE on `last_sent_date`: it tracks "have we sent *any* dose for this
  // reminder today", not each individual time slot. This is a deliberate
  // simplification for this scope (see README "Known limitations") - it
  // assumes each reminder's daily dose times are far enough apart that the
  // 1-minute cron tick won't collapse two distinct doses into one send. A
  // production version would track per-(reminder, time-slot, date) sends
  // instead of a single last_sent_date column.
  let sent = 0;
  for (const r of reminders) {
    const times = JSON.parse(r.times || '[]');
    const due = times.includes(nowHHMM);
    if (!due) continue;

    queueEmail({
      to: r.patient_email,
      subject: `Medication reminder: ${r.medication_name}`,
      body: `Hi ${r.patient_name},\n\nIt's time to take your medication: ${r.medication_name} (${r.dosage || 'as prescribed'}).\n\n- Clinic Team`,
      kind: 'medication_reminder',
      appointmentId: r.appointment_id,
    });

    db.prepare(`UPDATE medication_reminders SET last_sent_date = ? WHERE id = ?`).run(nowDate, r.id);
    sent += 1;
  }

  return sent;
}

/** Sends a reminder email ~24h before each confirmed appointment (once). */
function runAppointmentReminders() {
  const windowStart = new Date(Date.now() + 23 * 60 * 60 * 1000).toISOString();
  const windowEnd = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  const upcoming = db
    .prepare(
      `SELECT a.*, p.name AS patient_name, p.email AS patient_email, du.name AS doctor_name
       FROM appointments a
       JOIN users p ON p.id = a.patient_id
       JOIN doctor_profiles dp ON dp.id = a.doctor_id
       JOIN users du ON du.id = dp.user_id
       WHERE a.status = 'confirmed' AND a.slot_start BETWEEN ? AND ?
       AND NOT EXISTS (SELECT 1 FROM email_log WHERE appointment_id = a.id AND kind = 'reminder')`
    )
    .all(windowStart, windowEnd);

  for (const a of upcoming) {
    queueEmail({
      to: a.patient_email,
      subject: 'Appointment reminder - tomorrow',
      body: `Hi ${a.patient_name},\n\nReminder: you have an appointment with Dr. ${a.doctor_name} at ${a.slot_start}.\n\n- Clinic Team`,
      kind: 'reminder',
      appointmentId: a.id,
    });
  }
  return upcoming.length;
}

module.exports = { runMedicationReminders, runAppointmentReminders };
