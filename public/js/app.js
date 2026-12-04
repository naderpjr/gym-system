const S = { token: localStorage.getItem('gym_token'), user: null, settings: {}, plans: [] };

const ROLE_LABELS = { admin: 'مدیر کل', manager: 'مدیر', receptionist: 'پذیرش', trainer: 'مربی' };
const STATUS_LABELS = { active: 'فعال', expiring: 'نزدیک انقضا', expired: 'منقضی' };

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const can = (p) => !!S.user && (S.user.permissions.includes('*') || S.user.permissions.includes(p));
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const money = (n) => `${Number(n || 0).toLocaleString('fa-AF')} ${S.settings.currency || ''}`.trim();
const dateLocale = () => (S.settings.calendar === 'persian' ? 'fa-AF-u-ca-persian' : 'en-GB');
const fmtDate = (iso) => (iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString(dateLocale()) : '');
const fmtMonth = (iso) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString(dateLocale(), { month: 'long' });
const fullName = (m) => `${m.first_name} ${m.last_name}`;

async function api(path, { method = 'GET', body, raw } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: `Bearer ${S.token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (raw && res.ok) return res;
  const data = await res.json().catch(() => null);
  if (res.status === 401 && path !== '/auth/login') {
    logout();
    throw new Error(data?.message || 'نشست شما منقضی شده است');
  }
  if (!res.ok) throw new Error(data?.message || 'خطای ناشناخته');
  return data;
}

function toast(message, type = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${type === 'error' ? 'error' : ''}`;
  el.textContent = message;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

function openModal({ title, body, submit = 'ذخیره', onSubmit, closable = true }) {
  const el = document.createElement('div');
  el.className = 'overlay';
  el.innerHTML = `<form class="modal" novalidate>
    <header><h3>${esc(title)}</h3>${closable ? '<button type="button" class="icon" data-close aria-label="بستن">×</button>' : ''}</header>
    <div class="modal-body">${body}</div>
    <footer>${closable ? '<button type="button" class="btn ghost" data-close>انصراف</button>' : ''}<button class="btn primary">${esc(submit)}</button></footer>
  </form>`;
  const close = () => el.remove();
  el.addEventListener('mousedown', (e) => {
    if (closable && e.target === el) close();
  });
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) close();
  });
  const form = $('form', el);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    const btn = $('footer .primary', el);
    btn.disabled = true;
    try {
      const data = Object.fromEntries(new FormData(form));
      form.querySelectorAll('input[type=checkbox]').forEach((c) => { data[c.name] = c.checked; });
      await onSubmit(data, close);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });
  document.body.appendChild(el);
  const first = $('input:not([type=checkbox]), select, textarea', el);
  if (first) first.focus();
  return { el, close };
}

function field(f, values = {}) {
  const val = values[f.name] ?? f.value ?? '';
  const attrs = `name="${f.name}"${f.required ? ' required' : ''}${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ''}`;
  if (f.type === 'checkbox') {
    return `<label class="check"><input type="checkbox" name="${f.name}"${val ? ' checked' : ''}> ${esc(f.label)}</label>`;
  }
  let control;
  if (f.type === 'select') {
    control = `<select ${attrs}>${f.options.map(([k, l]) => `<option value="${esc(k)}"${String(k) === String(val) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  } else if (f.type === 'textarea') {
    control = `<textarea ${attrs} rows="${f.rows || 4}">${esc(val)}</textarea>`;
  } else {
    const extra = `${f.min !== undefined ? ` min="${f.min}"` : ''}${f.max !== undefined ? ` max="${f.max}"` : ''}${f.step ? ` step="${f.step}"` : ''}${f.minlength ? ` minlength="${f.minlength}"` : ''}${f.dir ? ` dir="${f.dir}"` : ''}`;
    control = `<input type="${f.type || 'text'}" ${attrs} value="${esc(val)}"${extra}>`;
  }
  return `<div class="field${f.full ? ' full' : ''}"><label>${esc(f.label)}</label>${control}</div>`;
}

const fields = (list, values) => `<div class="grid">${list.map((f) => field(f, values)).join('')}</div>`;

function planOptions(withEmpty = true) {
  const active = S.plans.filter((p) => p.active);
  return [...(withEmpty ? [['', 'بدون پلن']] : []), ...active.map((p) => [p.id, `${p.name} - ${money(p.price)}`])];
}

function confirmDialog(message, onConfirm, label = 'حذف') {
  openModal({
    title: 'تأیید',
    body: `<p class="note" style="font-size:14px;color:var(--text)">${esc(message)}</p>`,
    submit: label,
    onSubmit: async (_, close) => {
      await onConfirm();
      close();
    }
  });
}

function memberRow(m) {
  const left = m.days_left;
  const note = left < 0 ? `${Math.abs(left).toLocaleString('fa-AF')} روز گذشته` : left === 0 ? 'امروز' : `${left.toLocaleString('fa-AF')} روز مانده`;
  return `<tr data-id="${m.id}">
    <td>${esc(fullName(m))}<span class="sub">${esc(m.phone)}</span></td>
    <td>${esc(m.email) || '-'}</td>
    <td>${esc(m.plan_name) || '-'}</td>
    <td>${fmtDate(m.expiry_date)}<span class="sub">${note}</span></td>
    <td><span class="badge ${m.status}">${STATUS_LABELS[m.status]}</span></td>
    <td><div class="actions">
      ${can('members.renew') ? '<button class="btn sm" data-act="renew">تمدید</button>' : ''}
      ${can('attendance.manage') ? '<button class="btn sm" data-act="checkin">حضور</button>' : ''}
      ${can('members.edit') ? '<button class="btn sm ghost" data-act="edit">ویرایش</button>' : ''}
      ${can('members.delete') ? '<button class="btn sm ghost danger" data-act="delete">حذف</button>' : ''}
    </div></td>
  </tr>`;
}

function memberFields(creating) {
  return [
    { name: 'first_name', label: 'نام', required: true },
    { name: 'last_name', label: 'نام خانوادگی', required: true },
    { name: 'phone', label: 'شماره تلفن', type: 'tel', dir: 'ltr' },
    { name: 'email', label: 'ایمیل', type: 'email', dir: 'ltr' },
    { name: 'plan_id', label: 'پلن', type: 'select', options: planOptions() },
    { name: 'monthly_fee', label: 'مبلغ', type: 'number', min: 0, step: 'any' },
    { name: 'start_date', label: 'تاریخ شروع', type: 'date', value: today(), required: true },
    ...(creating ? [] : [{ name: 'expiry_date', label: 'تاریخ پایان', type: 'date', required: true }]),
    { name: 'notes', label: 'یادداشت', type: 'textarea', rows: 2, full: true },
    ...(creating ? [{ name: 'paid', label: 'پرداخت را همین حالا ثبت کن', type: 'checkbox', value: true }] : [])
  ];
}

function bindPlanFee(el) {
  const plan = $('[name=plan_id]', el);
  const fee = $('[name=monthly_fee]', el);
  plan.addEventListener('change', () => {
    const p = S.plans.find((x) => String(x.id) === plan.value);
    if (p) fee.value = p.price;
  });
}

function openMemberForm(member, done) {
  const creating = !member;
  const { el } = openModal({
    title: creating ? 'عضو جدید' : 'ویرایش عضو',
    body: fields(memberFields(creating), member || {}),
    onSubmit: async (data, close) => {
      await api(creating ? '/members' : `/members/${member.id}`, { method: creating ? 'POST' : 'PUT', body: data });
      close();
      toast(creating ? 'عضو اضافه شد' : 'تغییرات ذخیره شد');
      done();
    }
  });
  bindPlanFee(el);
}

function openRenew(member, done) {
  const { el } = openModal({
    title: `تمدید اشتراک: ${fullName(member)}`,
    submit: 'تمدید و ثبت پرداخت',
    body: `<p class="note">اشتراک فعلی تا ${fmtDate(member.expiry_date)} است. اگر منقضی شده باشد، تمدید از امروز حساب می‌شود.</p>` +
      fields([
        { name: 'plan_id', label: 'پلن', type: 'select', options: planOptions(), value: member.plan_id || '' },
        { name: 'months', label: 'تعداد ماه (اگر پلن انتخاب نشده)', type: 'number', min: 1, value: 1 },
        { name: 'amount', label: 'مبلغ دریافتی', type: 'number', min: 0, step: 'any', placeholder: 'خالی بگذارید تا خودکار حساب شود' },
        { name: 'note', label: 'یادداشت', full: true }
      ]),
    onSubmit: async (data, close) => {
      await api(`/members/${member.id}/renew`, { method: 'POST', body: data });
      close();
      toast('اشتراک تمدید شد');
      done();
    }
  });
  $('[name=plan_id]', el).addEventListener('change', (e) => {
    const p = S.plans.find((x) => String(x.id) === e.target.value);
    if (p) $('[name=months]', el).value = p.months;
  });
}

function memberActions(container, getMember, done) {
  container.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const m = getMember(Number(btn.closest('tr').dataset.id));
    if (!m) return;
    const act = btn.dataset.act;
    if (act === 'edit') openMemberForm(m, done);
    if (act === 'renew') openRenew(m, done);
    if (act === 'delete') confirmDialog(`${fullName(m)} و همه سوابق او حذف شود؟`, async () => { await api(`/members/${m.id}`, { method: 'DELETE' }); toast('عضو حذف شد'); done(); });
    if (act === 'checkin') {
      try {
        await api(`/members/${m.id}/checkin`, { method: 'POST' });
        toast(`حضور ${fullName(m)} ثبت شد`);
      } catch (err) {
        toast(err.message, 'error');
      }
    }
  });
}

const VIEWS = {
  dashboard: {
    title: 'داشبورد',
    async render(view) {
      const d = await api('/dashboard');
      const max = d.revenue_series ? Math.max(...d.revenue_series.map((x) => x.total), 1) : 1;
      view.innerHTML = `
        <div class="stats">
          <div class="stat"><span>کل اعضا</span><strong>${d.total.toLocaleString('fa-AF')}</strong></div>
          <div class="stat gold"><span>اشتراک فعال</span><strong>${d.active.toLocaleString('fa-AF')}</strong></div>
          <div class="stat warn"><span>نزدیک انقضا</span><strong>${d.expiring.toLocaleString('fa-AF')}</strong></div>
          <div class="stat bad"><span>منقضی‌شده</span><strong>${d.expired.toLocaleString('fa-AF')}</strong></div>
          <div class="stat"><span>حضور امروز</span><strong>${d.checkins_today.toLocaleString('fa-AF')}</strong></div>
          ${d.revenue_month !== null ? `<div class="stat gold"><span>درآمد این ماه</span><strong style="font-size:22px">${money(d.revenue_month)}</strong></div>` : ''}
        </div>
        <div class="cols">
          ${d.revenue_series ? `<div class="card"><h3>درآمد شش ماه اخیر</h3><div class="bars">${d.revenue_series.map((x) => `
            <div class="bar"><em>${x.total ? Number(x.total).toLocaleString('fa-AF') : ''}</em><i style="height:${Math.round((x.total / max) * 100)}%"></i><small>${fmtMonth(x.date)}</small></div>`).join('')}</div></div>` : ''}
          <div class="card"><h3>اشتراک‌های در حال پایان</h3>
            ${d.expiring_list.length ? d.expiring_list.map((m) => `<div class="list-row"><div>${esc(fullName(m))}<small>${esc(m.phone)}</small></div><span class="badge expiring">${m.days_left === 0 ? 'امروز' : `${m.days_left.toLocaleString('fa-AF')} روز`}</span></div>`).join('') : '<div class="empty">اشتراکی در حال پایان نیست</div>'}
          </div>
        </div>
        <div class="card"><h3>آخرین اعضا</h3>
          ${d.recent.length ? d.recent.map((m) => `<div class="list-row"><div>${esc(fullName(m))}<small>${esc(m.email) || esc(m.phone)}</small></div><span>${fmtDate(m.start_date)}</span></div>`).join('') : '<div class="empty">هنوز عضوی ثبت نشده است</div>'}
        </div>`;
    }
  },

  members: {
    title: 'اعضا',
    perm: 'members.view',
    async render(view) {
      let rows = [];
      view.innerHTML = `
        <div class="toolbar">
          <input id="q" type="search" placeholder="جستجوی نام، تلفن یا ایمیل">
          <select id="st"><option value="">همه وضعیت‌ها</option><option value="active">فعال</option><option value="expiring">نزدیک انقضا</option><option value="expired">منقضی</option></select>
          <span class="grow"></span>
          ${can('members.edit') ? '<button class="btn primary" id="add">عضو جدید</button>' : ''}
        </div>
        <div class="table-wrap"><table><thead><tr><th>نام</th><th>ایمیل</th><th>پلن</th><th>پایان اشتراک</th><th>وضعیت</th><th></th></tr></thead><tbody id="rows"></tbody></table></div>`;
      const body = $('#rows', view);
      const load = async () => {
        rows = await api(`/members?q=${encodeURIComponent($('#q', view).value)}&status=${$('#st', view).value}`);
        body.innerHTML = rows.length ? rows.map(memberRow).join('') : '<tr><td colspan="6"><div class="empty">عضوی پیدا نشد</div></td></tr>';
      };
      let timer;
      $('#q', view).addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
      $('#st', view).addEventListener('change', load);
      const add = $('#add', view);
      if (add) add.addEventListener('click', () => openMemberForm(null, load));
      memberActions(body, (id) => rows.find((m) => m.id === id), load);
      await load();
    }
  },

  attendance: {
    title: 'حضور و غیاب',
    perm: 'attendance.view',
    async render(view) {
      view.innerHTML = `
        <div class="toolbar">
          <input id="day" type="date" value="${today()}">
          <span class="grow"></span>
          ${can('attendance.manage') ? '<select id="who"></select><button class="btn primary" id="checkin">ثبت حضور</button>' : ''}
        </div>
        <div class="table-wrap"><table><thead><tr><th>عضو</th><th>ساعت</th><th>پایان اشتراک</th><th></th></tr></thead><tbody id="rows"></tbody></table></div>`;
      const body = $('#rows', view);
      const load = async () => {
        const d = await api(`/attendance?date=${$('#day', view).value}`);
        body.innerHTML = d.rows.length ? d.rows.map((a) => `<tr data-id="${a.id}"><td>${esc(a.first_name)} ${esc(a.last_name)}<span class="sub">${esc(a.phone)}</span></td><td>${a.checked_in_at.slice(11)}</td><td>${fmtDate(a.expiry_date)}</td><td>${can('attendance.manage') ? '<button class="btn sm ghost danger" data-del>حذف</button>' : ''}</td></tr>`).join('') : '<tr><td colspan="4"><div class="empty">حضوری ثبت نشده است</div></td></tr>';
      };
      $('#day', view).addEventListener('change', load);
      body.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-del]');
        if (!btn) return;
        confirmDialog('این ثبت حضور حذف شود؟', async () => { await api(`/attendance/${btn.closest('tr').dataset.id}`, { method: 'DELETE' }); load(); });
      });
      if (can('attendance.manage')) {
        const members = await api('/members?status=');
        $('#who', view).innerHTML = '<option value="">انتخاب عضو</option>' + members.filter((m) => m.status !== 'expired').map((m) => `<option value="${m.id}">${esc(fullName(m))} - ${esc(m.phone)}</option>`).join('');
        $('#checkin', view).addEventListener('click', async () => {
          const id = $('#who', view).value;
          if (!id) return toast('یک عضو انتخاب کنید', 'error');
          try {
            await api(`/members/${id}/checkin`, { method: 'POST' });
            toast('حضور ثبت شد');
            $('#day', view).value = today();
            load();
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      }
      await load();
    }
  },

  payments: {
    title: 'پرداخت‌ها',
    perm: 'payments.view',
    async render(view) {
      view.innerHTML = `
        <div class="toolbar">
          <input id="month" type="month" value="${today().slice(0, 7)}">
          <span class="grow"></span>
          <span class="total">جمع ماه: <strong id="total"></strong></span>
        </div>
        <div class="table-wrap"><table><thead><tr><th>تاریخ</th><th>عضو</th><th>مبلغ</th><th>مدت</th><th>ثبت‌کننده</th><th>یادداشت</th></tr></thead><tbody id="rows"></tbody></table></div>`;
      const load = async () => {
        const d = await api(`/payments?month=${$('#month', view).value}`);
        $('#total', view).textContent = money(d.total);
        $('#rows', view).innerHTML = d.rows.length ? d.rows.map((p) => `<tr><td>${fmtDate(p.paid_at)}</td><td>${esc(p.first_name)} ${esc(p.last_name)}</td><td>${money(p.amount)}</td><td>${p.months.toLocaleString('fa-AF')} ماه</td><td>${esc(p.user_name || p.username || '-')}</td><td>${esc(p.note) || '-'}</td></tr>`).join('') : '<tr><td colspan="6"><div class="empty">پرداختی در این ماه ثبت نشده است</div></td></tr>';
      };
      $('#month', view).addEventListener('change', load);
      await load();
    }
  },

  plans: {
    title: 'پلن‌های اشتراک',
    perm: 'plans.manage',
    async render(view) {
      const load = async () => {
        S.plans = await api('/plans');
        $('#rows', view).innerHTML = S.plans.length ? S.plans.map((p) => `<tr data-id="${p.id}"><td>${esc(p.name)}</td><td>${p.months.toLocaleString('fa-AF')} ماه</td><td>${money(p.price)}</td><td><span class="badge ${p.active ? 'active' : 'off'}">${p.active ? 'فعال' : 'غیرفعال'}</span></td><td><div class="actions"><button class="btn sm ghost" data-act="edit">ویرایش</button><button class="btn sm ghost danger" data-act="delete">حذف</button></div></td></tr>`).join('') : '<tr><td colspan="5"><div class="empty">پلنی تعریف نشده است. اولین پلن را بسازید</div></td></tr>';
      };
      const form = (plan) => {
        const creating = !plan;
        openModal({
          title: creating ? 'پلن جدید' : 'ویرایش پلن',
          body: fields([
            { name: 'name', label: 'نام پلن', required: true, full: true },
            { name: 'months', label: 'مدت (ماه)', type: 'number', min: 1, max: 60, value: 1, required: true },
            { name: 'price', label: 'قیمت', type: 'number', min: 0, step: 'any', required: true },
            { name: 'active', label: 'فعال باشد', type: 'checkbox', value: creating ? true : !!plan.active }
          ], plan || {}),
          onSubmit: async (data, close) => {
            await api(creating ? '/plans' : `/plans/${plan.id}`, { method: creating ? 'POST' : 'PUT', body: data });
            close();
            toast('ذخیره شد');
            load();
          }
        });
      };
      view.innerHTML = `<div class="toolbar"><span class="grow"></span><button class="btn primary" id="add">پلن جدید</button></div>
        <div class="table-wrap"><table><thead><tr><th>نام</th><th>مدت</th><th>قیمت</th><th>وضعیت</th><th></th></tr></thead><tbody id="rows"></tbody></table></div>`;
      $('#add', view).addEventListener('click', () => form(null));
      $('#rows', view).addEventListener('click', (e) => {
        const btn = e.target.closest('[data-act]');
        if (!btn) return;
        const plan = S.plans.find((p) => p.id === Number(btn.closest('tr').dataset.id));
        if (btn.dataset.act === 'edit') form(plan);
        else confirmDialog(`پلن «${plan.name}» حذف شود؟ اعضای قبلی بدون پلن می‌مانند.`, async () => { await api(`/plans/${plan.id}`, { method: 'DELETE' }); toast('پلن حذف شد'); load(); });
      });
      await load();
    }
  },

  mail: {
    title: 'ارسال برنامه',
    perm: 'mail.send',
    async render(view) {
      const members = (await api('/members')).filter((m) => m.email);
      view.innerHTML = `<form class="card settings" id="f" novalidate>
        ${fields([
          { name: 'member_id', label: 'عضو', type: 'select', full: true, required: true, options: [['', 'انتخاب عضو'], ...members.map((m) => [m.id, `${fullName(m)} - ${m.email}`])] },
          { name: 'title', label: 'عنوان', full: true, required: true, placeholder: 'برنامه تمرینی هفته اول' },
          { name: 'content', label: 'متن برنامه', type: 'textarea', rows: 10, full: true, required: true, placeholder: 'شنبه: سینه و سه‌سر\nیکشنبه: پشت و دوسر' }
        ])}
        <div><button class="btn primary">ارسال به ایمیل عضو</button></div>
      </form>`;
      const f = $('#f', view);
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!f.reportValidity()) return;
        const btn = $('button', f);
        btn.disabled = true;
        try {
          const r = await api('/send-plan', { method: 'POST', body: Object.fromEntries(new FormData(f)) });
          toast(r.message);
          f.reset();
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      });
    }
  },

  users: {
    title: 'کاربران و نقش‌ها',
    perm: 'users.manage',
    async render(view) {
      let users = [];
      const roleOptions = Object.entries(ROLE_LABELS);
      const load = async () => {
        users = await api('/users');
        $('#rows', view).innerHTML = users.map((u) => `<tr data-id="${u.id}"><td>${esc(u.full_name) || '-'}<span class="sub" dir="ltr" style="text-align:right">${esc(u.username)}</span></td><td>${ROLE_LABELS[u.role]}</td><td><span class="badge ${u.active ? 'active' : 'off'}">${u.active ? 'فعال' : 'غیرفعال'}</span></td><td><div class="actions"><button class="btn sm ghost" data-act="edit">ویرایش</button>${u.id !== S.user.id ? '<button class="btn sm ghost danger" data-act="delete">حذف</button>' : ''}</div></td></tr>`).join('');
      };
      const form = (user) => {
        const creating = !user;
        openModal({
          title: creating ? 'کاربر جدید' : 'ویرایش کاربر',
          body: fields([
            { name: 'full_name', label: 'نام کامل' },
            { name: 'username', label: 'نام کاربری', dir: 'ltr', required: true, ...(creating ? {} : { value: user.username }) },
            { name: 'email', label: 'ایمیل', type: 'email', dir: 'ltr' },
            { name: 'role', label: 'نقش', type: 'select', options: roleOptions, value: creating ? 'receptionist' : user.role },
            { name: 'password', label: creating ? 'رمز عبور' : 'رمز عبور جدید (اختیاری)', type: 'password', minlength: 6, required: creating, full: true },
            ...(creating ? [] : [{ name: 'active', label: 'حساب فعال باشد', type: 'checkbox', value: user.active }])
          ], user || {}),
          onSubmit: async (data, close) => {
            if (!creating) delete data.username;
            await api(creating ? '/users' : `/users/${user.id}`, { method: creating ? 'POST' : 'PUT', body: data });
            close();
            toast('ذخیره شد');
            load();
          }
        });
      };
      view.innerHTML = `<div class="toolbar"><span class="grow"></span><button class="btn primary" id="add">کاربر جدید</button></div>
        <div class="table-wrap"><table><thead><tr><th>کاربر</th><th>نقش</th><th>وضعیت</th><th></th></tr></thead><tbody id="rows"></tbody></table></div>
        <div class="card" style="margin-top:20px"><h3>دسترسی هر نقش</h3>
          <div class="list-row"><div>مدیر کل<small>همه بخش‌ها، کاربران، تنظیمات و پشتیبان‌گیری</small></div></div>
          <div class="list-row"><div>مدیر<small>اعضا، حذف عضو، تمدید، حضور، پرداخت‌ها، پلن‌ها و ارسال برنامه</small></div></div>
          <div class="list-row"><div>پذیرش<small>ثبت و ویرایش عضو، تمدید، حضور و مشاهده پرداخت‌ها</small></div></div>
          <div class="list-row"><div>مربی<small>مشاهده اعضا و حضور، ارسال برنامه تمرینی</small></div></div>
        </div>`;
      $('#add', view).addEventListener('click', () => form(null));
      $('#rows', view).addEventListener('click', (e) => {
        const btn = e.target.closest('[data-act]');
        if (!btn) return;
        const user = users.find((u) => u.id === Number(btn.closest('tr').dataset.id));
        if (btn.dataset.act === 'edit') form(user);
        else confirmDialog(`کاربر «${user.username}» حذف شود؟`, async () => { await api(`/users/${user.id}`, { method: 'DELETE' }); toast('کاربر حذف شد'); load(); });
      });
      await load();
    }
  },

  settings: {
    title: 'تنظیمات',
    perm: 'settings.manage',
    async render(view) {
      const s = await api('/settings');
      view.innerHTML = `<form class="settings" id="f" novalidate>
        <div class="card"><h3>اطلاعات باشگاه</h3>${fields([
          { name: 'gym_name', label: 'نام باشگاه', required: true },
          { name: 'gym_phone', label: 'تلفن', type: 'tel', dir: 'ltr' },
          { name: 'gym_address', label: 'نشانی', full: true },
          { name: 'currency', label: 'واحد پول', required: true },
          { name: 'calendar', label: 'تقویم', type: 'select', options: [['persian', 'شمسی'], ['gregory', 'میلادی']] }
        ], s)}</div>
        <div class="card"><h3>یادآوری و ایمیل</h3>${fields([
          { name: 'email_enabled', label: 'ارسال خودکار یادآوری تمدید فعال باشد', type: 'checkbox', full: true },
          { name: 'reminder_days', label: 'یادآوری چند روز قبل از پایان', type: 'number', min: 1, max: 30, required: true },
          { name: 'smtp_host', label: 'سرور SMTP (برای جیمیل خالی بماند)', dir: 'ltr' },
          { name: 'smtp_user', label: 'ایمیل فرستنده', type: 'email', dir: 'ltr' },
          { name: 'smtp_pass', label: s.smtp_pass_set ? 'رمز برنامه (برای تغییر وارد کنید)' : 'رمز برنامه (App Password)', type: 'password', dir: 'ltr' }
        ], { ...s, email_enabled: s.email_enabled === '1' })}
          <button type="button" class="btn ghost" id="test">ارسال ایمیل آزمایشی</button></div>
        <div class="card"><h3>پشتیبان‌گیری</h3><p class="note" style="color:var(--muted);margin-bottom:14px">فایل پشتیبان شامل همه اعضا، پرداخت‌ها و تنظیمات است. آن را جای امنی نگه دارید.</p><button type="button" class="btn ghost" id="backup">دانلود نسخه پشتیبان</button></div>
        <div><button class="btn primary">ذخیره تنظیمات</button></div>
      </form>`;
      const f = $('#f', view);
      const collect = () => {
        const data = Object.fromEntries(new FormData(f));
        data.email_enabled = $('[name=email_enabled]', f).checked;
        return data;
      };
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!f.reportValidity()) return;
        try {
          const r = await api('/settings', { method: 'PUT', body: collect() });
          S.settings = r.settings;
          applyBranding();
          toast(r.message);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
      $('#test', view).addEventListener('click', async () => {
        try {
          await api('/settings', { method: 'PUT', body: collect() });
          toast((await api('/settings/test-email', { method: 'POST', body: {} })).message);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
      $('#backup', view).addEventListener('click', async () => {
        try {
          const res = await api('/backup', { raw: true });
          const url = URL.createObjectURL(await res.blob());
          const a = document.createElement('a');
          a.href = url;
          a.download = `gym-backup-${today()}.db`;
          a.click();
          URL.revokeObjectURL(url);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }
  }
};

const NAV = [
  ['dashboard', 'داشبورد'],
  ['members', 'اعضا'],
  ['attendance', 'حضور و غیاب'],
  ['payments', 'پرداخت‌ها'],
  ['plans', 'پلن‌ها'],
  ['mail', 'ارسال برنامه'],
  ['users', 'کاربران و نقش‌ها'],
  ['settings', 'تنظیمات']
];

function applyBranding() {
  const name = S.settings.gym_name || 'مدیریت باشگاه';
  $('#brand').textContent = name;
  $('#loginTitle').textContent = name;
  document.title = name;
}

async function route() {
  if (!S.user) return;
  let key = location.hash.slice(1) || 'dashboard';
  const def = VIEWS[key];
  if (!def || (def.perm && !can(def.perm))) key = 'dashboard';
  const view = VIEWS[key];
  $('#pageTitle').textContent = view.title;
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.key === key));
  $('#sidebar').classList.remove('open');
  const container = $('#view');
  container.innerHTML = '';
  try {
    await view.render(container);
  } catch (err) {
    container.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
}

async function startApp() {
  S.plans = await api('/plans');
  $('#login').hidden = true;
  $('#app').hidden = false;
  $('#nav').innerHTML = NAV.filter(([key]) => !VIEWS[key].perm || can(VIEWS[key].perm))
    .map(([key, label]) => `<a href="#${key}" data-key="${key}">${label}</a>`).join('');
  $('#who').innerHTML = `<strong>${esc(S.user.full_name || S.user.username)}</strong>${ROLE_LABELS[S.user.role]}`;
  applyBranding();
  await route();
  if (S.user.must_change) openPasswordForm(true);
}

function openPasswordForm(force) {
  openModal({
    title: force ? 'رمز عبور خود را تغییر دهید' : 'تغییر رمز عبور',
    closable: !force,
    submit: 'تغییر رمز عبور',
    body: (force ? '<p class="note">برای امنیت بیشتر، قبل از ادامه رمز عبور جدیدی انتخاب کنید.</p>' : '') + fields([
      { name: 'current', label: 'رمز عبور فعلی', type: 'password', required: true, full: true },
      { name: 'password', label: 'رمز عبور جدید', type: 'password', required: true, minlength: 6, full: true }
    ]),
    onSubmit: async (data, close) => {
      await api('/me/password', { method: 'POST', body: data });
      S.user.must_change = false;
      close();
      toast('رمز عبور تغییر کرد');
    }
  });
}

function logout() {
  localStorage.removeItem('gym_token');
  S.token = null;
  S.user = null;
  $('#app').hidden = true;
  $('#login').hidden = false;
  document.querySelectorAll('.overlay').forEach((o) => o.remove());
}

async function pingServer() {
  const box = $('#server');
  try {
    await fetch('/api/ping', { cache: 'no-store' });
    box.className = 'server ok';
    $('#serverText').textContent = 'سرور فعال';
  } catch {
    box.className = 'server down';
    $('#serverText').textContent = 'اتصال به سرور قطع است';
  }
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('button', e.target);
  btn.disabled = true;
  try {
    const data = await api('/auth/login', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
    S.token = data.token;
    S.user = data.user;
    S.settings = data.settings;
    localStorage.setItem('gym_token', data.token);
    e.target.reset();
    await startApp();
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

$('#logout').addEventListener('click', logout);
$('#changePassword').addEventListener('click', () => openPasswordForm(false));
$('#menu').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
window.addEventListener('hashchange', route);

(async () => {
  pingServer();
  setInterval(pingServer, 60000);
  if (S.token) {
    try {
      const me = await api('/me');
      S.user = me.user;
      S.settings = me.settings;
      await startApp();
      return;
    } catch {
      logout();
    }
  }
  $('#login').hidden = false;
})();