/**
 * Google Calendar integration (OAuth 2.0, per-user refresh tokens).
 *
 * A user (patient or doctor) connects their Google account once via
 * GET /api/calendar/google/auth-url -> consent screen -> callback stores a
 * refresh token in `google_tokens`. From then on, booking/rescheduling/
 * cancelling an appointment creates/updates/deletes a calendar event for
 * whichever of the two participants (patient/doctor) has connected Calendar.
 * Calendar failures are caught and logged - they never block the booking
 * itself, since the appointment record in our DB is the source of truth.
 */

const { google } = require('googleapis');
const db = require('../db/db');

function getOAuthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

function isConfigured() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_REDIRECT_URI);
}

function getAuthUrl(state) {
  const client = getOAuthClient();
  return client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent', // ensures a refresh_token is returned every time
    scope: ['https://www.googleapis.com/auth/calendar.events'],
    state,
  });
}

async function handleOAuthCallback(code, userId) {
  const client = getOAuthClient();
  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token) {
    throw new Error('Google did not return a refresh token. Revoke prior access and retry with prompt=consent.');
  }
  db.prepare(
    `INSERT INTO google_tokens (id, user_id, refresh_token, access_token, expiry_date)
     VALUES (lower(hex(randomblob(16))), ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET refresh_token=excluded.refresh_token,
       access_token=excluded.access_token, expiry_date=excluded.expiry_date`
  ).run(userId, tokens.refresh_token, tokens.access_token, tokens.expiry_date);
}

function getClientForUser(userId) {
  const row = db.prepare('SELECT * FROM google_tokens WHERE user_id = ?').get(userId);
  if (!row) return null;
  const client = getOAuthClient();
  client.setCredentials({ refresh_token: row.refresh_token });
  return client;
}

/**
 * Creates a calendar event for both participants (whichever have connected
 * Google Calendar). Returns { patientEventId, doctorEventId } - either may
 * be null if that user hasn't connected Calendar, or if the call failed.
 */
async function createEventForAppointment({ appointment, patient, doctorUser, doctorProfile }) {
  const result = { patientEventId: null, doctorEventId: null };
  if (!isConfigured()) return result;

  const eventBody = {
    summary: `Appointment: ${patient.name} with Dr. ${doctorUser.name}`,
    description:
      `Specialisation: ${doctorProfile.specialisation}\n` +
      (appointment.symptoms_text ? `Reported symptoms: ${appointment.symptoms_text}` : ''),
    start: { dateTime: appointment.slot_start },
    end: { dateTime: appointment.slot_end },
    attendees: [{ email: patient.email }, { email: doctorUser.email }],
  };

  for (const [role, userId, key] of [
    ['patient', patient.id, 'patientEventId'],
    ['doctor', doctorUser.id, 'doctorEventId'],
  ]) {
    try {
      const client = getClientForUser(userId);
      if (!client) continue; // not connected - skip silently
      const calendar = google.calendar({ version: 'v3', auth: client });
      const { data } = await calendar.events.insert({ calendarId: 'primary', requestBody: eventBody });
      result[key] = data.id;
    } catch (err) {
      console.error(`[calendarService] failed to create ${role} event:`, err.message);
    }
  }
  return result;
}

async function updateEventForAppointment({ appointment, patient, doctorUser }) {
  const patch = { start: { dateTime: appointment.slot_start }, end: { dateTime: appointment.slot_end } };
  for (const [userId, eventId] of [
    [patient.id, appointment.google_event_id_patient],
    [doctorUser.id, appointment.google_event_id_doctor],
  ]) {
    if (!eventId) continue;
    try {
      const client = getClientForUser(userId);
      if (!client) continue;
      const calendar = google.calendar({ version: 'v3', auth: client });
      await calendar.events.patch({ calendarId: 'primary', eventId, requestBody: patch });
    } catch (err) {
      console.error('[calendarService] failed to update event:', err.message);
    }
  }
}

async function deleteEventForAppointment({ appointment, patientId, doctorUserId }) {
  for (const [userId, eventId] of [
    [patientId, appointment.google_event_id_patient],
    [doctorUserId, appointment.google_event_id_doctor],
  ]) {
    if (!eventId) continue;
    try {
      const client = getClientForUser(userId);
      if (!client) continue;
      const calendar = google.calendar({ version: 'v3', auth: client });
      await calendar.events.delete({ calendarId: 'primary', eventId });
    } catch (err) {
      console.error('[calendarService] failed to delete event:', err.message);
    }
  }
}

module.exports = {
  isConfigured,
  getAuthUrl,
  handleOAuthCallback,
  createEventForAppointment,
  updateEventForAppointment,
  deleteEventForAppointment,
};
