import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../api/client';

function emptyMed() {
  return { medication: '', dosage: '', frequency_per_day: 2, duration_days: 5 };
}

export default function AppointmentDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [appt, setAppt] = useState(null);
  const [notes, setNotes] = useState('');
  const [meds, setMeds] = useState([emptyMed()]);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function load() {
    api.appointment(id).then((res) => setAppt(res.appointment)).catch((err) => setError(err.message));
  }
  useEffect(load, [id]);

  function updateMed(i, key, value) {
    setMeds((m) => m.map((med, idx) => (idx === i ? { ...med, [key]: value } : med)));
  }

  async function submit(e) {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const res = await api.submitPostVisit(id, notes, meds.filter((m) => m.medication.trim()));
      setAppt(res.appointment);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  if (!appt) return <div className="container">{error ? <div className="error-banner">{error}</div> : 'Loading...'}</div>;

  return (
    <div className="container">
      <button className="btn secondary" onClick={() => navigate(-1)}>
        ← Back
      </button>
      <h2>Visit: {appt.patient_name || 'Patient'}</h2>
      <div className="card">
        <p>
          <strong>Time:</strong> {new Date(appt.slot_start).toLocaleString()} &nbsp;
          <span className={`badge ${appt.status}`}>{appt.status}</span>
        </p>
        <p>
          <strong>Reported symptoms:</strong> {appt.symptoms_text}
        </p>
        {appt.pre_visit_summary && (
          <>
            <span className={`badge ${appt.pre_visit_summary.urgency}`}>{appt.pre_visit_summary.urgency} urgency</span>
            <p>
              <strong>AI chief complaint:</strong> {appt.pre_visit_summary.chief_complaint}
            </p>
            <strong>Suggested questions:</strong>
            <ul>
              {appt.pre_visit_summary.suggested_questions.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ul>
          </>
        )}
      </div>

      {error && <div className="error-banner">{error}</div>}

      {appt.status === 'completed' ? (
        <div className="card">
          <h3>Post-visit summary (sent to patient)</h3>
          <p>{appt.post_visit_summary?.summary}</p>
          <strong>Prescription</strong>
          <ul>
            {appt.prescription?.map((m, i) => (
              <li key={i}>
                {m.medication} {m.dosage} - {m.frequency_per_day}x/day for {m.duration_days} days
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <form className="card" onSubmit={submit}>
          <h3>Post-visit notes</h3>
          <label>Clinical notes</label>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} required placeholder="Diagnosis, observations, advice..." />

          <label>Prescription</label>
          {meds.map((m, i) => (
            <div className="grid grid-2" key={i} style={{ marginBottom: 8 }}>
              <input placeholder="Medication name" value={m.medication} onChange={(e) => updateMed(i, 'medication', e.target.value)} />
              <input placeholder="Dosage (e.g. 500mg)" value={m.dosage} onChange={(e) => updateMed(i, 'dosage', e.target.value)} />
              <input
                type="number"
                min={1}
                max={6}
                placeholder="Times per day"
                value={m.frequency_per_day}
                onChange={(e) => updateMed(i, 'frequency_per_day', Number(e.target.value))}
              />
              <input
                type="number"
                min={1}
                placeholder="Duration (days)"
                value={m.duration_days}
                onChange={(e) => updateMed(i, 'duration_days', Number(e.target.value))}
              />
            </div>
          ))}
          <button type="button" className="btn secondary" onClick={() => setMeds((m) => [...m, emptyMed()])}>
            + Add medication
          </button>
          <br />
          <button className="btn" type="submit" disabled={submitting}>
            {submitting ? 'Generating summary...' : 'Complete visit & notify patient'}
          </button>
        </form>
      )}
    </div>
  );
}
