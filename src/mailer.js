const nodemailer = require('nodemailer');
const { db, getSettings, today, daysBetween } = require('./db');

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function createTransport(s) {
  if (!s.smtp_user || !s.smtp_pass) return null;
  const auth = { user: s.smtp_user, pass: s.smtp_pass };
  if (s.smtp_host) return nodemailer.createTransport({ host: s.smtp_host, port: 465, secure: true, auth });
  return nodemailer.createTransport({ service: 'gmail', auth });
}

function formatDate(iso, s) {
  const locale = s.calendar === 'persian' ? 'fa-AF-u-ca-persian' : 'en-GB';
  return new Date(`${iso}T00:00:00`).toLocaleDateString(locale);
}

function layout(s, title, body) {
  return `<div dir="rtl" style="background:#f4f4f5;padding:24px;font-family:Tahoma,Arial,sans-serif">
  <div style="max-width:600px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden">
    <div style="background:#141414;color:#c9a45c;padding:20px 28px;font-size:18px;font-weight:bold">${esc(s.gym_name)}</div>
    <div style="padding:28px;color:#27272a;line-height:1.9">
      <h2 style="margin:0 0 16px;font-size:20px">${esc(title)}</h2>
      ${body}
    </div>
    <div style="padding:16px 28px;background:#fafafa;color:#71717a;font-size:12px">${esc(s.gym_phone)} ${esc(s.gym_address)}</div>
  </div></div>`;
}

async function sendMail({ to, subject, html }) {
  const s = getSettings();
  const transport = createTransport(s);
  if (!transport) {
    const err = new Error('تنظیمات ایمیل کامل نیست. از بخش تنظیمات آن را وارد کنید');
    err.status = 400;
    throw err;
  }
  await transport.sendMail({ from: `"${s.gym_name}" <${s.smtp_user}>`, to, subject, html });
}

async function runReminders() {
  const s = getSettings();
  if (s.email_enabled !== '1') return;
  const limit = Number(s.reminder_days) || 3;
  const t = today();
  const members = db.prepare("SELECT * FROM members WHERE email != '' AND expiry_date >= ?").all(t);
  for (const m of members) {
    const left = daysBetween(t, m.expiry_date);
    if (![limit, 1, 0].includes(left)) continue;
    const message = left === 0 ? 'اشتراک شما امروز به پایان می‌رسد.' : `${left} روز دیگر اشتراک شما به پایان می‌رسد.`;
    const body = `<p>${esc(m.first_name)} عزیز، سلام</p>
      <p style="font-size:18px;font-weight:bold;color:#b45309">${message}</p>
      <p>تاریخ پایان: ${esc(formatDate(m.expiry_date, s))}</p>
      <p>برای ادامه تمرین، لطفاً اشتراک خود را تمدید کنید.</p>`;
    try {
      await sendMail({ to: m.email, subject: 'یادآوری تمدید اشتراک', html: layout(s, 'یادآوری تمدید اشتراک', body) });
    } catch (err) {
      console.error('Reminder failed for member', m.id, err.message);
    }
  }
}

module.exports = { esc, layout, sendMail, runReminders };