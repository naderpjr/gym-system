const bcrypt = require('bcryptjs');
const { db, today, addDays } = require('./src/db');

const users = [
  ['manager', 'علی مدیر', 'manager'],
  ['reception', 'سارا پذیرش', 'receptionist'],
  ['trainer', 'رضا مربی', 'trainer']
];
const addUser = db.prepare('INSERT OR IGNORE INTO users(username, full_name, password_hash, role, must_change) VALUES(?, ?, ?, ?, 0)');
for (const [u, n, r] of users) addUser.run(u, n, bcrypt.hashSync('test1234', 10), r);

const t = today();
const admin = db.prepare("SELECT id FROM users WHERE username = 'admin'").get();
const members = db.prepare('SELECT id, expiry_date, monthly_fee FROM members').all();
const pay = db.prepare('INSERT INTO payments(member_id, amount, months, paid_at, user_id, note) VALUES(?, ?, 1, ?, ?, ?)');
const come = db.prepare('INSERT INTO attendance(member_id, checked_in_at) VALUES(?, ?)');

db.transaction(() => {
  members.forEach((m, i) => {
    pay.run(m.id, m.monthly_fee || 1000, addDays(t, -(i * 9)), admin.id, 'دیتای آزمایشی');
    if (m.expiry_date >= t && i % 2 === 0) come.run(m.id, `${t} 0${7 + (i % 3)}:30`);
  });
})();

console.log('Demo data ready');