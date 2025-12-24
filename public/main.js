
let token = localStorage.getItem('token');
let members = [];

// تبدیل تاریخ میلادی به شمسی
function toShamsi(date) {
    const d = new Date(date);
    const options = { year: 'numeric', month: '2-digit', day: '2-digit' };
    return d.toLocaleDateString('fa-IR', options);
}

// تبدیل تاریخ شمسی به میلادی (تقریبی)
function getCurrentShamsiDate() {
    const now = new Date();
    return now.toISOString().split('T')[0];
}

// نمایش بخش‌ها
function showSection(section) {
    document.querySelectorAll('.content-section').forEach(s => s.classList.remove('active'));
    document.querySelectorAll('.btn-nav').forEach(b => b.classList.remove('active'));

    if (section === 'stats') {
        document.getElementById('statsSection').classList.add('active');
        event.target.classList.add('active');
        loadStats();
    } else if (section === 'members') {
        document.getElementById('membersSection').classList.add('active');
        event.target.classList.add('active');
        loadMembers();
    } else if (section === 'addMember') {
        document.getElementById('addMemberSection').classList.add('active');
        event.target.classList.add('active');
        document.getElementById('startDate').value = new Date().toISOString().split('T')[0];
    } else if (section === 'sendPlan') {
        document.getElementById('sendPlanSection').classList.add('active');
        event.target.classList.add('active');
        loadMembersForPlan();
    }
}

// نمایش فرم ثبت نام
function showRegister() {
    document.getElementById('loginForm').style.display = 'none';
    document.getElementById('registerForm').style.display = 'block';
}

function showLogin() {
    document.getElementById('loginForm').style.display = 'block';
    document.getElementById('registerForm').style.display = 'none';
}

// ثبت نام
// async function register() {
//     const username = document.getElementById('regUsername').value;
//     const email = document.getElementById('regEmail').value;
//     const password = document.getElementById('regPassword').value;

//     try {
//         const res = await fetch('/api/register', {
//             method: 'POST',
//             headers: { 'Content-Type': 'application/json' },
//             body: JSON.stringify({ username, email, password })
//         });

//         const data = await res.json();

//         if (res.ok) {
//             showAlert('authAlert', 'ثبت نام موفقیت‌آمیز بود! در حال ورود...', 'success');
//             setTimeout(() => {
//                 token = data.token;
//                 localStorage.setItem('token', token);
//                 showDashboard();
//             }, 1500);
//         } else {
//             showAlert('authAlert', data.message, 'error');
//         }
//     } catch (error) {
//         showAlert('authAlert', 'خطا در ارتباط با سرور', 'error');
//     }
// }

// ورود
async function login() {
    const username = document.getElementById('loginUsername').value;
    const password = document.getElementById('loginPassword').value;

    try {
        const res = await fetch('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });

        const data = await res.json();

        if (res.ok) {
            token = data.token;
            localStorage.setItem('token', token);
            showDashboard();
        } else {
            showAlert('authAlert', data.message, 'error');
        }
    } catch (error) {
        showAlert('authAlert', 'خطا در ارتباط با سرور', 'error');
    }
}

// خروج
function logout() {
    localStorage.removeItem('token');
    token = null;
    document.getElementById('loginPage').style.display = 'flex';
    document.getElementById('dashboard').style.display = 'none';
}

// نمایش داشبورد
function showDashboard() {
    document.getElementById('loginPage').style.display = 'none';
    document.getElementById('dashboard').style.display = 'block';
    loadStats();
}

// بارگذاری آمار
async function loadStats() {
    try {
        const res = await fetch('/api/stats', {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        const data = await res.json();

        document.getElementById('totalMembers').textContent = data.total;
        document.getElementById('activeMembers').textContent = data.active;
        document.getElementById('expiringMembers').textContent = data.expiring;

        const recentDiv = document.getElementById('recentMembers');
        if (data.recent.length === 0) {
            recentDiv.innerHTML = '<div class="empty-state"><div class="empty-state-icon">📋</div><p>هنوز عضوی ثبت نشده است</p></div>';
        } else {
            recentDiv.innerHTML = data.recent.map(m => `
                        <div style="display: flex; justify-content: space-between; padding: 15px; background: #1a1a1a; border-radius: 10px; margin-bottom: 10px;">
                            <div>
                                <strong>${m.firstName} ${m.lastName}</strong>
                                <div style="color: #6b7280; font-size: 13px; margin-top: 5px;">${m.email}</div>
                            </div>
                            <div style="color: #bdbdbdff; font-size: 13px;">${toShamsi(m.startDate)}</div>
                        </div>
                    `).join('');
        }
    } catch (error) {
        console.error('خطا در بارگذاری آمار:', error);
    }
}

// تعداد روز تا انقضا
function daysToExpire(expiryDate) {
    const today = new Date();
    const expiry = new Date(expiryDate);
    const diffTime = expiry - today;
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
}


// بارگذاری اعضا
async function loadMembers() {
    try {
        const res = await fetch('/api/members', {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        members = await res.json();

        const tableDiv = document.getElementById('membersTable');
        if (members.length === 0) {
            tableDiv.innerHTML = '<div class="empty-state"><div class="empty-state-icon">👥</div><p>هنوز عضوی ثبت نشده است</p></div>';
        } else {

        tableDiv.innerHTML = `
        <div id="membersAlert"></div>
        <table>
            <thead>
                <tr>
                    <th>نام</th>
                    <th>ایمیل</th>
                    <th>تلفن</th>
                    <th>هزینه ماهانه</th>
                    <th>تاریخ شروع</th>
                    <th>تاریخ انقضا</th>
                    <th>وضعیت</th>
                    <th>عملیات</th>
                </tr>
            </thead>
            <tbody>
                ${members.map(m => {
                    const daysLeft = daysToExpire(m.expiryDate);
                    const isExpired = daysLeft < 0;
                    const isExpiringSoon = daysLeft >= 0 && daysLeft <= 5;

                    let rowStyle = '';
                    if (isExpired) rowStyle = 'border:2px solid #ef4444;';
                    else if (isExpiringSoon) rowStyle = 'border:2px solid #facc15;';

                    return `
                    <tr style="${rowStyle}">
                        <td>${m.firstName} ${m.lastName}</td>
                        <td>${m.email}</td>
                        <td>${m.phone}</td>
                        <td>${m.monthlyFee} AFN</td>
                        <td>${toShamsi(m.startDate)}</td>
                        <td>${toShamsi(m.expiryDate)}</td>
                        <td>
                            ${isExpired
                                ? '<span class="badge badge-danger">منقضی</span>'
                                : isExpiringSoon
                                    ? '<span class="badge badge-warning">نزدیک انقضا</span>'
                                    : '<span class="badge badge-success">فعال</span>'}
                        </td>
                        <td>
                            <button class="action-btn btn-delete" onclick="deleteMember('${m.id}')">حذف</button>
                        </td>
                    </tr>`;
                }).join('')}
            </tbody>
        </table>
        `;
        }
    } catch (error) {
        console.error('خطا در بارگذاری اعضا:', error);
    }
    const expiringMembers = members.filter(m => {
        const daysLeft = daysToExpire(m.expiryDate);
        return daysLeft >= 0 && daysLeft <= 5;
    });

    if (expiringMembers.length > 0) {
        showAlert(
            'membersAlert',
            `⚠️ ${expiringMembers.length} عضو کمتر از ۵ روز تا پایان اشتراک دارند`,
            'error'
        );
    }
}

// افزودن عضو
async function addMember() {
    const member = {
        firstName: document.getElementById('firstName').value,
        lastName: document.getElementById('lastName').value,
        email: document.getElementById('email').value,
        phone: document.getElementById('phone').value,
        monthlyFee: document.getElementById('monthlyFee').value,
        startDate: document.getElementById('startDate').value
    };

    try {
        const res = await fetch('/api/members', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify(member)
        });

        if (res.ok) {
            showAlert('addMemberAlert', 'عضو با موفقیت اضافه شد!', 'success');
            document.getElementById('firstName').value = '';
            document.getElementById('lastName').value = '';
            document.getElementById('email').value = '';
            document.getElementById('phone').value = '';
            document.getElementById('monthlyFee').value = '';
            loadStats();
        } else {
            showAlert('addMemberAlert', 'خطا در افزودن عضو', 'error');
        }
    } catch (error) {
        showAlert('addMemberAlert', 'خطا در ارتباط با سرور', 'error');
    }
}

// حذف عضو
async function deleteMember(id) {
    if (!confirm('آیا از حذف این عضو مطمئن هستید؟')) return;

    try {
        const res = await fetch(`/api/members/${id}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (res.ok) {
            loadMembers();
            loadStats();
        }
    } catch (error) {
        alert('خطا در حذف عضو');
    }
}

// بارگذاری اعضا برای ارسال برنامه
async function loadMembersForPlan() {
    try {
        const res = await fetch('/api/members', {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        const members = await res.json();
        const select = document.getElementById('planMember');
        select.innerHTML = '<option value="">انتخاب کنید...</option>' +
            members.map(m => `<option value="${m.id}">${m.firstName} ${m.lastName}</option>`).join('');
    } catch (error) {
        console.error('خطا در بارگذاری اعضا:', error);
    }

}

// ارسال برنامه
async function sendPlan() {
    const memberId = document.getElementById('planMember').value;
    const title = document.getElementById('planTitle').value;
    const content = document.getElementById('planContent').value;

    if (!memberId || !title || !content) {
        showAlert('planAlert', 'لطفاً تمام فیلدها را پر کنید', 'error');
        return;
    }

    try {
        const res = await fetch('/api/send-plan', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ memberId, title, content })
        });

        const data = await res.json();

        if (res.ok) {
            showAlert('planAlert', 'برنامه با موفقیت ارسال شد!', 'success');
            document.getElementById('planTitle').value = '';
            document.getElementById('planContent').value = '';
        } else {
            showAlert('planAlert', data.message, 'error');
        }
    } catch (error) {
        showAlert('planAlert', 'خطا در ارسال برنامه', 'error');
    }
}

// نمایش پیام
function showAlert(elementId, message, type) {
    const alert = document.getElementById(elementId);
    alert.innerHTML = `<div class="alert alert-${type}">${message}</div>`;
    setTimeout(() => alert.innerHTML = '', 5000);
}

// بررسی ورود در بارگذاری صفحه
if (token) {
    showDashboard();
}

// تاریخ پیش‌فرض
document.getElementById('startDate').value = new Date().toISOString().split('T')[0];