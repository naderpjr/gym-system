const express = require('express');
const bcrypt = require('bcryptjs');
const { db, getSettings, setSetting, today, addMonths, addDays, daysBetween } = require('./db');
const { permissionsOf, signToken, authenticate, need, limiter } = require('./security');
const { esc, layout, sendMail } = require('./mailer');

const r = express.Router();

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ROLE_KEYS = ['admin', 'manager', 'receptionist', 'trainer'];
const SETTING_KEYS = ['gym_name', 'gym_phone', 'gym_address', 'currency', 'calendar', 'reminder_days', 'email_enabled', 'smtp_host', 'smtp_user', 'smtp_pass'];
const PUBLIC_SETTINGS = ['gym_name', 'currency', 'calendar', 'reminder_days'];

const fail = (status, message) => Object.assign(new Error(message), { status });
const str = (v) => String(v ?? '').trim();
const id = (req) => Number(req.params.id);

function publicUser(u) {
  return {
    id: u.id,
    username: u.username,
    full_name: u.full_name,
    email: u.email,
    role: u.role,
    active: !!u.active,
    must_change: !!u.must_change,
    created_at: u.created_at,
    permissions: permissionsOf(u.role)
  };
}

function publicSettings() {
  const s = getSettings();
  const out = {};
  for (const k of PUBLIC_SETTINGS) out[k] = s[k];
  return out;
}

function decorator() {
  const rd = Number(getSettings().reminder_days) || 3;
  const t = today();
  return (m) => {
    const left = daysBetween(t, m.expiry_date);
    return { ...m, days_left: left, status: left < 0 ? 'expired' : left <= rd ? 'expiring' : 'active' };
  };
}

const MEMBER_SQL = 'SELECT m.*, p.name AS plan_name FROM members m LEFT JOIN plans p ON p.id = m.plan_id';

function readMember(b) {
  const m = {
    first_name: str(b.first_name),
    last_name: str(b.last_name),
    email: str(b.email).toLowerCase(),
    phone: str(b.phone),
    notes: str(b.notes),
    plan_id: b.plan_id ? Number(b.plan_id) : null,
    monthly_fee: Math.max(0, Number(b.monthly_fee) || 0),
    start_date: str(b.start_date) || today()
  };
  if (!m.first_name || !m.last_name) throw fail(400, 'نام و نام خانوادگی الزامی است');
  if (!DATE.test(m.start_date)) throw fail(400, 'تاریخ شروع نامعتبر است');
  if (m.email && !/^\S+@\S+\.\S+$/.test(m.email)) throw fail(400, 'ایمیل نامعتبر است');
  return m;
}

function getPlan(planId) {
  return planId ? db.prepare('SELECT * FROM plans WHERE id = ?').get(planId) : null;
}

function activeAdmins(excludeId) {
  return db.prepare("SELECT COUNT(*) c FROM users WHERE role = 'admin' AND active = 1 AND id != ?").get(excludeId).c;
}

r.get('/ping', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString(), uptime: process.uptime() });
});

r.post('/auth/login', limiter, (req, res) => {
  const username = str(req.body?.username).toLowerCase();
  const password = String(req.body?.password ?? '');
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !user.active || !bcrypt.compareSync(password, user.password_hash)) {
    throw fail(401, 'نام کاربری یا رمز عبور اشتباه است');
  }
  res.json({ token: signToken(user), user: publicUser(user), settings: publicSettings() });
});

r.use(authenticate);

r.get('/me', (req, res) => {
  res.json({ user: publicUser(req.user), settings: publicSettings() });
});

r.post('/me/password', (req, res) => {
  const current = String(req.body?.current ?? '');
  const next = String(req.body?.password ?? '');
  if (!bcrypt.compareSync(current, req.user.password_hash)) throw fail(400, 'رمز عبور فعلی اشتباه است');
  if (next.length < 6) throw fail(400, 'رمز عبور جدید باید حداقل ۶ نویسه باشد');
  if (next === current) throw fail(400, 'رمز عبور جدید باید با رمز فعلی فرق داشته باشد');
  db.prepare('UPDATE users SET password_hash = ?, must_change = 0 WHERE id = ?').run(bcrypt.hashSync(next, 10), req.user.id);
  res.json({ message: 'رمز عبور تغییر کرد' });
});

r.get('/dashboard', (req, res) => {
  const t = today();
  const rd = Number(getSettings().reminder_days) || 3;
  const deco = decorator();
  const count = (where, ...p) => db.prepare(`SELECT COUNT(*) c FROM members WHERE ${where}`).get(...p).c;
  const data = {
    total: count('1 = 1'),
    active: count('expiry_date >= ?', t),
    expired: count('expiry_date < ?', t),
    expiring: count('expiry_date >= ? AND expiry_date <= ?', t, addDays(t, rd)),
    checkins_today: db.prepare("SELECT COUNT(*) c FROM attendance WHERE substr(checked_in_at, 1, 10) = ?").get(t).c,
    expiring_list: db.prepare(`${MEMBER_SQL} WHERE m.expiry_date >= ? AND m.expiry_date <= ? ORDER BY m.expiry_date LIMIT 8`)
      .all(t, addDays(t, rd)).map(deco),
    recent: db.prepare(`${MEMBER_SQL} ORDER BY m.id DESC LIMIT 5`).all().map(deco),
    revenue_month: null,
    revenue_series: null
  };
  if (req.user.role === 'admin' || permissionsOf(req.user.role).includes('payments.view')) {
    const first = `${t.slice(0, 7)}-01`;
    data.revenue_month = db.prepare('SELECT COALESCE(SUM(amount), 0) s FROM payments WHERE paid_at >= ?').get(first).s;
    const rows = db.prepare('SELECT substr(paid_at, 1, 7) k, SUM(amount) s FROM payments WHERE paid_at >= ? GROUP BY k')
      .all(addMonths(first, -5));
    const map = Object.fromEntries(rows.map((x) => [x.k, x.s]));
    data.revenue_series = [];
    for (let i = 5; i >= 0; i--) {
      const key = addMonths(first, -i);
      data.revenue_series.push({ date: key, total: map[key.slice(0, 7)] || 0 });
    }
  }
  res.json(data);
});

r.get('/members', need('members.view'), (req, res) => {
  const q = str(req.query.q);
  const like = `%${q}%`;
  const rows = db.prepare(`${MEMBER_SQL}
    WHERE (? = '' OR m.first_name || ' ' || m.last_name LIKE ? OR m.phone LIKE ? OR m.email LIKE ?)
    ORDER BY m.id DESC`).all(q, like, like, like).map(decorator());
  const status = str(req.query.status);
  res.json(status ? rows.filter((m) => m.status === status) : rows);
});

r.post('/members', need('members.edit'), (req, res) => {
  const m = readMember(req.body);
  const plan = getPlan(m.plan_id);
  if (m.plan_id && !plan) throw fail(400, 'پلن انتخاب‌شده وجود ندارد');
  const months = plan ? plan.months : Math.max(1, parseInt(req.body.months, 10) || 1);
  if (plan && !m.monthly_fee) m.monthly_fee = plan.price;
  m.expiry_date = addMonths(m.start_date, months);
  const create = db.transaction(() => {
    const newId = db.prepare(`INSERT INTO members(first_name, last_name, email, phone, plan_id, monthly_fee, notes, start_date, expiry_date)
      VALUES(@first_name, @last_name, @email, @phone, @plan_id, @monthly_fee, @notes, @start_date, @expiry_date)`).run(m).lastInsertRowid;
    if (req.body.paid && m.monthly_fee > 0) {
      db.prepare('INSERT INTO payments(member_id, amount, months, paid_at, user_id, note) VALUES(?, ?, ?, ?, ?, ?)')
        .run(newId, m.monthly_fee, months, today(), req.user.id, 'ثبت‌نام');
    }
    return newId;
  });
  res.status(201).json(decorator()(db.prepare(`${MEMBER_SQL} WHERE m.id = ?`).get(create())));
});

r.put('/members/:id', need('members.edit'), (req, res) => {
  const existing = db.prepare('SELECT * FROM members WHERE id = ?').get(id(req));
  if (!existing) throw fail(404, 'عضو پیدا نشد');
  const m = readMember(req.body);
  if (m.plan_id && !getPlan(m.plan_id)) throw fail(400, 'پلن انتخاب‌شده وجود ندارد');
  const expiry = str(req.body.expiry_date);
  m.expiry_date = DATE.test(expiry) ? expiry : existing.expiry_date;
  m.id = existing.id;
  db.prepare(`UPDATE members SET first_name = @first_name, last_name = @last_name, email = @email, phone = @phone,
    plan_id = @plan_id, monthly_fee = @monthly_fee, notes = @notes, start_date = @start_date, expiry_date = @expiry_date WHERE id = @id`).run(m);
  res.json(decorator()(db.prepare(`${MEMBER_SQL} WHERE m.id = ?`).get(existing.id)));
});

r.delete('/members/:id', need('members.delete'), (req, res) => {
  db.prepare('DELETE FROM members WHERE id = ?').run(id(req));
  res.json({ message: 'عضو حذف شد' });
});

r.post('/members/:id/renew', need('members.renew'), (req, res) => {
  const member = db.prepare('SELECT * FROM members WHERE id = ?').get(id(req));
  if (!member) throw fail(404, 'عضو پیدا نشد');
  const plan = getPlan(req.body.plan_id ? Number(req.body.plan_id) : null);
  const months = plan ? plan.months : Math.max(1, parseInt(req.body.months, 10) || 1);
  const amount = Math.max(0, req.body.amount === '' || req.body.amount == null ? (plan ? plan.price : member.monthly_fee * months) : Number(req.body.amount) || 0);
  const t = today();
  const base = member.expiry_date > t ? member.expiry_date : t;
  const expiry = addMonths(base, months);
  db.transaction(() => {
    db.prepare('UPDATE members SET expiry_date = ?, plan_id = COALESCE(?, plan_id) WHERE id = ?').run(expiry, plan ? plan.id : null, member.id);
    db.prepare('INSERT INTO payments(member_id, amount, months, paid_at, user_id, note) VALUES(?, ?, ?, ?, ?, ?)')
      .run(member.id, amount, months, t, req.user.id, str(req.body.note) || 'تمدید اشتراک');
  })();
  res.json(decorator()(db.prepare(`${MEMBER_SQL} WHERE m.id = ?`).get(member.id)));
});

r.get('/payments', need('payments.view'), (req, res) => {
  const month = str(req.query.month);
  const prefix = /^\d{4}-\d{2}$/.test(month) ? month : today().slice(0, 7);
  const rows = db.prepare(`SELECT pay.*, m.first_name, m.last_name, u.full_name AS user_name, u.username
    FROM payments pay
    JOIN members m ON m.id = pay.member_id
    LEFT JOIN users u ON u.id = pay.user_id
    WHERE substr(pay.paid_at, 1, 7) = ?
    ORDER BY pay.paid_at DESC, pay.id DESC`).all(prefix);
  res.json({ month: prefix, total: rows.reduce((a, x) => a + x.amount, 0), rows });
});

r.get('/attendance', need('attendance.view'), (req, res) => {
  const day = DATE.test(str(req.query.date)) ? str(req.query.date) : today();
  const rows = db.prepare(`SELECT a.id, a.checked_in_at, m.id AS member_id, m.first_name, m.last_name, m.phone, m.expiry_date
    FROM attendance a JOIN members m ON m.id = a.member_id
    WHERE substr(a.checked_in_at, 1, 10) = ? ORDER BY a.id DESC`).all(day);
  res.json({ date: day, rows });
});

r.post('/members/:id/checkin', need('attendance.manage'), (req, res) => {
  const member = db.prepare('SELECT * FROM members WHERE id = ?').get(id(req));
  if (!member) throw fail(404, 'عضو پیدا نشد');
  const t = today();
  if (member.expiry_date < t) throw fail(409, 'اشتراک این عضو منقضی شده است. ابتدا تمدید کنید');
  if (db.prepare('SELECT 1 FROM attendance WHERE member_id = ? AND substr(checked_in_at, 1, 10) = ?').get(member.id, t)) {
    throw fail(409, 'حضور این عضو امروز ثبت شده است');
  }
  const now = new Date();
  const time = `${t} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  db.prepare('INSERT INTO attendance(member_id, checked_in_at) VALUES(?, ?)').run(member.id, time);
  res.status(201).json({ message: 'حضور ثبت شد' });
});

r.delete('/attendance/:id', need('attendance.manage'), (req, res) => {
  db.prepare('DELETE FROM attendance WHERE id = ?').run(id(req));
  res.json({ message: 'حذف شد' });
});

r.get('/plans', (req, res) => {
  res.json(db.prepare('SELECT * FROM plans ORDER BY months, id').all());
});

function readPlan(b) {
  const p = { name: str(b.name), months: parseInt(b.months, 10), price: Number(b.price), active: b.active === false ? 0 : 1 };
  if (!p.name) throw fail(400, 'نام پلن الزامی است');
  if (!(p.months >= 1 && p.months <= 60)) throw fail(400, 'مدت پلن باید بین ۱ تا ۶۰ ماه باشد');
  if (!(p.price >= 0)) throw fail(400, 'قیمت نامعتبر است');
  return p;
}

r.post('/plans', need('plans.manage'), (req, res) => {
  const p = readPlan(req.body);
  const newId = db.prepare('INSERT INTO plans(name, months, price, active) VALUES(@name, @months, @price, @active)').run(p).lastInsertRowid;
  res.status(201).json(db.prepare('SELECT * FROM plans WHERE id = ?').get(newId));
});

r.put('/plans/:id', need('plans.manage'), (req, res) => {
  const p = readPlan(req.body);
  p.id = id(req);
  db.prepare('UPDATE plans SET name = @name, months = @months, price = @price, active = @active WHERE id = @id').run(p);
  res.json(db.prepare('SELECT * FROM plans WHERE id = ?').get(p.id));
});

r.delete('/plans/:id', need('plans.manage'), (req, res) => {
  db.prepare('DELETE FROM plans WHERE id = ?').run(id(req));
  res.json({ message: 'پلن حذف شد' });
});

r.get('/users', need('users.manage'), (req, res) => {
  res.json(db.prepare('SELECT * FROM users ORDER BY id').all().map(publicUser));
});

r.post('/users', need('users.manage'), (req, res) => {
  const username = str(req.body.username).toLowerCase();
  const password = String(req.body.password ?? '');
  const role = str(req.body.role);
  if (!/^[a-z0-9_.]{3,32}$/.test(username)) throw fail(400, 'نام کاربری باید ۳ تا ۳۲ نویسه انگلیسی، عدد، نقطه یا زیرخط باشد');
  if (password.length < 6) throw fail(400, 'رمز عبور باید حداقل ۶ نویسه باشد');
  if (!ROLE_KEYS.includes(role)) throw fail(400, 'نقش نامعتبر است');
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw fail(409, 'این نام کاربری قبلاً ثبت شده است');
  const newId = db.prepare('INSERT INTO users(username, full_name, email, password_hash, role, must_change) VALUES(?, ?, ?, ?, ?, 1)')
    .run(username, str(req.body.full_name), str(req.body.email), bcrypt.hashSync(password, 10), role).lastInsertRowid;
  res.status(201).json(publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(newId)));
});

r.put('/users/:id', need('users.manage'), (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id(req));
  if (!user) throw fail(404, 'کاربر پیدا نشد');
  const role = str(req.body.role) || user.role;
  const active = req.body.active === false ? 0 : 1;
  if (!ROLE_KEYS.includes(role)) throw fail(400, 'نقش نامعتبر است');
  if (user.role === 'admin' && (role !== 'admin' || !active) && !activeAdmins(user.id)) {
    throw fail(400, 'حداقل یک مدیر کل فعال باید وجود داشته باشد');
  }
  if (user.id === req.user.id && !active) throw fail(400, 'نمی‌توانید حساب خودتان را غیرفعال کنید');
  const password = String(req.body.password ?? '');
  if (password && password.length < 6) throw fail(400, 'رمز عبور باید حداقل ۶ نویسه باشد');
  db.transaction(() => {
    db.prepare('UPDATE users SET full_name = ?, email = ?, role = ?, active = ? WHERE id = ?')
      .run(str(req.body.full_name), str(req.body.email), role, active, user.id);
    if (password) db.prepare('UPDATE users SET password_hash = ?, must_change = 1 WHERE id = ?').run(bcrypt.hashSync(password, 10), user.id);
  })();
  res.json(publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)));
});

r.delete('/users/:id', need('users.manage'), (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id(req));
  if (!user) throw fail(404, 'کاربر پیدا نشد');
  if (user.id === req.user.id) throw fail(400, 'نمی‌توانید حساب خودتان را حذف کنید');
  if (user.role === 'admin' && !activeAdmins(user.id)) throw fail(400, 'حداقل یک مدیر کل فعال باید وجود داشته باشد');
  db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
  res.json({ message: 'کاربر حذف شد' });
});

r.get('/settings', need('settings.manage'), (req, res) => {
  const s = getSettings();
  const out = {};
  for (const k of SETTING_KEYS) out[k] = s[k];
  out.smtp_pass = '';
  out.smtp_pass_set = !!s.smtp_pass;
  res.json(out);
});

r.put('/settings', need('settings.manage'), (req, res) => {
  const b = req.body || {};
  const days = parseInt(b.reminder_days, 10);
  if (b.reminder_days !== undefined && !(days >= 1 && days <= 30)) throw fail(400, 'تعداد روز یادآوری باید بین ۱ تا ۳۰ باشد');
  if (b.calendar !== undefined && !['persian', 'gregory'].includes(b.calendar)) throw fail(400, 'تقویم نامعتبر است');
  db.transaction(() => {
    for (const k of SETTING_KEYS) {
      if (b[k] === undefined) continue;
      if (k === 'smtp_pass' && !b[k]) continue;
      const value = k === 'email_enabled' ? (b[k] ? '1' : '0') : str(k === 'smtp_pass' ? String(b[k]).replace(/\s+/g, '') : b[k]);
      setSetting(k, value);
    }
  })();
  res.json({ message: 'تنظیمات ذخیره شد', settings: publicSettings() });
});

r.post('/settings/test-email', need('settings.manage'), async (req, res) => {
  const s = getSettings();
  const to = str(req.body?.to) || s.smtp_user;
  if (!to) throw fail(400, 'ایمیل گیرنده را وارد کنید');
  await sendMail({ to, subject: 'آزمایش ایمیل', html: layout(s, 'آزمایش ایمیل', '<p>تنظیمات ایمیل درست کار می‌کند.</p>') })
    .catch((err) => { throw fail(502, `ارسال ناموفق بود: ${err.message}`); });
  res.json({ message: `ایمیل آزمایشی به ${to} ارسال شد` });
});

r.post('/send-plan', need('mail.send'), async (req, res) => {
  const member = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(req.body?.member_id));
  const title = str(req.body?.title);
  const content = String(req.body?.content ?? '').trim();
  if (!member) throw fail(404, 'عضو پیدا نشد');
  if (!member.email) throw fail(400, 'این عضو ایمیل ثبت‌شده ندارد');
  if (!title || !content) throw fail(400, 'عنوان و متن برنامه را وارد کنید');
  const s = getSettings();
  const body = `<p>${esc(member.first_name)} عزیز، سلام</p>
    <div style="background:#f4f4f5;padding:18px;border-radius:8px;white-space:pre-wrap">${esc(content)}</div>
    <p style="color:#71717a">با آرزوی موفقیت و سلامتی</p>`;
  await sendMail({ to: member.email, subject: title, html: layout(s, title, body) })
    .catch((err) => { throw fail(502, `ارسال ناموفق بود: ${err.message}`); });
  res.json({ message: `برنامه برای ${member.first_name} ${member.last_name} ارسال شد` });
});

r.get('/backup', need('settings.manage'), (req, res) => {
  const stamp = today();
  res.set({
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="gym-backup-${stamp}.db"`
  });
  res.send(db.serialize());
});

module.exports = r;