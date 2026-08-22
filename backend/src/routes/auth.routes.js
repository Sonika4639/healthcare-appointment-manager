const express = require('express');
const bcrypt = require('bcryptjs');
const { v4: uuid } = require('uuid');
const db = require('../db/db');
const { signToken } = require('../utils/jwt');
const { asyncHandler } = require('../middleware/errorHandler');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// Patients self-register. Doctors are created by admin (see admin.routes.js)
// so that specialisation/working hours are set up correctly from the start.
router.post(
  '/register',
  asyncHandler(async (req, res) => {
    const { name, email, password, phone } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'name, email and password are required' });
    }
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase());
    if (existing) return res.status(409).json({ error: 'An account with this email already exists' });

    const id = uuid();
    const hash = await bcrypt.hash(password, 10);
    db.prepare(`INSERT INTO users (id, role, name, email, password_hash, phone) VALUES (?,?,?,?,?,?)`).run(
      id,
      'patient',
      name,
      email.toLowerCase(),
      hash,
      phone || null
    );
    const token = signToken({ id, role: 'patient', email: email.toLowerCase(), name });
    res.status(201).json({ token, user: { id, role: 'patient', name, email: email.toLowerCase() } });
  })
);

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'email and password are required' });

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
    if (!user) return res.status(401).json({ error: 'Invalid email or password' });

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: 'Invalid email or password' });

    const token = signToken({ id: user.id, role: user.role, email: user.email, name: user.name });
    res.json({ token, user: { id: user.id, role: user.role, name: user.name, email: user.email } });
  })
);

router.get(
  '/me',
  requireAuth(),
  asyncHandler(async (req, res) => {
    const user = db.prepare('SELECT id, role, name, email, phone FROM users WHERE id = ?').get(req.user.id);
    res.json({ user });
  })
);

module.exports = router;
