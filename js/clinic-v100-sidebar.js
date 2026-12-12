/* V100 — compact, grouped sidebar with consistent line icons.
 * Runs after every other navigation patch: it wraps the final
 * Clinic.buildNavigation, then sorts whatever items exist into groups.
 * Items keep their own click handlers; only their placement and icon change.
 */
(() => {
  const C = window.Clinic;
  if (!C) return;

  const svg = d =>
    `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

  const ICONS = {
    'dashboard': svg('<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>'),
    'today-clinic': svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
    'appointments': svg('<rect x="3" y="4.5" width="18" height="16" rx="2"/><path d="M16 2.5v4M8 2.5v4M3 10h18"/><path d="M8 14h3M8 17h6"/>'),
    'doctor-appointments': svg('<rect x="3" y="4.5" width="18" height="16" rx="2"/><path d="M16 2.5v4M8 2.5v4M3 10h18"/><path d="M8 14h3M8 17h6"/>'),
    'queue': svg('<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>'),
    'reception': svg('<path d="M4 18h16"/><path d="M6 18a6 6 0 0 1 12 0"/><path d="M12 9V7"/><circle cx="12" cy="6" r="1"/>'),
    'patients': svg('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>'),
    'previous-patients-import': svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v5M9.5 13.5 12 16l2.5-2.5"/>'),
    'referrals': svg('<path d="M17 3l4 4-4 4"/><path d="M21 7H9"/><path d="M7 21l-4-4 4-4"/><path d="M3 17h12"/>'),
    'schedules': svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    'my-schedule': svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    'finance': svg('<rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M2.5 10h19M6.5 15h4"/>'),
    'secretary-daily-close': svg('<path d="M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>'),
    'logistics': svg('<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>'),
    'attendance': svg('<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>'),
    'reports': svg('<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>'),
    'clinic-chat': svg('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>'),
    'profile': svg('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
    'users': svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M19 8v6M16 11h6"/>'),
    'admin-records': svg('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/>'),
    'audit': svg('<path d="M12 8v4l2.5 1.5"/><path d="M3.05 11a9 9 0 1 1 .5 4M3 4v5h5"/>'),
    'settings': svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
    'technical': svg('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>'),
    'default': svg('<circle cx="12" cy="12" r="8"/>')
  };

  window.ClinicIcons = ICONS;

  const GROUPS = [
    { key: 'main',   en: '',               ar: '',              pages: ['dashboard', 'today-clinic'] },
    { key: 'book',   en: 'Bookings',       ar: 'الحجوزات',      pages: ['appointments', 'doctor-appointments', 'reception', 'queue'] },
    { key: 'pat',    en: 'Patients',       ar: 'المرضى',        pages: ['patients', 'previous-patients-import', 'referrals'] },
    { key: 'clinic', en: 'Clinic',         ar: 'العيادة',       pages: ['schedules', 'my-schedule', 'finance', 'secretary-daily-close', 'logistics', 'attendance', 'reports'], fallback: true },
    { key: 'team',   en: 'Team',           ar: 'الفريق',        pages: ['clinic-chat', 'profile'] },
    { key: 'admin',  en: 'Administration', ar: 'الإدارة',       pages: ['users', 'admin-records', 'audit', 'settings', 'technical'] }
  ];

  let busy = false;

  function decorate() {
    const nav = document.getElementById('navigation');
    if (!nav || busy) return;

    const items = [...nav.querySelectorAll('[data-page]')];
    if (!items.length) return;

    const signature = items.map(i => i.dataset.page).join(',') + '|' + C.lang + '|' + C.currentPage;
    if (nav.dataset.v100 === signature && nav.querySelector(':scope > .nav-group')) return;

    busy = true;
    try {
      // One consistent icon per page; keep labels and badges as they are.
      items.forEach(item => {
        const page = item.dataset.page;
        const iconEl = item.querySelector('.nav-icon, .v64-logistics-icon') || item.querySelector('span');
        if (iconEl && iconEl.dataset.v100 !== page) {
          iconEl.innerHTML = ICONS[page] || ICONS.default;
          iconEl.classList.add('nav-icon');
          iconEl.dataset.v100 = page;
        }
        const label = item.querySelector('.nav-icon ~ span, .v64-logistics-label');
        if (label) item.title = label.textContent.trim();
        item.classList.add('nav-item');
        item.classList.toggle('active', page === C.currentPage);
      });

      const byPage = new Map(items.map(i => [i.dataset.page, i]));
      const placed = new Set();
      const groups = GROUPS.map(g => ({ ...g, members: [] }));

      groups.forEach(g => g.pages.forEach(p => {
        if (byPage.has(p) && !placed.has(p)) { g.members.push(byPage.get(p)); placed.add(p); }
      }));
      const fallback = groups.find(g => g.fallback);
      items.forEach(i => { if (!placed.has(i.dataset.page)) fallback.members.push(i); });

      const frag = document.createDocumentFragment();
      groups.filter(g => g.members.length).forEach(g => {
        const section = document.createElement('div');
        section.className = 'nav-group nav-group-' + g.key;
        const title = C.lang === 'ar' ? g.ar : g.en;
        if (title) {
          const h = document.createElement('div');
          h.className = 'nav-group-title';
          h.textContent = title;
          section.appendChild(h);
        }
        g.members.forEach(m => section.appendChild(m));
        frag.appendChild(section);
      });

      nav.replaceChildren(frag);
      nav.dataset.v100 = signature;
    } finally {
      busy = false;
    }
  }

  // Outermost wrapper: decorate synchronously after every rebuild (no flicker).
  const previousBuild = C.buildNavigation.bind(C);
  C.buildNavigation = function () {
    previousBuild();
    decorate();
  };

  // Fallback for items added later by other scripts.
  const start = () => {
    const nav = document.getElementById('navigation');
    if (!nav) return;
    new MutationObserver(() => { if (!busy) requestAnimationFrame(decorate); })
      .observe(nav, { childList: true, subtree: true });
    decorate();
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
