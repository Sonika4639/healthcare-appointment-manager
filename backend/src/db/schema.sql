-- Healthcare Appointment & Follow-up Manager
-- SQLite schema. Types map cleanly to Postgres if you outgrow SQLite (see README).

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  role          TEXT NOT NULL CHECK (role IN ('patient','doctor','admin')),
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  phone         TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One-to-one extension of users for doctors
CREATE TABLE IF NOT EXISTS doctor_profiles (
  id                    TEXT PRIMARY KEY,
  user_id               TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  specialisation        TEXT NOT NULL,
  bio                   TEXT,
  slot_duration_minutes INTEGER NOT NULL DEFAULT 20,
  -- working_hours JSON: {"mon":[["09:00","13:00"],["14:00","17:00"]], "tue": [...], ...}
  working_hours         TEXT NOT NULL DEFAULT '{}',
  consultation_fee      REAL DEFAULT 0,
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS doctor_leaves (
  id          TEXT PRIMARY KEY,
  doctor_id   TEXT NOT NULL REFERENCES doctor_profiles(id) ON DELETE CASCADE,
  leave_date  TEXT NOT NULL, -- 'YYYY-MM-DD'
  reason      TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(doctor_id, leave_date)
);

-- Short-lived reservation while a patient is confirming a booking (slot-hold pattern).
CREATE TABLE IF NOT EXISTS slot_holds (
  id          TEXT PRIMARY KEY,
  doctor_id   TEXT NOT NULL REFERENCES doctor_profiles(id) ON DELETE CASCADE,
  slot_start  TEXT NOT NULL, -- ISO datetime, UTC
  patient_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(doctor_id, slot_start)
);

CREATE TABLE IF NOT EXISTS appointments (
  id                      TEXT PRIMARY KEY,
  patient_id              TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  doctor_id               TEXT NOT NULL REFERENCES doctor_profiles(id) ON DELETE CASCADE,
  slot_start              TEXT NOT NULL, -- ISO datetime, UTC
  slot_end                TEXT NOT NULL,
  status                  TEXT NOT NULL DEFAULT 'confirmed'
                          CHECK (status IN ('confirmed','cancelled','completed','cancelled_by_leave')),
  symptoms_text           TEXT,
  pre_visit_summary       TEXT, -- JSON: {urgency, chief_complaint, questions[], ai_generated}
  post_visit_notes        TEXT, -- raw clinical notes from doctor
  prescription            TEXT, -- JSON array of {medication, dosage, frequency_per_day, times[], duration_days}
  post_visit_summary      TEXT, -- JSON: {summary, medication_schedule[], follow_up_steps[], ai_generated}
  google_event_id_patient TEXT,
  google_event_id_doctor  TEXT,
  cancel_reason           TEXT,
  created_at              TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at              TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Enforces "no two active appointments for the same doctor at the same start time"
-- at the database level -- the final, authoritative guard against double-booking,
-- independent of the slot_holds soft-lock used at request time.
CREATE UNIQUE INDEX IF NOT EXISTS ux_appt_doctor_slot_active
  ON appointments(doctor_id, slot_start)
  WHERE status IN ('confirmed');

CREATE INDEX IF NOT EXISTS ix_appt_patient ON appointments(patient_id);
CREATE INDEX IF NOT EXISTS ix_appt_doctor_date ON appointments(doctor_id, slot_start);

CREATE TABLE IF NOT EXISTS email_log (
  id             TEXT PRIMARY KEY,
  to_email       TEXT NOT NULL,
  subject        TEXT NOT NULL,
  body           TEXT NOT NULL,
  kind           TEXT NOT NULL, -- booking_confirmation | reminder | cancellation | medication_reminder | leave_notice
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  retry_count    INTEGER NOT NULL DEFAULT 0,
  appointment_id TEXT REFERENCES appointments(id) ON DELETE CASCADE,
  last_error     TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS ix_email_status ON email_log(status);

CREATE TABLE IF NOT EXISTS medication_reminders (
  id                 TEXT PRIMARY KEY,
  appointment_id     TEXT NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  medication_name    TEXT NOT NULL,
  dosage             TEXT,
  frequency_per_day  INTEGER NOT NULL DEFAULT 1,
  times              TEXT NOT NULL DEFAULT '[]', -- JSON array of "HH:MM"
  start_date         TEXT NOT NULL,
  end_date           TEXT NOT NULL,
  last_sent_date     TEXT, -- 'YYYY-MM-DD', prevents duplicate sends within the same day
  created_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS ix_medrem_dates ON medication_reminders(start_date, end_date);

CREATE TABLE IF NOT EXISTS google_tokens (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  refresh_token TEXT NOT NULL,
  access_token  TEXT,
  expiry_date   INTEGER,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
