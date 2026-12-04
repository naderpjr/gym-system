require('dotenv').config();

const express = require('express');
const path = require('path');
const cron = require('node-cron');
require('./src/db');
const api = require('./src/api');
const { runReminders } = require('./src/mailer');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer'
  });
  next();
});
app.use(express.json({ limit: '200kb' }));
app.use('/api', api);
app.use(express.static(path.join(__dirname, 'public')));

app.use('/api', (req, res) => {
  res.status(404).json({ message: 'مسیر پیدا نشد' });
});

app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ message: status >= 500 ? 'خطای داخلی سرور' : err.message });
});

cron.schedule('0 9 * * *', () => {
  runReminders().catch((err) => console.error('Reminder job failed:', err.message));
});

app.listen(PORT, HOST, () => {
  console.log(`Gym system running on http://localhost:${PORT}`);
});