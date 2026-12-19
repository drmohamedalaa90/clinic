/* V104 — simple finance summary for the whole team.
 * - Money shows normal digits (Arabic zero "٠" looked like a dot).
 * - Finance appears in everyone's sidebar.
 * - Secretaries and doctors get a simple summary page; management gets the
 *   same summary on top of the detailed finance page.
 * - Marking an ECG / ECHO as Done asks what was paid (ClinicDiagnostics.complete).
 */
(() => {
  const C = window.Clinic;
  if (!C) return;

  const ar = () => C.lang === 'ar';
  const txt = (en, a) => (ar() ? a : en);

  // ---------- money format: always 0-9 digits ----------
  C.formatMoney = function (value) {
    const n = Number(value || 0);
    return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n)} ${ar() ? 'ج.م' : 'EGP'}`;
  };

  // ---------- sidebar: Finance for every clinic role ----------
  C.labels.en.finance = C.labels.en.finance || 'Finance';
  C.labels.ar.finance = C.labels.ar.finance || 'المالية';

  const previousBuild = C.buildNavigation.bind(C);
  C.buildNavigation = function () {
    previousBuild();
    const nav = document.getElementById('navigation');
    if (!nav || nav.querySelector('[data-page="finance"]')) return;
    if (!(C.isReception() || C.isDoctor())) return;
    const holder = document.createElement('div');
    holder.innerHTML = C.navItem('💳', 'finance', 'finance');
    const item = holder.firstElementChild;
    item.addEventListener('click', () => C.route('finance'));
    nav.appendChild(item);
  };

  // ---------- period helpers ----------
  function pad(n) { return String(n).padStart(2, '0'); }

  function rangeFor(mode, date, to) {
    if (mode === 'range') {
      const t = /^\d{4}-\d{2}-\d{2}$/.test(to || '') ? to : date;
      return t < date ? { from: t, to: date } : { from: date, to: t };
    }
    if (mode === 'all') return { from: '2000-01-01', to: C.cairoDate() };
    if (mode === 'month') {
      const [y, m] = date.split('-').map(Number);
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}` };
    }
    return { from: date, to: date };
  }

  function periodText(mode, date, to) {
    if (mode === 'range') {
      const r = rangeFor(mode, date, to);
      return txt('From ', 'من ') + C.formatDate(r.from) + txt(' to ', ' إلى ') + C.formatDate(r.to);
    }
    if (mode === 'all') return txt('All time', 'الإجمالي');
    if (mode === 'month') {
      return new Intl.DateTimeFormat(ar() ? 'ar-EG-u-nu-latn' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
        .format(new Date(date + 'T12:00:00Z'));
    }
    return C.formatFullDate ? C.formatFullDate(date, true) : C.formatDate(date);
  }

  // ---------- the summary block ----------
  async function overviewHtml(mode, date, periodTo) {
    const { from, to } = rangeFor(mode, date, periodTo);
    lastRange = { from, to, mode, date, periodTo };
    await C.loadDoctors?.(true);

    const [{ data, error }, prices, ipay] = await Promise.all([
      C.sb.rpc('frontend_finance_overview', { p_from: from, p_to: to }),
      C.isManagement() ? C.sb.rpc('frontend_get_diagnostic_prices') : Promise.resolve({ data: null }),
      C.sb.rpc('frontend_instapay_by_account', { p_from: from, p_to: to }).then(r => r, () => ({ data: [] }))
    ]);

    if (error) {
      return `<div class="empty-state">${C.escape(error.message)}</div>`;
    }

    const d = data || {};
    const byDoctor = new Map((d.doctors || []).map(x => [x.doctor_id, x]));
    const doctorIds = [...new Set([...(C.doctors || []).map(x => x.id), ...byDoctor.keys()])].filter(Boolean);
    const net = Number(d.income || 0) - Number(d.expenses || 0);

    const caseCard = (cls, icon, title, cases, amount, key) => `
      <article class="fx-case ${cls} fx-click" data-fx-detail="${key}" data-fx-title="${C.escape(title)}">
        <div class="fx-case-head"><span class="fx-case-icon">${icon}</span><strong>${C.escape(title)}</strong></div>
        <div class="fx-case-nums">
          <div><span>${txt('Cases', 'عدد الحالات')}</span><b>${Number(cases || 0)}</b></div>
          <div><span>${txt('Amount', 'المبلغ')}</span><b>${C.formatMoney(amount)}</b></div>
        </div>
      </article>`;

    const p = prices?.data || {};

    return `
      <section class="fx-overview">
        <div class="fx-totals">
          <div class="fx-total main fx-click" data-fx-detail="income" data-fx-title="${C.escape(txt('Total income', 'إجمالي الدخل'))}"><span>${txt('Total income', 'إجمالي الدخل')}</span><strong>${C.formatMoney(d.income)}</strong></div>
          <div class="fx-total fx-click" data-fx-detail="cash" data-fx-title="${C.escape(txt('Cash payments', 'المدفوعات النقدية'))}"><span>${txt('Cash', 'نقدي')}</span><strong>${C.formatMoney(d.cash)}</strong></div>
          <div class="fx-total fx-click" data-fx-detail="instapay" data-fx-title="${C.escape(txt('InstaPay payments', 'مدفوعات إنستاباي'))}"><span>InstaPay</span><strong>${C.formatMoney(d.instapay)}</strong>${(ipay?.data || []).length ? `<small class="v122-ipay">${(ipay.data || []).map(x => `<span class="fx-click" data-fx-detail="ipay:${x.account || 'none'}" data-fx-title="${C.escape('InstaPay • ' + (x.account ? C.doctorName(x.account) : txt('Not set', 'غير محدد')))}">${x.account ? C.escape(C.doctorName(x.account)) : txt('Not set', 'غير محدد')}: <b>${C.formatMoney(x.amount)}</b></span>`).join('')}</small>` : ''}</div>
          <div class="fx-total"><span>${txt('Expenses', 'المصروفات')}</span><strong>${C.formatMoney(d.expenses)}</strong></div>
          <div class="fx-total ${net < 0 ? 'neg' : 'pos'}"><span>${txt('Net', 'الصافي')}</span><strong>${C.formatMoney(net)}</strong></div>
        </div>

        <h3 class="fx-section-title">${txt('Cases and amounts', 'الحالات والمبالغ')}</h3>
        <div class="fx-cases">
          ${doctorIds.map((id, i) => {
            const row = byDoctor.get(id) || {};
            return caseCard(`doc doc-${i % 4}`, '🩺', txt(`${C.doctorName(id)} cases`, `حالات ${C.doctorName(id)}`), row.cases, row.amount, `doctor:${id}`);
          }).join('')}
          ${caseCard('ecg', '♥', 'ECG', d.ecg?.cases, d.ecg?.amount, 'ecg')}
          ${caseCard('echo', '◎', 'ECHO', d.echo?.cases, d.echo?.amount, 'echo')}
        </div>

        ${C.isManagement() ? `
          <form id="fxPrices" class="fx-prices">
            <strong>${txt('Default prices', 'الأسعار الافتراضية')}</strong>
            <label>ECG <input id="fxEcgPrice" class="control" type="number" min="0" step="1" value="${p.ecg ?? ''}" placeholder="0"></label>
            <label>ECHO <input id="fxEchoPrice" class="control" type="number" min="0" step="1" value="${p.echo ?? ''}" placeholder="0"></label>
            <button class="secondary-button" type="submit">${txt('Save prices', 'حفظ الأسعار')}</button>
            <small class="muted">${txt('Pre-filled when the secretary marks an ECG / ECHO as done.', 'تظهر تلقائياً عند تسجيل إتمام رسم القلب / الإيكو.')}</small>
          </form>` : ''}
      </section>`;
  }


  // ---------- V124: click a total to see the payments behind it ----------
  let lastRange = null;

  function payName(r) {
    return (ar() ? r.arabic_name || r.english_name : r.english_name || r.arabic_name) || '—';
  }

  function payWhen(ts) {
    return ts ? `${C.formatDate(ts)} • ${C.formatTime(ts)}` : '';
  }

  function methodLabel(m) {
    return ({ cash: txt('Cash', 'نقدي'), instapay: 'InstaPay', card: txt('Card', 'بطاقة'), bank_transfer: txt('Bank transfer', 'تحويل بنكي') })[m] || (m || '—');
  }

  function rowsHtml(rows, pick) {
    if (!rows.length) return `<div class="empty-state">${txt('No payments in this period.', 'لا توجد مدفوعات في هذه الفترة.')}</div>`;
    const canEdit = C.isReception?.();
    return `<div class="fx-pay-list">${rows.map(r => {
      const amt = pick ? pick(r) : r.amount;
      const what = r.kind === 'diag'
        ? [Number(r.ecg_amount) > 0 ? 'ECG' : '', Number(r.echo_amount) > 0 ? 'ECHO' : ''].filter(Boolean).join(' + ') || 'ECG / ECHO'
        : (r.doctor_id ? C.doctorName(r.doctor_id) : txt('Visit', 'كشف'));
      const acct = r.method === 'instapay'
        ? ` • ${r.instapay_account ? C.escape(C.doctorName(r.instapay_account)) : `<span class="fx-pay-unset">${txt('account not set', 'الحساب غير محدد')}</span>`}`
        : '';
      const edit = canEdit && r.ref_id
        ? `<button type="button" class="fx-pay-edit" data-fx-edit="${r.kind}:${r.ref_id}" title="${txt('Edit', 'تعديل')}">✎</button>`
        : '';
      return `
        <div class="fx-pay-row">
          <div class="fx-pay-main">
            <b dir="auto">${C.escape(payName(r))}</b>
            <small>${C.escape(payWhen(r.ts))} • ${C.escape(what)} • ${methodLabel(r.method)}${acct}</small>
          </div>
          <strong class="fx-pay-amt">${C.formatMoney(amt)}</strong>
          ${edit}
        </div>`;
    }).join('')}</div>`;
  }

  function sumOf(rows, pick) {
    return rows.reduce((s, r) => s + Number(pick ? pick(r) : r.amount || 0), 0);
  }

  async function openPayments(key, title) {
    if (!lastRange) return;
    C.showModal({
      title,
      wide: true,
      body: `<div class="centered calendar-loading"><div class="loader"></div></div>`,
      onOpen: async root => {
        const holder = root.querySelector('.calendar-loading')?.parentElement || root;
        const { data, error } = await C.sb.rpc('frontend_finance_payments', { p_from: lastRange.from, p_to: lastRange.to });
        if (error) { holder.innerHTML = `<div class="empty-state">${C.escape(error.message)}</div>`; return; }
        const all = data || [];
        let rows = all, pick = null, html = '';
        const [kind, arg] = key.split(':');
        if (kind === 'cash') rows = all.filter(r => r.method === 'cash');
        if (kind === 'doctor') rows = all.filter(r => r.kind === 'visit' && r.doctor_id === arg);
        if (kind === 'ecg') { rows = all.filter(r => Number(r.ecg_amount) > 0); pick = r => r.ecg_amount; }
        if (kind === 'echo') { rows = all.filter(r => Number(r.echo_amount) > 0); pick = r => r.echo_amount; }
        if (kind === 'instapay' || kind === 'ipay') {
          rows = all.filter(r => r.method === 'instapay');
          if (kind === 'ipay') rows = rows.filter(r => (r.instapay_account || 'none') === arg);
          const groups = new Map();
          rows.forEach(r => {
            const k = r.instapay_account || 'none';
            if (!groups.has(k)) groups.set(k, []);
            groups.get(k).push(r);
          });
          html = [...groups.entries()]
            .sort((a, b) => sumOf(b[1]) - sumOf(a[1]))
            .map(([k, list]) => `
              <h4 class="fx-pay-group">${k === 'none' ? txt('Account not set', 'الحساب غير محدد') : `${txt('InstaPay to', 'إنستاباي على حساب')} ${C.escape(C.doctorName(k))}`}
                <span>${list.length} • ${C.formatMoney(sumOf(list))}</span></h4>
              ${rowsHtml(list)}`).join('') || rowsHtml([]);
        }
        if (!html) html = rowsHtml(rows, pick);
        holder.innerHTML = `
          <div class="fx-pay-head">
            <span>${C.escape(periodText(lastRange.mode, lastRange.date, lastRange.periodTo))}</span>
            <b>${rows.length} ${txt('payments', 'دفعة')} • ${C.formatMoney(sumOf(rows, pick))}</b>
          </div>
          ${html}`;
      }
    });
  }

  document.addEventListener('click', e => {
    const ed = e.target.closest?.('[data-fx-edit]');
    if (ed) {
      e.preventDefault();
      e.stopPropagation();
      const [kind, id] = ed.dataset.fxEdit.split(':');
      C.closeModal();
      if (kind === 'diag') window.ClinicV122?.openDiagEdit?.(id);
      else window.ClinicV122?.openActions?.(id);
      return;
    }
    const t = e.target.closest?.('[data-fx-detail]');
    if (!t) return;
    e.preventDefault();
    e.stopPropagation();
    openPayments(t.dataset.fxDetail, t.dataset.fxTitle || txt('Payments', 'المدفوعات'));
  }, true);

  function bindPrices(root) {
    const form = root.querySelector('#fxPrices');
    if (!form) return;
    form.onsubmit = async e => {
      e.preventDefault();
      const ecg = Number(form.querySelector('#fxEcgPrice').value || 0);
      const echo = Number(form.querySelector('#fxEchoPrice').value || 0);
      const { error } = await C.sb.rpc('frontend_set_diagnostic_prices', { p_ecg: ecg, p_echo: echo });
      if (error) return C.toast(error.message, 'error');
      C.toast(txt('Prices saved', 'تم حفظ الأسعار'));
    };
  }

  // ---------- simple page (secretary / doctor) ----------
  async function renderSimple(params) {
    const mode = ['day', 'month', 'all', 'range'].includes(params.periodMode) ? params.periodMode : 'day';
    const date = /^\d{4}-\d{2}-\d{2}$/.test(params.periodDate || '') ? params.periodDate : C.cairoDate();
    const periodTo = /^\d{4}-\d{2}-\d{2}$/.test(params.periodTo || '') ? params.periodTo : date;

    C.setTitle(C.t('finance'));
    const main = document.getElementById('mainContent');
    main.innerHTML = `
      <section class="page-toolbar">
        <div>
          <span class="eyebrow">${txt('FINANCE', 'المالية')}</span>
          <h2>${txt('Finance summary', 'ملخص المالية')}</h2>
          <p class="muted">${C.escape(periodText(mode, date, periodTo))}</p>
        </div>
        ${C.hasRole('secretary') ? `<button id="fxDailyClose" class="secondary-button">🧾 ${txt('Daily closing', 'الإغلاق اليومي')}</button>` : ''}
      </section>
      <section class="fx-period">
        <div class="fx-period-tabs">
          ${[['day', txt('Day', 'يوم')], ['month', txt('Month', 'شهر')], ['all', txt('All time', 'الإجمالي')], ['range', txt('From – to', 'من — إلى')]]
            .map(([k, l]) => `<button type="button" class="${k === mode ? 'active' : ''}" data-fx-mode="${k}">${l}</button>`).join('')}
        </div>
        ${mode === 'range'
          ? `<label class="fx-range">${txt('From', 'من')} <input id="fxFrom" type="date" class="control" value="${rangeFor(mode, date, periodTo).from}"></label>
             <label class="fx-range">${txt('To', 'إلى')} <input id="fxTo" type="date" class="control" value="${rangeFor(mode, date, periodTo).to}"></label>`
          : mode !== 'all' ? `<input id="fxDate" type="date" class="control" value="${date}">` : ''}
      </section>
      <div id="fxBody"><div class="centered calendar-loading"><div class="loader"></div></div></div>`;

    const go = (m, d, t) => C.route('finance', { periodMode: m, periodDate: d, periodTo: t || d });
    const fxFrom = main.querySelector('#fxFrom'), fxTo = main.querySelector('#fxTo');
    [fxFrom, fxTo].forEach(i => i && (i.onchange = () => fxFrom.value && fxTo.value && go('range', fxFrom.value, fxTo.value)));
    main.querySelectorAll('[data-fx-mode]').forEach(b => b.onclick = () => go(b.dataset.fxMode, date));
    const dateInput = main.querySelector('#fxDate');
    if (dateInput) dateInput.onchange = () => go(mode, dateInput.value || C.cairoDate());
    const close = main.querySelector('#fxDailyClose');
    if (close) close.onclick = () => C.route('secretary-daily-close');

    const body = main.querySelector('#fxBody');
    body.innerHTML = await overviewHtml(mode, date, periodTo);
    bindPrices(body);
  }

  // ---------- page wrapper ----------
  const previousFinance = window.ClinicPages?.finance;

  window.ClinicPages.finance = async function (params = {}) {
    if (!C.isManagement()) {
      return renderSimple(params || {});
    }

    const result = await previousFinance?.(params);

    const mode = ['day', 'month', 'all', 'range'].includes(params?.periodMode) ? params.periodMode : (localStorage.getItem('clinic_finance_period_mode') || 'day');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(params?.periodDate || '') ? params.periodDate : (localStorage.getItem('clinic_finance_period_date') || C.cairoDate());
    const periodTo = params?.periodTo || localStorage.getItem('clinic_finance_period_to') || date;

    const oldGrid = document.querySelector('#mainContent .finance-summary-grid');
    const holder = document.createElement('div');
    holder.id = 'fxManagementOverview';
    holder.innerHTML = `<div class="centered calendar-loading"><div class="loader"></div></div>`;
    if (oldGrid) {
      oldGrid.replaceWith(holder);
    } else {
      document.querySelector('#mainContent .page-toolbar')?.after(holder);
    }
    holder.innerHTML = await overviewHtml(mode, date, periodTo);
    bindPrices(holder);
    return result;
  };

  // ---------- ECG / ECHO done: ask the amount paid ----------
  window.ClinicDiagnostics = {
    async complete(id, hasEcg, hasEcho) {
      const { data: prices } = await C.sb.rpc('frontend_get_diagnostic_prices');
      const p = prices || {};

      return new Promise(resolve => {
        let settled = false;
        const finish = v => { if (!settled) { settled = true; resolve(v); } };

        C.showModal({
          title: txt('ECG / ECHO done — payment', 'إتمام رسم القلب / الإيكو — الدفع'),
          body: `
            <form id="fxDiagPay" class="fx-pay">
              ${hasEcg ? `<label>${txt('ECG amount', 'مبلغ رسم القلب')}<input id="fxPayEcg" class="control" type="number" min="0" step="1" value="${p.ecg ?? ''}" required></label>` : ''}
              ${hasEcho ? `<label>${txt('ECHO amount', 'مبلغ الإيكو')}<input id="fxPayEcho" class="control" type="number" min="0" step="1" value="${p.echo ?? ''}" required></label>` : ''}
              <label>${txt('Paid by', 'طريقة الدفع')}
                <select id="fxPayMethod" class="control">
                  <option value="cash">${txt('Cash', 'نقدي')}</option>
                  <option value="instapay">InstaPay</option>
                </select>
              </label>
              <div class="fx-pay-total"><span>${txt('Total', 'الإجمالي')}</span><strong id="fxPayTotal"></strong></div>
              <button class="primary-button" type="submit">✓ ${txt('Confirm done', 'تأكيد الإتمام')}</button>
            </form>`,
          onOpen: root => {
            const form = root.querySelector('#fxDiagPay');
            const ecgIn = form.querySelector('#fxPayEcg');
            const echoIn = form.querySelector('#fxPayEcho');
            const total = () => {
              form.querySelector('#fxPayTotal').textContent =
                C.formatMoney(Number(ecgIn?.value || 0) + Number(echoIn?.value || 0));
            };
            ecgIn?.addEventListener('input', total);
            echoIn?.addEventListener('input', total);
            total();
            (ecgIn || echoIn)?.focus();

            root.querySelectorAll('[data-close-modal]').forEach(el => el.addEventListener('click', () => finish(false)));

            form.onsubmit = async e => {
              e.preventDefault();
              const btn = form.querySelector('button[type="submit"]');
              btn.disabled = true;
              const { error } = await C.sb.rpc('frontend_complete_diagnostic', {
                p_id: id,
                p_ecg_amount: hasEcg ? Number(ecgIn.value || 0) : null,
                p_echo_amount: hasEcho ? Number(echoIn.value || 0) : null,
                p_method: form.querySelector('#fxPayMethod').value
              });
              if (error) {
                btn.disabled = false;
                return C.toast(error.message, 'error');
              }
              C.closeModal();
              C.toast(txt('ECG / ECHO marked done', 'تم تسجيل إتمام الفحص'));
              finish(true);
            };
          }
        });
      });
    }
  };

  // Rebuild the menu now that Finance may be added.
  if (C.user?.id) C.buildNavigation();
})();
