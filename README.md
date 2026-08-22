# Healthcare Appointment & Follow-up Manager

A clinic platform with separate portals for **patients**, **doctors**, and an **admin**.
Patients book slots and describe symptoms in advance; an LLM produces an urgency-scored
pre-visit summary for the doctor; after the visit, the doctor's notes + prescription are
turned into a patient-friendly summary; both sides get email + Google Calendar sync at
every step (booking, reminder, cancellation), and medication reminders are sent on schedule.

```
healthcare-appointment-manager/
├── backend/     Node.js + Express API, SQLite database, background jobs
├── frontend/    React (Vite) SPA with patient / doctor / admin portals
├── README.md              <- you are here
└── SYSTEM_DESIGN.md        design write-up (conflict handling, reliability)
```

---

## 1. Quick start (local)

Prerequisites: Node.js 18+ (for native `fetch`), npm.

```bash
# 1. Backend
cd backend
cp .env.example .env        # fill in what you have; everything has a safe fallback
npm install
npm run seed                # creates a default admin account (prints credentials)
npm run dev                 # http://localhost:4000

# 2. Frontend (new terminal)
cd frontend
cp .env.example .env
npm install
npm run dev                 # http://localhost:5173
```

Open `http://localhost:5173`, log in as the seeded admin, create a doctor, then register
as a patient in another browser/incognito window to try the booking flow end to end.

**Nothing external is required to run the app.** If `LLM_API_KEY`, `SMTP_HOST`, or the
Google OAuth variables are left blank, the app automatically falls back to rule-based
summaries, console-logged "emails", and skips calendar sync respectively — see
"Graceful degradation" below. Fill them in to get the real integrations.

---

## 2. Environment variables

See `backend/.env.example` and `frontend/.env.example` for the full list with inline
comments. Summary:

| Variable | Purpose | If unset |
|---|---|---|
| `JWT_SECRET` | Signs auth tokens | uses an insecure dev default — **set this in production** |
| `LLM_API_KEY` | Anthropic API key for AI summaries | falls back to rule-based summaries |
| `SMTP_HOST`/`SMTP_USER`/`SMTP_PASS` | Outbound email (SendGrid/Mailgun/Gmail/etc via SMTP) | emails are logged to console instead of sent |
| `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`/`GOOGLE_REDIRECT_URI` | Google Calendar OAuth | calendar sync is skipped |
| `SLOT_HOLD_TTL_MS` | How long a slot is reserved while a patient fills the symptom form | defaults to 2 minutes |

---

## 3. Database schema

SQLite (via `better-sqlite3`), file-based, zero setup. Full DDL in
`backend/src/db/schema.sql`; applied automatically on boot (idempotent).

| Table | Purpose |
|---|---|
| `users` | All accounts (patient / doctor / admin), bcrypt password hash |
| `doctor_profiles` | 1:1 extension of a doctor `users` row — specialisation, working hours (JSON), slot duration, fee |
| `doctor_leaves` | Leave dates per doctor, `UNIQUE(doctor_id, leave_date)` |
| `slot_holds` | Short-lived reservation while a patient fills the symptom form, `UNIQUE(doctor_id, slot_start)` |
| `appointments` | The booking itself, plus `pre_visit_summary` / `post_visit_notes` / `prescription` / `post_visit_summary` (all JSON where structured), Google event IDs. A **partial unique index** on `(doctor_id, slot_start)` for `status='confirmed'` is the hard double-booking guard |
| `email_log` | Every outbound email, with `status` (pending/sent/failed) and `retry_count` — the durable queue the retry job drains |
| `medication_reminders` | Derived from a completed visit's prescription; drives the reminder cron job |
| `google_tokens` | Per-user Google OAuth refresh tokens |

Why SQLite: zero infra for a take-home/demo deployment. The schema uses only
constructs (UNIQUE indexes, foreign keys, plain columns) that map 1:1 onto
Postgres if you outgrow it — swap `better-sqlite3` for `pg`/Prisma and the
same schema and transaction logic apply (see SYSTEM_DESIGN.md for the
concurrency note specific to that migration).

---

## 4. API reference

Base URL: `/api`. Auth: `Authorization: Bearer <JWT>` (obtained from
`/auth/login` or `/auth/register`). Roles: `patient`, `doctor`, `admin`.

### Auth
| Method & path | Role | Body | Notes |
|---|---|---|---|
| `POST /auth/register` | public | `{name,email,password,phone?}` | patients self-register |
| `POST /auth/login` | public | `{email,password}` | returns `{token,user}` |
| `GET /auth/me` | any | – | current user |

### Doctors (directory)
| Method & path | Role | Notes |
|---|---|---|
| `GET /doctors?specialisation=` | any | search directory |
| `GET /doctors/specialisations` | any | distinct list for filter dropdown |
| `GET /doctors/:id` | any | profile |
| `GET /doctors/:id/slots?date=YYYY-MM-DD` | any | computed free slots for that date |

### Appointments
| Method & path | Role | Body | Notes |
|---|---|---|---|
| `POST /appointments/hold` | patient | `{doctorId, slotStart}` | step 1 of booking — see slot-hold mechanism |
| `POST /appointments/confirm` | patient | `{holdId, symptomsText}` | step 2 — runs LLM pre-visit summary, sends emails, creates calendar events |
| `GET /appointments/mine` | patient | – | patient's own appointments |
| `GET /appointments/doctor/mine` | doctor | – | doctor's own appointments |
| `GET /appointments/:id` | owner | – | detail (ownership enforced) |
| `POST /appointments/:id/cancel` | patient/doctor | `{reason?}` | cancels, emails both sides, deletes calendar events |
| `POST /appointments/:id/post-visit` | doctor | `{notes, prescription:[{medication,dosage,frequency_per_day,duration_days,times?}]}` | runs LLM post-visit summary, schedules medication reminders, emails patient |

### Doctor self-service
| Method & path | Role |
|---|---|
| `GET /doctor/profile` | doctor |
| `GET /doctor/leave` / `POST /doctor/leave {date,reason?}` | doctor — marks own leave, auto-cancels & notifies affected patients |

### Admin
| Method & path | Body |
|---|---|
| `POST /admin/doctors` | `{name,email,password,specialisation,bio?,slotDurationMinutes?,workingHours?,consultationFee?}` |
| `GET /admin/doctors` | – |
| `PATCH /admin/doctors/:id` | any subset of the create fields |
| `POST /admin/doctors/:id/leave` | `{date,reason?}` — same auto-notify behaviour as the doctor self-service route |
| `GET /admin/doctors/:id/leave` / `DELETE /admin/doctors/:id/leave/:date` | |
| `GET /admin/appointments` | clinic-wide appointment list |
| `GET /admin/email-log` | delivery status / retry visibility |

### Calendar
| Method & path | Role |
|---|---|
| `GET /calendar/google/auth-url` | patient/doctor — returns Google consent URL |
| `GET /calendar/google/callback` | (browser redirect target, not called directly) |
| `GET /calendar/google/status` | patient/doctor — whether Calendar is connected |

---

## 5. LLM prompts (as required by spec)

Both live in `backend/src/services/llmService.js`, wrapped with JSON-schema
validation and a deterministic fallback (see SYSTEM_DESIGN.md §"LLM failure
handling").

**Pre-visit summary**
```
Analyse these symptoms and return ONLY a JSON object with keys "urgency"
(one of "Low", "Medium", "High"), "chief_complaint" (short string), and
"suggested_questions" (array of exactly 3 short strings the doctor could
ask). Do not include any text outside the JSON object.

Symptoms: <symptoms>
```

**Post-visit summary**
```
Convert these clinical notes into a patient-friendly summary. Return ONLY
a JSON object with keys "summary" (2-4 plain-language sentences, no
jargon), "medication_schedule" (array of objects with "medication",
"dosage", "schedule" as friendly text like "twice a day after meals for 5
days"), and "follow_up_steps" (array of short actionable strings). Do not
include any text outside the JSON object.

Clinical notes: <notes>
Prescription: <prescription>
```

If the LLM call fails, times out, or returns malformed JSON, the API responds with a
rule-based equivalent (keyword-based urgency triage; templated medication schedule from
the structured prescription form) and sets `"ai_generated": false` on the summary object
so the UI/DB stays honest about provenance — the booking or visit-completion flow never
errors out because of an LLM problem.

---

## 6. Google Calendar setup

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project (or
   reuse one) and enable the **Google Calendar API**.
2. Configure the OAuth consent screen (External is fine for testing; add your test
   Google accounts as test users while the app is unverified).
3. Create an **OAuth 2.0 Client ID** of type "Web application".
   - Authorized redirect URI: `http://localhost:4000/api/calendar/google/callback`
     (swap the host for your deployed backend URL in production).
4. Copy the Client ID and Client Secret into `backend/.env`:
   ```
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   GOOGLE_REDIRECT_URI=http://localhost:4000/api/calendar/google/callback
   ```
5. In the app, a logged-in patient or doctor connects their calendar by calling
   `GET /api/calendar/google/auth-url` (wire a "Connect Google Calendar" button to this
   in the UI — the API is ready; a minimal frontend button can call
   `window.location.href = (await api.googleAuthUrl()).url`) and completing the Google
   consent screen. The refresh token is stored in `google_tokens` and reused for all
   future event create/update/delete calls for that user.
6. If Google doesn't return a `refresh_token` (e.g. re-consenting without revoking
   first), the callback surfaces a clear error asking you to revoke access at
   https://myaccount.google.com/permissions and retry.

Calendar sync is entirely best-effort: if a user hasn't connected Calendar, or a Calendar
API call fails, the appointment is still booked/cancelled correctly in the database and
by email — see SYSTEM_DESIGN.md.

---

## 7. Deployment

The backend uses `better-sqlite3` (a native module) and a background scheduler
(`node-cron`), so it needs a **long-running Node process with a persistent disk** —
Render, Railway, Fly.io, or a small VM all work well. It is *not* a good fit for
serverless platforms (Vercel functions, AWS Lambda) because (a) native modules need a
matching build environment and (b) serverless instances are ephemeral, so both the
SQLite file and the in-memory cron schedule would be lost between invocations.

**Render/Railway (recommended):**
1. Push this repo to GitHub.
2. Create a new Web Service pointing at `backend/`, build command `npm install`, start
   command `npm run seed && npm start` (seed is idempotent — safe to run every deploy),
   and attach a small persistent disk mounted where `DB_PATH` points.
3. Set the environment variables from `backend/.env.example` in the service's dashboard.
4. Create a second Static Site / Web Service for `frontend/` (build command
   `npm install && npm run build`, publish directory `dist/`), with `VITE_API_URL`
   pointing at the backend's public URL.
5. Update `GOOGLE_REDIRECT_URI` (and the redirect URI registered in Google Cloud
   Console) to the deployed backend URL.

*(This submission includes source code and setup instructions; deploying to a live
public URL and pasting the link here is the last step for the person running this
build-out, since it requires their own hosting account and API keys.)*

---

## 8. Design notes

See **SYSTEM_DESIGN.md** for the write-up on double-booking prevention, doctor-leave
conflict handling, the slot-hold mechanism, and notification failure handling.

## 9. Known limitations / what I'd do next

- Medication reminder times are matched to the minute by a 1-minute cron tick; on a
  missed tick (process restart) a same-day dose could be skipped — acceptable for a
  demo, but a production system should track "next due" per reminder rather than
  polling wall-clock time.
- No password-reset flow, no rate limiting on auth endpoints, no audit log for admin
  actions — all reasonable additions if this went further.
- Working-hours editing in the admin UI assumes well-formed HH:MM ranges; a production
  build would validate them (no overlap, start < end) both client- and server-side.
