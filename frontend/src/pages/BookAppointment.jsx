import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../api/client';

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

export default function BookAppointment() {
  const { doctorId } = useParams();
  const navigate = useNavigate();
  const [doctor, setDoctor] = useState(null);
  const [date, setDate] = useState(todayStr());
  const [slots, setSlots] = useState([]);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [hold, setHold] = useState(null);
  const [symptoms, setSymptoms] = useState('');
  const [error, setError] = useState('');
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmed, setConfirmed] = useState(null);

  useEffect(() => {
    api.doctor(doctorId).then((res) => setDoctor(res.doctor)).catch((err) => setError(err.message));
  }, [doctorId]);

  useEffect(() => {
    loadSlots(date);
  }, [date, doctorId]);

  function loadSlots(d) {
    setLoadingSlots(true);
    setSelectedSlot(null);
    setHold(null);
    api
      .slots(doctorId, d)
      .then((res) => setSlots(res.slots))
      .catch((err) => setError(err.message))
      .finally(() => setLoadingSlots(false));
  }

  async function pickSlot(slot) {
    setError('');
    setSelectedSlot(slot);
    try {
      const res = await api.holdSlot(doctorId, slot);
      setHold(res.hold);
    } catch (err) {
      setError(err.message);
      setSelectedSlot(null);
      loadSlots(date); // refresh - slot may now be taken
    }
  }

  async function submitBooking(e) {
    e.preventDefault();
    if (!hold) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await api.confirmBooking(hold.holdId, symptoms);
      setConfirmed(res.appointment);
    } catch (err) {
      setError(err.message);
      if (err.message.toLowerCase().includes('expired') || err.message.toLowerCase().includes('booked')) {
        setHold(null);
        setSelectedSlot(null);
        loadSlots(date);
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (confirmed) {
    return (
      <div className="container">
        <div className="success-banner">Appointment confirmed for {new Date(confirmed.slot_start).toLocaleString()}.</div>
        <div className="card">
          <h3>AI pre-visit summary shared with your doctor</h3>
          <span className={`badge ${confirmed.pre_visit_summary.urgency}`}>{confirmed.pre_visit_summary.urgency} urgency</span>
          <p>{confirmed.pre_visit_summary.chief_complaint}</p>
          <strong>Questions your doctor may ask:</strong>
          <ul>
            {confirmed.pre_visit_summary.suggested_questions.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ul>
        </div>
        <button className="btn" onClick={() => navigate('/patient')}>
          Go to my appointments
        </button>
      </div>
    );
  }

  return (
    <div className="container">
      {doctor && (
        <h2>
          Book with Dr. {doctor.name} <span className="muted">({doctor.specialisation})</span>
        </h2>
      )}
      {error && <div className="error-banner">{error}</div>}

      <div className="card">
        <label>Date</label>
        <input type="date" value={date} min={todayStr()} onChange={(e) => setDate(e.target.value)} />

        {loadingSlots && <p className="muted">Loading slots...</p>}
        {!loadingSlots && slots.length === 0 && <p className="muted">No available slots on this date.</p>}
        <div className="slot-grid">
          {slots.map((s) => (
            <button
              key={s}
              className={`slot-btn ${selectedSlot === s ? 'selected' : ''}`}
              onClick={() => pickSlot(s)}
            >
              {new Date(s).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </button>
          ))}
        </div>
      </div>

      {hold && (
        <form className="card" onSubmit={submitBooking}>
          <h3>Tell us your symptoms</h3>
          <p className="muted">
            Slot held until {new Date(hold.expiresAt).toLocaleTimeString()}. Please complete this form to confirm.
          </p>
          <label>Describe your symptoms</label>
          <textarea
            value={symptoms}
            onChange={(e) => setSymptoms(e.target.value)}
            placeholder="e.g. Fever and sore throat for 2 days, mild headache..."
            required
          />
          <button className="btn" type="submit" disabled={submitting}>
            {submitting ? 'Confirming...' : 'Confirm appointment'}
          </button>
        </form>
      )}
    </div>
  );
}
