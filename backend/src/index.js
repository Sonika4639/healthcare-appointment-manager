require('dotenv').config();
const express = require('express');
const cors = require('cors');

require('./db/db'); // applies schema on boot

const authRoutes = require('./routes/auth.routes');
const doctorsRoutes = require('./routes/doctors.routes');
const appointmentsRoutes = require('./routes/appointments.routes');
const adminRoutes = require('./routes/admin.routes');
const doctorSelfRoutes = require('./routes/doctorSelf.routes');
const calendarRoutes = require('./routes/calendar.routes');
const { errorHandler } = require('./middleware/errorHandler');
const { startBackgroundJobs } = require('./services/scheduler');

const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

app.use('/api/auth', authRoutes);
app.use('/api/doctors', doctorsRoutes);
app.use('/api/appointments', appointmentsRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/doctor', doctorSelfRoutes);
app.use('/api/calendar', calendarRoutes);

app.use((req, res) => res.status(404).json({ error: 'Not found' }));
app.use(errorHandler);

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`Healthcare Appointment Manager API listening on port ${PORT}`);
  startBackgroundJobs();
});
