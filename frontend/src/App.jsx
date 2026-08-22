import { Routes, Route, Navigate, Link, useNavigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import Login from './pages/Login';
import Register from './pages/Register';
import PatientDashboard from './pages/PatientDashboard';
import DoctorSearch from './pages/DoctorSearch';
import BookAppointment from './pages/BookAppointment';
import DoctorDashboard from './pages/DoctorDashboard';
import AppointmentDetail from './pages/AppointmentDetail';
import AdminDashboard from './pages/AdminDashboard';
import ManageDoctorNew from './pages/ManageDoctorNew';
import ManageDoctor from './pages/ManageDoctor';

function Protected({ role, children }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="container">Loading...</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (role && user.role !== role) return <Navigate to="/" replace />;
  return children;
}

function Navbar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  return (
    <header className="navbar">
      <Link className="brand" to="/">
        🏥 Clinic Manager
      </Link>
      <nav>
        {!user && (
          <>
            <Link to="/login">Log in</Link>
            <Link to="/register">Register</Link>
          </>
        )}
        {user?.role === 'patient' && (
          <>
            <Link to="/patient">My appointments</Link>
            <Link to="/patient/book">Find a doctor</Link>
          </>
        )}
        {user?.role === 'doctor' && <Link to="/doctor">Dashboard</Link>}
        {user?.role === 'admin' && <Link to="/admin">Admin</Link>}
        {user && (
          <button
            onClick={() => {
              logout();
              navigate('/login');
            }}
          >
            Log out ({user.name})
          </button>
        )}
      </nav>
    </header>
  );
}

function Home() {
  const { user } = useAuth();
  if (user?.role === 'patient') return <Navigate to="/patient" replace />;
  if (user?.role === 'doctor') return <Navigate to="/doctor" replace />;
  if (user?.role === 'admin') return <Navigate to="/admin" replace />;
  return (
    <div className="container">
      <section className="home-hero">
        <div className="hero-copy">
          <p className="eyebrow">A calmer way to manage care</p>
          <h1>Appointments that remember the whole visit.</h1>
          <p>From the first symptom note to the final medication reminder, Clinic Manager keeps every important moment connected.</p>
          <div className="hero-actions">
            <Link className="btn" to="/register">Start as a patient <span aria-hidden="true">-&gt;</span></Link>
            <Link className="text-link" to="/login">I already have an account</Link>
          </div>
        </div>
        <div className="hero-orbit" aria-hidden="true">
          <div className="orbit-center">CARE<br /><span>in sync</span></div>
          <div className="orbit-node node-one">01<br /><span>Book</span></div>
          <div className="orbit-node node-two">02<br /><span>Prepare</span></div>
          <div className="orbit-node node-three">03<br /><span>Follow up</span></div>
        </div>
      </section>
      <section className="care-flow" aria-label="Care journey">
        <div><span>01</span><strong>Choose a specialist</strong><p>See available times without the back-and-forth.</p></div>
        <div><span>02</span><strong>Share what matters</strong><p>Your symptom note becomes a useful pre-visit brief.</p></div>
        <div><span>03</span><strong>Leave with a plan</strong><p>Clear summaries and reminders stay with you.</p></div>
      </section>
    </div>
  );
}

export default function App() {
  return (
    <div className="app-shell">
      <Navbar />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />

        <Route path="/patient" element={<Protected role="patient"><PatientDashboard /></Protected>} />
        <Route path="/patient/book" element={<Protected role="patient"><DoctorSearch /></Protected>} />
        <Route path="/patient/book/:doctorId" element={<Protected role="patient"><BookAppointment /></Protected>} />

        <Route path="/doctor" element={<Protected role="doctor"><DoctorDashboard /></Protected>} />
        <Route path="/doctor/appointment/:id" element={<Protected role="doctor"><AppointmentDetail /></Protected>} />

        <Route path="/admin" element={<Protected role="admin"><AdminDashboard /></Protected>} />
        <Route path="/admin/doctors/new" element={<Protected role="admin"><ManageDoctorNew /></Protected>} />
        <Route path="/admin/doctors/:id" element={<Protected role="admin"><ManageDoctor /></Protected>} />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  );
}
