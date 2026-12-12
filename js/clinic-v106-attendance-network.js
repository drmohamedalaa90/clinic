/* V106 — attendance:
 * - Management: one button to set the secretary's shift from the doctors' hours
 *   (30 min before the first doctor until the last doctor ends; rows stay editable),
 *   and a "This is the clinic internet" control.
 * - Secretary: check-in / check-out only from the clinic internet (enforced in the
 *   database too); big, clear buttons.
 */
(() => {
  const C = window.Clinic;
  if (!C) return;
  const txt = (en, ar) => (C.lang === 'ar' ? ar : en);

  // Friendly message for the database rule.
  const baseToast = C.toast.bind(C);
  C.toast = function (message, type) {
    if (String(message || '').includes('CLINIC_NETWORK_REQUIRED')) {
      message = txt(
        'Check-in and check-out only work from the clinic internet (clinic Wi-Fi).',
        'تسجيل الحضور والانصراف متاح فقط من إنترنت العيادة (واي فاي العيادة).'
      );
      type = 'error';
    }
    return baseToast(message, type);
  };

  let status = null;
  let statusAt = 0;
  async function getStatus(force) {
    if (!force && status && Date.now() - statusAt < 60000) return status;
    const { data } = await C.sb.rpc('frontend_clinic_network_status');
    status = data || { is_clinic: false, registered: 0 };
    statusAt = Date.now();
    return status;
  }

  function reloadToday() {
    const sel = document.getElementById('attendanceStaff');
    if (sel) sel.dispatchEvent(new Event('change'));
    else C.route('attendance');
  }

  async function decorate(card) {
    if (card.dataset.v106) return;
    card.dataset.v106 = '1';
    const s = await getStatus();

    // ---------- secretary: clinic internet only ----------
    const inBtn = card.querySelector('#staffCheckIn');
    const outBtn = card.querySelector('#staffCheckOut');
    if (inBtn || outBtn) {
      const enforced = Number(s.registered) > 0;
      const ok = !enforced || s.is_clinic;
      const note = document.createElement('div');
      note.className = `v106-net-note ${ok ? 'ok' : 'bad'}`;
      note.textContent = ok
        ? (enforced ? txt('✓ Connected to the clinic internet', '✓ متصل بإنترنت العيادة') : '')
        : txt('✕ Not on the clinic internet — connect to the clinic Wi-Fi to check in.',
              '✕ غير متصل بإنترنت العيادة — اتصل بواي فاي العيادة لتسجيل الحضور.');
      if (note.textContent) (inBtn || outBtn).closest('.form-actions')?.before(note);
      [inBtn, outBtn].forEach(b => {
        if (!b) return;
        b.classList.add('v106-big-btn');
        if (!ok) b.disabled = true;
      });
    }

    // ---------- management tools ----------
    if (!C.isManagement()) return;
    const actions = card.querySelector('#addStaffSchedule')?.closest('.form-actions');
    if (!actions) return;

    const sync = document.createElement('button');
    sync.type = 'button';
    sync.className = 'secondary-button v106-sync';
    sync.textContent = txt('⟳ Match doctors’ hours', '⟳ مطابقة مواعيد الأطباء');
    sync.title = txt('Shift starts 30 min before the first doctor and ends with the last doctor.',
                     'تبدأ الوردية قبل أول طبيب بـ 30 دقيقة وتنتهي مع آخر طبيب.');
    sync.onclick = async () => {
      const staffId = document.getElementById('attendanceStaff')?.value;
      if (!staffId) return;
      const lead = prompt(
        txt('Minutes before the doctor’s clinic starts:', 'عدد الدقائق قبل بدء عيادة الطبيب:'), '30');
      if (lead === null) return;
      const minutes = Number(lead);
      if (!Number.isFinite(minutes) || minutes < 0 || minutes > 240) {
        return C.toast(txt('Enter minutes between 0 and 240.', 'أدخل عدد دقائق بين 0 و 240.'), 'error');
      }
      if (!confirm(txt(
        'Replace this secretary’s weekly schedule (from today) with the doctors’ hours? You can still edit each day after.',
        'استبدال الجدول الأسبوعي للسكرتيرة (من اليوم) بمواعيد الأطباء؟ يمكنك تعديل أي يوم بعد ذلك.'))) return;
      sync.disabled = true;
      const { data, error } = await C.sb.rpc('frontend_sync_secretary_schedule', {
        p_staff_id: staffId, p_lead_minutes: minutes
      });
      sync.disabled = false;
      if (error) return C.toast(error.message, 'error');
      C.toast(txt(`Schedule updated: ${data} days`, `تم تحديث الجدول: ${data} أيام`));
      reloadToday();
    };
    actions.appendChild(sync);

    const net = document.createElement('div');
    net.className = 'v106-net-panel';
    const registered = Number(s.registered) || 0;
    net.innerHTML = `
      <div>
        <strong>📶 ${txt('Clinic internet', 'إنترنت العيادة')}</strong>
        <small>${registered
          ? txt(`${registered} saved • this device is ${s.is_clinic ? 'ON' : 'NOT on'} the clinic internet`,
                `${registered} محفوظ • هذا الجهاز ${s.is_clinic ? 'متصل' : 'غير متصل'} بإنترنت العيادة`)
          : txt('Not set yet — check-in is allowed from anywhere.', 'لم يتم التحديد بعد — الحضور مسموح من أي مكان.')}</small>
      </div>
      <div class="v106-net-actions">
        ${s.is_clinic ? '' : `<button type="button" class="secondary-button" data-v106-register>${txt('This is the clinic internet', 'هذا إنترنت العيادة')}</button>`}
        ${registered ? `<button type="button" class="table-action danger-outline" data-v106-clear>${txt('Clear', 'مسح')}</button>` : ''}
      </div>`;
    actions.after(net);

    net.querySelector('[data-v106-register]')?.addEventListener('click', async () => {
      if (!confirm(txt(
        'Only press this while you are INSIDE the clinic, connected to the clinic Wi-Fi. Continue?',
        'اضغط هذا فقط وأنت داخل العيادة ومتصل بواي فاي العيادة. متابعة؟'))) return;
      const { error } = await C.sb.rpc('frontend_register_clinic_network', { p_label: 'Clinic' });
      if (error) return C.toast(error.message, 'error');
      await getStatus(true);
      C.toast(txt('Clinic internet saved', 'تم حفظ إنترنت العيادة'));
      reloadToday();
    });

    net.querySelector('[data-v106-clear]')?.addEventListener('click', async () => {
      if (!confirm(txt(
        'Remove all saved clinic internet addresses? Check-in will then be allowed from anywhere until you set it again.',
        'حذف كل عناوين إنترنت العيادة المحفوظة؟ سيُسمح بالحضور من أي مكان حتى تحددها مرة أخرى.'))) return;
      const { error } = await C.sb.rpc('frontend_clear_clinic_networks');
      if (error) return C.toast(error.message, 'error');
      await getStatus(true);
      reloadToday();
    });
  }

  new MutationObserver(() => {
    if (C.currentPage !== 'attendance') return;
    const card = document.querySelector('#attendanceArea .attendance-clock-card:not([data-v106])');
    if (card) decorate(card);
  }).observe(document.body, { childList: true, subtree: true });
})();
