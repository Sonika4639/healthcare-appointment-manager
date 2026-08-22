import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api/client';

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export default function ManageDoctor() {
  const { id } = useParams();
  const [doctor, setDoctor] = useState(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [leaveDate, setLeaveDate] = useState('');
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveMsg, setLeaveMsg] = useState('');

  function load() {
    api
      .adminListDoctors()
      .then((res) => setDoctor(res.doctors.find((d) => d.id === id)))
      .catch((e) => setError(e.message));
  }
  useEffect(load, [id]);

  function updateHours(day, idx, pos, value) {
    setDoctor((d) => {
      const wh = { ...d.working_hours };
      const ranges = [...(wh[day] || [])];
      const range = [...ranges[idx]];
      range[pos] = value;
      ranges[idx] = range;
      wh[day] = ranges;
      return { ...d, working_hours: wh };
    });
  }

  function addRange(day) {
    setDoctor((d) => {
      const wh = { ...d.working_hours };
      wh[day] = [...(wh[day] || []), ['09:00', '13:00']];
      return { ...d, working_hours: wh };
    });
  }

  async function saveHours() {
    setMsg('');
    setError('');
    try {
      await api.adminUpdateDoctor(id, { workingHours: doctor.working_hours });
      setMsg('Working hours saved.');
    } catch (err) {
      setError(err.message);
    }
  }

  async function addLeave(e) {
    e.preventDefault();
    setLeaveMsg('');
    setError('');
    try {
      const res = await api.adminAddLeave(id, leaveDate, leaveReason);
      setLeaveMsg(
        res.affectedCount > 0
          ? `Leave saved. ${res.affectedCount} patient(s) had bookings that day and have been notified by email.`
          : 'Leave day saved. No existing bookings were affected.'
      );
      setLeaveDate('');
      setLeaveReason('');
    } catch (err) {
      setError(err.message);
    }
  }

  if (!doctor) return <div className="container">{error ? <div className="error-banner">{error}</div> : 'Loading...'}</div>;

  return (
    <div className="container">
      <h2>Manage Dr. {doctor.name}</h2>
      {error && <div className="error-banner">{error}</div>}

      <div className="card">
        <h3>Working hours</h3>
        {msg && <div className="success-banner">{msg}</div>}
        {DAYS.map((day) => (
          <div key={day} style={{ marginBottom: 8 }}>
            <strong style={{ textTransform: 'capitalize' }}>{day}</strong>
            {(doctor.working_hours[day] || []).map((range, idx) => (
              <div key={idx} style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <input type="time" value={range[0]} onChange={(e) => updateHours(day, idx, 0, e.target.value)} />
                <span>to</span>
                <input type="time" value={range[1]} onChange={(e) => updateHours(day, idx, 1, e.target.value)} />
              </div>
            ))}
            <button type="button" className="btn secondary" style={{ marginTop: 4 }} onClick={() => addRange(day)}>
              + Add range
            </button>
          </div>
        ))}
        <button className="btn" onClick={saveHours}>
          Save working hours
        </button>
      </div>

      <div className="card">
        <h3>Mark leave day</h3>
        {leaveMsg && <div className="success-banner">{leaveMsg}</div>}
        <form onSubmit={addLeave}>
          <label>Date</label>
          <input type="date" value={leaveDate} onChange={(e) => setLeaveDate(e.target.value)} required />
          <label>Reason (optional)</label>
          <input value={leaveReason} onChange={(e) => setLeaveReason(e.target.value)} />
          <button className="btn" type="submit">
            Save leave day
          </button>
        </form>
      </div>
    </div>
  );
}
