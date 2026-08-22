// Creates a default admin account so the app is usable on first run.
// Run with: npm run seed
require('dotenv').config();
const { v4: uuid } = require('uuid');
const bcrypt = require('bcryptjs');
const db = require('./db');

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL || 'admin@clinic.test';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD || 'Admin@12345';

const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(ADMIN_EMAIL);
if (existing) {
  console.log(`Admin already exists: ${ADMIN_EMAIL}`);
} else {
  const id = uuid();
  const hash = bcrypt.hashSync(ADMIN_PASSWORD, 10);
  db.prepare(
    `INSERT INTO users (id, role, name, email, password_hash) VALUES (?,?,?,?,?)`
  ).run(id, 'admin', 'Clinic Admin', ADMIN_EMAIL, hash);
  console.log('Created admin account:');
  console.log(`  email:    ${ADMIN_EMAIL}`);
  console.log(`  password: ${ADMIN_PASSWORD}`);
  console.log('Change this password after first login (or set SEED_ADMIN_* in .env before seeding).');
}
