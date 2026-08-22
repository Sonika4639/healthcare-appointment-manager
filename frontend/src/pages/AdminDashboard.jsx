import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';

export default function AdminDashboard() {
  const [doctors, setDoctors] = useState([]);
  const [appointments, setAppointments] = useState([]);
  const [emails, setEmails] = useState([]);
  const [error, setError] = useState('');

  function load() {
    api.adminListDoctors().then((r) => setDoctors(r.doctors)).catch((e) => setError(e.message));
    api.adminListAppointments().then((r) => setAppointments(r.appointments)).catch(() => {});
    api.adminEmailLog().then((r) => setEmails(r.emails)).catch(() => {});
  }
  useEffect(load, []);

  return (
    <div className="container">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2>Admin Dashboard</h2>
        <Link className="btn" to="/admin/doctors/new">
          + Add doctor
        </Link>
      </div>
      {error && <div className="error-banner">{error}</div>}

      <h3>Doctors ({doctors.length})</h3>
      <div className="card">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Specialisation</th>
              <th>Slot length</th>
              <th>Fee</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {doctors.map((d) => (
              <tr key={d.id}>
                <td>Dr. {d.name}</td>
                <td>{d.specialisation}</td>
                <td>{d.slot_duration_minutes} min</td>
                <td>{d.consultation_fee ? `₹${d.consultation_fee}` : '-'}</td>
                <td>
                  <Link to={`/admin/doctors/${d.id}`}>Manage</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>Recent appointments</h3>
      <div className="card">
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Patient</th>
              <th>Doctor</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {appointments.map((a) => (
              <tr key={a.id}>
                <td>{new Date(a.slot_start).toLocaleString()}</td>
                <td>{a.patient_name}</td>
                <td>
                  Dr. {a.doctor_name} ({a.specialisation})
                </td>
                <td>
                  <span className={`badge ${a.status}`}>{a.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>Email delivery log</h3>
      <div className="card">
        <table>
          <thead>
            <tr>
              <th>To</th>
              <th>Kind</th>
              <th>Status</th>
              <th>Retries</th>
            </tr>
          </thead>
          <tbody>
            {emails.slice(0, 30).map((e) => (
              <tr key={e.id}>
                <td>{e.to_email}</td>
                <td>{e.kind}</td>
                <td>
                  <span className={`badge ${e.status === 'sent' ? 'confirmed' : e.status === 'failed' ? 'cancelled' : 'Medium'}`}>
                    {e.status}
                  </span>
                </td>
                <td>{e.retry_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
