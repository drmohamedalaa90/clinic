/* V112: automatic updates on phones + pull down to refresh */
(function () {
  'use strict';

  const BUILD = window.CLINIC_BUILD || '';
  const ar = () => (window.Clinic?.lang || localStorage.getItem('clinic_language') || 'ar') === 'ar';

  // Busy = the person is typing or has a window open; never reload under them.
  const busy = () => {
    const a = document.activeElement;
    const typing = a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable);
    const modal = document.getElementById('modalRoot');
    return typing || (modal && !modal.classList.contains('hidden') && modal.children.length > 0);
  };

  function reload() {
    try { sessionStorage.setItem('clinic_v112_reloaded', String(Date.now())); } catch {}
    location.reload();
  }

  // ---------- update check ----------
  let banner = null;
  function showBanner() {
    if (banner) return;
    banner = document.createElement('button');
    banner.type = 'button';
    banner.className = 'v112-update';
    banner.textContent = ar() ? '⟳ يوجد تحديث جديد — اضغط للتحديث' : '⟳ New version available — tap to update';
    banner.addEventListener('click', reload);
    document.body.appendChild(banner);
  }

  let checking = false;
  async function checkVersion() {
    if (checking || !BUILD || document.visibilityState !== 'visible') return;
    checking = true;
    try {
      const r = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!r.ok) return;
      const { build } = await r.json();
      if (!build || String(build) === String(BUILD)) return;
      // Avoid a reload loop if the server still hands out an older page.
      const last = Number(sessionStorage.getItem('clinic_v112_reloaded') || 0);
      if (Date.now() - last < 60000) return showBanner();
      if (busy()) showBanner();
      else reload();
    } catch { /* offline: try later */ } finally {
      checking = false;
    }
  }

  async function updateWorker() {
    if (!('serviceWorker' in navigator) || location.protocol !== 'https:') return;
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update();
    } catch {}
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { checkVersion(); updateWorker(); }
  });
  window.addEventListener('pageshow', e => { if (e.persisted) checkVersion(); });
  setInterval(checkVersion, 3 * 60000);
  setTimeout(() => { checkVersion(); updateWorker(); }, 4000);

  // ---------- pull down to refresh ----------
  const TRIGGER = 75;
  const ind = document.createElement('div');
  ind.className = 'v112-ptr';
  ind.innerHTML = '<span class="v112-ptr-icon">⟳</span>';
  const attach = () => document.body.appendChild(ind);
  if (document.body) attach(); else document.addEventListener('DOMContentLoaded', attach);

  let startY = 0, startX = 0, pull = 0, tracking = false;

  const blocked = target => {
    if (document.getElementById('notificationDrawer')?.classList.contains('open')) return true;
    if (document.getElementById('sidebar')?.classList.contains('open')) return true;
    const modal = document.getElementById('modalRoot');
    if (modal && !modal.classList.contains('hidden') && modal.children.length) return true;
    // Inside something that scrolls on its own and is not at its top.
    for (let el = target; el && el !== document.body; el = el.parentElement) {
      if (el.scrollTop > 0) return true;
    }
    return false;
  };

  document.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || window.scrollY > 0 || blocked(e.target)) { tracking = false; return; }
    tracking = true;
    pull = 0;
    startY = e.touches[0].clientY;
    startX = e.touches[0].clientX;
  }, { passive: true });

  document.addEventListener('touchmove', e => {
    if (!tracking) return;
    const dy = e.touches[0].clientY - startY;
    const dx = Math.abs(e.touches[0].clientX - startX);
    if (dy <= 0 || window.scrollY > 0 || dx > dy) {
      if (pull) { pull = 0; render(); }
      return;
    }
    pull = Math.min(130, dy * 0.55);
    render();
  }, { passive: true });

  document.addEventListener('touchend', () => {
    if (!tracking) return;
    tracking = false;
    if (pull >= TRIGGER) {
      ind.classList.add('spin');
      ind.style.transform = `translate(-50%, ${TRIGGER}px)`;
      setTimeout(reload, 250);
    } else {
      pull = 0;
      render();
    }
  }, { passive: true });

  function render() {
    ind.classList.toggle('show', pull > 4);
    ind.classList.toggle('ready', pull >= TRIGGER);
    ind.style.transform = `translate(-50%, ${pull}px) rotate(${pull * 3}deg)`;
  }
})();
