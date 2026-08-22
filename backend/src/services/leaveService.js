/**
 * When a doctor is marked on leave for a date that already has confirmed
 * appointments, those appointments must be cancelled and both the patient
 * (and doctor, for visibility) notified, with the calendar events removed.
 * This runs synchronously inside the same request that adds the leave day,
 * so the admin/doctor gets immediate confirmation of who was affected.
 */

const db = require('../db/db');
const { queueEmail } = require('./emailService');
const calendarService = require('./calendarService');

async function addLeaveAndNotify(doctorId, leaveDate, reason) {
  db.prepare(
    `INSERT INTO doctor_leaves (id, doctor_id, leave_date, reason)
     VALUES (lower(hex(randomblob(16))), ?, ?, ?)
     ON CONFLICT(doctor_id, leave_date) DO UPDATE SET reason=excluded.reason`
  ).run(doctorId, leaveDate, reason || null);

  const affected = db
    .prepare(
      `SELECT a.*, p.name AS patient_name, p.email AS patient_email
       FROM appointments a JOIN users p ON p.id = a.patient_id
       WHERE a.doctor_id = ? AND a.status = 'confirmed' AND a.slot_start LIKE ?`
    )
    .all(doctorId, `${leaveDate}%`);

  const doctorUser = db
    .prepare(`SELECT u.* FROM users u JOIN doctor_profiles dp ON dp.user_id = u.id WHERE dp.id = ?`)
    .get(doctorId);

  const notified = [];
  for (const appt of affected) {
    db.prepare(
      `UPDATE appointments SET status='cancelled_by_leave', cancel_reason=?, updated_at=datetime('now') WHERE id=?`
    ).run(reason ? `Doctor on leave: ${reason}` : 'Doctor marked on leave for this date', appt.id);

    queueEmail({
      to: appt.patient_email,
      subject: 'Your appointment has been cancelled (doctor unavailable)',
      body:
        `Hi ${appt.patient_name},\n\nUnfortunately Dr. ${doctorUser.name} is unavailable on ` +
        `${leaveDate} and your appointment scheduled at ${appt.slot_start} has been cancelled.\n` +
        `Please log in to rebook a slot at your convenience. We apologise for the inconvenience.\n\n- Clinic Team`,
      kind: 'cancellation',
      appointmentId: appt.id,
    });

    try {
      await calendarService.deleteEventForAppointment({
        appointment: appt,
        patientId: appt.patient_id,
        doctorUserId: doctorUser.id,
      });
    } catch (err) {
      console.error('[leaveService] calendar cleanup failed:', err.message);
    }

    notified.push({ appointmentId: appt.id, patientEmail: appt.patient_email });
  }

  return { leaveDate, affectedCount: affected.length, notified };
}

module.exports = { addLeaveAndNotify };
