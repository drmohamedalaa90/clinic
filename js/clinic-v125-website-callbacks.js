/* V125 — "Leave your number" requests from the patient website (alaaclinics.github.io).
 * Shows open requests on the Home page with call / WhatsApp links and a "Done" button.
 * Hidden when there are none.
 */
(() => {
  const C = window.Clinic;
  if (!C) return;
  const ar = () => C.lang === 'ar';
  const txt = (en, a) => (ar() ? a : en);
  const DOCTORS = { 'mohamed.alaa': ['Dr Mohamed Alaa', 'د/ محمد علاء'], 'ahmed.alaa': ['Dr Ahmed Alaa', 'د/ أحمد علاء'] };

  const style = document.createElement('style');
  style.textContent = `
    .web-callbacks{margin:16px 0;padding:16px;border:1px solid #f3c9c0;background:#fff7f5;border-radius:16px}
    .web-callbacks ul{list-style:none;margin:10px 0 0;padding:0;display:grid;gap:8px}
    .web-callbacks li{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;background:#fff;border:1px solid #eee;border-radius:12px;padding:10px 12px}
    .web-callbacks li strong{font-size:15px}
    .web-callbacks li small{color:#6e7c91}
    .web-callbacks .cb-actions{margin-inline-start:auto;display:flex;gap:6px}
    .web-callbacks .cb-actions a,.web-callbacks .cb-actions button{border:1px solid #dce4ed;background:#fff;border-radius:10px;padding:6px 10px;font:inherit;font-size:13px;font-weight:700;color:#10263f;text-decoration:none;cursor:pointer}
    .web-callbacks .cb-actions .wa{color:#0e8a78}
    .web-callbacks .cb-actions .done{background:#10263f;color:#fff;border-color:#10263f}`;
  document.head.appendChild(style);

  function waNumber(phone) {
    const d = String(phone || '').replace(/\D/g, '');
    return d.startsWith('0') ? '2' + d : d;
  }

  async function render(main) {
    main.querySelector('#webCallbacks')?.remove();
    const { data, error } = await C.sb
      .from('callback_requests')
      .select('id,name,phone,doctor_username,created_at')
      .is('handled_at', null)
      .order('created_at', { ascending: false })
      .limit(30);
    if (error || !data?.length) return;

    const anchor = main.querySelector('#homeQuickLinks') || main.querySelector('.dashboard-welcome');
    if (!anchor) return;
    const when = (ts) => new Intl.DateTimeFormat(ar() ? 'ar-EG' : 'en-GB', {
      timeZone: 'Africa/Cairo', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'
    }).format(new Date(ts));

    anchor.insertAdjacentHTML('beforebegin', `
      <section class="web-callbacks" id="webCallbacks">
        <h3 class="home-section-title">${txt('Website: please call back', 'من الموقع: مطلوب التواصل')} (${data.length})</h3>
        <ul>${data.map(r => {
          const doc = DOCTORS[r.doctor_username];
          return `<li>
            <span><strong>${C.escape(r.name)}</strong><br><small dir="ltr">${C.escape(r.phone)}</small></span>
            <small>${doc ? C.escape(txt(doc[0], doc[1])) + ' • ' : ''}${C.escape(when(r.created_at))}</small>
            <span class="cb-actions">
              <a href="tel:${C.escape(r.phone)}">${txt('Call', 'اتصال')}</a>
              <a class="wa" href="https://wa.me/${waNumber(r.phone)}" target="_blank" rel="noopener">WhatsApp</a>
              <button type="button" class="done" data-cb-done="${r.id}">${txt('Done', 'تم')}</button>
            </span>
          </li>`;
        }).join('')}</ul>
      </section>`);

    main.querySelectorAll('[data-cb-done]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      const { error: e } = await C.sb.from('callback_requests')
        .update({ handled_at: new Date().toISOString(), handled_by: C.user?.id || null })
        .eq('id', b.dataset.cbDone);
      if (e) { b.disabled = false; return C.toast(e.message, 'error'); }
      render(main);
    });
  }

  const previous = window.ClinicPages?.dashboard;
  if (typeof previous !== 'function') return;
  window.ClinicPages.dashboard = async function (params = {}) {
    const result = await previous(params);
    const main = document.getElementById('mainContent');
    if (main) render(main).catch(() => {});
    return result;
  };
})();
