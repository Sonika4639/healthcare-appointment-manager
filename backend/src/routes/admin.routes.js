const express = require('express');
const bcrypt = require('bcryptjs');
const { v4: uuid } = require('uuid');
const db = require('../db/db');
const { requireAuth } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { addLeaveAndNotify } = require('../services/leaveService');

const router = express.Router();
router.use(requireAuth('admin'));

// ---- Create a doctor account + profile in one call ----
router.post(
  '/doctors',
  asyncHandler(async (req, res) => {
    const { name, email, password, specialisation, bio, slotDurationMinutes, workingHours, consultationFee } = req.body;
    if (!name || !email || !password || !specialisation) {
      return res.status(400).json({ error: 'name, email, password and specialisation are required' });
    }
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase());
    if (existing) return res.status(409).json({ error: 'An account with this email already exists' });

    const userId = uuid();
    const hash = await bcrypt.hash(password, 10);
    db.prepare(`INSERT INTO users (id, role, name, email, password_hash) VALUES (?,?,?,?,?)`).run(
      userId,
      'doctor',
      name,
      email.toLowerCase(),
      hash
    );
    const profileId = uuid();
    db.prepare(
      `INSERT INTO doctor_profiles (id, user_id, specialisation, bio, slot_duration_minutes, working_hours, consultation_fee)
       VALUES (?,?,?,?,?,?,?)`
    ).run(
      profileId,
      userId,
      specialisation,
      bio || null,
      slotDurationMinutes || 20,
      JSON.stringify(workingHours || defaultWorkingHours()),
      consultationFee || 0
    );
    res.status(201).json({ doctor: { id: profileId, userId, name, email, specialisation } });
  })
);

function defaultWorkingHours() {
  const hours = { mon: [['09:00', '13:00'], ['14:00', '17:00']] };
  return { mon: hours.mon, tue: hours.mon, wed: hours.mon, thu: hours.mon, fri: hours.mon, sat: [], sun: [] };
}

router.get(
  '/doctors',
  asyncHandler(async (req, res) => {
    const rows = db
      .prepare(
        `SELECT dp.*, u.name, u.email FROM doctor_profiles dp JOIN users u ON u.id = dp.user_id ORDER BY u.name`
      )
      .all();
    res.json({ doctors: rows.map((r) => ({ ...r, working_hours: JSON.parse(r.working_hours) })) });
  })
);

router.patch(
  '/doctors/:id',
  asyncHandler(async (req, res) => {
    const doc = db.prepare('SELECT * FROM doctor_profiles WHERE id = ?').get(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Doctor not found' });

    const { specialisation, bio, slotDurationMinutes, workingHours, consultationFee } = req.body;
    db.prepare(
      `UPDATE doctor_profiles SET
         specialisation = COALESCE(?, specialisation),
         bio = COALESCE(?, bio),
         slot_duration_minutes = COALESCE(?, slot_duration_minutes),
         working_hours = COALESCE(?, working_hours),
         consultation_fee = COALESCE(?, consultation_fee),
         updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      specialisation || null,
      bio || null,
      slotDurationMinutes || null,
      workingHours ? JSON.stringify(workingHours) : null,
      consultationFee ?? null,
      req.params.id
    );
    res.json({ ok: true });
  })
);

// ---- Leave day management (also used directly by the doctor via doctor-facing alias below) ----
router.post(
  '/doctors/:id/leave',
  asyncHandler(async (req, res) => {
    const { date, reason } = req.body; // 'YYYY-MM-DD'
    if (!date) return res.status(400).json({ error: 'date is required' });
    const result = await addLeaveAndNotify(req.params.id, date, reason);
    res.status(201).json(result);
  })
);

router.get(
  '/doctors/:id/leave',
  asyncHandler(async (req, res) => {
    const rows = db
      .prepare('SELECT * FROM doctor_leaves WHERE doctor_id = ? ORDER BY leave_date').all(req.params.id);
    res.json({ leaves: rows });
  })
);

router.delete(
  '/doctors/:id/leave/:date',
  asyncHandler(async (req, res) => {
    db.prepare('DELETE FROM doctor_leaves WHERE doctor_id = ? AND leave_date = ?').run(req.params.id, req.params.date);
    res.json({ ok: true });
  })
);

// ---- Basic visibility for admin dashboard ----
router.get(
  '/appointments',
  asyncHandler(async (req, res) => {
    const rows = db
      .prepare(
        `SELECT a.id, a.slot_start, a.status, p.name AS patient_name, du.name AS doctor_name, dp.specialisation
         FROM appointments a
         JOIN users p ON p.id = a.patient_id
         JOIN doctor_profiles dp ON dp.id = a.doctor_id
         JOIN users du ON du.id = dp.user_id
         ORDER BY a.slot_start DESC LIMIT 200`
      )
      .all();
    res.json({ appointments: rows });
  })
);

router.get(
  '/email-log',
  asyncHandler(async (req, res) => {
    const rows = db.prepare('SELECT * FROM email_log ORDER BY created_at DESC LIMIT 200').all();
    res.json({ emails: rows });
  })
);

module.exports = router;
