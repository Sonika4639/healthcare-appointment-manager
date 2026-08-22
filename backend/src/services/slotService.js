/**
 * Slot generation + double-booking prevention.
 *
 * Three layers, from soft to hard:
 *  1. availableSlots() computes free slots by diffing working hours against
 *     existing confirmed appointments and leave days - this is what the UI shows.
 *  2. holdSlot() takes a short-lived (HOLD_TTL_MS) reservation on a slot the
 *     instant a patient clicks it, before they finish the symptom form. This
 *     stops two patients from filling out the form for the same slot at once.
 *     Implemented as an INSERT with a UNIQUE(doctor_id, slot_start) constraint -
 *     the DB itself is the arbiter of "who got there first", not application code.
 *  3. confirmBooking() re-validates and inserts into `appointments`, which has
 *     its own partial UNIQUE INDEX on (doctor_id, slot_start) for active
 *     appointments. This is the final, authoritative guard: even if the hold
 *     step were skipped or expired, two simultaneous INSERTs for the same
 *     doctor+slot cannot both succeed - SQLite raises SQLITE_CONSTRAINT for
 *     the loser, which we catch and turn into a friendly "slot taken" error.
 *
 * better-sqlite3 executes synchronously, and each of these functions runs the
 * check + write inside a single db.transaction(), so within one Node process
 * there is no window for two requests to interleave between "check" and
 * "write". On Postgres/MySQL you'd get the same guarantee from the UNIQUE
 * index plus a serializable/row-locked transaction (see README).
 */

const { v4: uuid } = require('uuid');
const db = require('../db/db');

const HOLD_TTL_MS = Number(process.env.SLOT_HOLD_TTL_MS || 2 * 60 * 1000); // 2 minutes

function pad(n) {
  return String(n).padStart(2, '0');
}

function toISO(date) {
  return date.toISOString();
}

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/**
 * Computes bookable slot start times (ISO strings, UTC) for a doctor on a
 * given local calendar date, honouring working hours, slot duration, leave
 * days, active holds, and already-confirmed appointments.
 */
function availableSlots(doctorId, dateStr /* 'YYYY-MM-DD' */) {
  const doctor = db.prepare('SELECT * FROM doctor_profiles WHERE id = ?').get(doctorId);
  if (!doctor) throw new Error('Doctor not found');

  const onLeave = db
    .prepare('SELECT 1 FROM doctor_leaves WHERE doctor_id = ? AND leave_date = ?')
    .get(doctorId, dateStr);
  if (onLeave) return [];

  const workingHours = JSON.parse(doctor.working_hours || '{}');
  const dayKey = DAY_KEYS[new Date(`${dateStr}T00:00:00Z`).getUTCDay()];
  const ranges = workingHours[dayKey] || []; // [["09:00","13:00"], ...]
  if (ranges.length === 0) return [];

  const durationMs = doctor.slot_duration_minutes * 60 * 1000;
  const candidates = [];
  for (const [start, end] of ranges) {
    let cursor = new Date(`${dateStr}T${start}:00.000Z`);
    const rangeEnd = new Date(`${dateStr}T${end}:00.000Z`);
    while (cursor.getTime() + durationMs <= rangeEnd.getTime()) {
      candidates.push(toISO(cursor));
      cursor = new Date(cursor.getTime() + durationMs);
    }
  }

  purgeExpiredHolds();

  const taken = new Set(
    db
      .prepare(`SELECT slot_start FROM appointments WHERE doctor_id = ? AND status = 'confirmed' AND slot_start LIKE ?`)
      .all(doctorId, `${dateStr}%`)
      .map((r) => r.slot_start)
  );
  const held = new Set(
    db
      .prepare(`SELECT slot_start FROM slot_holds WHERE doctor_id = ? AND slot_start LIKE ?`)
      .all(doctorId, `${dateStr}%`)
      .map((r) => r.slot_start)
  );

  const now = Date.now();
  return candidates
    .filter((iso) => new Date(iso).getTime() > now)
    .filter((iso) => !taken.has(iso) && !held.has(iso));
}

function purgeExpiredHolds() {
  db.prepare(`DELETE FROM slot_holds WHERE expires_at < datetime('now')`).run();
}

/** Step 1: reserve a slot for HOLD_TTL_MS while the patient fills the symptom form. */
const holdSlot = db.transaction((doctorId, slotStartISO, patientId) => {
  purgeExpiredHolds();
  const durationMin = db.prepare('SELECT slot_duration_minutes FROM doctor_profiles WHERE id = ?').get(doctorId)
    ?.slot_duration_minutes;
  if (!durationMin) throw Object.assign(new Error('Doctor not found'), { status: 404 });

  const alreadyBooked = db
    .prepare(`SELECT 1 FROM appointments WHERE doctor_id = ? AND slot_start = ? AND status = 'confirmed'`)
    .get(doctorId, slotStartISO);
  if (alreadyBooked) throw Object.assign(new Error('This slot has already been booked'), { status: 409 });

  const holdId = uuid();
  const expiresAt = new Date(Date.now() + HOLD_TTL_MS).toISOString();
  try {
    db.prepare(
      `INSERT INTO slot_holds (id, doctor_id, slot_start, patient_id, expires_at) VALUES (?,?,?,?,?)`
    ).run(holdId, doctorId, slotStartISO, patientId, expiresAt);
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      throw Object.assign(new Error('This slot is currently being booked by someone else. Please try another slot.'), {
        status: 409,
      });
    }
    throw err;
  }
  return { holdId, expiresAt, slotEnd: new Date(new Date(slotStartISO).getTime() + durationMin * 60000).toISOString() };
});

/** Step 2: turn a held slot into a confirmed appointment. Releases the hold either way. */
const confirmBooking = db.transaction((holdId, patientId, symptomsText) => {
  const hold = db.prepare('SELECT * FROM slot_holds WHERE id = ?').get(holdId);
  if (!hold) throw Object.assign(new Error('Your slot hold has expired. Please pick a slot again.'), { status: 410 });
  if (hold.patient_id !== patientId) throw Object.assign(new Error('This hold does not belong to you'), { status: 403 });
  if (new Date(hold.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM slot_holds WHERE id = ?').run(holdId);
    throw Object.assign(new Error('Your slot hold has expired. Please pick a slot again.'), { status: 410 });
  }

  const doctor = db.prepare('SELECT * FROM doctor_profiles WHERE id = ?').get(hold.doctor_id);
  const slotEnd = new Date(new Date(hold.slot_start).getTime() + doctor.slot_duration_minutes * 60000).toISOString();

  const id = uuid();
  try {
    db.prepare(
      `INSERT INTO appointments (id, patient_id, doctor_id, slot_start, slot_end, status, symptoms_text)
       VALUES (?, ?, ?, ?, ?, 'confirmed', ?)`
    ).run(id, patientId, hold.doctor_id, hold.slot_start, slotEnd, symptomsText || null);
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      throw Object.assign(new Error('This slot has just been booked by someone else. Please pick another slot.'), {
        status: 409,
      });
    }
    throw err;
  } finally {
    db.prepare('DELETE FROM slot_holds WHERE id = ?').run(holdId);
  }

  return db.prepare('SELECT * FROM appointments WHERE id = ?').get(id);
});

module.exports = { availableSlots, holdSlot, confirmBooking, HOLD_TTL_MS };
