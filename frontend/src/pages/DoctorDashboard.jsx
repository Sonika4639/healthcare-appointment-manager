import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';

export default function DoctorDashboard() {
  const [appointments, setAppointments] = useState([]);
  const [error, setError] = useState('');
  const [leaveDate, setLeaveDate] = useState('');
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveMsg, setLeaveMsg] = useState('');

  function load() {
    api.doctorAppointments().then((res) => setAppointments(res.appointments)).catch((err) => setError(err.message));
  }

  useEffect(load, []);

  async function markLeave(e) {
    e.preventDefault();
    setLeaveMsg('');
    setError('');
    try {
      const res = await api.addDoctorLeave(leaveDate, leaveReason);
      setLeaveMsg(
        res.affectedCount > 0
          ? `Leave saved. ${res.affectedCount} patient(s) had bookings that day and have been notified by email.`
          : 'Leave day saved. No existing bookings were affected.'
      );
      setLeaveDate('');
      setLeaveReason('');
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  const upcoming = appointments.filter((a) => a.status === 'confirmed');
  const past = appointments.filter((a) => a.status !== 'confirmed');

  return (
    <div className="container">
      <h2>Doctor Dashboard</h2>
      {error && <div className="error-banner">{error}</div>}

      <div className="card">
        <h3>Mark a leave day</h3>
        <p className="muted">Patients with existing bookings on that date will be automatically cancelled and emailed.</p>
        {leaveMsg && <div className="success-banner">{leaveMsg}</div>}
        <form onSubmit={markLeave}>
          <label>Date</label>
          <input type="date" value={leaveDate} onChange={(e) => setLeaveDate(e.target.value)} required />
          <label>Reason (optional)</label>
          <input value={leaveReason} onChange={(e) => setLeaveReason(e.target.value)} />
          <button className="btn" type="submit">
            Save leave day
          </button>
        </form>
      </div>

      <h3>Upcoming appointments</h3>
      {upcoming.length === 0 && <p className="muted">No upcoming appointments.</p>}
      {upcoming.map((a) => (
        <div className="card" key={a.id}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <div>
              <strong>{a.patient_name}</strong>
              <div className="muted">{new Date(a.slot_start).toLocaleString()}</div>
            </div>
            {a.pre_visit_summary && <span className={`badge ${a.pre_visit_summary.urgency}`}>{a.pre_visit_summary.urgency}</span>}
          </div>
          {a.pre_visit_summary && (
            <div style={{ marginTop: 8 }}>
              <p style={{ margin: '4px 0' }}>
                <strong>Chief complaint:</strong> {a.pre_visit_summary.chief_complaint}
              </p>
              <strong>Suggested questions:</strong>
              <ul>
                {a.pre_visit_summary.suggested_questions.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
            </div>
          )}
          <Link className="btn" to={`/doctor/appointment/${a.id}`}>
            Open visit
          </Link>
        </div>
      ))}

      <h3>Past / completed</h3>
      {past.length === 0 && <p className="muted">None yet.</p>}
      {past.map((a) => (
        <div className="card" key={a.id}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <div>
              <strong>{a.patient_name}</strong>
              <div className="muted">{new Date(a.slot_start).toLocaleString()}</div>
            </div>
            <span className={`badge ${a.status}`}>{a.status}</span>
          </div>
        </div>
      ))}
    </div>
  );
}
