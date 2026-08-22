import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';

export default function ManageDoctorNew() {
  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    specialisation: '',
    bio: '',
    slotDurationMinutes: 20,
    consultationFee: 0,
  });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const navigate = useNavigate();

  function update(k, v) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  async function submit(e) {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      // Default Mon-Fri 9-1 & 2-5, closed weekends. Editable later from the Manage page.
      const workingHours = {
        mon: [['09:00', '13:00'], ['14:00', '17:00']],
        tue: [['09:00', '13:00'], ['14:00', '17:00']],
        wed: [['09:00', '13:00'], ['14:00', '17:00']],
        thu: [['09:00', '13:00'], ['14:00', '17:00']],
        fri: [['09:00', '13:00'], ['14:00', '17:00']],
        sat: [],
        sun: [],
      };
      await api.adminCreateDoctor({ ...form, workingHours });
      navigate('/admin');
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="container">
      <h2>Add doctor</h2>
      {error && <div className="error-banner">{error}</div>}
      <form className="card" onSubmit={submit}>
        <label>Full name</label>
        <input value={form.name} onChange={(e) => update('name', e.target.value)} required />
        <label>Email</label>
        <input type="email" value={form.email} onChange={(e) => update('email', e.target.value)} required />
        <label>Temporary password</label>
        <input type="password" value={form.password} onChange={(e) => update('password', e.target.value)} required minLength={6} />
        <label>Specialisation</label>
        <input value={form.specialisation} onChange={(e) => update('specialisation', e.target.value)} required placeholder="e.g. Cardiology" />
        <label>Bio (optional)</label>
        <textarea value={form.bio} onChange={(e) => update('bio', e.target.value)} />
        <label>Slot duration (minutes)</label>
        <input type="number" value={form.slotDurationMinutes} onChange={(e) => update('slotDurationMinutes', Number(e.target.value))} />
        <label>Consultation fee</label>
        <input type="number" value={form.consultationFee} onChange={(e) => update('consultationFee', Number(e.target.value))} />
        <p className="muted">Default working hours: Mon-Fri, 9:00-13:00 & 14:00-17:00. Adjust from the doctor's manage page after creation.</p>
        <button className="btn" type="submit" disabled={submitting}>
          {submitting ? 'Creating...' : 'Create doctor account'}
        </button>
      </form>
    </div>
  );
}
