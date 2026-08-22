const express = require('express');
const db = require('../db/db');
const { requireAuth } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const calendarService = require('../services/calendarService');
const { signToken, verifyToken } = require('../utils/jwt');

const router = express.Router();

// Returns the Google consent URL. `state` carries a short-lived JWT identifying
// the user, since the OAuth redirect happens outside our normal auth headers.
router.get(
  '/google/auth-url',
  requireAuth('patient', 'doctor'),
  asyncHandler(async (req, res) => {
    if (!calendarService.isConfigured()) {
      return res.status(400).json({ error: 'Google Calendar is not configured on this server. See README.' });
    }
    const state = signToken({ id: req.user.id, purpose: 'google-oauth' });
    res.json({ url: calendarService.getAuthUrl(state) });
  })
);

// Google redirects here after consent.
router.get(
  '/google/callback',
  asyncHandler(async (req, res) => {
    const { code, state } = req.query;
    try {
      const payload = verifyToken(state);
      if (payload.purpose !== 'google-oauth') throw new Error('Invalid state');
      await calendarService.handleOAuthCallback(code, payload.id);
      res.send('<h3>Google Calendar connected. You can close this tab and return to the app.</h3>');
    } catch (err) {
      res.status(400).send(`<h3>Failed to connect Google Calendar: ${err.message}</h3>`);
    }
  })
);

router.get(
  '/google/status',
  requireAuth('patient', 'doctor'),
  asyncHandler(async (req, res) => {
    const row = db.prepare('SELECT 1 FROM google_tokens WHERE user_id = ?').get(req.user.id);
    res.json({ connected: Boolean(row) });
  })
);

module.exports = router;
