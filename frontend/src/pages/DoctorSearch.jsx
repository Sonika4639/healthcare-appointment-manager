import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';

export default function DoctorSearch() {
  const [doctors, setDoctors] = useState([]);
  const [specialisations, setSpecialisations] = useState([]);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const navigate = useNavigate();

  function load(spec) {
    api
      .listDoctors(spec)
      .then((res) => setDoctors(res.doctors))
      .catch((err) => setError(err.message));
  }

  useEffect(() => {
    load('');
    api.specialisations().then((res) => setSpecialisations(res.specialisations)).catch(() => {});
  }, []);

  return (
    <div className="container">
      <h2>Find a doctor</h2>
      {error && <div className="error-banner">{error}</div>}
      <div className="card">
        <label>Filter by specialisation</label>
        <select
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            load(e.target.value);
          }}
        >
          <option value="">All specialisations</option>
          {specialisations.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-2">
        {doctors.map((d) => (
          <div className="card" key={d.id}>
            <h3>Dr. {d.name}</h3>
            <p className="muted">{d.specialisation}</p>
            {d.bio && <p>{d.bio}</p>}
            <p className="muted">{d.slot_duration_minutes} min slots{d.consultation_fee ? ` - ₹${d.consultation_fee}` : ''}</p>
            <button className="btn" onClick={() => navigate(`/patient/book/${d.id}`)}>
              Book appointment
            </button>
          </div>
        ))}
        {doctors.length === 0 && <p className="muted">No doctors found.</p>}
      </div>
    </div>
  );
}
