/* V119: merge duplicate patient files (management) + back-dated visits for 9-10 Dec 2026 (reception) */
(function () {
  'use strict';

  const C = () => window.Clinic;
  const ar = () => C().lang === 'ar';
  const tx = (en, a) => (ar() ? a : en);
  const esc = v => C().escape(v ?? '');
  const BACKDATED_UNTIL = '2026-12-31'; // the button disappears after this Cairo date
  const BACKDATED_DAYS = [
    ['2026-12-09', 'الأربعاء 9 ديسمبر', 'Wednesday 9 December'],
    ['2026-12-10', 'الخميس 10 ديسمبر', 'Thursday 10 December']
  ];

  // ------------------------------------------------------------------ merge
  function fileScore(f) {
    return (Number(f.visits) || 0) * 3 + (Number(f.appointments) || 0) + (Number(f.previous_visits) || 0);
  }

  function defaultKeep(files) {
    return [...files].sort((a, b) => fileScore(b) - fileScore(a) || new Date(a.created_at) - new Date(b.created_at))[0];
  }

  function nameOf(f) {
    return ar() ? (f.arabic_name || f.english_name || '—') : (f.english_name || f.arabic_name || '—');
  }

  function groupHtml(g, gi) {
    const keep = defaultKeep(g.files);
    const sameNameCount = g.files.filter(f => f.name_key && f.name_key === keep.name_key).length;
    return `
      <article class="v119-group ${sameNameCount > 1 ? 'has-same' : ''}" data-group="${gi}">
        <header>
          <span class="v119-phone" dir="ltr">☎ ${esc(g.phone)}</span>
          <span class="v119-count">${g.files.length} ${tx('files', 'ملفات')}</span>
          ${sameNameCount > 1
            ? `<span class="v119-badge same">${tx('Same name — likely the same patient', 'نفس الاسم — غالباً نفس المريض')}</span>`
            : `<span class="v119-badge family">${tx('Different names — maybe family', 'أسماء مختلفة — غالباً أفراد أسرة')}</span>`}
        </header>
        <div class="v119-files">
          ${g.files.map(f => `
            <label class="v119-file" data-id="${f.id}">
              <span class="v119-keep"><input type="radio" name="keep${gi}" value="${f.id}" ${f.id === keep.id ? 'checked' : ''}> ${tx('Keep', 'الأساسي')}</span>
              <span class="v119-merge"><input type="checkbox" value="${f.id}" ${f.id !== keep.id && f.name_key && f.name_key === keep.name_key ? 'checked' : ''} ${f.id === keep.id ? 'disabled' : ''}> ${tx('Merge', 'دمج')}</span>
              <span class="v119-name"><strong dir="auto">${esc(nameOf(f))}</strong>
                <small>${esc(f.mrn)}${f.birth_year ? ' • ' + esc(f.birth_year) : ''} • ${C().formatDate(f.created_at)}</small></span>
              <span class="v119-stats">${tx('Bookings', 'حجوزات')} ${f.appointments} • ${tx('Visits', 'زيارات')} ${f.visits}${Number(f.previous_visits) ? ' • ' + tx('Old visits', 'زيارات سابقة') + ' ' + f.previous_visits : ''}</span>
            </label>`).join('')}
        </div>
        <footer><button type="button" class="primary-button compact" data-merge-group="${gi}">🔗 ${tx('Merge ticked files into the kept file', 'دمج الملفات المحددة في الملف الأساسي')}</button></footer>
      </article>`;
  }

  async function openMerge() {
    const c = C();
    c.showModal({
      title: tx('Merge similar files', 'دمج الملفات المتشابهة'),
      wide: true,
      body: `<div class="v119-merge-wrap"><p class="muted">${tx('Loading…', 'جاري التحميل…')}</p></div>`,
      onOpen: root => loadMerge(root)
    });
  }

  async function loadMerge(root) {
    const c = C();
    const wrap = root.querySelector('.v119-merge-wrap');
    const { data, error } = await c.sb.rpc('frontend_patient_duplicate_groups');
    if (error) { wrap.innerHTML = `<p class="error-text">${esc(error.message)}</p>`; return; }
    const groups = (data || []).map(g => ({ ...g, sameName: (() => {
      const k = defaultKeep(g.files).name_key;
      return g.files.filter(f => f.name_key && f.name_key === k).length > 1;
    })() })).sort((a, b) => Number(b.sameName) - Number(a.sameName));
    const same = groups.filter(g => g.sameName).length;

    wrap.innerHTML = `
      <div class="v119-intro">
        <p>${tx(
          'Files that share one phone number. Choose the <b>main file</b> to keep, tick the files to merge into it, then press Merge. All bookings, visits, payments, documents and old visits move to the main file; empty details are filled in; the merged file is hidden, not deleted.',
          'ملفات تشترك في نفس رقم الهاتف. اختر <b>الملف الأساسي</b> الذي سيبقى، وحدد الملفات التي ستُدمج فيه، ثم اضغط دمج. تنتقل كل الحجوزات والزيارات والمدفوعات والمستندات والزيارات السابقة إلى الملف الأساسي، وتُكمَّل البيانات الناقصة، ويُخفى الملف المدموج ولا يُحذف.')}</p>
        <div class="v119-summary">
          <span><b>${groups.length}</b> ${tx('shared numbers', 'رقم مشترك')}</span>
          <span class="same"><b>${same}</b> ${tx('with the same name', 'بنفس الاسم')}</span>
          <input id="v119Filter" class="control" placeholder="${tx('Search name, number or MRN', 'ابحث بالاسم أو الرقم أو رقم الملف')}">
        </div>
      </div>
      <div class="v119-groups">${groups.length ? groups.map(groupHtml).join('') : `<p class="muted">${tx('No duplicate files — all good.', 'لا توجد ملفات مكررة.')}</p>`}</div>`;

    // keep radio -> refresh merge checkboxes of that group
    wrap.querySelectorAll('.v119-group').forEach(card => {
      card.addEventListener('change', e => {
        if (e.target.type !== 'radio') return;
        const g = groups[Number(card.dataset.group)];
        const keep = g.files.find(f => f.id === e.target.value);
        card.querySelectorAll('.v119-merge input').forEach(cb => {
          const f = g.files.find(x => x.id === cb.value);
          cb.disabled = cb.value === keep.id;
          cb.checked = !cb.disabled && !!f.name_key && f.name_key === keep.name_key;
        });
      });
    });

    wrap.querySelector('#v119Filter')?.addEventListener('input', e => {
      const q = e.target.value.trim().toLowerCase();
      wrap.querySelectorAll('.v119-group').forEach(card => {
        card.style.display = !q || card.textContent.toLowerCase().includes(q) ? '' : 'none';
      });
    });

    wrap.querySelectorAll('[data-merge-group]').forEach(btn => btn.addEventListener('click', async () => {
      const card = btn.closest('.v119-group');
      const g = groups[Number(btn.dataset.mergeGroup)];
      const keepId = card.querySelector('.v119-keep input:checked')?.value;
      const mergeIds = [...card.querySelectorAll('.v119-merge input:checked')].map(x => x.value).filter(id => id !== keepId);
      if (!keepId || !mergeIds.length) return c.toast(tx('Tick at least one file to merge', 'حدد ملفاً واحداً على الأقل للدمج'), 'error');
      const keep = g.files.find(f => f.id === keepId);
      const names = mergeIds.map(id => { const f = g.files.find(x => x.id === id); return `${f.mrn} — ${nameOf(f)}`; }).join('\n');
      const ok = window.confirm(tx(
        `Merge these files into ${keep.mrn} — ${nameOf(keep)}?\n\n${names}\n\nTheir bookings, visits, payments and documents will move to the main file. Only do this for the SAME person.`,
        `دمج هذه الملفات في ${keep.mrn} — ${nameOf(keep)}؟\n\n${names}\n\nستنتقل حجوزاتهم وزياراتهم ومدفوعاتهم ومستنداتهم إلى الملف الأساسي. استخدم الدمج لنفس الشخص فقط.`));
      if (!ok) return;
      btn.disabled = true;
      const { error } = await c.sb.rpc('frontend_merge_patients', { p_keep: keepId, p_merge: mergeIds });
      if (error) { btn.disabled = false; return c.toast(error.message, 'error'); }
      c.toast(tx(`Merged into ${keep.mrn}`, `تم الدمج في ${keep.mrn}`));
      loadMerge(root);
    }));
  }

  // ------------------------------------------------------------------ back-dated
  function hours() {
    const out = [];
    for (let h = 9; h <= 23; h++) out.push(`${String(h).padStart(2, '0')}:00`);
    return out;
  }

  function openBackdated() {
    const c = C();
    const docs = c.doctors || [];
    c.showModal({
      title: tx('Add back-dated case (9–10 December)', 'إضافة حالة بأثر رجعي (9–10 ديسمبر)'),
      wide: true,
      body: `
        <form id="v119Back" class="form-grid v119-back" autocomplete="off">
          <p class="full-span v119-note">${tx(
            'Only for Wednesday 9 and Thursday 10 December, when the system was off. The visit is saved as attended and the fee goes to that day in Finance.',
            'فقط ليومي الأربعاء 9 والخميس 10 ديسمبر، حين كان النظام متوقفاً. تُسجَّل الزيارة كمنتهية، ويُسجَّل المبلغ في المالية بتاريخ ذلك اليوم.')}</p>
          <label>${tx('Day', 'اليوم')}<select id="bdDay" class="control">${BACKDATED_DAYS.map(([v, a, e]) => `<option value="${v}">${ar() ? a : e}</option>`).join('')}</select></label>
          <label>${tx('Time', 'الوقت')}<select id="bdTime" class="control" dir="ltr">${hours().map(h => `<option ${h === '18:00' ? 'selected' : ''}>${h}</option>`).join('')}</select></label>
          <label>${tx('Doctor', 'الطبيب')}<select id="bdDoctor" class="control">${docs.map(d => `<option value="${d.id}">${esc(c.localizedPersonName ? c.localizedPersonName(d) : d.display_name)}</option>`).join('')}</select></label>
          <label>${tx('Visit type', 'نوع الزيارة')}<select id="bdType" class="control"><option value="new">${tx('New (350)', 'كشف جديد (350)')}</option><option value="follow_up">${tx('Follow-up (150)', 'متابعة (150)')}</option></select></label>

          <div class="full-span v119-patient">
            <div class="v119-tabs">
              <button type="button" class="active" data-pt="existing">${tx('Existing patient', 'مريض له ملف')}</button>
              <button type="button" data-pt="new">${tx('New patient', 'مريض جديد')}</button>
            </div>
            <div data-pane="existing">
              <input id="bdSearch" class="control" placeholder="${tx('Search name, phone or MRN', 'ابحث بالاسم أو الهاتف أو رقم الملف')}">
              <div id="bdResults" class="v119-results"></div>
              <div id="bdChosen" class="v119-chosen hidden"></div>
            </div>
            <div data-pane="new" class="hidden v119-newpt">
              <label>${tx('Name', 'الاسم')}<input id="bdName" class="control" dir="auto"></label>
              <label>${tx('Phone', 'الهاتف')}<input id="bdPhone" class="control" dir="ltr" inputmode="tel" placeholder="01xxxxxxxxx"></label>
              <label>${tx('Birth year', 'سنة الميلاد')}<input id="bdYear" class="control" dir="ltr" inputmode="numeric" maxlength="4"></label>
            </div>
          </div>

          <label>${tx('Amount paid (EGP)', 'المبلغ المدفوع (جنيه)')}<input id="bdFee" class="control" dir="ltr" inputmode="decimal" value="350"></label>
          <label>${tx('Payment', 'طريقة الدفع')}<select id="bdPay" class="control">
            <option value="cash">${tx('Cash', 'نقدي')}</option><option value="instapay">InstaPay</option>
            <option value="card">${tx('Card', 'بطاقة')}</option><option value="bank_transfer">${tx('Bank transfer', 'تحويل بنكي')}</option>
            <option value="other">${tx('Other', 'أخرى')}</option></select></label>
          <label class="full-span">${tx('Note (optional)', 'ملاحظة (اختياري)')}<input id="bdNote" class="control" dir="auto"></label>
          <div class="form-actions full-span"><button class="primary-button" type="submit">＋ ${tx('Add case', 'إضافة الحالة')}</button></div>
          <div id="bdAdded" class="full-span v119-added"></div>
        </form>`,
      onOpen: root => bindBackdated(root)
    });
  }

  function bindBackdated(root) {
    const c = C();
    const $ = s => root.querySelector(s);
    let mode = 'existing';
    let chosen = null;
    let timer = null;

    root.querySelectorAll('[data-pt]').forEach(b => b.addEventListener('click', () => {
      mode = b.dataset.pt;
      root.querySelectorAll('[data-pt]').forEach(x => x.classList.toggle('active', x === b));
      root.querySelectorAll('[data-pane]').forEach(p => p.classList.toggle('hidden', p.dataset.pane !== mode));
    }));

    $('#bdType').addEventListener('change', e => { $('#bdFee').value = e.target.value === 'follow_up' ? '150' : '350'; });

    const choose = p => {
      chosen = p;
      $('#bdResults').innerHTML = '';
      $('#bdChosen').classList.toggle('hidden', !p);
      $('#bdChosen').innerHTML = p ? `✓ <b dir="auto">${esc(p.arabic_name || p.english_name)}</b> <small>${esc(p.medical_record_number)} • <span dir="ltr">${esc(p.mobile || '')}</span></small> <button type="button" class="table-action" id="bdClear">✕</button>` : '';
      $('#bdClear')?.addEventListener('click', () => { choose(null); $('#bdSearch').focus(); });
    };

    $('#bdSearch').addEventListener('input', e => {
      clearTimeout(timer);
      const term = e.target.value.trim().replaceAll(',', ' ');
      if (term.length < 2) { $('#bdResults').innerHTML = ''; return; }
      timer = setTimeout(async () => {
        const { data, error } = await c.sb.from('patients')
          .select('id,medical_record_number,arabic_name,english_name,mobile,birth_year')
          .eq('is_active', true)
          .or(`medical_record_number.ilike.%${term}%,arabic_name.ilike.%${term}%,english_name.ilike.%${term}%,mobile.ilike.%${term}%`)
          .order('created_at', { ascending: false })
          .limit(8);
        if (error) return c.toast(error.message, 'error');
        $('#bdResults').innerHTML = (data || []).length
          ? data.map((p, i) => `<button type="button" data-i="${i}"><b dir="auto">${esc(p.arabic_name || p.english_name)}</b><small>${esc(p.medical_record_number)} • <span dir="ltr">${esc(p.mobile || '')}</span>${p.birth_year ? ' • ' + esc(p.birth_year) : ''}</small></button>`).join('')
          : `<p class="muted">${tx('No match — use "New patient".', 'لا توجد نتائج — استخدم «مريض جديد».')}</p>`;
        $('#bdResults').querySelectorAll('[data-i]').forEach(b => b.addEventListener('click', () => choose(data[Number(b.dataset.i)])));
      }, 250);
    });

    $('#v119Back').addEventListener('submit', async e => {
      e.preventDefault();
      const btn = e.target.querySelector('button[type=submit]');
      const fee = Number(String($('#bdFee').value).replace(',', '.'));
      if (!Number.isFinite(fee) || fee < 0) return c.toast(tx('Check the amount', 'راجع المبلغ'), 'error');
      const args = {
        p_patient_id: null,
        p_doctor: $('#bdDoctor').value,
        p_day: $('#bdDay').value,
        p_time: $('#bdTime').value,
        p_type: $('#bdType').value,
        p_fee: fee,
        p_payment_method: $('#bdPay').value,
        p_note: $('#bdNote').value.trim() || null
      };
      if (mode === 'existing') {
        if (!chosen) return c.toast(tx('Choose the patient first', 'اختر المريض أولاً'), 'error');
        args.p_patient_id = chosen.id;
      } else {
        const name = $('#bdName').value.trim();
        if (!name) return c.toast(tx('Enter the patient name', 'اكتب اسم المريض'), 'error');
        const year = $('#bdYear').value.trim();
        args.p_arabic_name = name;
        args.p_mobile = $('#bdPhone').value.trim() || null;
        args.p_birth_year = year ? Number(year) : null;
      }
      btn.disabled = true;
      try {
        const { data, error } = await c.sb.rpc('frontend_add_backdated_visit', args);
        if (error) return c.toast(error.message, 'error');
        const who = mode === 'existing' ? (chosen.arabic_name || chosen.english_name) : args.p_arabic_name;
        const day = BACKDATED_DAYS.find(d => d[0] === args.p_day);
        $('#bdAdded').insertAdjacentHTML('afterbegin',
          `<div>✓ <b dir="auto">${esc(who)}</b> — ${esc(data?.patient_mrn || '')} — ${ar() ? day[1] : day[2]} ${esc(args.p_time)} — ${esc(c.formatMoney ? c.formatMoney(fee) : fee)}</div>`);
        c.toast(tx('Case added', 'تمت إضافة الحالة'));
        // ready for the next case on the same day/doctor
        choose(null);
        $('#bdSearch').value = '';
        ['#bdName', '#bdPhone', '#bdYear', '#bdNote'].forEach(s => { $(s).value = ''; });
      } finally {
        btn.disabled = false;
      }
    });
  }

  // ------------------------------------------------------------------ inject buttons
  function injectPatients() {
    const c = C();
    if (!c.isManagement()) return;
    const bar = document.querySelector('#mainContent .page-toolbar .toolbar-actions');
    if (!bar || bar.querySelector('#v119MergeBtn') || !document.getElementById('newPatientBtn') && !document.getElementById('patientSearch')) return;
    const b = document.createElement('button');
    b.id = 'v119MergeBtn';
    b.type = 'button';
    b.className = 'secondary-button compact';
    b.textContent = '🔗 ' + tx('Merge similar files', 'دمج الملفات المتشابهة');
    b.addEventListener('click', openMerge);
    bar.prepend(b);
  }

  function injectBookings() {
    const c = C();
    if (!c.isReception() || c.cairoDate() > BACKDATED_UNTIL) return;
    const bar = document.querySelector('#mainContent .cal-head-actions');
    if (!bar || bar.querySelector('#v119BackBtn')) return;
    const b = document.createElement('button');
    b.id = 'v119BackBtn';
    b.type = 'button';
    b.className = 'secondary-button compact v119-back-btn';
    b.textContent = '↺ ' + tx('Back-dated case', 'حالة بأثر رجعي');
    b.title = tx('Only Wednesday 9 and Thursday 10 December', 'فقط الأربعاء 9 والخميس 10 ديسمبر');
    b.addEventListener('click', openBackdated);
    bar.prepend(b);
  }

  function wrap(name, after) {
    const pages = window.ClinicPages || {};
    const orig = pages[name];
    if (typeof orig !== 'function' || orig.__v119) return;
    const wrapped = async function (...args) {
      const r = await orig.apply(this, args);
      try { after(); } catch (e) { console.warn('V119', e); }
      return r;
    };
    wrapped.__v119 = true;
    pages[name] = wrapped;
  }

  const start = () => {
    if (!window.ClinicPages || !window.Clinic) return setTimeout(start, 200);
    wrap('patients', injectPatients);
    wrap('appointments', injectBookings);
    // Pages re-render parts of themselves; keep the buttons present.
    new MutationObserver(() => { injectPatients(); injectBookings(); })
      .observe(document.getElementById('mainContent') || document.body, { childList: true, subtree: false });
    injectPatients(); injectBookings();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
