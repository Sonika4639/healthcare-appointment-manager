const express = require('express');
const db = require('../db/db');
const { asyncHandler } = require('../middleware/errorHandler');
const { availableSlots } = require('../services/slotService');

const router = express.Router();

// Public-ish (any logged in user) doctor directory search.
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { specialisation } = req.query;
    let rows;
    if (specialisation) {
      rows = db
        .prepare(
          `SELECT dp.id, dp.specialisation, dp.bio, dp.slot_duration_minutes, dp.consultation_fee,
                  u.name, u.email
           FROM doctor_profiles dp JOIN users u ON u.id = dp.user_id
           WHERE dp.specialisation LIKE ?`
        )
        .all(`%${specialisation}%`);
    } else {
      rows = db
        .prepare(
          `SELECT dp.id, dp.specialisation, dp.bio, dp.slot_duration_minutes, dp.consultation_fee,
                  u.name, u.email
           FROM doctor_profiles dp JOIN users u ON u.id = dp.user_id`
        )
        .all();
    }
    res.json({ doctors: rows });
  })
);

router.get(
  '/specialisations',
  asyncHandler(async (req, res) => {
    const rows = db.prepare('SELECT DISTINCT specialisation FROM doctor_profiles ORDER BY specialisation').all();
    res.json({ specialisations: rows.map((r) => r.specialisation) });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const doc = db
      .prepare(
        `SELECT dp.*, u.name, u.email FROM doctor_profiles dp JOIN users u ON u.id = dp.user_id WHERE dp.id = ?`
      )
      .get(req.params.id);
    if (!doc) return res.status(404).json({ error: 'Doctor not found' });
    res.json({ doctor: doc });
  })
);

router.get(
  '/:id/slots',
  asyncHandler(async (req, res) => {
    const { date } = req.query; // 'YYYY-MM-DD'
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: 'Query param `date` (YYYY-MM-DD) is required' });
    }
    const slots = availableSlots(req.params.id, date);
    res.json({ date, slots });
  })
);

module.exports = router;
