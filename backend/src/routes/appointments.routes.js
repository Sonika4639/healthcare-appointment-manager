const express = require('express');
const { v4: uuid } = require('uuid');
const db = require('../db/db');
const { requireAuth } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const slotService = require('../services/slotService');
const llmService = require('../services/llmService');
const { queueEmail } = require('../services/emailService');
const calendarService = require('../services/calendarService');

const router = express.Router();

function getDoctorUser(doctorId) {
  return db
    .prepare(`SELECT u.* FROM users u JOIN doctor_profiles dp ON dp.user_id = u.id WHERE dp.id = ?`)
    .get(doctorId);
}

// ---- Step 1: hold a slot the instant the patient picks it ----
router.post(
  '/hold',
  requireAuth('patient'),
  asyncHandler(async (req, res) => {
    const { doctorId, slotStart } = req.body;
    if (!doctorId || !slotStart) return res.status(400).json({ error: 'doctorId and slotStart are required' });
    const hold = slotService.holdSlot(doctorId, slotStart, req.user.id);
    res.status(201).json({ hold });
  })
);

// ---- Step 2: patient submits symptom form, confirms booking, LLM generates pre-visit summary ----
router.post(
  '/confirm',
  requireAuth('patient'),
  asyncHandler(async (req, res) => {
    const { holdId, symptomsText } = req.body;
    if (!holdId || !symptomsText) return res.status(400).json({ error: 'holdId and symptomsText are required' });

    const appointment = slotService.confirmBooking(holdId, req.user.id, symptomsText);

    // LLM pre-visit summary - never allowed to break the booking flow.
    const preVisit = await llmService.generatePreVisitSummary(symptomsText);
    db.prepare(`UPDATE appointments SET pre_visit_summary = ?, updated_at=datetime('now') WHERE id = ?`).run(
      JSON.stringify(preVisit),
      appointment.id
    );

    const patient = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    const doctorProfile = db.prepare('SELECT * FROM doctor_profiles WHERE id = ?').get(appointment.doctor_id);
    const doctorUser = getDoctorUser(appointment.doctor_id);

    // Email both sides.
    queueEmail({
      to: patient.email,
      subject: 'Appointment confirmed',
      body: `Hi ${patient.name},\n\nYour appointment with Dr. ${doctorUser.name} (${doctorProfile.specialisation}) is confirmed for ${appointment.slot_start}.\n\n- Clinic Team`,
      kind: 'booking_confirmation',
      appointmentId: appointment.id,
    });
    queueEmail({
      to: doctorUser.email,
      subject: 'New appointment booked',
      body: `Hi Dr. ${doctorUser.name},\n\nA new appointment has been booked by ${patient.name} at ${appointment.slot_start}.\nUrgency (AI-assessed): ${preVisit.urgency}\nChief complaint: ${preVisit.chief_complaint}\n\n- Clinic System`,
      kind: 'booking_confirmation',
      appointmentId: appointment.id,
    });

    // Calendar events (best-effort; failures are logged, never thrown).
    let calendarResult = { patientEventId: null, doctorEventId: null };
    try {
      calendarResult = await calendarService.createEventForAppointment({
        appointment,
        patient,
        doctorUser,
        doctorProfile,
      });
      if (calendarResult.patientEventId || calendarResult.doctorEventId) {
        db.prepare(
          `UPDATE appointments SET google_event_id_patient=?, google_event_id_doctor=?, updated_at=datetime('now') WHERE id=?`
        ).run(calendarResult.patientEventId, calendarResult.doctorEventId, appointment.id);
      }
    } catch (err) {
      console.error('[appointments] calendar sync failed (non-fatal):', err.message);
    }

    const full = db.prepare('SELECT * FROM appointments WHERE id = ?').get(appointment.id);
    res.status(201).json({ appointment: { ...full, pre_visit_summary: JSON.parse(full.pre_visit_summary) } });
  })
);

// ---- List appointments for the logged-in patient ----
router.get(
  '/mine',
  requireAuth('patient'),
  asyncHandler(async (req, res) => {
    const rows = db
      .prepare(
        `SELECT a.*, u.name AS doctor_name, dp.specialisation
         FROM appointments a
         JOIN doctor_profiles dp ON dp.id = a.doctor_id
         JOIN users u ON u.id = dp.user_id
         WHERE a.patient_id = ? ORDER BY a.slot_start DESC`
      )
      .all(req.user.id);
    res.json({ appointments: rows.map(hydrate) });
  })
);

// ---- List appointments for the logged-in doctor ----
router.get(
  '/doctor/mine',
  requireAuth('doctor'),
  asyncHandler(async (req, res) => {
    const profile = db.prepare('SELECT * FROM doctor_profiles WHERE user_id = ?').get(req.user.id);
    if (!profile) return res.status(404).json({ error: 'Doctor profile not found' });
    const rows = db
      .prepare(
        `SELECT a.*, p.name AS patient_name, p.email AS patient_email
         FROM appointments a JOIN users p ON p.id = a.patient_id
         WHERE a.doctor_id = ? ORDER BY a.slot_start ASC`
      )
      .all(profile.id);
    res.json({ appointments: rows.map(hydrate) });
  })
);

function hydrate(row) {
  return {
    ...row,
    pre_visit_summary: row.pre_visit_summary ? JSON.parse(row.pre_visit_summary) : null,
    post_visit_summary: row.post_visit_summary ? JSON.parse(row.post_visit_summary) : null,
    prescription: row.prescription ? JSON.parse(row.prescription) : null,
  };
}

router.get(
  '/:id',
  requireAuth('patient', 'doctor', 'admin'),
  asyncHandler(async (req, res) => {
    const row = db
      .prepare(
        `SELECT a.*, p.name AS patient_name, p.email AS patient_email,
                du.name AS doctor_name, dp.specialisation
         FROM appointments a
         JOIN users p ON p.id = a.patient_id
         JOIN doctor_profiles dp ON dp.id = a.doctor_id
         JOIN users du ON du.id = dp.user_id
         WHERE a.id = ?`
      )
      .get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Appointment not found' });
    // Basic ownership check for patients/doctors.
    if (req.user.role === 'patient' && row.patient_id !== req.user.id) {
      return res.status(403).json({ error: 'Not your appointment' });
    }
    if (req.user.role === 'doctor') {
      const profile = db.prepare('SELECT id FROM doctor_profiles WHERE user_id = ?').get(req.user.id);
      if (!profile || profile.id !== row.doctor_id) return res.status(403).json({ error: 'Not your appointment' });
    }
    res.json({ appointment: hydrate(row) });
  })
);

// ---- Cancel (patient or doctor) ----
router.post(
  '/:id/cancel',
  requireAuth('patient', 'doctor'),
  asyncHandler(async (req, res) => {
    const appt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(req.params.id);
    if (!appt) return res.status(404).json({ error: 'Appointment not found' });
    if (appt.status !== 'confirmed') return res.status(400).json({ error: `Cannot cancel a ${appt.status} appointment` });

    db.prepare(
      `UPDATE appointments SET status='cancelled', cancel_reason=?, updated_at=datetime('now') WHERE id=?`
    ).run(req.body.reason || 'Cancelled by user', appt.id);

    const patient = db.prepare('SELECT * FROM users WHERE id = ?').get(appt.patient_id);
    const doctorUser = getDoctorUser(appt.doctor_id);

    queueEmail({
      to: patient.email,
      subject: 'Appointment cancelled',
      body: `Hi ${patient.name},\n\nYour appointment scheduled for ${appt.slot_start} has been cancelled.\n\n- Clinic Team`,
      kind: 'cancellation',
      appointmentId: appt.id,
    });
    queueEmail({
      to: doctorUser.email,
      subject: 'Appointment cancelled',
      body: `Hi Dr. ${doctorUser.name},\n\nThe appointment with ${patient.name} scheduled for ${appt.slot_start} has been cancelled.\n\n- Clinic System`,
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
      console.error('[appointments] calendar cleanup failed (non-fatal):', err.message);
    }

    res.json({ ok: true });
  })
);

// ---- Doctor submits post-visit notes + prescription -> LLM patient-friendly summary ----
router.post(
  '/:id/post-visit',
  requireAuth('doctor'),
  asyncHandler(async (req, res) => {
    const { notes, prescription } = req.body; // prescription: [{medication, dosage, frequency_per_day, times, duration_days}]
    if (!notes) return res.status(400).json({ error: 'notes is required' });

    const appt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(req.params.id);
    if (!appt) return res.status(404).json({ error: 'Appointment not found' });
    const profile = db.prepare('SELECT id FROM doctor_profiles WHERE user_id = ?').get(req.user.id);
    if (!profile || profile.id !== appt.doctor_id) return res.status(403).json({ error: 'Not your appointment' });

    const postVisit = await llmService.generatePostVisitSummary(notes, prescription || []);

    db.prepare(
      `UPDATE appointments SET status='completed', post_visit_notes=?, prescription=?, post_visit_summary=?, updated_at=datetime('now') WHERE id=?`
    ).run(notes, JSON.stringify(prescription || []), JSON.stringify(postVisit), appt.id);

    // Schedule medication reminders.
    const today = new Date().toISOString().slice(0, 10);
    for (const med of prescription || []) {
      const durationDays = Number(med.duration_days || 5);
      const endDate = new Date(Date.now() + durationDays * 86400000).toISOString().slice(0, 10);
      const times = med.times && med.times.length ? med.times : defaultTimesForFrequency(med.frequency_per_day || 1);
      db.prepare(
        `INSERT INTO medication_reminders (id, appointment_id, medication_name, dosage, frequency_per_day, times, start_date, end_date)
         VALUES (?,?,?,?,?,?,?,?)`
      ).run(uuid(), appt.id, med.medication, med.dosage || '', med.frequency_per_day || 1, JSON.stringify(times), today, endDate);
    }

    const patient = db.prepare('SELECT * FROM users WHERE id = ?').get(appt.patient_id);
    queueEmail({
      to: patient.email,
      subject: 'Your visit summary is ready',
      body: `Hi ${patient.name},\n\n${postVisit.summary}\n\nMedication schedule:\n${(postVisit.medication_schedule || [])
        .map((m) => `- ${m.medication} ${m.dosage || ''}: ${m.schedule}`)
        .join('\n')}\n\nFollow-up steps:\n${(postVisit.follow_up_steps || []).map((s) => `- ${s}`).join('\n')}\n\n- Clinic Team`,
      kind: 'booking_confirmation',
      appointmentId: appt.id,
    });

    const full = db
      .prepare(
        `SELECT a.*, p.name AS patient_name, p.email AS patient_email
         FROM appointments a JOIN users p ON p.id = a.patient_id WHERE a.id = ?`
      )
      .get(appt.id);
    res.json({ appointment: hydrate(full) });
  })
);

function defaultTimesForFrequency(n) {
  const table = { 1: ['09:00'], 2: ['09:00', '21:00'], 3: ['08:00', '14:00', '20:00'], 4: ['08:00', '12:00', '16:00', '20:00'] };
  return table[n] || ['09:00'];
}

module.exports = router;
