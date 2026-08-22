import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';

export default function PatientDashboard() {
  const [appointments, setAppointments] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState('upcoming');

  function load() {
    setLoading(true);
    api
      .myAppointments()
      .then((res) => setAppointments(res.appointments))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }

  useEffect(load, []);

  async function cancel(id) {
    if (!confirm('Cancel this appointment?')) return;
    try {
      await api.cancelAppointment(id, 'Cancelled by patient');
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  const now = Date.now();
  const upcoming = appointments.filter((appointment) =>
    appointment.status === 'confirmed' && new Date(appointment.slot_start).getTime() >= now
  );
  const nextAppointment = [...upcoming].sort(
    (first, second) => new Date(first.slot_start) - new Date(second.slot_start)
  )[0];
  const completedCount = appointments.filter((appointment) => appointment.status === 'completed').length;
  const confirmedCount = appointments.filter((appointment) => appointment.status === 'confirmed').length;
  const visibleAppointments = appointments.filter((appointment) => {
    if (view === 'upcoming') return appointment.status === 'confirmed';
    if (view === 'completed') return appointment.status === 'completed';
    return true;
  });
  const readiness = nextAppointment
    ? nextAppointment.pre_visit_summary
      ? { value: 100, label: 'Ready for your visit', detail: 'Your symptom summary is ready for the doctor.' }
      : { value: 62, label: 'A quick check-in remains', detail: 'Add your symptoms during booking so your doctor can prepare.' }
    : { value: 0, label: 'Plan your first visit', detail: 'Find a doctor when you are ready to begin.' };

  return (
    <div className="container">
      <section className="dashboard-intro">
        <div>
          <p className="eyebrow">Your care cockpit</p>
          <h1>Good care starts with a clear next step.</h1>
          <p className="intro-copy">Keep visits, preparation, and follow-up in one calm place.</p>
        </div>
        <Link to="/patient/book" className="btn intro-action">Find a doctor <span aria-hidden="true">-&gt;</span></Link>
      </section>

      {nextAppointment ? (
        <section className="next-visit">
          <div>
            <p className="eyebrow">Next on your care plan</p>
            <h2>Dr. {nextAppointment.doctor_name}</h2>
            <p>{nextAppointment.specialisation} <span className="dot">&middot;</span> {new Date(nextAppointment.slot_start).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</p>
          </div>
          <div className="readiness">
            <div className="readiness-label"><span>{readiness.label}</span><strong>{readiness.value}%</strong></div>
            <div className="progress-track"><span style={{ width: `${readiness.value}%` }} /></div>
            <small>{readiness.detail}</small>
          </div>
        </section>
      ) : (
        <section className="next-visit empty-next">
          <div><p className="eyebrow">Your care plan is open</p><h2>No upcoming visit yet</h2><p>{readiness.detail}</p></div>
          <Link to="/patient/book" className="btn">Browse specialists</Link>
        </section>
      )}

      <div className="stat-strip">
        <div><strong>{appointments.length}</strong><span>Total visits</span></div>
        <div><strong>{confirmedCount}</strong><span>Upcoming</span></div>
        <div><strong>{completedCount}</strong><span>Completed</span></div>
        <div><strong>{appointments.filter((appointment) => appointment.post_visit_summary).length}</strong><span>Care summaries</span></div>
      </div>

      <div className="section-heading">
        <div><p className="eyebrow">Your timeline</p><h2>Appointments</h2></div>
        <div className="view-tabs" role="tablist" aria-label="Appointment views">
          {['upcoming', 'completed', 'all'].map((option) => (
            <button key={option} className={view === option ? 'active' : ''} onClick={() => setView(option)} role="tab" aria-selected={view === option}>
              {option[0].toUpperCase() + option.slice(1)}
            </button>
          ))}
        </div>
      </div>
      {error && <div className="error-banner">{error}</div>}
      {loading && <p className="muted">Loading...</p>}
      {!loading && visibleAppointments.length === 0 && <div className="card empty-state"><strong>No {view === 'all' ? '' : view} appointments</strong><p className="muted">Your timeline will appear here as your care plan grows.</p></div>}

      {visibleAppointments.map((a) => (
        <div className="card" key={a.id}>
          <div className="appointment-heading">
            <div>
              <strong>Dr. {a.doctor_name}</strong> - {a.specialisation}
              <div className="muted">{new Date(a.slot_start).toLocaleString()}</div>
            </div>
            <span className={`badge ${a.status}`}>{a.status}</span>
          </div>

          {a.pre_visit_summary && (
            <div style={{ marginTop: 10 }}>
              <div className="muted">AI pre-visit summary {a.pre_visit_summary.ai_generated ? '' : '(rule-based fallback)'}:</div>
              <span className={`badge ${a.pre_visit_summary.urgency}`}>{a.pre_visit_summary.urgency} urgency</span>
              <p style={{ margin: '6px 0' }}>{a.pre_visit_summary.chief_complaint}</p>
            </div>
          )}

          {a.post_visit_summary && (
            <div style={{ marginTop: 10, borderTop: '1px solid #e2e8f0', paddingTop: 10 }}>
              <div className="muted">Visit summary:</div>
              <p>{a.post_visit_summary.summary}</p>
              {a.post_visit_summary.medication_schedule?.length > 0 && (
                <>
                  <strong>Medication schedule</strong>
                  <ul>
                    {a.post_visit_summary.medication_schedule.map((m, i) => (
                      <li key={i}>
                        {m.medication} {m.dosage} - {m.schedule}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {a.post_visit_summary.follow_up_steps?.length > 0 && (
                <>
                  <strong>Follow-up steps</strong>
                  <ul>
                    {a.post_visit_summary.follow_up_steps.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}

          {a.status === 'confirmed' && (
            <button className="btn danger" onClick={() => cancel(a.id)}>
              Cancel appointment
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
