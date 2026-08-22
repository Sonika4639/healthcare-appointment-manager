# System Design Write-up

## Double-booking prevention

Booking is split into two steps, and correctness is enforced at three
independent layers so that no single mistake (a UI bug, a skipped step, a
race between two requests) can result in two patients holding the same slot.

**Layer 1 — availability computation.** `GET /doctors/:id/slots` generates
candidate slot start-times from the doctor's working hours and slot
duration, then subtracts times already `confirmed` in `appointments` and
times currently `held` in `slot_holds` for that date. This is what the UI
shows; it's advisory, not the source of truth.

**Layer 2 — the hold.** The instant a patient clicks a slot, the backend
inserts a row into `slot_holds`, which has a `UNIQUE(doctor_id, slot_start)`
constraint and a short TTL (2 minutes by default). If two patients click the
same slot within milliseconds of each other, only one `INSERT` succeeds —
SQLite's unique-constraint check is atomic, so the database itself decides
who "got there first," not application logic that could race. The loser
gets an immediate, friendly "someone else is booking this slot" error and
the UI refreshes availability. Holds expire automatically (checked lazily
via `DELETE ... WHERE expires_at < now()` on every slot query and hold
attempt) so an abandoned booking flow doesn't permanently lock a slot.

**Layer 3 — the final write.** When the patient submits the symptom form,
`confirmBooking()` re-validates the hold (must exist, belong to that
patient, not be expired) and inserts into `appointments`, which carries its
own **partial unique index**: `UNIQUE(doctor_id, slot_start) WHERE
status='confirmed'`. This is the authoritative guard — even if the hold
step were bypassed entirely (a replayed request, a client bug, a future API
consumer that skips `/hold`), two simultaneous confirms for the same
doctor+slot cannot both insert successfully. The loser's `INSERT` throws a
constraint violation, which the transaction wrapper catches and turns into
a 409 "already booked" response.

Concretely, `holdSlot()` and `confirmBooking()` are each wrapped in a single
`better-sqlite3` `db.transaction(...)`, which executes synchronously. Node
is single-threaded and `better-sqlite3` calls block that thread, so within
one process there is no window for two requests' check-then-write logic to
interleave — the second request's synchronous transaction simply starts
after the first one has fully committed. Migrating to Postgres (for
multi-instance deployments) preserves the same guarantee via the identical
`UNIQUE` index plus `SELECT ... FOR UPDATE` or a serializable transaction on
the hold row — the schema was deliberately written to be constraint-driven,
not application-lock-driven, so this migration doesn't change the logic.

## Doctor leave conflict handling

Marking a leave day and reconciling existing bookings happen atomically in
`leaveService.addLeaveAndNotify()`, invoked from both the doctor
self-service route and the admin route. It (1) upserts the `doctor_leaves`
row, (2) queries every `confirmed` appointment for that doctor on that date,
(3) transitions each to `cancelled_by_leave` with a reason, (4) queues a
cancellation email to the patient (and a visibility copy to the doctor), and
(5) best-effort deletes the associated Google Calendar events. The caller
(admin or doctor UI) gets back an `affectedCount` and list of notified
patients immediately, so there's no ambiguity about who needs to be told
outside the system too. Because leave days are checked in
`availableSlots()` before any new slot is offered, a doctor can never be
double-committed to a leave day and a fresh booking simultaneously.

## Slot-hold mechanism

Covered above as Layer 2. The design choice worth calling out: the hold is
a *real database row* with a unique constraint, not an in-memory lock or a
Redis key. That means it survives a backend restart (the row is just there,
either still valid or already expired) and requires no additional
infrastructure — appropriate for this scope. A higher-throughput deployment
would move holds to Redis with a `SETNX`+TTL for lower write contention on
the primary database, keeping the same semantics.

## Notification failure handling

Every outbound email is written to `email_log` (`status='pending'`)
*before* the send is attempted — the log is the source of truth, not a
side-effect of a successful send. `attemptSend()` tries immediately; on
failure it increments `retry_count` and leaves the row `pending` (or
`failed` once `EMAIL_MAX_RETRIES` is hit). A cron job (`*/5 * * * *`) sweeps
all `pending` rows under the retry cap and retries them with no additional
application logic needed elsewhere in the codebase — booking, cancellation,
and post-visit code paths never need to know whether an email "worked,"
because failures are durable and self-healing rather than fire-and-forget.
The admin dashboard's email log gives visibility into anything stuck in
`failed` for manual follow-up. Calendar sync follows the same
philosophy — errors are caught, logged, and never propagate to fail the
underlying booking/cancellation, since the appointment record is the
system's real source of truth and Calendar is a downstream convenience.
