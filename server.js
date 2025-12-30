// server.js
require('dotenv').config();

const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const cron = require('node-cron');
const fs = require('fs').promises;
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'gym-secret-key-2024';

console.log('🔧 Settings:');
console.log('📧 EMAIL_USER:', process.env.EMAIL_USER ? '✅ was set' : '❌ was not set');
console.log('🔑 EMAIL_PASSWORD:', process.env.EMAIL_PASSWORD ? '✅ was set' : '❌ was not set');

app.use(express.json());
app.use(express.static('public'));

const DATA_FILE = path.join(__dirname, 'data.json');

// خواندن و نوشتن داده‌ها
async function readData() {
  try {
    const data = await fs.readFile(DATA_FILE, 'utf8');
    return JSON.parse(data);
  } catch (error) {
    return { users: [], members: [] };
  }
}

async function writeData(data) {
  await fs.writeFile(DATA_FILE, JSON.stringify(data, null, 2));
}

// تنظیم ایمیل
let transporter = null;
if (process.env.EMAIL_USER && process.env.EMAIL_PASSWORD) {
  transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASSWORD
    }
  });

  // تست اتصال ایمیل
  transporter.verify(function (error, success) {
    if (error) {
      console.log('❌ Email connection error:', error.message);
    } else {
      console.log('✅ Email Server is ready');
    }
  });
} else {
  console.log('⚠️ Email was not set, please check .env file');
}

// Middleware احراز هویت
function auth(req, res, next) {
  const token = req.headers['authorization']?.split(' ')[1];
  if (!token) return res.status(401).json({ message: 'Not Allowed to use.' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ message: 'Wrong Token' });
    req.user = user;
    next();
  });
}

// صفحه اصلی
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// API Routes
app.post('/api/register', async (req, res) => {
  try {
    const { username, password, email } = req.body;
    const data = await readData();

    if (data.users.find(u => u.username === username)) {
      return res.status(400).json({ message: 'Username exist.' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const newUser = {
      id: Date.now().toString(),
      username,
      email,
      password: hashedPassword,
      createdAt: new Date().toISOString()
    };

    data.users.push(newUser);
    await writeData(data);

    const token = jwt.sign({ id: newUser.id, username }, JWT_SECRET);
    res.json({ token, user: { id: newUser.id, username, email } });
  } catch (error) {
    res.status(500).json({ message: 'Error in Login' });
  }
});

app.post('/api/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    const data = await readData();

    const user = data.users.find(u => u.username === username);
    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ message: 'Wrong password or email' });
    }

    const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET);
    res.json({ token, user: { id: user.id, username: user.username, email: user.email } });
  } catch (error) {
    res.status(500).json({ message: 'Error in login' });
  }
});

app.get('/api/stats', auth, async (req, res) => {
  try {
    const data = await readData();
    const userMembers = data.members.filter(m => m.userId === req.user.id);

    const now = new Date();
    const threeDaysLater = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);

    const expiringMembers = userMembers.filter(m => {
      const expiry = new Date(m.expiryDate);
      return expiry > now && expiry <= threeDaysLater;
    });

    const activeMembers = userMembers.filter(m => new Date(m.expiryDate) > now).length;

    res.json({
      total: userMembers.length,
      active: activeMembers,
      expiring: expiringMembers.length,
      recent: userMembers.slice(-5).reverse()
    });
  } catch (error) {
    res.status(500).json({ message: 'Error in receiving stats' });
  }
});

app.get('/api/members', auth, async (req, res) => {
  try {
    const data = await readData();
    const members = data.members.filter(m => m.userId === req.user.id);
    res.json(members);
  } catch (error) {
    res.status(500).json({ message: 'Error in fetching members' });
  }
});

app.post('/api/members', auth, async (req, res) => {
  try {
    const { firstName, lastName, email, phone, monthlyFee, startDate } = req.body;
    const data = await readData();

    console.log("data.members: ", data.members);

    const start = new Date(startDate);
    const expiry = new Date(start);
    expiry.setMonth(expiry.getMonth() + 1);

    const newMember = {
      id: Date.now().toString(),
      userId: req.user.id,
      firstName,
      lastName,
      email,
      phone,
      monthlyFee,
      startDate,
      expiryDate: expiry.toISOString(),
      createdAt: new Date().toISOString()
    };

    data.members.push(newMember);
    await writeData(data);
    res.json(newMember);
  } catch (error) {
    res.status(500).json({ message: 'Error in adding member' });
  }
});

app.delete('/api/members/:id', auth, async (req, res) => {
  try {
    const data = await readData();
    data.members = data.members.filter(m => !(m.id === req.params.id && m.userId === req.user.id));
    await writeData(data);
    res.json({ message: 'Member deleted' });
  } catch (error) {
    res.status(500).json({ message: 'Error in deleting member' });
  }
});

app.post('/api/send-plan', auth, async (req, res) => {
  try {
    if (!transporter) {
      return res.status(400).json({ message: 'Set Email and check env file.' });
    }

    const { memberId, title, content } = req.body;
    const data = await readData();

    const member = data.members.find(m => m.id === memberId && m.userId === req.user.id);
    if (!member) {
      return res.status(404).json({ message: 'Members not found' });
    }

    console.log('📧 Sending Email to:', member.email);

    const mailOptions = {
      from: process.env.EMAIL_USER,
      to: member.email,
      subject: title,
      html: `
        <div dir="rtl" style="font-family: Tahoma, Arial; padding: 20px; background: #f9fafb;">
          <div style="max-width: 600px; margin: 0 auto; background: white; border-radius: 10px; padding: 30px; box-shadow: 0 2px 10px rgba(0,0,0,0.1);">
            <h2 style="color: #4f46e5; border-bottom: 3px solid #4f46e5; padding-bottom: 10px;">${title}</h2>
            <p style="font-size: 16px; color: #374151;">سلام ${member.firstName} عزیز،</p>
            <div style="background: #f3f4f6; padding: 20px; border-radius: 8px; margin: 20px 0; line-height: 1.8; white-space: pre-wrap;">
${content}
            </div>
            <p style="color: #6b7280; margin-top: 30px;">با آرزوی موفقیت و سلامتی</p>
          </div>
        </div>
      `
    };

    await transporter.sendMail(mailOptions);
    console.log('✅ Email was sent successfully');
    res.json({ message: 'The practice guide was sent successfully' });
  } catch (error) {
    console.error('❌ Error in sending email:', error);
    res.status(500).json({ message: 'Error in sending email: ' + error.message });
  }
});

// Cron job برای یادآوری
if (transporter) {
  cron.schedule('0 9 * * *', async () => {
    try {
      const data = await readData();
      const now = new Date();
      const threeDaysLater = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);

      for (const member of data.members) {
        const expiry = new Date(member.expiryDate);

        if (expiry > now && expiry <= threeDaysLater) {
          const daysLeft = Math.ceil((expiry - now) / (1000 * 60 * 60 * 24));

          await transporter.sendMail({
            from: process.env.EMAIL_USER,
            to: member.email,
            subject: '⏰ یادآوری تمدید اشتراک باشگاه',
            html: `
              <div dir="rtl" style="font-family: Tahoma, Arial; padding: 20px;">
                <h2 style="color: #f59e0b;">⏰ یادآوری تمدید اشتراک</h2>
                <p>سلام ${member.firstName} عزیز،</p>
                <p style="font-size: 18px; color: #dc2626; font-weight: bold;">${daysLeft} روز دیگر اشتراک شما به پایان می‌رسد.</p>
                <p>تاریخ انقضا: ${new Date(member.expiryDate).toLocaleDateString('fa-IR')}</p>
                <p>لطفاً برای تمدید اشتراک خود اقدام فرمایید.</p>
              </div>
            `
          });
        }
      }
    } catch (error) {
      console.error('Error in sending the expiry warning:', error);
    }
  });
}

app.get('/api/ping', (req, res) => {
  const now = new Date();

  console.log('🟢 Ping received:', now.toISOString());

  res.json({
    status: 'ok',
    message: 'Server is alive',
    time: now.toISOString(),
    uptime: process.uptime() // ثانیه
  });
});


app.listen(PORT, () => {
  console.log(`✅ Server is running on: http://localhost:${PORT}`);
  console.log(`📧 Email: ${transporter ? 'Active' : 'Deactive'}`);
});