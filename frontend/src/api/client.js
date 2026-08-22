const BASE_URL = import.meta.env.VITE_API_URL || '/api';

function getToken() {
  return localStorage.getItem('token');
}

async function request(path, { method = 'GET', body, auth = true } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  register: (payload) => request('/auth/register', { method: 'POST', body: payload, auth: false }),
  login: (payload) => request('/auth/login', { method: 'POST', body: payload, auth: false }),
  me: () => request('/auth/me'),

  listDoctors: (specialisation) =>
    request(`/doctors${specialisation ? `?specialisation=${encodeURIComponent(specialisation)}` : ''}`),
  specialisations: () => request('/doctors/specialisations'),
  doctor: (id) => request(`/doctors/${id}`),
  slots: (id, date) => request(`/doctors/${id}/slots?date=${date}`),

  holdSlot: (doctorId, slotStart) => request('/appointments/hold', { method: 'POST', body: { doctorId, slotStart } }),
  confirmBooking: (holdId, symptomsText) =>
    request('/appointments/confirm', { method: 'POST', body: { holdId, symptomsText } }),
  myAppointments: () => request('/appointments/mine'),
  doctorAppointments: () => request('/appointments/doctor/mine'),
  appointment: (id) => request(`/appointments/${id}`),
  cancelAppointment: (id, reason) => request(`/appointments/${id}/cancel`, { method: 'POST', body: { reason } }),
  submitPostVisit: (id, notes, prescription) =>
    request(`/appointments/${id}/post-visit`, { method: 'POST', body: { notes, prescription } }),

  doctorProfile: () => request('/doctor/profile'),
  doctorLeaves: () => request('/doctor/leave'),
  addDoctorLeave: (date, reason) => request('/doctor/leave', { method: 'POST', body: { date, reason } }),

  adminCreateDoctor: (payload) => request('/admin/doctors', { method: 'POST', body: payload }),
  adminListDoctors: () => request('/admin/doctors'),
  adminUpdateDoctor: (id, payload) => request(`/admin/doctors/${id}`, { method: 'PATCH', body: payload }),
  adminAddLeave: (id, date, reason) => request(`/admin/doctors/${id}/leave`, { method: 'POST', body: { date, reason } }),
  adminListAppointments: () => request('/admin/appointments'),
  adminEmailLog: () => request('/admin/email-log'),

  googleAuthUrl: () => request('/calendar/google/auth-url'),
  googleStatus: () => request('/calendar/google/status'),
};

export { getToken };
