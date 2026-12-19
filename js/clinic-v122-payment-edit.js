/* V122: after check-in — edit amount / payment method, choose whose InstaPay account, move the booking date.
   Also: whenever InstaPay is chosen anywhere, ask "Dr Ahmed or Dr Mohamed's account?" */
(function () {
  'use strict';

  const C = () => window.Clinic;
  const ar = () => C().lang === 'ar';
  const tx = (en, a) => (ar() ? a : en);
  const esc = v => C().escape(v ?? '');
  const CHECKED_IN = ['arrived', 'waiting', 'with_doctor', 'completed'];
  const METHODS = [['cash', 'Cash', 'نقدي'], ['instapay', 'InstaPay', 'إنستاباي'], ['card', 'Card', 'بطاقة'],
    ['bank_transfer', 'Bank transfer', 'تحويل بنكي'], ['other', 'Other', 'أخرى']];

  const doctors = () => (C().doctors || []);
  const docName = d => (C().localizedPersonName ? C().localizedPersonName(d) : d.display_name);

  // ------------------------------------------------------------ InstaPay account chooser
  let chosenAccount = null; // { id, at, select }

  function chooserHtml(name, current) {
    return `<span class="v122-acct-label">${tx('Paid to whose InstaPay?', 'إنستاباي على حساب مين؟')}</span>
      <span class="v122-acct-options">${doctors().map(d => `
        <label class="v122-acct-opt"><input type="radio" name="${name}" value="${d.id}" ${current === d.id ? 'checked' : ''}>
        <span>${esc(docName(d))}</span></label>`).join('')}</span>`;
  }

  function attachChooser(select) {
    if (select.closest('[data-v122-own]')) return;
    let box = select.nextElementSibling?.classList?.contains('v122-acct') ? select.nextElementSibling : null;
    if (select.value !== 'instapay') {
      box?.remove();
      if (chosenAccount?.select === select) chosenAccount = null;
      return;
    }
    if (box) return;
    box = document.createElement('div');
    box.className = 'v122-acct';
    box.innerHTML = chooserHtml('v122acct' + Math.random().toString(36).slice(2, 7), null);
    select.insertAdjacentElement('afterend', box);
    chosenAccount = { id: null, at: Date.now(), select };
    box.addEventListener('change', e => {
      if (e.target.type === 'radio') chosenAccount = { id: e.target.value, at: Date.now(), select };
    });
  }

  document.addEventListener('change', e => {
    const s = e.target;
    if (s?.tagName === 'SELECT' && s.querySelector('option[value="instapay"]')) attachChooser(s);
  }, true);

  // Required account + save it after the payment RPC succeeded.
  const SKIP = new Set(['frontend_edit_paid_fee', 'frontend_set_income_instapay_account', 'frontend_edit_diagnostic_payment', 'frontend_set_diagnostic_instapay_account']);

  function paymentMethodOf(args) {
    if (!args || typeof args !== 'object') return null;
    return args.p_payment_method || args.p_method || args.p_payload?.p_payment_method || null;
  }

  function apptIdOf(args, data) {
    return args?.p_id || args?.p_appointment_id || data?.appointment_id || data?.appointment?.id || null;
  }

  function wrapRpc() {
    const sb = window.supabaseClient;
    if (!sb || sb.__v122) return;
    const orig = sb.rpc.bind(sb);
    sb.rpc = function (name, args, opts) {
      const total = name === 'frontend_complete_diagnostic'
        ? Number(args?.p_ecg_amount || 0) + Number(args?.p_echo_amount || 0)
        : Number(args?.p_fee ?? args?.p_amount ?? 1);
      if (SKIP.has(name) || paymentMethodOf(args) !== 'instapay' || total <= 0) {
        return orig(name, args, opts);
      }
      const acct = chosenAccount && Date.now() - chosenAccount.at < 30 * 60000 ? chosenAccount.id : null;
      if (!acct) {
        const box = chosenAccount?.select?.nextElementSibling;
        box?.classList.add('v122-need');
        box?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
        return Promise.resolve({ data: null, error: { message: tx('Choose whose InstaPay account received the money (Dr Ahmed or Dr Mohamed).', 'اختر الإنستاباي على حساب مين: د. أحمد أم د. محمد.') } });
      }
      return Promise.resolve(orig(name, args, opts)).then(async res => {
        if (!res?.error) {
          const { error } = name === 'frontend_complete_diagnostic'
            ? await orig('frontend_set_diagnostic_instapay_account', { p_id: args.p_id, p_account: acct })
            : await orig('frontend_set_income_instapay_account', { p_appointment_id: apptIdOf(args, res.data), p_account: acct });
          if (error) console.warn('V122 InstaPay account', error);
          chosenAccount = null;
        }
        return res;
      });
    };
    sb.__v122 = true;
  }

  // ------------------------------------------------------------ edit payment / move date
  async function openActions(appointmentId) {
    const c = C();
    await c.loadDoctors?.();
    const [{ data: a, error }, { data: inc }] = await Promise.all([
      c.sb.from('appointments').select('id,patient_id,doctor_id,appointment_type,scheduled_start,scheduled_end,status,checked_in_at').eq('id', appointmentId).maybeSingle(),
      c.sb.from('booking_income').select('id,amount,payment_method,instapay_account,is_voided,note').eq('appointment_id', appointmentId).maybeSingle()
    ]);
    if (error || !a) return c.toast(error?.message || tx('Booking not found', 'الحجز غير موجود'), 'error');
    if (!a.checked_in_at) return c.toast(tx('This patient has not been checked in yet.', 'لم يتم تأكيد وصول هذا المريض بعد.'), 'error');
    const { data: p } = await c.sb.from('patients').select('arabic_name,english_name,medical_record_number').eq('id', a.patient_id).maybeSingle();

    const paid = inc && !inc.is_voided ? inc : null;
    const standard = a.appointment_type === 'follow_up' ? 150 : 350;
    const cairo = new Date(a.scheduled_start);
    const day = cairo.toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
    const hour = cairo.toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hour12: false });
    const hours = [];
    for (let h = 9; h <= 23; h++) for (const m of ['00', '30']) hours.push(`${String(h).padStart(2, '0')}:${m}`);
    if (!hours.includes(hour)) hours.push(hour);
    hours.sort();
    const doc = doctors().find(d => d.id === a.doctor_id);

    c.showModal({
      title: tx('Edit after check-in', 'تعديل بعد تأكيد الوصول'),
      body: `
        <div class="v122-wrap" data-v122-own>
          <div class="v122-who">
            <b dir="auto">${esc((ar() ? p?.arabic_name || p?.english_name : p?.english_name || p?.arabic_name) || '—')}</b>
            <small>${esc(p?.medical_record_number || '')} • ${doc ? esc(docName(doc)) : ''} • ${c.formatDate(a.scheduled_start)} ${esc(hour)}</small>
          </div>

          <form id="v122Pay" class="form-grid v122-card">
            <h4 class="full-span">💵 ${tx('Amount paid', 'المبلغ المدفوع')}
              <small>${paid ? tx(`now: ${paid.amount} • ${paid.payment_method}`, `الحالي: ${Number(paid.amount)} جنيه • ${METHODS.find(m => m[0] === paid.payment_method)?.[2] || paid.payment_method}`) : tx('no payment recorded', 'لا يوجد مبلغ مسجل')}</small></h4>
            <label>${tx('Amount (EGP)', 'المبلغ (جنيه)')}<input id="v122Amount" class="control" dir="ltr" inputmode="decimal" value="${paid ? Number(paid.amount) : standard}" required></label>
            <label>${tx('Payment method', 'طريقة الدفع')}<select id="v122Method" class="control">
              ${METHODS.map(([v, e, aa]) => `<option value="${v}" ${(paid?.payment_method || 'cash') === v ? 'selected' : ''}>${ar() ? aa : e}</option>`).join('')}</select></label>
            <div id="v122Acct" class="full-span v122-acct ${(paid?.payment_method) === 'instapay' ? '' : 'hidden'}">${chooserHtml('v122own', paid?.instapay_account || null)}</div>
            <label class="full-span">${tx('Reason (optional)', 'السبب (اختياري)')}<input id="v122Reason" class="control" dir="auto" placeholder="${tx('e.g. she paid 300 not 350', 'مثال: دفعت 300 وليس 350')}"></label>
            <div class="form-actions full-span"><button class="primary-button compact" type="submit">✓ ${tx('Save amount', 'حفظ المبلغ')}</button></div>
          </form>

          <form id="v122Move" class="form-grid v122-card">
            <h4 class="full-span">📅 ${tx('Change booking date', 'تغيير تاريخ الحجز')}</h4>
            <label>${tx('Date', 'التاريخ')}<input id="v122Day" type="date" class="control" value="${day}" required></label>
            <label>${tx('Time', 'الوقت')}<select id="v122Time" class="control" dir="ltr">${hours.map(h => `<option ${h === hour ? 'selected' : ''}>${h}</option>`).join('')}</select></label>
            <label class="full-span">${tx('Reason (optional)', 'السبب (اختياري)')}<input id="v122MoveReason" class="control" dir="auto"></label>
            <div class="form-actions full-span"><button class="secondary-button compact" type="submit">↔ ${tx('Move booking', 'نقل الحجز')}</button></div>
          </form>
        </div>`,
      onOpen: root => {
        const $ = s => root.querySelector(s);
        $('#v122Method').addEventListener('change', e => $('#v122Acct').classList.toggle('hidden', e.target.value !== 'instapay'));

        $('#v122Pay').addEventListener('submit', async e => {
          e.preventDefault();
          const amount = Number(String($('#v122Amount').value).replace(',', '.'));
          if (!Number.isFinite(amount) || amount <= 0) return c.toast(tx('Enter an amount above 0', 'اكتب مبلغاً أكبر من صفر'), 'error');
          const method = $('#v122Method').value;
          const acct = root.querySelector('input[name="v122own"]:checked')?.value || null;
          if (method === 'instapay' && !acct) {
            $('#v122Acct').classList.add('v122-need');
            return c.toast(tx('Choose whose InstaPay account', 'اختر الإنستاباي على حساب مين'), 'error');
          }
          const btn = e.target.querySelector('button[type=submit]');
          btn.disabled = true;
          const { error } = await c.sb.rpc('frontend_edit_paid_fee', {
            p_appointment_id: a.id, p_amount: amount, p_payment_method: method,
            p_instapay_account: method === 'instapay' ? acct : null, p_reason: $('#v122Reason').value.trim() || null
          });
          btn.disabled = false;
          if (error) return c.toast(error.message, 'error');
          c.toast(tx('Amount saved', 'تم حفظ المبلغ'));
          c.closeModal();
          c.route(c.currentPage, c.currentParams || {});
        });

        $('#v122Move').addEventListener('submit', async e => {
          e.preventDefault();
          const btn = e.target.querySelector('button[type=submit]');
          btn.disabled = true;
          const { error } = await c.sb.rpc('frontend_change_checked_in_date', {
            p_appointment_id: a.id, p_day: $('#v122Day').value, p_time: $('#v122Time').value, p_reason: $('#v122MoveReason').value.trim() || null
          });
          btn.disabled = false;
          if (error) return c.toast(error.message, 'error');
          c.toast(tx('Booking moved', 'تم نقل الحجز'));
          c.closeModal();
          c.route(c.currentPage, c.currentParams || {});
        });
      }
    });
  }
  // ECG / ECHO: edit amounts, method and InstaPay account after "Done"
  async function openDiagEdit(id) {
    const c = C();
    await c.loadDoctors?.();
    const { data: b, error } = await c.sb.from('diagnostic_bookings')
      .select('id,ecg,echo,ecg_amount,echo_amount,payment_method,instapay_account,status,scheduled_start,patients(arabic_name,english_name)')
      .eq('id', id).maybeSingle();
    if (error || !b) return c.toast(error?.message || tx('Not found', 'غير موجود'), 'error');
    const name = (ar() ? b.patients?.arabic_name || b.patients?.english_name : b.patients?.english_name || b.patients?.arabic_name) || '—';
    const methods = METHODS.filter(m => m[0] !== 'other');
    c.showModal({
      title: tx('Edit ECG / ECHO payment', 'تعديل دفع رسم القلب / الإيكو'),
      body: `
        <form id="v123Diag" class="form-grid v122-card" data-v122-own>
          <div class="full-span v122-who"><b dir="auto">${esc(name)}</b><small>${c.formatDate(b.scheduled_start)} ${esc(c.formatTime(b.scheduled_start))} • ${[b.ecg ? 'ECG' : '', b.echo ? 'ECHO' : ''].filter(Boolean).join(' + ')}</small></div>
          ${b.ecg ? `<label>${tx('ECG amount', 'مبلغ رسم القلب')}<input id="v123Ecg" class="control" dir="ltr" inputmode="decimal" value="${Number(b.ecg_amount || 0)}"></label>` : ''}
          ${b.echo ? `<label>${tx('ECHO amount', 'مبلغ الإيكو')}<input id="v123Echo" class="control" dir="ltr" inputmode="decimal" value="${Number(b.echo_amount || 0)}"></label>` : ''}
          <label>${tx('Payment method', 'طريقة الدفع')}<select id="v123Method" class="control">
            ${methods.map(([v, e, a2]) => `<option value="${v}" ${(b.payment_method || 'cash') === v ? 'selected' : ''}>${ar() ? a2 : e}</option>`).join('')}</select></label>
          <div id="v123Acct" class="full-span v122-acct ${b.payment_method === 'instapay' ? '' : 'hidden'}">${chooserHtml('v123own', b.instapay_account || null)}</div>
          <label class="full-span">${tx('Reason (optional)', 'السبب (اختياري)')}<input id="v123Reason" class="control" dir="auto"></label>
          <div class="form-actions full-span"><button class="primary-button compact" type="submit">✓ ${tx('Save', 'حفظ')}</button></div>
        </form>`,
      onOpen: root => {
        const $ = s => root.querySelector(s);
        $('#v123Method').addEventListener('change', e => $('#v123Acct').classList.toggle('hidden', e.target.value !== 'instapay'));
        $('#v123Diag').addEventListener('submit', async e => {
          e.preventDefault();
          const num = el => el ? Number(String(el.value).replace(',', '.')) : null;
          const ecg = num($('#v123Ecg')), echo = num($('#v123Echo'));
          if ([ecg, echo].some(v => v !== null && (!Number.isFinite(v) || v < 0))) return c.toast(tx('Check the amounts', 'راجع المبالغ'), 'error');
          const method = $('#v123Method').value;
          const acct = root.querySelector('input[name="v123own"]:checked')?.value || null;
          if (method === 'instapay' && !acct) { $('#v123Acct').classList.add('v122-need'); return c.toast(tx('Choose whose InstaPay account', 'اختر الإنستاباي على حساب مين'), 'error'); }
          const btn = e.target.querySelector('button[type=submit]');
          btn.disabled = true;
          const { error: err } = await c.sb.rpc('frontend_edit_diagnostic_payment', {
            p_id: b.id, p_ecg_amount: ecg, p_echo_amount: echo, p_method: method,
            p_instapay_account: method === 'instapay' ? acct : null, p_reason: $('#v123Reason').value.trim() || null
          });
          btn.disabled = false;
          if (err) return c.toast(err.message, 'error');
          c.toast(tx('Payment saved', 'تم حفظ الدفع'));
          c.closeModal();
          c.route(c.currentPage);
        });
      }
    });
  }

  document.addEventListener('click', e => {
    const btn = e.target.closest?.('[data-v123-diag]');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    openDiagEdit(btn.dataset.v123Diag);
  }, true);

  window.ClinicV122 = { openActions, openDiagEdit };

  // ------------------------------------------------------------ entry points
  // 1) Bookings calendar: the details window of a checked-in booking gets an "Edit" button.
  let lastAppt = null;
  document.addEventListener('click', e => {
    const el = e.target.closest?.('[data-appointment-id]');
    if (el) lastAppt = { id: el.dataset.appointmentId, at: Date.now(), checkedIn: CHECKED_IN.some(s => el.classList.contains('status-' + s)) };
  }, true);

  function decorateModal() {
    const c = C();
    if (!c?.isReception?.() || !lastAppt || Date.now() - lastAppt.at > 4000 || !lastAppt.checkedIn) return;
    const root = document.getElementById('modalRoot');
    if (!root || root.classList.contains('hidden') || root.querySelector('[data-v122-own], .v122-open')) return;
    const host = root.querySelector('.appointment-detail-card, .modal-body, .modal-card, .modal') || root.firstElementChild;
    if (!host) return;
    const id = lastAppt.id;
    const bar = document.createElement('div');
    bar.className = 'v122-open';
    bar.innerHTML = `<button type="button" class="secondary-button compact">✎ ${tx('Edit amount / date', 'تعديل المبلغ أو التاريخ')}</button>`;
    bar.querySelector('button').addEventListener('click', () => { c.closeModal(); openActions(id); });
    host.appendChild(bar);
  }

  // 2) Patients list: the booking chips of checked-in visits open the same window.
  document.addEventListener('click', e => {
    const chip = e.target.closest?.('.pt-visit[data-appt]');
    if (!chip || !C()?.isReception?.()) return;
    e.preventDefault();
    e.stopPropagation();
    openActions(chip.dataset.appt);
  }, true);

  const start = () => {
    if (!window.Clinic || !window.supabaseClient) return setTimeout(start, 200);
    wrapRpc();
    const root = document.getElementById('modalRoot');
    if (root) new MutationObserver(() => setTimeout(decorateModal, 0)).observe(root, { childList: true, subtree: false, attributes: true, attributeFilter: ['class'] });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
