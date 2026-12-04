const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const dataDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, 'gym.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'receptionist',
  active INTEGER NOT NULL DEFAULT 1,
  must_change INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  months INTEGER NOT NULL DEFAULT 1,
  price REAL NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  plan_id INTEGER REFERENCES plans(id) ON DELETE SET NULL,
  monthly_fee REAL NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  start_date TEXT NOT NULL,
  expiry_date TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  amount REAL NOT NULL,
  months INTEGER NOT NULL DEFAULT 1,
  paid_at TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  checked_in_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_members_expiry ON members(expiry_date);
CREATE INDEX IF NOT EXISTS idx_payments_paid ON payments(paid_at);
CREATE INDEX IF NOT EXISTS idx_attendance_day ON attendance(checked_in_at);
`);

const DEFAULTS = {
  gym_name: 'باشگاه من',
  gym_phone: '',
  gym_address: '',
  currency: 'افغانی',
  calendar: 'persian',
  reminder_days: '3',
  email_enabled: '0',
  smtp_host: '',
  smtp_user: '',
  smtp_pass: ''
};

const seedSetting = db.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES(?, ?)');
for (const [k, v] of Object.entries(DEFAULTS)) seedSetting.run(k, v);

function getSettings() {
  const out = {};
  for (const row of db.prepare('SELECT key, value FROM settings').all()) out[row.key] = row.value;
  return out;
}

function setSetting(key, value) {
  db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function fmt(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function today() {
  return fmt(new Date());
}

function addMonths(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(y, m - 1 + n, 1);
  const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  t.setDate(Math.min(d, last));
  return fmt(t);
}

function addDays(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  return fmt(new Date(y, m - 1, d + n));
}

function daysBetween(a, b) {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

function jwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  let s = getSettings().jwt_secret;
  if (!s) {
    s = crypto.randomBytes(48).toString('hex');
    setSetting('jwt_secret', s);
  }
  return s;
}

function seed() {
  if (!db.prepare('SELECT COUNT(*) c FROM users').get().c) {
    db.prepare('INSERT INTO users(username, full_name, password_hash, role, must_change) VALUES(?, ?, ?, ?, 1)')
      .run('admin', 'مدیر سیستم', bcrypt.hashSync('admin123', 10), 'admin');
  }
  if (!db.prepare('SELECT COUNT(*) c FROM plans').get().c) {
    const add = db.prepare('INSERT INTO plans(name, months, price) VALUES(?, ?, ?)');
    add.run('ماهانه', 1, 1000);
    add.run('سه ماهه', 3, 2700);
    add.run('شش ماهه', 6, 5000);
    add.run('سالانه', 12, 9000);
  }
}

function importLegacy() {
  const file = path.join(__dirname, '..', 'data.json');
  if (!fs.existsSync(file) || db.prepare('SELECT COUNT(*) c FROM members').get().c) return;
  let legacy;
  try {
    legacy = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return;
  }
  const insert = db.prepare(`INSERT INTO members(first_name, last_name, email, phone, monthly_fee, start_date, expiry_date)
    VALUES(?, ?, ?, ?, ?, ?, ?)`);
  const tx = db.transaction(() => {
    for (const m of legacy.members || []) {
      insert.run(
        String(m.firstName || '').trim() || '-',
        String(m.lastName || '').trim() || '-',
        m.email || '',
        m.phone || '',
        Number(m.monthlyFee) || 0,
        String(m.startDate).slice(0, 10),
        String(m.expiryDate).slice(0, 10)
      );
    }
  });
  tx();
  fs.renameSync(file, file + '.imported');
}

seed();
importLegacy();

module.exports = { db, getSettings, setSetting, today, addMonths, addDays, daysBetween, jwtSecret };