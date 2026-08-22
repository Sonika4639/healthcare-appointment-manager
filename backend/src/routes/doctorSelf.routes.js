const express = require('express');
const db = require('../db/db');
const { requireAuth } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { addLeaveAndNotify } = require('../services/leaveService');

const router = express.Router();
router.use(requireAuth('doctor'));

router.get(
  '/profile',
  asyncHandler(async (req, res) => {
    const row = db.prepare('SELECT * FROM doctor_profiles WHERE user_id = ?').get(req.user.id);
    if (!row) return res.status(404).json({ error: 'Doctor profile not found' });
    res.json({ profile: { ...row, working_hours: JSON.parse(row.working_hours) } });
  })
);

router.post(
  '/leave',
  asyncHandler(async (req, res) => {
    const profile = db.prepare('SELECT id FROM doctor_profiles WHERE user_id = ?').get(req.user.id);
    if (!profile) return res.status(404).json({ error: 'Doctor profile not found' });
    const { date, reason } = req.body;
    if (!date) return res.status(400).json({ error: 'date is required' });
    const result = await addLeaveAndNotify(profile.id, date, reason);
    res.status(201).json(result);
  })
);

router.get(
  '/leave',
  asyncHandler(async (req, res) => {
    const profile = db.prepare('SELECT id FROM doctor_profiles WHERE user_id = ?').get(req.user.id);
    if (!profile) return res.status(404).json({ error: 'Doctor profile not found' });
    const rows = db.prepare('SELECT * FROM doctor_leaves WHERE doctor_id = ? ORDER BY leave_date').all(profile.id);
    res.json({ leaves: rows });
  })
);

module.exports = router;
