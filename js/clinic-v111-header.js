/* V111: compact header with quick-action icons and a one-tap language switch */
(function () {
  'use strict';

  // Pages offered as header shortcuts, in priority order. Only pages the person
  // can open (present in the sidebar) are shown; phones show the first few.
  const ACTIONS = [
    ['dashboard', 'Home', 'الرئيسية'],
    ['appointments', 'Bookings', 'الحجوزات'],
    ['doctor-appointments', 'My bookings', 'حجوزاتي'],
    ['reception', 'Reception', 'الاستقبال'],
    ['today-clinic', 'Today', 'اليوم'],
    ['patients', 'Patients', 'المرضى'],
    ['finance', 'Finance', 'المالية'],
    ['attendance', 'Attendance', 'الحضور'],
    ['clinic-chat', 'Chat', 'المحادثة']
  ];

  const C = () => window.Clinic;
  const isAr = () => C()?.lang === 'ar';

  function build() {
    const actions = document.querySelector('.topbar-actions');
    if (!actions) return;

    let bar = document.getElementById('v111Quick');
    if (!bar) {
      bar = document.createElement('nav');
      bar.id = 'v111Quick';
      bar.className = 'v111-quick';
      actions.prepend(bar);
      bar.addEventListener('click', e => {
        const b = e.target.closest('[data-go]');
        if (!b) return;
        C()?.closeMobileSidebar?.();
        C()?.route(b.dataset.go);
      });
    }

    const icons = window.ClinicIcons || {};
    const available = new Set(
      [...document.querySelectorAll('#navigation [data-page]')].map(x => x.dataset.page)
    );
    const list = ACTIONS.filter(([p]) => available.has(p));
    if (available.has('doctor-appointments')) {
      // Doctors: "My bookings" replaces the general bookings shortcut.
      const i = list.findIndex(([p]) => p === 'appointments');
      if (i >= 0) list.splice(i, 1);
    }
    const current = C()?.currentPage;
    bar.innerHTML = list.map(([page, en, ar]) => `
      <button type="button" class="v111-btn ${page === current ? 'active' : ''}" data-go="${page}"
        title="${isAr() ? ar : en}" aria-label="${isAr() ? ar : en}">
        ${icons[page] || icons.default || '•'}
      </button>`).join('');

    let lang = document.getElementById('v111Lang');
    if (!lang) {
      lang = document.createElement('button');
      lang.id = 'v111Lang';
      lang.type = 'button';
      lang.className = 'v111-lang';
      lang.addEventListener('click', () => {
        const target = isAr() ? 'en' : 'ar';
        document.querySelector(`.app-lang-btn[data-lang="${target}"]`)?.click();
      });
      document.getElementById('notificationButton')?.before(lang);
    }
    lang.textContent = isAr() ? 'EN' : 'ع';
    lang.title = isAr() ? 'English' : 'العربية';

    const markAll = document.getElementById('notificationMarkAllButton');
    if (markAll) markAll.textContent = isAr() ? '✓ تعليم الكل كمقروء' : '✓ Mark all as read';
  }

  function hook() {
    const c = C();
    if (!c || c.__v111) return !!c;
    c.__v111 = true;
    const route = c.route.bind(c);
    c.route = async function (...args) {
      try { return await route(...args); } finally { build(); }
    };
    const apply = c.applyLanguage?.bind(c);
    if (apply) c.applyLanguage = function (...args) {
      const r = apply(...args);
      build();
      return r;
    };
    return true;
  }

  // Keep the mark-all button in step with unread items.
  function syncMarkAll() {
    const btn = document.getElementById('notificationMarkAllButton');
    const N = window.ClinicNotifications;
    if (!btn || !N) return;
    const unread = (N.items || []).some(x => !x.is_read);
    btn.disabled = !unread;
  }

  const start = () => {
    if (!hook()) return setTimeout(start, 200);
    build();
    new MutationObserver(build).observe(
      document.getElementById('navigation') || document.body,
      { childList: true }
    );
    const list = document.getElementById('notificationList');
    if (list) new MutationObserver(syncMarkAll).observe(list, { childList: true, subtree: true });
    syncMarkAll();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
