const cron = require('node-cron');
const { runMedicationReminders, runAppointmentReminders } = require('./reminderJob');
const { retryPendingEmails } = require('./emailService');

function startBackgroundJobs() {
  // Every minute: check for due medication reminders (time-of-day precision).
  cron.schedule('* * * * *', () => {
    try {
      runMedicationReminders();
    } catch (err) {
      console.error('[scheduler] medication reminder job failed:', err.message);
    }
  });

  // Every 15 minutes: appointment reminders for visits ~24h out.
  cron.schedule('*/15 * * * *', () => {
    try {
      runAppointmentReminders();
    } catch (err) {
      console.error('[scheduler] appointment reminder job failed:', err.message);
    }
  });

  // Every 5 minutes: retry any emails that failed or are still pending.
  cron.schedule('*/5 * * * *', () => {
    retryPendingEmails().catch((err) => console.error('[scheduler] email retry job failed:', err.message));
  });

  console.log('[scheduler] background jobs started (medication reminders, appointment reminders, email retries)');
}

module.exports = { startBackgroundJobs };
