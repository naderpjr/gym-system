const jwt = require('jsonwebtoken');
const { db, jwtSecret } = require('./db');

const ROLES = {
  admin: ['*'],
  manager: [
    'members.view', 'members.edit', 'members.delete', 'members.renew',
    'attendance.view', 'attendance.manage',
    'payments.view', 'plans.manage', 'mail.send'
  ],
  receptionist: [
    'members.view', 'members.edit', 'members.renew',
    'attendance.view', 'attendance.manage',
    'payments.view'
  ],
  trainer: ['members.view', 'attendance.view', 'mail.send']
};

function permissionsOf(role) {
  return ROLES[role] || [];
}

function allows(user, permission) {
  const list = permissionsOf(user.role);
  return list.includes('*') || list.includes(permission);
}

function signToken(user) {
  return jwt.sign({ id: user.id }, jwtSecret(), { expiresIn: '12h' });
}

function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return res.status(401).json({ message: 'ابتدا وارد شوید' });
  try {
    const payload = jwt.verify(token, jwtSecret());
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.id);
    if (!user || !user.active) return res.status(401).json({ message: 'حساب کاربری غیرفعال است' });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ message: 'نشست شما منقضی شده است' });
  }
}

function need(permission) {
  return (req, res, next) => {
    if (!allows(req.user, permission)) return res.status(403).json({ message: 'شما اجازه انجام این کار را ندارید' });
    next();
  };
}

const attempts = new Map();

function limiter(req, res, next) {
  const key = req.ip;
  const now = Date.now();
  const entry = attempts.get(key);
  if (entry && now - entry.first > 15 * 60 * 1000) attempts.delete(key);
  const current = attempts.get(key) || { count: 0, first: now };
  if (current.count >= 10) {
    return res.status(429).json({ message: 'تلاش‌های ناموفق زیاد بود. چند دقیقه بعد دوباره امتحان کنید' });
  }
  current.count += 1;
  attempts.set(key, current);
  res.on('finish', () => {
    if (res.statusCode === 200) attempts.delete(key);
  });
  next();
}

module.exports = { ROLES, permissionsOf, allows, signToken, authenticate, need, limiter };